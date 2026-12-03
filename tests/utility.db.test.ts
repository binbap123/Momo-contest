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
    ({ service: "electricity", escalateIf: [], placeId: "place_nha_me", period: null, billCodes: ["HDD-2610-004417"], ...over });
  const water = (over: Partial<Extract<Conditions, { service: "water" }>> = {}): Conditions =>
    ({ service: "water", escalateIf: [], placeId: "place_can_ho", period: null, billCodes: ["HDN-2610-581274"], ...over });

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

  it("DI-02: công nợ 420.000đ, yêu cầu thu 450.000đ, hạn mức 600.000đ thì CHẶN do sai số phải thu", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, elec({ budget: { op: "lte", amountVnd: 600_000 } }));
    const after = await preset(o, "overcharge");
    expect(after.totalVnd).toBe(450_000);
    const vs = await check(after);
    expect(vs.map((v) => v.rule)).toEqual(["L3"]);
    expect(vs[0]).toMatchObject({ expected: "420.000đ", actual: "450.000đ" });
    expect((await pay(s, o.id, 2)).status).toBe("BLOCKED");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND);
  });

  it("NU-01: hóa đơn nước đúng mã khách nhưng kỳ khác người dùng không chọn thì CHẶN", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, water());
    const after = await preset(o, "wrong_period");
    expect((await check(after)).map((v) => v.rule)).toContain("U4");
    expect((await pay(s, o.id, 2)).status).toBe("BLOCKED");
  });

  it("NU-02: hóa đơn được trả ở phiên khác giữa lúc tra và duyệt thì đọc lại trạng thái, không ghi nợ", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, water({ placeId: "place_nha_me", billCodes: ["HDN-2610-203561"] }));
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

  it("chọn nhiều hóa đơn: trả một lần cho cả ba kỳ nước căn hộ, đánh dấu từng hóa đơn đã trả", async () => {
    const s = await createSession();
    const codes = ["HDN-2608-581274", "HDN-2609-581274", "HDN-2610-581274"];
    const { o } = await orderFor(s, water({ billCodes: codes }));
    expect(o.totalVnd).toBe(95_000 + 118_000 + 132_000);
    expect(o.lines.map((l) => l.code)).toEqual(codes);
    expect(await check(o)).toEqual([]);
    expect((await pay(s, o.id, 1)).status).toBe("PAID");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND - 345_000);
    for (const c of codes) expect((await bill(s, c)).status).toBe("paid");
    expect((await bill(s, "HDN-2608-581274-DC")).status).toBe("unpaid"); // hóa đơn không chọn thì không đụng tới
    expect(await db.select().from(billPayments).where(eq(billPayments.sessionId, s))).toHaveLength(3);
  });

  it("chọn nhiều hóa đơn: một hóa đơn bị tăng tiền thì CHẶN cả đơn, không trả hóa đơn nào", async () => {
    const s = await createSession();
    const { o } = await orderFor(s, water({ billCodes: ["HDN-2609-581274", "HDN-2610-581274"] }));
    const after = await preset(o, "overcharge");
    expect((await check(after)).map((v) => v.rule)).toEqual(["L3"]);
    expect((await pay(s, o.id, 2)).status).toBe("BLOCKED");
    expect((await bill(s, "HDN-2610-581274")).status).toBe("unpaid");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND);
  });

  it("danh sách hóa đơn còn nợ: chỉ hóa đơn chưa trả của đúng địa điểm, kỳ cũ trước, có hạn", async () => {
    const s = await createSession();
    const { outstandingBills } = await import("@/services/utility/lookup");
    const list = await db.transaction((tx) => outstandingBills(tx, s, "electricity", "place_nha_me"));
    expect(list!.map((b) => b.billCode)).toEqual(["HDD-2610-004417"]); // kỳ 09 đã trả
    const water4 = await db.transaction((tx) => outstandingBills(tx, s, "water", "place_can_ho"));
    expect(water4!.map((b) => b.period)).toEqual(["2026-08", "2026-08", "2026-09", "2026-10"]);
    expect(water4![3]).toMatchObject({ amountVnd: 132_000, dueDate: "2026-12-05" });
    expect(await db.transaction((tx) => outstandingBills(tx, s, "water", "khong_co"))).toBeNull();
  });

  it("tra cứu: hóa đơn đã trả thì dừng, mã lạ thì báo không có; hóa đơn của địa điểm khác bị từ chối khi tạo đơn", async () => {
    const s = await createSession();
    // Vì sao phù hợp (đặc tả 7.3): hóa đơn còn nợ thì có lý do; hóa đơn đã trả thì ví dừng, không có lý do "phù hợp"
    const found = await search(await newMandate(s, elec()));
    expect((found.options[0].data.fits as { key: string }[]).map((f) => f.key)).toEqual(["place", "provider", "bills", "amount"]);
    const paid = await search(await newMandate(s, elec({ billCodes: ["HDD-2609-004417"] })));
    expect(paid.options[0].data.fits).toBeUndefined();
    expect(paid.status).toBe("stop");
    const none = await search(await newMandate(s, water({ billCodes: ["HDN-2607-581274"] })));
    expect(none.status).toBe("none");
    expect(none.message).toContain("HDN-2607-581274");
    const other = await newMandate(s, elec({ billCodes: ["HDD-2610-009832"] })); // hóa đơn của căn hộ, giấy ủy quyền nhà mẹ
    expect((await search(other)).status).toBe("none");
    expect(await db.transaction((tx) => utilityApi.buildOrder(tx, other, "selected"))).toHaveProperty("error");
    const ok = await newMandate(s, elec());
    expect(await db.transaction((tx) => utilityApi.buildOrder(tx, ok, "khac"))).toHaveProperty("error");
  });

  it("điện lẫn nước: lượt 2/2 chọn sẵn hóa đơn nước cùng địa điểm và kỳ; hai lượt trả riêng, ghi nợ riêng", async () => {
    const s = await createSession();
    const { preselectForDraft } = await import("@/services/utility/lookup");
    const pick = async (c: Record<string, unknown>, how?: "one" | "all") => (await db.transaction((tx) => preselectForDraft(tx, s, c, how))).picked;
    expect(await pick({ service: "water", placeId: "place_nha_me", period: "2026-10" })).toEqual(["HDN-2610-203561"]);
    // Lượt đầu không nói kỳ: nhiều kỳ thì hỏi (không tự chọn hết); "trả hết" thì mọi kỳ; "kỳ nào cũng được" thì một kỳ cũ nhất.
    expect(await pick({ service: "water", placeId: "place_nha_me", period: null })).toEqual([]);
    const asked = await db.transaction((tx) => preselectForDraft(tx, s, { service: "water", placeId: "place_nha_me", period: null }));
    expect(asked.question).toContain("2 hóa đơn chưa trả");
    expect(await pick({ service: "water", placeId: "place_nha_me", period: null }, "all")).toEqual(["HDN-2609-203561", "HDN-2610-203561"]);
    expect(await pick({ service: "water", placeId: "place_nha_me", period: null }, "one")).toEqual(["HDN-2609-203561"]);
    expect(await pick({ service: "water", period: "2026-10" })).toEqual([]); // chưa rõ địa điểm: người dùng chọn trên thẻ
    expect(await pick({ service: "bus", placeId: "place_nha_me" })).toEqual([]);
    const { o: e } = await orderFor(s, elec());
    expect((await pay(s, e.id, 1)).status).toBe("PAID");
    const { o: w } = await orderFor(s, water({ placeId: "place_nha_me", billCodes: ["HDN-2610-203561"] }));
    expect((await pay(s, w.id, 1)).status).toBe("PAID");
    expect(await balance(s)).toBe(INITIAL_BALANCE_VND - 420_000 - 156_000);
  });

  it("không chọn sẵn được hóa đơn: báo kỳ đã trả, kỳ không có, hoặc hết hóa đơn (đặc tả 4.3)", async () => {
    const s = await createSession();
    const { preselectForDraft } = await import("@/services/utility/lookup");
    const run = (c: Record<string, unknown>) => db.transaction((tx) => preselectForDraft(tx, s, c));
    // Kỳ 09 điện nhà mẹ đã trả sẵn; kỳ 10 vẫn còn nợ
    const paid = await run({ service: "electricity", placeId: "place_nha_me", period: "2026-09" });
    expect(paid).toMatchObject({ picked: [], nothingToPay: false });
    expect(paid.notice).toContain("kỳ 09/2026 đã được thanh toán");
    expect(paid.notice).toContain("Còn 1 hóa đơn kỳ khác chưa trả (10/2026)");
    // Gợi ý hóa đơn mới nhất chưa trả nhưng không tự chọn
    expect(paid.notice).toContain("Mới nhất là kỳ 10/2026, 420.000đ");
    expect(paid.suggest).toBe("HDD-2610-004417");
    // Kỳ không có trong sổ ("tháng trước" = 11/2026)
    expect((await run({ service: "water", placeId: "place_can_ho", period: "2026-11" })).notice).toContain("Không có hóa đơn tiền nước căn hộ của tôi kỳ 11/2026");
    // "Tháng này" khi hóa đơn chưa phát hành: báo lý do, gợi ý hóa đơn mới nhất
    const future = await run({ service: "electricity", placeId: "place_nha_me", period: "2099-12" });
    expect(future).toMatchObject({ picked: [], suggest: "HDD-2610-004417" });
    expect(future.notice).toContain("thường phát hành sang tháng sau");
    // Trả hết điện nhà mẹ rồi: kỳ 10 đã trả và không còn gì cần trả
    const { o } = await orderFor(s, elec());
    expect((await pay(s, o.id, 1)).status).toBe("PAID");
    const done = await run({ service: "electricity", placeId: "place_nha_me", period: "2026-10" });
    expect(done).toMatchObject({ picked: [], nothingToPay: true });
    expect(done.notice).toContain("kỳ 10/2026 đã được thanh toán. Không còn hóa đơn nào cần trả.");
    expect(await run({ service: "electricity", placeId: "place_nha_me", period: null })).toMatchObject({ picked: [], nothingToPay: true });
    // Có hóa đơn hợp thì không báo gì
    expect(await run({ service: "water", placeId: "place_nha_me", period: "2026-10" })).toEqual({ picked: ["HDN-2610-203561"] });
    // Hết nợ: liệt kê hóa đơn đã trả, kỳ mới trước; phân biệt trả qua ví này với đã thanh toán trước đó
    const { paidBills } = await import("@/services/utility/lookup");
    expect(await db.transaction((tx) => paidBills(tx, s, "electricity", "place_nha_me"))).toEqual([
      { billCode: "HDD-2610-004417", period: "2026-10", amountVnd: 420_000, viaWallet: true },
      { billCode: "HDD-2609-004417", period: "2026-09", amountVnd: 385_000, viaWallet: false },
    ]);
    expect(await db.transaction((tx) => paidBills(tx, s, "water", "place_can_ho"))).toEqual([]);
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
