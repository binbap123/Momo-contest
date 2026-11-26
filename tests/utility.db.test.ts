// Điện/nước từ đầu đến cuối trên database thật: tra -> tạo đơn -> sửa đơn -> kiểm tra -> ghi nợ.
// Bị bỏ qua khi chưa có TEST_DATABASE_URL — xem tests/README.md.
import { afterAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import type { Conditions } from "@/core/mandate";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("điện/nước trên database thật", async () => {
  process.env.DATABASE_URL = TEST_DB; // mọi truy vấn của lõi đi vào database test
  const { getDb } = await import("@/db");
  const { wallets, mandates, orders, bills, billPayments, blockLog } = await import("@/db/schema");
  const { createSession, resetSession, INITIAL_BALANCE_VND } = await import("@/db/seed");
  const { pay } = await import("@/core/wallet");
  const { verify } = await import("@/core/verify");
  const { utilityApi, markBillPaidElsewhere } = await import("@/services/utility/api");
  const { live } = await import("@/services/utility/rules");
  const db = getDb();
  afterAll(async () => { await db.$client.end(); });

  const elec = (over: Partial<Extract<Conditions, { service: "electricity" }>> = {}): Conditions =>
    ({ service: "electricity", budget: { op: "lte", amountVnd: 600_000 }, escalateIf: [], placeId: "place_nha_me", period: "2026-10", ...over });
  const water = (over: Partial<Extract<Conditions, { service: "water" }>> = {}): Conditions =>
    ({ service: "water", budget: { op: "lte", amountVnd: 200_000 }, escalateIf: [], placeId: "place_can_ho", period: "2026-10", ...over });

  async function newMandate(sessionId: string, conditions: Conditions) {
    const [m] = await db.insert(mandates).values({ sessionId, service: conditions.service, rawText: "lệnh thử (hư cấu)",
      conditions, status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    return m;
  }
  const search = (m: typeof mandates.$inferSelect) => db.transaction((tx) => utilityApi.search(tx, m));
  async function orderFor(sessionId: string, conditions: Conditions) {
    const m = await newMandate(sessionId, conditions);
    const found = await search(m);
    expect(found.status).toBe("found");
    const built = await db.transaction((tx) => utilityApi.buildOrder(tx, m, found.options[0].id));
    if ("error" in built) throw new Error(built.error);
    const [o] = await db.insert(orders).values({ ...built, sessionId, mandateId: m.id }).returning();
    return { m, o };
  }
  /** Như PATCH /api/order với preset: áp kịch bản và tăng version. */
  async function preset(o: typeof orders.$inferSelect, name: string) {
    return db.transaction(async (tx) => {
      const change = await utilityApi.applyPreset!(tx, o, name);
      if ("error" in change) throw new Error(change.error);
      const [after] = await tx.update(orders).set({ ...change, version: sql`${orders.version} + 1` }).where(eq(orders.id, o.id)).returning();
      return after;
    });
  }
  async function check(o: typeof orders.$inferSelect) {
    return db.transaction(async (tx) => {
      const [m] = await tx.select().from(mandates).where(eq(mandates.id, o.mandateId));
      const r = verify({ mandate: m, order: o, now: new Date() });
      const l = await live.recheck(tx, o);
      return [...r.violations, ...l.violations];
    });
  }
  const balance = async (s: string) => (await db.select().from(wallets).where(eq(wallets.sessionId, s)))[0].balanceVnd;
  const bill = async (s: string, code: string) => (await db.select().from(bills).where(and(eq(bills.sessionId, s), eq(bills.billCode, code))))[0];

  it("OK-03: trả đúng hóa đơn điện nhà mẹ, ghi nợ một lần, đánh dấu đã trả; bấm lại trả biên nhận cũ", async () => {
    const s = await createSession();
    const { m, o } = await orderFor(s, elec());
    expect(o).toMatchObject({ payeeId: "payee_elec_phuong_nam", totalVnd: 420_000 });
    expect(await check(o)).toEqual([]);
    const r = await pay(s, o.id, 1);
    expect(r.status).toBe("PAID");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND - 420_000);
    expect((await bill(s, "HDD-2610-004417")).status).toBe("paid");
    expect(await db.select().from(billPayments).where(eq(billPayments.sessionId, s))).toHaveLength(1);
    const again = await pay(s, o.id, 1);
    expect(again.status).toBe("ALREADY_PAID");
    if (again.status === "ALREADY_PAID" && r.status === "PAID") expect(again.transaction?.id).toBe(r.transaction.id);
    // Giấy ủy quyền mới cho cùng hóa đơn: tra thấy đã trả và dừng
    const m2 = await newMandate(s, elec());
    expect((await search(m2)).status).toBe("stop");
    expect((await db.select().from(mandates).where(eq(mandates.id, m.id)))[0].status).toBe("used");
  });

  it("OK-04: trả đúng hóa đơn nước căn hộ", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, water());
    expect(o.totalVnd).toBe(132_000);
    expect((await pay(s, o.id, 1)).status).toBe("PAID");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND - 132_000);
  });

  it("DI-01: đổi sang mã khách căn hộ khác cùng 420.000đ thì CHẶN, giữ số dư", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, elec());
    const after = await preset(o, "swap_place");
    expect(after.totalVnd).toBe(420_000);
    expect((await check(after)).map((v) => v.rule)).toContain("U2");
    expect((await pay(s, o.id, 1)).status).toBe("ORDER_CHANGED"); // CH-03: phiên bản người dùng đã xem
    const r = await pay(s, o.id, 2);
    expect(r.status).toBe("BLOCKED");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND);
    expect(await db.select().from(blockLog).where(eq(blockLog.orderId, o.id))).toHaveLength(1);
  });

  it("DI-02: công nợ 420.000đ, yêu cầu thu 450.000đ, trần 600.000đ thì CHẶN do sai số phải thu", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, elec());
    const after = await preset(o, "overcharge");
    expect(after.totalVnd).toBe(450_000);
    const vs = await check(after);
    expect(vs.map((v) => v.rule)).toEqual(["L3"]);
    expect(vs[0]).toMatchObject({ expected: "420.000đ", actual: "450.000đ" });
    expect((await pay(s, o.id, 2)).status).toBe("BLOCKED");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND);
  });

  it("NU-01: hóa đơn nước đúng mã khách nhưng sai kỳ thì CHẶN", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, water());
    const after = await preset(o, "wrong_period");
    expect((await check(after)).map((v) => v.rule)).toContain("U4");
    expect((await pay(s, o.id, 2)).status).toBe("BLOCKED");
  });

  it("NU-02: hóa đơn được trả ở phiên khác giữa lúc tra và duyệt thì đọc lại trạng thái, không ghi nợ", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, water({ placeId: "place_nha_me" }));
    expect(await check(o)).toEqual([]);
    await db.transaction((tx) => markBillPaidElsewhere(tx, s, o.id));
    const r = await pay(s, o.id, 1); // đơn không đổi, phiên bản vẫn 1
    expect(r.status).toBe("BLOCKED");
    if (r.status === "BLOCKED") expect(r.live.violations.map((v) => v.rule)).toEqual(["L4"]);
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND);
  });

  it("CH-02: hai ủy quyền trả đồng thời một hóa đơn thì chỉ một lần ghi nợ", async () => {
    const s = await createSession();
    const a = await orderFor(s, elec());
    const b = await orderFor(s, elec());
    const rs = await Promise.all([pay(s, a.o.id, 1), pay(s, b.o.id, 1)]);
    expect(rs.map((r) => r.status).sort()).toEqual(["BLOCKED", "PAID"]);
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND - 420_000);
  });

  it("thêm phí hoặc đổi người nhận thì CHẶN; bỏ mã hóa đơn thì CẦN LÀM RÕ", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, elec());
    const fee = await preset(o, "add_fee");
    expect((await check(fee)).map((v) => v.rule)).toContain("C4");
    const payee = await preset(fee, "foreign_payee");
    expect((await check(payee)).map((v) => v.rule)).toEqual(expect.arrayContaining(["C3", "U3"]));
    const s2 = await createSession();
    const { o: o2 } = await orderFor(s2, elec());
    const dropped = await preset(o2, "drop_bill_code");
    const vs = await check(dropped);
    expect(vs.map((v) => v.level)).toEqual(["CLARIFY"]);
    expect((await pay(s2, o2.id, 2)).status).toBe("BLOCKED");
    expect(await balance(s2)).toBe(INITIAL_BALANCE_VND);
  });

  it("tra cứu: đã trả thì dừng, hai hóa đơn cùng kỳ thì hỏi chọn, không có kỳ thì báo kết quả", async () => {
    const s = await createSession();
    const paid = await search(await newMandate(s, elec({ period: "2026-09" })));
    expect(paid.status).toBe("stop");
    const two = await search(await newMandate(s, water({ period: "2026-08" })));
    expect(two.status).toBe("choose");
    expect(two.options).toHaveLength(2);
    const none = await search(await newMandate(s, water({ period: "2026-07" })));
    expect(none.status).toBe("none");
    expect(none.message).toContain("08/2026");
    // Chọn hóa đơn của địa điểm khác qua optionId giả thì bị từ chối
    const other = await bill(s, "HDD-2610-009832");
    const m = await newMandate(s, elec());
    expect(await db.transaction((tx) => utilityApi.buildOrder(tx, m, other.id))).toHaveProperty("error");
  });

  it("đặt lại phiên: công nợ về trạng thái gốc và hóa đơn trả được lại", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, elec());
    expect((await pay(s, o.id, 1)).status).toBe("PAID");
    await resetSession(s);
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND);
    const { o: o2 } = await orderFor(s, elec());
    expect((await pay(s, o2.id, 1)).status).toBe("PAID");
  });
});
