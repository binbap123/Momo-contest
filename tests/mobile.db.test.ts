// Gói data trên database thật: duyệt hai lần chỉ ghi nợ và kích hoạt một lần. Bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Conditions } from "@/core/mandate";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("gói data: pay() trên database thật", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { sessions, wallets, mandates, orders, transactions, blockLog, dataActivations } = await import("@/db/schema");
  const { pay } = await import("@/core/wallet");
  const { mobileApi } = await import("@/services/mobile/api");
  const db = getDb();

  const conditions: Conditions = {
    service: "mobile_data", budget: { op: "lte", amountVnd: 100_000 }, escalateIf: [],
    contactId: "contact_me", subscriberId: "sub_me_may", days: 7, allocation: "daily", gb: 2,
    network: "any", autoRenew: false, scope: null,
  };

  async function setup() {
    const [s] = await db.insert(sessions).values({}).returning();
    await db.insert(wallets).values({ sessionId: s.id, balanceVnd: 1_000_000 });
    const [m] = await db.insert(mandates).values({ sessionId: s.id, service: "mobile_data",
      rawText: "Mua gói data cho mẹ (hư cấu)", conditions, status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    const found = await db.transaction((tx) => mobileApi.search(tx, m));
    const built = await db.transaction((tx) => mobileApi.buildOrder(tx, m, found.options[0].id));
    if ("error" in built) throw new Error(built.error);
    const [o] = await db.insert(orders).values({ ...built, sessionId: s.id, mandateId: m.id }).returning();
    return { sessionId: s.id, orderId: o.id };
  }
  const balance = async (sessionId: string) =>
    (await db.select().from(wallets).where(eq(wallets.sessionId, sessionId)))[0].balanceVnd;

  afterAll(async () => { await db.$client.end(); });

  it("DATA-01: chọn A đúng thuê bao, bấm duyệt hai lần -> ghi nợ 89.000đ một lần, một lượt kích hoạt", async () => {
    const { sessionId, orderId } = await setup();
    const results = await Promise.all([pay(sessionId, orderId, 1), pay(sessionId, orderId, 1)]);
    expect(results.map((r) => r.status).sort()).toEqual(["ALREADY_PAID", "PAID"]);
    expect(await balance(sessionId)).toBe(911_000);
    expect(await db.select().from(transactions).where(eq(transactions.orderId, orderId))).toHaveLength(1);
    const acts = await db.select().from(dataActivations).where(eq(dataActivations.orderId, orderId));
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ packageId: "MAY_7N2G", subscriberId: "sub_me_may", termsVersion: "2026.11-a" });
    expect(acts[0].expiresAt.getTime() - acts[0].activatedAt.getTime()).toBe(7 * 86_400_000);
  });

  it("DATA-02: nhà cung cấp thay A bằng C -> BLOCKED, giữ số dư, không kích hoạt", async () => {
    const { sessionId, orderId } = await setup();
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    const change = await db.transaction((tx) => mobileApi.applyPreset!(tx, o, "swap_auto_renew"));
    if ("error" in change) throw new Error(change.error);
    await db.update(orders).set({ ...change, version: 2 }).where(eq(orders.id, orderId));
    expect(await pay(sessionId, orderId, 1)).toMatchObject({ status: "ORDER_CHANGED", currentVersion: 2 }); // CH-03
    const r = await pay(sessionId, orderId, 2);
    expect(r.status).toBe("BLOCKED");
    expect(await balance(sessionId)).toBe(1_000_000);
    expect(await db.select().from(dataActivations).where(eq(dataActivations.orderId, orderId))).toHaveLength(0);
    expect(await db.select().from(blockLog).where(eq(blockLog.orderId, orderId))).toHaveLength(1);
  });

  it("DATA-05: đơn thiếu trường gia hạn -> BLOCKED (cần bổ sung), giữ nguyên số dư", async () => {
    const { sessionId, orderId } = await setup();
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    const change = await db.transaction((tx) => mobileApi.applyPreset!(tx, o, "drop_renew_field"));
    if ("error" in change) throw new Error(change.error);
    await db.update(orders).set({ ...change, version: 2 }).where(eq(orders.id, orderId));
    const r = await pay(sessionId, orderId, 2);
    expect(r.status === "BLOCKED" && r.result.verdict).toBe("CLARIFY");
    expect(await balance(sessionId)).toBe(1_000_000);
  });
});
