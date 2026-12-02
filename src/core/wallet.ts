// Duyệt chi và ghi nợ: mọi thứ liên quan đến tiền chạy trong MỘT transaction,
// chạy lại bộ kiểm tra ngay trước khi trừ tiền.
import { and, eq } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { wallets, transactions, orders, mandates, blockLog, type OrderRow } from "@/db/schema";
import type { Service } from "./mandate";
import { verify, type LiveCheck, type LiveHooks, type VerifyResult, type Violation } from "./verify";
import { formatVnd } from "./normalize";
import { live as busLive } from "@/services/bus/rules";
import { live as movieLive } from "@/services/movie/rules";
import { live as utilityLive } from "@/services/utility/rules";
import { live as mobileLive } from "@/services/mobile/rules";
import { withSessionData } from "@/core/session-data";

const liveHooks: Record<Service, LiveHooks> = { bus: busLive, movie: movieLive,
  electricity: utilityLive, water: utilityLive, mobile_data: mobileLive };

/** Kiểm tra theo dịch vụ ngay trước khi trừ tiền: ghế còn trống, hóa đơn còn nợ, gói còn trong danh mục... (ca NU-02) */
export function recheckLiveState(tx: Tx, service: Service, order: OrderRow): Promise<LiveCheck> {
  return liveHooks[service].recheck(tx, order);
}

/** Ghi kết quả dịch vụ trong cùng transaction: seat_bookings / bill_payments + bills.status / kích hoạt gói. */
export function fulfil(tx: Tx, service: Service, order: OrderRow, transactionId: string): Promise<void> {
  return liveHooks[service].fulfil(tx, order, transactionId);
}

type TransactionRow = typeof transactions.$inferSelect;
export type PayResult =
  | { status: "PAID"; transaction: TransactionRow }
  | { status: "ALREADY_PAID"; transaction: TransactionRow | null }
  | { status: "ORDER_NOT_OPEN" }
  | { status: "ORDER_CHANGED"; currentVersion: number }
  | { status: "BLOCKED"; result: VerifyResult; live: LiveCheck }
  | { status: "INSUFFICIENT_FUNDS"; balanceVnd: number; totalVnd: number }
  | { status: "NO_WALLET" };

/** Nguồn tiền. "wallet": ví thử nghiệm trong app. "momo": MoMo sandbox đã thu tiền, ví chỉ ghi biên nhận, không trừ số dư. */
export type PaySource =
  | { method: "wallet" }
  | { method: "momo"; momoOrderId: string; transId: string; amountVnd: number; payType?: string };

/** Thông tin thanh toán MoMo lưu vào orders.details.payment để biên nhận hiện ra. */
export type MomoPaymentInfo = { method: "momo"; momoOrderId: string; transId: string; payType?: string; paidAt: string };

/** Mã lỗi Postgres. Sửa so với code mẫu: drizzle-orm >= 0.44 bọc lỗi trong DrizzleQueryError, mã nằm ở e.cause.code. */
function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code ?? err?.cause?.code;
}

export type PrecheckResult =
  | { status: "OK"; order: OrderRow; service: Service }
  | Exclude<PayResult, { status: "PAID" } | { status: "INSUFFICIENT_FUNDS" }>;

/**
 * Kiểm tra trước khi mở cổng MoMo: cùng các bước như pay() nhưng không ghi nợ.
 * Chỉ đơn KHỚP mới được tạo giao dịch MoMo; đơn bị chặn được ghi nhật ký như khi duyệt bằng ví.
 */
export async function precheck(sessionId: string, orderId: string, orderVersion: number): Promise<PrecheckResult> {
  return withSessionData(sessionId, () => db.transaction(async (tx): Promise<PrecheckResult> => {
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.sessionId, sessionId));
    if (!wallet) return { status: "NO_WALLET" };
    const [done] = await tx.select().from(transactions).where(eq(transactions.idempotencyKey, `${orderId}:${orderVersion}`));
    if (done) return { status: "ALREADY_PAID", transaction: done };
    const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.sessionId, sessionId)));
    if (!order || order.status !== "open") return { status: "ORDER_NOT_OPEN" };
    if (order.version !== orderVersion) return { status: "ORDER_CHANGED", currentVersion: order.version };
    const [mandate] = await tx.select().from(mandates).where(eq(mandates.id, order.mandateId));
    const service = mandate.conditions.service;
    const result = verify({ mandate, order, now: new Date() });
    const live = await recheckLiveState(tx, service, order);
    if (result.verdict !== "MATCH" || !live.ok) {
      await tx.insert(blockLog).values({ sessionId, orderId, orderVersion,
        verdict: live.ok ? result.verdict : "BLOCK", violations: [...result.violations, ...live.violations] });
      return { status: "BLOCKED", result, live };
    }
    return { status: "OK", order, service };
  }));
}

export async function pay(sessionId: string, orderId: string, orderVersion: number,
  source: PaySource = { method: "wallet" }): Promise<PayResult> {
  const idempotencyKey = `${orderId}:${orderVersion}`;
  try {
    return await withSessionData(sessionId, () => db.transaction(async (tx): Promise<PayResult> => {
      // 1. Khoá ví trước: các lần bấm song song của cùng phiên phải xếp hàng
      const [wallet] = await tx.select().from(wallets).where(eq(wallets.sessionId, sessionId)).for("update");
      if (!wallet) return { status: "NO_WALLET" };

      // 2. Đã trả rồi thì trả lại đúng giao dịch cũ (ca DATA-01)
      const [done] = await tx.select().from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey));
      if (done) return { status: "ALREADY_PAID", transaction: done };

      // 3. Đọc lại đơn và ủy quyền
      const [order] = await tx.select().from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.sessionId, sessionId))).for("update");
      if (!order || order.status !== "open") return { status: "ORDER_NOT_OPEN" };
      if (order.version !== orderVersion) return { status: "ORDER_CHANGED", currentVersion: order.version }; // ca CH-03
      const [mandate] = await tx.select().from(mandates).where(eq(mandates.id, order.mandateId)).for("update");
      const service = mandate.conditions.service;

      // 4. Chạy lại cùng bộ kiểm tra + kiểm tra theo dịch vụ
      const result = verify({ mandate, order, now: new Date() });
      const live = await recheckLiveState(tx, service, order);
      if (result.verdict !== "MATCH" || !live.ok) {
        await tx.insert(blockLog).values({ sessionId, orderId, orderVersion,
          verdict: live.ok ? result.verdict : "BLOCK", violations: [...result.violations, ...live.violations] });
        return { status: "BLOCKED", result, live };
      }

      // MoMo đã thu đúng bao nhiêu thì đơn phải đúng bấy nhiêu: lệch là chặn (người gọi sẽ hoàn tiền MoMo).
      if (source.method === "momo" && source.amountVnd !== order.totalVnd) {
        const v: Violation = { rule: "M1", level: "BLOCK", field: "totalVnd", expected: formatVnd(order.totalVnd),
          actual: formatVnd(source.amountVnd), reason: "Số tiền MoMo đã thu không khớp tổng đơn cuối." };
        await tx.insert(blockLog).values({ sessionId, orderId, orderVersion, verdict: "BLOCK", violations: [v] });
        return { status: "BLOCKED", result: { verdict: "BLOCK", violations: [v] }, live };
      }

      // Bổ sung theo đặc tả mục 6: thiếu số dư khi duyệt là CHẶN -> ghi nhật ký chặn, giữ nguyên số dư.
      if (source.method === "wallet" && wallet.balanceVnd < order.totalVnd) {
        const v: Violation = { rule: "W1", level: "BLOCK", field: "balance", expected: `≥ ${formatVnd(order.totalVnd)}`,
          actual: formatVnd(wallet.balanceVnd), reason: "Số dư ví không đủ để thanh toán đơn này." };
        await tx.insert(blockLog).values({ sessionId, orderId, orderVersion, verdict: "BLOCK", violations: [v] });
        return { status: "INSUFFICIENT_FUNDS", balanceVnd: wallet.balanceVnd, totalVnd: order.totalVnd };
      }

      // 5. Ghi nợ và cập nhật kết quả dịch vụ trong cùng transaction
      const [t] = await tx.insert(transactions)
        .values({ sessionId, orderId, orderVersion, amountVnd: order.totalVnd, idempotencyKey }).returning();
      if (source.method === "wallet") {
        await tx.update(wallets).set({ balanceVnd: wallet.balanceVnd - order.totalVnd }).where(eq(wallets.sessionId, sessionId));
        await tx.update(orders).set({ status: "paid" }).where(eq(orders.id, orderId));
      } else {
        const payment: MomoPaymentInfo = { method: "momo", momoOrderId: source.momoOrderId, transId: source.transId,
          payType: source.payType, paidAt: new Date().toISOString() };
        await tx.update(orders).set({ status: "paid", details: { ...order.details, payment } }).where(eq(orders.id, orderId));
      }
      await tx.update(mandates).set({ status: "used" }).where(eq(mandates.id, mandate.id));
      await fulfil(tx, service, order, t.id);
      return { status: "PAID", transaction: t };
    }));
  } catch (e) {
    if (pgCode(e) === "23505") { // vi phạm UNIQUE: ai đó vừa trả trước (ca CH-02)
      const [done] = await db.select().from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey));
      return { status: "ALREADY_PAID", transaction: done ?? null };
    }
    throw e;
  }
}
