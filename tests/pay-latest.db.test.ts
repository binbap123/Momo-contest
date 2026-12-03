// Bấm thanh toán (ví thử nghiệm hoặc MoMo sandbox) khi nhà cung cấp đã đổi đơn: máy chủ kiểm tra phiên bản mới nhất
// và trả kết quả ngay (CHẶN / CẦN LÀM RÕ / KHỚP nhưng phải duyệt lại), không trừ tiền, không khởi tạo MoMo.
// MoMo được giả lập (fetch bị chặn); không gọi cổng thật. Bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { busConditions } from "./fixtures";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("thanh toán kiểm tra đơn mới nhất (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { sessions, wallets, mandates, orders, transactions, blockLog, seatBookings } = await import("@/db/schema");
  const { pay, precheck } = await import("@/core/wallet");
  const { startMomo } = await import("@/core/momo-pay");
  const { busApi } = await import("@/services/bus/api");
  const db = getDb();

  async function setup() {
    const [s] = await db.insert(sessions).values({}).returning();
    await db.insert(wallets).values({ sessionId: s.id, balanceVnd: 1_000_000 });
    const [m] = await db.insert(mandates).values({ sessionId: s.id, service: "bus", rawText: "thử (hư cấu)",
      conditions: busConditions, status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    const found = await db.transaction((tx) => busApi.search(tx, m));
    const built = await db.transaction((tx) => busApi.buildOrder(tx, m, found.options[0].id));
    if ("error" in built) throw new Error(built.error);
    const [o] = await db.insert(orders).values({ ...built, sessionId: s.id, mandateId: m.id }).returning();
    return { sessionId: s.id, orderId: o.id, order: o };
  }
  /** Nhà cung cấp sửa đơn (như trang Công cụ): áp kịch bản hoặc sửa tay, tăng phiên bản. */
  async function supplier(orderId: string, change: { preset?: string; patch?: Record<string, unknown> }) {
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    let c: Record<string, unknown> = change.patch ?? {};
    if (change.preset) {
      const r = await db.transaction((tx) => busApi.applyPreset!(tx, o, change.preset!));
      if ("error" in r) throw new Error(r.error);
      c = r;
    }
    await db.update(orders).set({ ...c, version: o.version + 1 }).where(eq(orders.id, orderId));
  }
  const balance = async (sessionId: string) => (await db.select().from(wallets).where(eq(wallets.sessionId, sessionId)))[0].balanceVnd;
  const txCount = async (orderId: string) => (await db.select().from(transactions).where(eq(transactions.orderId, orderId))).length;
  const logs = (orderId: string) => db.select().from(blockLog).where(eq(blockLog.orderId, orderId));

  const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ resultCode: 0, payUrl: "https://example.invalid/pay" })));
  vi.stubGlobal("fetch", fetchSpy);
  afterEach(() => fetchSpy.mockClear());
  afterAll(async () => { vi.unstubAllGlobals(); await db.$client.end(); });

  it("nhà cung cấp tăng giá vượt ngân sách -> bấm trả (đang xem phiên bản 1) thấy ngay CHẶN, kèm lý do; không trừ tiền", async () => {
    const { sessionId, orderId, order } = await setup();
    const lines = order.lines.map((l) => ({ ...l, amountVnd: 480_000 }));
    await supplier(orderId, { patch: { lines, totalVnd: 960_000 } });
    const r = await pay(sessionId, orderId, 1);
    expect(r).toMatchObject({ status: "ORDER_CHANGED", currentVersion: 2, check: { orderVersion: 2, verdict: "BLOCK" } });
    if (r.status !== "ORDER_CHANGED") throw new Error();
    expect(r.check.violations.find((v) => v.rule === "C2")).toMatchObject({ expected: "≤ 900.000đ", actual: "960.000đ" });
    expect(r.order.totalVnd).toBe(960_000);
    expect(await balance(sessionId)).toBe(1_000_000);
    expect(await txCount(orderId)).toBe(0);
    expect((await logs(orderId)).map((l) => [l.orderVersion, l.verdict])).toEqual([[2, "BLOCK"]]);
  });

  it("nhà cung cấp bỏ thông tin bắt buộc -> bấm trả thấy ngay CẦN LÀM RÕ; không trừ tiền", async () => {
    const { sessionId, orderId } = await setup();
    await supplier(orderId, { preset: "drop_seats" });
    const r = await pay(sessionId, orderId, 1);
    expect(r).toMatchObject({ status: "ORDER_CHANGED", currentVersion: 2, check: { orderVersion: 2, verdict: "CLARIFY" } });
    expect(await balance(sessionId)).toBe(1_000_000);
    expect(await txCount(orderId)).toBe(0);
  });

  it("đơn đổi nhưng vẫn hợp lệ -> phải duyệt lại phiên bản mới; sự đồng ý cũ không trừ tiền", async () => {
    const { sessionId, orderId } = await setup();
    await supplier(orderId, { preset: "other_pair" });
    const r = await pay(sessionId, orderId, 1);
    expect(r).toMatchObject({ status: "ORDER_CHANGED", currentVersion: 2, check: { orderVersion: 2, verdict: "MATCH" } });
    expect(await balance(sessionId)).toBe(1_000_000);
    expect(await txCount(orderId)).toBe(0);
    expect(await logs(orderId)).toHaveLength(0);
    // Người dùng xem và duyệt lại phiên bản 2
    const again = await pay(sessionId, orderId, 2);
    expect(again.status).toBe("PAID");
    // Bấm lặp không trừ hai lần
    expect((await pay(sessionId, orderId, 2)).status).toBe("ALREADY_PAID");
    expect(await txCount(orderId)).toBe(1);
  });

  it("cùng phiên bản nhưng thiếu dữ kiện: BLOCKED mang verdict CẦN LÀM RÕ (không mặc định là CHẶN)", async () => {
    const { sessionId, orderId } = await setup();
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    const { seats: _drop, ...details } = o.details as Record<string, unknown>;
    void _drop;
    await db.update(orders).set({ details }).where(eq(orders.id, orderId)); // không tăng phiên bản: bản người dùng đang xem
    const r = await pay(sessionId, orderId, 1);
    expect(r).toMatchObject({ status: "BLOCKED", verdict: "CLARIFY", orderVersion: 1 });
    expect(await balance(sessionId)).toBe(1_000_000);
  });

  it("giường vừa bị đặt ở đơn khác -> bấm trả bị CHẶN (kiểm tra trạng thái thực tế lúc trả)", async () => {
    const { sessionId, orderId, order } = await setup();
    const d = order.details as { tripId: string; date: string; seats: string[] };
    await db.insert(seatBookings).values({ sessionId, showId: `${d.tripId}@${d.date}`, seatCode: d.seats[0],
      transactionId: "00000000-0000-4000-8000-000000000001" });
    const r = await pay(sessionId, orderId, 1);
    expect(r).toMatchObject({ status: "BLOCKED", verdict: "BLOCK", orderVersion: 1 });
    expect(await txCount(orderId)).toBe(0);
  });

  it("MoMo: đơn đổi hoặc bị chặn thì không khởi tạo giao dịch MoMo (không gọi cổng)", async () => {
    const changed = await setup();
    await supplier(changed.orderId, { patch: { totalVnd: 999_000 } });
    const r1 = await startMomo(changed.sessionId, changed.orderId, 1, "http://localhost");
    expect(r1).toMatchObject({ status: "ORDER_CHANGED", check: { verdict: "BLOCK", orderVersion: 2 } });
    const blocked = await setup();
    await db.update(orders).set({ payeeId: "tk_la_9999" }).where(eq(orders.id, blocked.orderId));
    const r2 = await startMomo(blocked.sessionId, blocked.orderId, 1, "http://localhost");
    expect(r2).toMatchObject({ status: "BLOCKED", verdict: "BLOCK" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await txCount(changed.orderId) + await txCount(blocked.orderId)).toBe(0);
  });

  it("MoMo: đơn KHỚP mới gọi cổng tạo giao dịch (giả lập), gắn đúng phiên bản", async () => {
    const { sessionId, orderId } = await setup();
    expect((await precheck(sessionId, orderId, 1)).status).toBe("OK");
    const r = await startMomo(sessionId, orderId, 1, "http://localhost");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(r.status).toBe("REDIRECT");
  });
});
