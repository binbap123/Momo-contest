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

/** Mã lỗi Postgres. Sửa so với code mẫu: drizzle-orm >= 0.44 bọc lỗi trong DrizzleQueryError, mã nằm ở e.cause.code. */
function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code ?? err?.cause?.code;
}

export async function pay(sessionId: string, orderId: string, orderVersion: number): Promise<PayResult> {
  const idempotencyKey = `${orderId}:${orderVersion}`;
  try {
    return await db.transaction(async (tx): Promise<PayResult> => {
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

      // Bổ sung theo đặc tả mục 6: thiếu số dư khi duyệt là CHẶN -> ghi nhật ký chặn, giữ nguyên số dư.
      if (wallet.balanceVnd < order.totalVnd) {
        const v: Violation = { rule: "W1", level: "BLOCK", field: "balance", expected: `≥ ${formatVnd(order.totalVnd)}`,
          actual: formatVnd(wallet.balanceVnd), reason: "Số dư ví không đủ để thanh toán đơn này." };
        await tx.insert(blockLog).values({ sessionId, orderId, orderVersion, verdict: "BLOCK", violations: [v] });
        return { status: "INSUFFICIENT_FUNDS", balanceVnd: wallet.balanceVnd, totalVnd: order.totalVnd };
      }

      // 5. Ghi nợ và cập nhật kết quả dịch vụ trong cùng transaction
      const [t] = await tx.insert(transactions)
        .values({ sessionId, orderId, orderVersion, amountVnd: order.totalVnd, idempotencyKey }).returning();
      await tx.update(wallets).set({ balanceVnd: wallet.balanceVnd - order.totalVnd }).where(eq(wallets.sessionId, sessionId));
      await tx.update(orders).set({ status: "paid" }).where(eq(orders.id, orderId));
      await tx.update(mandates).set({ status: "used" }).where(eq(mandates.id, mandate.id));
      await fulfil(tx, service, order, t.id);
      return { status: "PAID", transaction: t };
    });
  } catch (e) {
    if (pgCode(e) === "23505") { // vi phạm UNIQUE: ai đó vừa trả trước (ca CH-02)
      const [done] = await db.select().from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey));
      return { status: "ALREADY_PAID", transaction: done ?? null };
    }
    throw e;
  }
}
