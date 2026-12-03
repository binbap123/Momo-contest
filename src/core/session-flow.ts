// Giao dịch đang làm của phiên, lưu trên máy chủ (bảng session_flows). Mọi tab của cùng phiên đọc chung một bản:
// tab mới mở "/" hay "/thu-nghiem" không cần mã trên URL và không phụ thuộc trạng thái React của tab khác.
//  - mandateId / orderId: máy chủ ghi khi tách lệnh, nhập tay, xác nhận, tạo đơn (không tin tab nào tự khai).
//  - ui: bản nháp của giao diện (câu đang gõ, sửa chưa xác nhận, lựa chọn, ghế, lượt điện + nước), tab lưu tự động.
//  - epoch: tăng khi "Quay lại từ đầu" hoặc đặt lại phiên. Bản lưu mang epoch cũ (tab cũ, lưu muộn) bị từ chối, không hồi sinh
//    giao dịch đã bỏ. Không có dòng = phiên chưa có giao dịch (phiên tạo trước migration 0003 vẫn chạy).
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { mandates, momoAttempts, orders, sessionFlows, transactions, wallets, type MandateRow, type OrderRow } from "@/db/schema";
import { Conditions } from "./mandate";
import { splitReview } from "./price-review";

type Exec = Tx | typeof db;
export type FlowRow = typeof sessionFlows.$inferSelect;

export const CANCELLED = "cancelled";

export async function readFlow(x: Exec, sessionId: string): Promise<FlowRow> {
  const [row] = await x.select().from(sessionFlows).where(eq(sessionFlows.sessionId, sessionId));
  return row ?? { sessionId, epoch: 0, revision: 0, mandateId: null, orderId: null, ui: null, tabId: null, updatedAt: new Date(0) };
}

/** Máy chủ ghi giao dịch đang làm (tách lệnh, nhập tay, xác nhận, tạo đơn). Không đổi epoch. */
export async function setActive(x: Exec, sessionId: string, patch: { mandateId: string; orderId: string | null }): Promise<void> {
  await x.insert(sessionFlows).values({ sessionId, revision: 1, ...patch, updatedAt: new Date() })
    .onConflictDoUpdate({ target: sessionFlows.sessionId,
      set: { ...patch, revision: sql`${sessionFlows.revision} + 1`, updatedAt: new Date() } });
}

/** Giấy ủy quyền như route /api/mandate/view trả (bản nháp: trường còn thiếu, câu hỏi giá chưa chốt). */
export function mandateView(m: MandateRow) {
  const { conditions, review } = splitReview(m.conditions as Record<string, unknown>);
  const check = Conditions.safeParse(conditions);
  const missing = m.status === "draft" && !check.success ? [...new Set(check.error.issues.map((i) => i.path.join(".")))] : [];
  return { mandateId: m.id, version: m.version, status: m.status, expiresAt: m.expiresAt, conditions, rawText: m.rawText, missing,
    ...(m.status === "draft" && review ? { clarify: review } : {}) };
}

export type PendingMomo = { momoOrderId: string; payUrl: string; orderId: string; orderVersion: number; amountVnd: number; createdAt: Date };

/** Giao dịch MoMo chưa có kết quả của phiên (mới nhất trước). */
export async function pendingMomo(x: Exec, sessionId: string, orderId?: string): Promise<PendingMomo[]> {
  return x.select({ momoOrderId: momoAttempts.momoOrderId, payUrl: momoAttempts.payUrl, orderId: momoAttempts.orderId,
    orderVersion: momoAttempts.orderVersion, amountVnd: momoAttempts.amountVnd, createdAt: momoAttempts.createdAt })
    .from(momoAttempts)
    .where(and(eq(momoAttempts.sessionId, sessionId), eq(momoAttempts.status, "pending"), ...(orderId ? [eq(momoAttempts.orderId, orderId)] : [])))
    .orderBy(desc(momoAttempts.createdAt));
}

/** Bản đầy đủ cho tab vừa mở: epoch, bản nháp giao diện, giấy ủy quyền và đơn đọc lại từ database, giao dịch MoMo đang chờ. */
export async function flowSnapshot(sessionId: string) {
  const flow = await readFlow(db, sessionId);
  const [m] = flow.mandateId
    ? await db.select().from(mandates).where(and(eq(mandates.id, flow.mandateId), eq(mandates.sessionId, sessionId))) : [];
  // Lượt đã bỏ (mandate cancelled) hoặc bị phân tích lại ở chỗ khác: không dựng lại.
  const mandate = m && m.status !== CANCELLED && m.status !== "replaced" ? m : null;
  const [o] = mandate && flow.orderId
    ? await db.select().from(orders).where(and(eq(orders.id, flow.orderId), eq(orders.sessionId, sessionId), eq(orders.mandateId, mandate.id)))
    : [];
  const order: OrderRow | null = o && o.status !== CANCELLED ? o : null;
  const [paidTx] = order ? await db.select({ id: transactions.id }).from(transactions).where(eq(transactions.orderId, order.id)) : [];
  const pending = await pendingMomo(db, sessionId);
  const momo = order ? pending.find((p) => p.orderId === order.id) ?? null : null;
  return {
    epoch: flow.epoch, revision: flow.revision, tabId: flow.tabId, updatedAt: flow.updatedAt, ui: flow.ui,
    mandate: mandate ? mandateView(mandate) : null, order, paid: !!paidTx,
    momo, momoPending: pending.length > 0,
  };
}

export type SaveResult = { ok: true; epoch: number; revision: number } | { ok: false; epoch: number; revision: number };

/** Tab lưu bản nháp giao diện. Epoch lệch (giao dịch đã bỏ / phiên đã đặt lại sau khi tab đọc) thì từ chối. */
export async function saveUi(sessionId: string, epoch: number, ui: Record<string, unknown>, tabId: string): Promise<SaveResult | null> {
  return db.transaction(async (tx) => {
    const [w] = await tx.select({ id: wallets.sessionId }).from(wallets).where(eq(wallets.sessionId, sessionId));
    if (!w) return null;
    await tx.insert(sessionFlows).values({ sessionId }).onConflictDoNothing();
    const [row] = await tx.select().from(sessionFlows).where(eq(sessionFlows.sessionId, sessionId)).for("update");
    if (row.epoch !== epoch) return { ok: false, epoch: row.epoch, revision: row.revision };
    const [after] = await tx.update(sessionFlows).set({ ui, tabId, revision: sql`${sessionFlows.revision} + 1`, updatedAt: new Date() })
      .where(eq(sessionFlows.sessionId, sessionId)).returning({ revision: sessionFlows.revision });
    return { ok: true, epoch, revision: after.revision };
  });
}

/**
 * Kết thúc lượt đang làm ("Quay lại từ đầu"): giấy ủy quyền chưa dùng và đơn chưa trả của lượt chuyển "cancelled" (không trả được
 * bằng xác nhận cũ, kể cả từ tab cũ), xoá bản nháp, tăng epoch. Giữ số dư, biên nhận, nhật ký chặn, bộ dữ liệu.
 * mandateId: giấy tab đang hiện (phiên cũ chưa có dòng session_flows). Gọi sau khi đã chốt các giao dịch MoMo đang chờ.
 */
export async function abandonFlow(sessionId: string, epoch: number, mandateId?: string): Promise<SaveResult> {
  return db.transaction(async (tx) => {
    await tx.insert(sessionFlows).values({ sessionId }).onConflictDoNothing();
    const [row] = await tx.select().from(sessionFlows).where(eq(sessionFlows.sessionId, sessionId)).for("update");
    if (row.epoch !== epoch) return { ok: false, epoch: row.epoch, revision: row.revision };
    const ids = [...new Set([row.mandateId, mandateId].filter((x): x is string => !!x))];
    if (ids.length) {
      await tx.update(mandates).set({ status: CANCELLED })
        .where(and(inArray(mandates.id, ids), eq(mandates.sessionId, sessionId), inArray(mandates.status, ["draft", "confirmed"])));
      await tx.update(orders).set({ status: CANCELLED })
        .where(and(inArray(orders.mandateId, ids), eq(orders.sessionId, sessionId), eq(orders.status, "open")));
    }
    const [after] = await tx.update(sessionFlows).set({ epoch: row.epoch + 1, revision: row.revision + 1, mandateId: null, orderId: null,
      ui: null, tabId: null, updatedAt: new Date() }).where(eq(sessionFlows.sessionId, sessionId))
      .returning({ epoch: sessionFlows.epoch, revision: sessionFlows.revision });
    return { ok: true, ...after };
  });
}

/** Đặt lại phiên (trong transaction của resetSession): xoá giao dịch đang làm, tăng epoch. */
export async function bumpEpochTx(tx: Tx, sessionId: string): Promise<number> {
  const [row] = await tx.insert(sessionFlows).values({ sessionId, epoch: 1, revision: 1 })
    .onConflictDoUpdate({ target: sessionFlows.sessionId, set: { epoch: sql`${sessionFlows.epoch} + 1`,
      revision: sql`${sessionFlows.revision} + 1`, mandateId: null, orderId: null, ui: null, tabId: null, updatedAt: new Date() } })
    .returning({ epoch: sessionFlows.epoch });
  return row.epoch;
}

/** Tạo đơn mới cho một giấy ủy quyền: đơn cũ chưa trả của cùng giấy bị thay (chỉ một đơn sống mỗi lượt, tab cũ không trả đơn cũ được). */
export async function supersedeOrders(tx: Tx, sessionId: string, mandateId: string, keepId: string): Promise<void> {
  await tx.update(orders).set({ status: CANCELLED })
    .where(and(eq(orders.sessionId, sessionId), eq(orders.mandateId, mandateId), eq(orders.status, "open"), ne(orders.id, keepId)));
}
