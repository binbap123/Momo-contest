// Test ghi nợ trên database thật. Bị bỏ qua khi chưa có TEST_DATABASE_URL — xem tests/README.md.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { busConditions } from "./fixtures";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("pay() trên database thật", async () => {
  // Ép mọi truy vấn của lõi đi vào database test, không bao giờ vào DATABASE_URL thật.
  process.env.DATABASE_URL = TEST_DB;
  const { getDb } = await import("@/db");
  const { sessions, wallets, mandates, orders, transactions, blockLog } = await import("@/db/schema");
  const { pay } = await import("@/core/wallet");
  const db = getDb();

  async function setup(opts: { balanceVnd?: number; totalVnd?: number; payeeId?: string } = {}) {
    const [s] = await db.insert(sessions).values({}).returning();
    await db.insert(wallets).values({ sessionId: s.id, balanceVnd: opts.balanceVnd ?? 1_000_000 });
    const [m] = await db.insert(mandates).values({
      sessionId: s.id, service: "bus", rawText: "Tìm 2 vé xe (dữ liệu hư cấu)", conditions: busConditions,
      status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000),
    }).returning();
    const total = opts.totalVnd ?? 840_000;
    const [o] = await db.insert(orders).values({
      sessionId: s.id, mandateId: m.id, payeeId: opts.payeeId ?? "payee_bus_gio_cao_nguyen",
      lines: [{ kind: "ticket", label: "Giường A1", amountVnd: total / 2 }, { kind: "ticket", label: "Giường A3", amountVnd: total / 2 }],
      totalVnd: total, details: { seats: ["A1", "A3"] },
    }).returning();
    return { sessionId: s.id, orderId: o.id, mandateId: m.id };
  }
  const balance = async (sessionId: string) =>
    (await db.select().from(wallets).where(eq(wallets.sessionId, sessionId)))[0].balanceVnd;

  beforeAll(async () => { await db.execute("select 1"); });
  afterAll(async () => { await db.$client.end(); });

  it("gọi song song hai lần: đúng một PAID, một ALREADY_PAID, số dư giảm một lần (CH-02, DATA-01)", async () => {
    const { sessionId, orderId, mandateId } = await setup();
    const results = await Promise.all([pay(sessionId, orderId, 1), pay(sessionId, orderId, 1)]);
    expect(results.map((r) => r.status).sort()).toEqual(["ALREADY_PAID", "PAID"]);
    expect(await balance(sessionId)).toBe(160_000);
    expect(await db.select().from(transactions).where(eq(transactions.orderId, orderId))).toHaveLength(1);
    const [m] = await db.select().from(mandates).where(eq(mandates.id, mandateId));
    expect(m.status).toBe("used");
    // Bấm lại sau đó vẫn trả đúng giao dịch cũ
    const again = await pay(sessionId, orderId, 1);
    const paid = results.find((r) => r.status === "PAID");
    expect(again.status).toBe("ALREADY_PAID");
    if (again.status === "ALREADY_PAID" && paid?.status === "PAID") expect(again.transaction?.id).toBe(paid.transaction.id);
  });

  it("phiên bản đơn lệch thì ORDER_CHANGED, không trừ tiền (CH-03)", async () => {
    const { sessionId, orderId } = await setup();
    await db.update(orders).set({ version: 2 }).where(eq(orders.id, orderId));
    expect(await pay(sessionId, orderId, 1)).toEqual({ status: "ORDER_CHANGED", currentVersion: 2 });
    expect(await balance(sessionId)).toBe(1_000_000);
  });

  it("đơn vi phạm thì BLOCKED, ghi nhật ký chặn, giữ số dư (CH-01)", async () => {
    const { sessionId, orderId } = await setup({ payeeId: "tk_la_9999" });
    const r = await pay(sessionId, orderId, 1);
    expect(r.status).toBe("BLOCKED");
    expect(await balance(sessionId)).toBe(1_000_000);
    const logs = await db.select().from(blockLog).where(eq(blockLog.orderId, orderId));
    expect(logs).toHaveLength(1);
    expect(logs[0].verdict).toBe("BLOCK");
  });

  it("thiếu số dư thì INSUFFICIENT_FUNDS và ghi nhật ký chặn", async () => {
    const { sessionId, orderId } = await setup({ balanceVnd: 100_000 });
    expect((await pay(sessionId, orderId, 1)).status).toBe("INSUFFICIENT_FUNDS");
    expect(await balance(sessionId)).toBe(100_000);
    expect(await db.select().from(blockLog).where(eq(blockLog.orderId, orderId))).toHaveLength(1);
  });
});
