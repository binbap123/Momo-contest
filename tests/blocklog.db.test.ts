// Nhật ký chặn khi nhà cung cấp tráo đơn: trước đây pay() dừng ở ORDER_CHANGED, giao diện kiểm tra lại qua /api/verify
// rồi khoá nút duyệt, nên lần chặn không vào nhật ký. Bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { busConditions } from "./fixtures";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("nhật ký chặn khi tráo đơn (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { sessions, wallets, mandates, orders, blockLog } = await import("@/db/schema");
  const { pay } = await import("@/core/wallet");
  const { busApi } = await import("@/services/bus/api");
  const { POST: verifyRoute } = await import("@/app/api/verify/route");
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
    return { sessionId: s.id, orderId: o.id };
  }
  /** Gọi route /api/verify như giao diện. */
  async function check(sessionId: string, orderId: string) {
    const res = await verifyRoute(new Request("http://test/api/verify", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId, orderId }) }));
    return (await res.json()) as { verdict: string; orderVersion: number; logged: boolean };
  }
  /** Bảng nhà cung cấp: áp kịch bản và tăng phiên bản, như PATCH /api/order. */
  async function tamper(orderId: string, preset: string) {
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    const change = await db.transaction((tx) => busApi.applyPreset!(tx, o, preset));
    if ("error" in change) throw new Error(change.error);
    await db.update(orders).set({ ...change, version: o.version + 1 }).where(eq(orders.id, orderId));
  }
  const logsOf = (orderId: string) => db.select().from(blockLog).where(eq(blockLog.orderId, orderId));

  afterAll(async () => { await db.$client.end(); });

  it("đơn KHỚP: kiểm tra không ghi nhật ký", async () => {
    const { sessionId, orderId } = await setup();
    expect(await check(sessionId, orderId)).toMatchObject({ verdict: "MATCH", logged: false });
    expect(await logsOf(orderId)).toHaveLength(0);
  });

  it("XE-01 như trên giao diện: tráo đơn -> Duyệt: ví kiểm tra luôn phiên bản mới, CHẶN được ghi đúng một lần", async () => {
    const { sessionId, orderId } = await setup();
    expect((await check(sessionId, orderId)).verdict).toBe("MATCH");
    await tamper(orderId, "upper_deck");
    expect(await pay(sessionId, orderId, 1)).toMatchObject({ status: "ORDER_CHANGED", currentVersion: 2,
      check: { verdict: "BLOCK", orderVersion: 2 } });

    // Kiểm tra lại cùng phiên bản: cùng kết quả, không ghi thêm
    const v2 = await check(sessionId, orderId);
    expect(v2).toMatchObject({ verdict: "BLOCK", orderVersion: 2, logged: false });
    const logs = await logsOf(orderId);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ orderVersion: 2, verdict: "BLOCK" });
    expect((logs[0].violations as { rule: string }[]).map((x) => x.rule)).toContain("B7");

    // Bấm "Kiểm tra lại" nhiều lần không ghi trùng; hai lần đồng thời cũng không
    const again = await Promise.all([check(sessionId, orderId), check(sessionId, orderId)]);
    expect(again.map((x) => x.logged)).toEqual([false, false]);
    expect(await logsOf(orderId)).toHaveLength(1);
  });

  it("mỗi phiên bản bị chặn một dòng", async () => {
    const { sessionId, orderId } = await setup();
    await tamper(orderId, "add_fee");
    expect(await check(sessionId, orderId)).toMatchObject({ verdict: "BLOCK", orderVersion: 2, logged: true });
    await tamper(orderId, "drop_seats");
    expect(await check(sessionId, orderId)).toMatchObject({ verdict: "BLOCK", orderVersion: 3, logged: true }); // phí vẫn còn
    const logs = await logsOf(orderId);
    expect(logs.map((l) => l.orderVersion).sort()).toEqual([2, 3]);
  });

  it("chỉ thiếu bằng chứng (CẦN LÀM RÕ) thì không ghi nhật ký chặn", async () => {
    const { sessionId, orderId } = await setup();
    await tamper(orderId, "drop_seats");
    expect(await check(sessionId, orderId)).toMatchObject({ verdict: "CLARIFY", logged: false });
    expect(await logsOf(orderId)).toHaveLength(0);
  });

  it("pay() đã ghi khi chặn lúc trừ tiền thì kiểm tra lại cùng phiên bản không ghi thêm", async () => {
    const { sessionId, orderId } = await setup();
    await db.update(wallets).set({ balanceVnd: 1_000 }).where(eq(wallets.sessionId, sessionId)); // thiếu số dư
    expect((await pay(sessionId, orderId, 1)).status).toBe("INSUFFICIENT_FUNDS");
    expect(await logsOf(orderId)).toHaveLength(1);
    expect((await check(sessionId, orderId)).verdict).toBe("MATCH"); // đơn vẫn khớp; thiếu số dư chỉ biết khi duyệt
    expect(await logsOf(orderId)).toHaveLength(1);
  });
});
