// Test ghi nợ trên database thật. Bị bỏ qua khi chưa có TEST_DATABASE_URL — xem tests/README.md.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { busConditions, busDetails, busLines } from "./fixtures";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("pay() trên database thật", async () => {
  // Ép mọi truy vấn của lõi đi vào database test, không bao giờ vào DATABASE_URL thật.
  process.env.DATABASE_URL = TEST_DB;
  const { getDb } = await import("@/db");
  const { sessions, wallets, mandates, orders, transactions, blockLog } = await import("@/db/schema");
  const { pay, precheck } = await import("@/core/wallet");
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
      lines: busLines.map((l) => ({ ...l, amountVnd: total / 2 })), // đơn xe hợp lệ (fixtures), giường A04–A05
      totalVnd: total, details: busDetails,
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
    // Không trả; kèm đơn mới nhất và kết quả kiểm tra của chính phiên bản đó (giao diện hiện ngay, không cần Kiểm tra lại)
    expect(await pay(sessionId, orderId, 1)).toMatchObject({ status: "ORDER_CHANGED", currentVersion: 2,
      order: { id: orderId, version: 2 }, check: { orderVersion: 2 } });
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

  // ---- Thanh toán qua MoMo sandbox: ví chỉ ghi biên nhận, không trừ số dư thử nghiệm
  const momo = (amountVnd: number) => ({ method: "momo" as const, momoOrderId: "VUQ_test", transId: "4100000001", amountVnd });

  it("precheck: đơn KHỚP thì OK, không ghi nợ; đơn vi phạm thì BLOCKED và ghi nhật ký", async () => {
    const ok = await setup();
    expect((await precheck(ok.sessionId, ok.orderId, 1)).status).toBe("OK");
    expect(await balance(ok.sessionId)).toBe(1_000_000);
    expect(await db.select().from(transactions).where(eq(transactions.orderId, ok.orderId))).toHaveLength(0);
    const bad = await setup({ payeeId: "tk_la_9999" });
    expect((await precheck(bad.sessionId, bad.orderId, 1)).status).toBe("BLOCKED");
    expect(await db.select().from(blockLog).where(eq(blockLog.orderId, bad.orderId))).toHaveLength(1);
  });

  it("MoMo đã thu đúng tổng đơn: PAID, số dư giữ nguyên, mã giao dịch MoMo nằm trong đơn", async () => {
    const { sessionId, orderId } = await setup({ balanceVnd: 100_000 }); // số dư ví không đủ vẫn trả được qua MoMo
    const r = await pay(sessionId, orderId, 1, momo(840_000));
    expect(r.status).toBe("PAID");
    expect(await balance(sessionId)).toBe(100_000);
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(o.status).toBe("paid");
    expect(o.details.payment).toMatchObject({ method: "momo", transId: "4100000001" });
    expect((await pay(sessionId, orderId, 1, momo(840_000))).status).toBe("ALREADY_PAID");
  });

  it("MoMo thu lệch tổng đơn thì BLOCKED (M1), không ghi biên nhận", async () => {
    const { sessionId, orderId } = await setup();
    const r = await pay(sessionId, orderId, 1, momo(10_000));
    expect(r.status).toBe("BLOCKED");
    if (r.status === "BLOCKED") expect(r.result.violations[0].rule).toBe("M1");
    expect(await db.select().from(transactions).where(eq(transactions.orderId, orderId))).toHaveLength(0);
  });
});
