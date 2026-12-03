// Bốn lỗi hiểu điều kiện giá đã tái hiện trên bản 1291247 (hóa đơn điện mẫu 420.000đ, AI giả lập đọc đúng ý người dùng; cả bốn từng PAID):
//   "tổng đúng 500 000 đồng"          bỏ mất điều kiện (số nhóm nghìn bằng dấu cách không được nhận là tiền)
//   "tổng phải bằng: 500000 đồng"     đổi thành ≤ 500.000đ (dấu hai chấm làm mất từ so sánh)
//   "tổng từ 425000 đến dưới 500000"  mất cận dưới (khoảng có từ so sánh ở đầu trên không được ghép)
//   "tổng không được thấp hơn 500000" đảo thành < 500.000đ (phủ định đứng trước "thấp hơn" bị bỏ qua)
// Qua route thật trên database test, từ tách câu tới lúc trả tiền, cho cả bốn nhóm dịch vụ. AI và MoMo giả lập (không gọi dịch vụ thật).
// Bị bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import type { ParsedRaw } from "@/core/normalize";

const OUT: Record<string, ParsedRaw> = {};
vi.mock("@/core/parseRequest", () => ({
  parseRequest: async (_s: string, text: string) => {
    if (!OUT[text]) throw new Error(`câu lạ: ${text}`);
    return { ok: true, raw: OUT[text], source: "cache" };
  },
}));

type AiPrice = NonNullable<ParsedRaw["price_conditions"]>[number];
const p = (scope: AiPrice["scope"], op: AiPrice["op"], amount_vnd: number): AiPrice => ({ scope, op, amount_vnd, evidence: "" });
const pr = (scope: AiPrice["scope"], min: number, minIn: boolean, max: number, maxIn: boolean): AiPrice =>
  ({ scope, op: "range", min_vnd: min, min_inclusive: minIn, max_vnd: max, max_inclusive: maxIn, evidence: "" });
const ELEC = (price?: AiPrice[]): ParsedRaw => ({ service: "electricity", place_alias: "nhà mẹ", missing: [], ...(price ? { price_conditions: price } : {}) });
const BILL = "HDD-2610-004417"; // hóa đơn điện nhà mẹ, 420.000đ trong dữ liệu mẫu

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("bốn lỗi điều kiện giá: từ câu tới lúc trả tiền (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { mandates, orders, transactions, bills, wallets } = await import("@/db/schema");
  const { createSession } = await import("@/db/seed");
  const { pay } = await import("@/core/wallet");
  const { startMomo } = await import("@/core/momo-pay");
  const { utilityApi } = await import("@/services/utility/api");
  const { busApi } = await import("@/services/bus/api");
  const parse = (await import("@/app/api/mandate/parse/route")).POST;
  const confirm = (await import("@/app/api/mandate/confirm/route")).POST;
  const view = (await import("@/app/api/mandate/view/route")).POST;
  const search = (await import("@/app/api/search/route")).POST;
  const order = (await import("@/app/api/order/route")).POST;
  const db = getDb();

  const momoFetch = vi.fn(async () => new Response(JSON.stringify({ resultCode: 0, payUrl: "https://example.invalid/pay" })));
  vi.stubGlobal("fetch", momoFetch);
  afterEach(() => momoFetch.mockClear());
  afterAll(async () => { vi.unstubAllGlobals(); await db.$client.end(); });

  const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
    const res = await fn(new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, json: await res.json() };
  };
  const txCount = async (sessionId: string) => (await db.select().from(transactions).where(eq(transactions.sessionId, sessionId))).length;
  const balance = async (sessionId: string) => {
    const [w] = await db.select().from(wallets).where(eq(wallets.sessionId, sessionId));
    if (typeof w?.balanceVnd !== "number") throw new Error("không đọc được số dư");
    return w.balanceVnd;
  };
  const rules = (r: Awaited<ReturnType<typeof pay>>) => r.status === "BLOCKED" ? [...r.result.violations, ...r.live.violations].map((v) => v.rule)
    : r.status === "ORDER_CHANGED" ? r.check.violations.map((v) => v.rule) : [];
  const setBill = (sessionId: string, amountVnd: number) =>
    db.update(bills).set({ amountVnd }).where(and(eq(bills.sessionId, sessionId), eq(bills.billCode, BILL)));

  async function draftOf(sessionId: string, text: string, raw: ParsedRaw) {
    OUT[text] = raw;
    const r = await call(parse, { sessionId, text });
    expect(r.status).toBe(200);
    return r.json;
  }
  async function confirmed(sessionId: string, draft: { mandateId: string; conditions: Record<string, unknown> }, fill: Record<string, unknown> = {}) {
    const c = await call(confirm, { sessionId, mandateId: draft.mandateId, conditions: { ...draft.conditions, ...fill } });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const [m] = await db.select().from(mandates).where(eq(mandates.id, draft.mandateId));
    return m;
  }
  async function firstOrder(sessionId: string, mandateId: string) {
    const s = await call(search, { sessionId, mandateId });
    expect(s.json.options?.length, JSON.stringify(s.json).slice(0, 400)).toBeGreaterThan(0);
    const o = await call(order, { sessionId, mandateId, optionId: s.json.options[0].id });
    expect(o.status, JSON.stringify(o.json)).toBe(200);
    return { search: s.json, order: o.json as typeof orders.$inferSelect };
  }
  /** Nhà cung cấp sửa đơn đã hợp lệ (như trang Công cụ): đổi giá từng dòng vé/gói, tính lại tổng, tăng phiên bản. Ví không được báo. */
  async function supplierReprice(orderId: string, price: (amount: number, kind: string, i: number) => number) {
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    let i = 0;
    const lines = o.lines.map((l) => ({ ...l, amountVnd: price(l.amountVnd, l.kind, l.kind === "fee" ? -1 : i++) }));
    const [after] = await db.update(orders).set({ lines, totalVnd: lines.reduce((a, l) => a + l.amountVnd, 0), version: o.version + 1 })
      .where(eq(orders.id, orderId)).returning();
    return after;
  }
  /** Nhà cung cấp gửi thẳng đơn hóa đơn (không qua bước tìm của ví). */
  async function supplierBillOrder(sessionId: string, mandateId: string) {
    const [m] = await db.select().from(mandates).where(eq(mandates.id, mandateId));
    const unchecked = { ...m, conditions: { ...m.conditions, budget: undefined } } as typeof m;
    const found = await db.transaction((tx) => utilityApi.search(tx, unchecked));
    if (found.status !== "found") throw new Error(`không tìm thấy hóa đơn: ${found.status}`);
    const built = await db.transaction((tx) => utilityApi.buildOrder(tx, unchecked, found.options[0].id));
    if ("error" in built) throw new Error(built.error);
    const [o] = await db.insert(orders).values({ ...built, sessionId, mandateId }).returning();
    return o;
  }
  /** Bấm trả bằng ví thử nghiệm và bằng MoMo trên cùng đơn; trả kết quả ví. Đơn bị chặn: không trừ tiền, không giao dịch, không gọi MoMo. */
  async function payBoth(sessionId: string, o: { id: string; version: number }) {
    const before = await balance(sessionId), txBefore = await txCount(sessionId);
    const r = await pay(sessionId, o.id, o.version);
    if (r.status === "BLOCKED") {
      const calls = momoFetch.mock.calls.length;
      const mo = await startMomo(sessionId, o.id, o.version, "http://localhost");
      expect(mo.status).toBe("BLOCKED");
      expect(momoFetch.mock.calls.length).toBe(calls); // không gọi tạo giao dịch MoMo
      expect(await balance(sessionId)).toBe(before);
      expect(await txCount(sessionId)).toBe(txBefore);
    }
    return r;
  }

  // ---------------------------------------------------------------- Điện: bốn ca gốc
  const ORIGINAL: { text: string; want: unknown; ai: [string, AiPrice[] | undefined][] }[] = [
    { text: "Đóng điện nhà mẹ, tổng đúng 500 000 đồng", want: { op: "eq", amountVnd: 500_000 },
      ai: [["đúng", [p("total", "eq", 500_000)]], ["bỏ sót", undefined], ["đọc trái", [p("total", "lte", 500_000)]]] },
    { text: "Đóng điện nhà mẹ, tổng phải bằng: 500000 đồng", want: { op: "eq", amountVnd: 500_000 },
      ai: [["đúng", [p("total", "eq", 500_000)]], ["bỏ sót", undefined], ["đọc trái", [p("total", "lte", 500_000)]]] },
    { text: "Đóng điện nhà mẹ, tổng từ 425000 đến dưới 500000", want: { op: "range", min: { amountVnd: 425_000, inclusive: true }, max: { amountVnd: 500_000, inclusive: false } },
      ai: [["đúng", [pr("total", 425_000, true, 500_000, false)]], ["bỏ sót", undefined], ["đọc trái", [p("total", "lt", 500_000)]]] },
    { text: "Đóng điện nhà mẹ, tổng không được thấp hơn 500000", want: { op: "gte", amountVnd: 500_000 },
      ai: [["đúng", [p("total", "gte", 500_000)]], ["bỏ sót", undefined], ["đọc trái", [p("total", "lt", 500_000)]]] },
  ];

  describe("điện, hóa đơn 420.000đ: bốn ca gốc giờ bị CHẶN, kể cả khi AI bỏ sót hoặc đọc trái câu", () => {
    for (const c of ORIGINAL) {
      it(`“${c.text}”`, async () => {
        for (const [label, ai] of c.ai) {
          const sessionId = await createSession();
          const draft = await draftOf(sessionId, c.text, ELEC(ai));
          expect(draft.conditions.budget, `${label}: ${JSON.stringify(draft.conditions.budget)}`).toEqual(c.want);
          expect(draft.missing).not.toContain("budget");
          const m = await confirmed(sessionId, draft);
          expect(m.conditions.budget).toEqual(c.want);
          // Tìm: hóa đơn thật 420.000đ, nêu không đạt; giao diện không cho tạo đơn
          const s = await call(search, { sessionId, mandateId: m.id });
          expect(s.json.status, label).toBe("stop");
          expect(s.json.message).toMatch(/420\.000đ không đạt điều kiện tổng tiền/);
          // Gọi thẳng route tạo đơn với lựa chọn đó rồi bấm trả (ví thử nghiệm và MoMo): CHẶN trước khi trừ tiền / tạo giao dịch MoMo
          const o = await call(order, { sessionId, mandateId: m.id, optionId: s.json.options[0].id });
          expect(o.status).toBe(200);
          const r = await payBoth(sessionId, o.json);
          expect(r.status, label).toBe("BLOCKED");
          expect(rules(r)).toContain("C2");
          // Nhà cung cấp gửi thẳng đơn 420.000đ (không qua bước tìm): vẫn CHẶN
          const direct = await supplierBillOrder(sessionId, m.id);
          expect(direct.totalVnd).toBe(420_000);
          expect((await payBoth(sessionId, direct)).status).toBe("BLOCKED");
        }
      });
    }
  });

  describe("chiều ngược lại: số tiền đạt điều kiện vẫn trả được (không sửa bằng cách chặn hết)", () => {
    const pays = async (text: string, ai: AiPrice[], amount: number) => {
      const sessionId = await createSession();
      await setBill(sessionId, amount);
      const m = await confirmed(sessionId, await draftOf(sessionId, text, ELEC(ai)));
      const s = await call(search, { sessionId, mandateId: m.id });
      const o = await call(order, { sessionId, mandateId: m.id, optionId: s.json.options[0].id });
      expect(o.json.totalVnd).toBe(amount);
      return (await payBoth(sessionId, o.json)).status;
    };
    it("[425.000đ, 500.000đ): 424.999 chặn, 425.000 trả, 499.999 trả, 500.000 chặn", async () => {
      const text = "Đóng điện nhà mẹ, tổng từ 425000 đến dưới 500000";
      const ai = [pr("total", 425_000, true, 500_000, false)];
      const got = [];
      for (const n of [424_999, 425_000, 499_999, 500_000]) got.push(await pays(text, ai, n));
      expect(got).toEqual(["BLOCKED", "PAID", "PAID", "BLOCKED"]);
    });
    it("“không được thấp hơn 500000”: 499.999 chặn, 500.000 trả", async () => {
      const text = "Đóng điện nhà mẹ, tổng không được thấp hơn 500000";
      expect([await pays(text, [p("total", "gte", 500_000)], 499_999), await pays(text, [p("total", "gte", 500_000)], 500_000)])
        .toEqual(["BLOCKED", "PAID"]);
    });
    it("“tổng đúng 500 000 đồng”: 500.000đ trả bằng ví; MoMo tạo được yêu cầu thanh toán", async () => {
      const text = "Đóng điện nhà mẹ, tổng đúng 500 000 đồng";
      expect(await pays(text, [p("total", "eq", 500_000)], 500_000)).toBe("PAID");
      const sessionId = await createSession();
      await setBill(sessionId, 500_000);
      const m = await confirmed(sessionId, await draftOf(sessionId, text, ELEC([p("total", "eq", 500_000)])));
      const { order: o } = await firstOrder(sessionId, m.id);
      expect(await startMomo(sessionId, o.id, o.version, "http://localhost")).toMatchObject({ status: "REDIRECT" });
      expect(momoFetch).toHaveBeenCalledTimes(1);
    });
  });

  // ---------------------------------------------------------------- Ví chỉ đọc được một vế
  describe("ví chỉ đọc được một vế: không ghi đè, dừng ở thẻ, đi tiếp sau khi người dùng xác nhận đúng trường giá", () => {
    const text = "Đóng điện nhà mẹ, tổng từ 425000, nhưng dưới 500000";
    const range = { op: "range", min: { amountVnd: 425_000, inclusive: true }, max: { amountVnd: 500_000, inclusive: false } };

    it("AI đọc khoảng [425.000đ, 500.000đ): giữ cách hiểu làm đề xuất, không thành mức trần; xác nhận bị chặn ở máy chủ", async () => {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, ELEC([pr("total", 425_000, true, 500_000, false)]));
      expect(draft.conditions.budget).toEqual({ op: "range", min: { inclusive: true }, max: { inclusive: false } }); // không phải { op: "lt", 500000 }
      expect(draft.missing).toContain("budget");
      expect(draft.clarify.budget.question).toContain("“tổng từ 425000, nhưng dưới 500000”");
      expect(draft.clarify.budget.suggest).toEqual({ label: "Dùng 425.000đ ≤ tổng hóa đơn < 500.000đ", value: range });
      // Nút xác nhận chung: gửi nguyên bản nháp, hoặc bỏ hẳn hạn mức (hạn mức điện/nước vốn tùy chọn), hoặc gọi thẳng API: đều 400
      for (const conditions of [draft.conditions, { ...draft.conditions, budget: undefined }]) {
        const r = await call(confirm, { sessionId, mandateId: draft.mandateId, conditions });
        expect(r.status).toBe(400);
        expect(r.json.issues).toContain("conditions.budget");
      }
      // Tải lại trang: máy chủ trả lại đúng câu hỏi và đề xuất, điều kiện vẫn chưa đủ
      const v = await call(view, { sessionId, mandateId: draft.mandateId });
      expect(v.json.clarify.budget.suggest.value).toEqual(range);
      expect(v.json.conditions.priceReview).toBeUndefined();
      expect(v.json.missing).toContain("budget");
      // Chưa xác nhận thì không tìm / tạo đơn được, không có giao dịch
      const s = await call(search, { sessionId, mandateId: draft.mandateId });
      expect(s.status).toBeGreaterThanOrEqual(400);
      expect(await txCount(sessionId)).toBe(0);
      expect(momoFetch).not.toHaveBeenCalled();
      // Người dùng bấm dùng cách hiểu đề xuất: lưu đúng khoảng; hóa đơn 420.000đ bị CHẶN
      const m = await confirmed(sessionId, draft, { budget: v.json.clarify.budget.suggest.value });
      expect(m.conditions.budget).toEqual(range);
      expect((m.conditions as Record<string, unknown>).priceReview).toBeUndefined();
      const st = await call(search, { sessionId, mandateId: m.id });
      expect(st.json.status).toBe("stop");
      const o = await call(order, { sessionId, mandateId: m.id, optionId: st.json.options[0].id });
      expect((await payBoth(sessionId, o.json)).status).toBe("BLOCKED");
    });

    it("người dùng sửa ngay tại ô thay vì dùng đề xuất: giá người dùng chốt là giá được lưu; hóa đơn đạt thì trả được", async () => {
      const sessionId = await createSession();
      await setBill(sessionId, 450_000);
      const draft = await draftOf(sessionId, text, ELEC([pr("total", 425_000, true, 500_000, false)]));
      const mine = { op: "range", min: { amountVnd: 430_000, inclusive: false }, max: { amountVnd: 480_000, inclusive: true } };
      const m = await confirmed(sessionId, draft, { budget: mine });
      expect(m.conditions.budget).toEqual(mine);
      const { order: o } = await firstOrder(sessionId, m.id);
      expect((await payBoth(sessionId, o)).status).toBe("PAID");
    });

    it("AI bỏ sót: không có đề xuất đáng tin, yêu cầu nhập đủ; AI đọc trái (≥ 500.000đ) cũng không được đề xuất", async () => {
      for (const ai of [undefined, [p("total", "gte", 500_000)]]) {
        const sessionId = await createSession();
        const draft = await draftOf(sessionId, text, ELEC(ai));
        expect(draft.conditions.budget).toEqual({ op: "lt" });
        expect(draft.clarify.budget.suggest).toBeUndefined();
        expect(draft.clarify.budget.question).toMatch(/Nhập đủ điều kiện/);
        expect((await call(confirm, { sessionId, mandateId: draft.mandateId, conditions: draft.conditions })).status).toBe(400);
      }
    });

    it("phân tích lại bằng câu mới: bản nháp cũ bị thay, xác nhận bản cũ bị từ chối; bản mới đọc trọn thì không phải hỏi", async () => {
      const sessionId = await createSession();
      const old = await draftOf(sessionId, text, ELEC([pr("total", 425_000, true, 500_000, false)]));
      const fixed = "Đóng điện nhà mẹ, tổng từ 425000 đến dưới 500000";
      OUT[fixed] = ELEC([pr("total", 425_000, true, 500_000, false)]);
      const r = await call(parse, { sessionId, text: fixed, replaces: old.mandateId });
      expect(r.json.conditions.budget).toEqual(range);
      expect(r.json.missing).not.toContain("budget");
      const stale = await call(confirm, { sessionId, mandateId: old.mandateId, conditions: { ...old.conditions, budget: range } });
      expect(stale.status).toBe(409);
    });
  });

  // ---------------------------------------------------------------- Mỗi nhóm dịch vụ một ca tới bước trả tiền
  it("vé xe: “mỗi vé từ 400 000 đến dưới 460 000 đồng, tổng không được vượt quá 900000” giữ cả hai; trả được; nhà cung cấp đổi giá một vé đúng 460.000đ thì CHẶN (C6, tổng vẫn đạt); đổi cặp giường mà vẫn đạt thì phải duyệt lại phiên bản mới", async () => {
    const text = "Tìm 2 vé TP.HCM đi Đà Lạt thứ Bảy, mỗi vé từ 400 000 đến dưới 460 000 đồng, tổng không được vượt quá 900000";
    const raw: ParsedRaw = { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 2, missing: [],
      price_conditions: [p("unit", "lt", 460_000), p("total", "gt", 900_000)] }; // AI mất cận dưới và đảo "không được vượt quá"
    const unit = { op: "range", min: { amountVnd: 400_000, inclusive: true }, max: { amountVnd: 460_000, inclusive: false } };
    for (const tamper of ["none", "bad", "still_ok"] as const) {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, raw);
      expect(draft.conditions.unitPrice).toEqual(unit);
      expect(draft.conditions.budget).toEqual({ op: "lte", amountVnd: 900_000 });
      const m = await confirmed(sessionId, draft);
      const { search: s, order: o } = await firstOrder(sessionId, m.id);
      for (const x of s.options) for (const t of x.data.ticketPrices ?? []) expect(t).toBeGreaterThanOrEqual(400_000);
      if (tamper === "none") { expect((await payBoth(sessionId, o)).status).toBe("PAID"); continue; }
      if (tamper === "bad") {
        const after = await supplierReprice(o.id, (a, kind, i) => kind === "ticket" ? (i === 0 ? 460_000 : 400_000) : a);
        expect(after.totalVnd).toBeLessThanOrEqual(900_000);
        const r = await payBoth(sessionId, after);
        expect(r.status).toBe("BLOCKED");
        expect(rules(r)).toContain("C6");
        expect(rules(r)).not.toContain("C2");
        continue;
      }
      // Đổi mà vẫn đạt (kịch bản "đổi sang cặp giường khác" của bảng nhà cung cấp; giá vẫn trong điều kiện): bấm trả theo phiên bản đã xem
      // -> không trừ tiền, báo đơn đã đổi (kết quả kiểm tra phiên bản mới: KHỚP); người dùng duyệt phiên bản mới thì trả được.
      const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
      const change = await db.transaction((tx) => busApi.applyPreset!(tx, row, "other_pair"));
      if ("error" in change) throw new Error(change.error);
      const [after] = await db.update(orders).set({ ...change, version: row.version + 1 }).where(eq(orders.id, o.id)).returning();
      expect(after.totalVnd).toBeLessThanOrEqual(900_000);
      const before = await balance(sessionId);
      const r1 = await pay(sessionId, o.id, o.version);
      expect(r1).toMatchObject({ status: "ORDER_CHANGED", currentVersion: after.version, check: { verdict: "MATCH" } });
      expect(await balance(sessionId)).toBe(before);
      const r2 = await pay(sessionId, o.id, after.version);
      expect(r2.status).toBe("PAID");
      expect(await balance(sessionId)).toBe(before - after.totalVnd);
    }
  });

  it("vé phim: “mỗi vé không được thấp hơn 110 000 đồng” (AI đọc thành <): chỉ suất ≥ 110k, trả được; nhà cung cấp hạ còn 109.999đ thì CHẶN", async () => {
    const text = "Mua 2 vé Mưa Hè tối thứ Bảy rạp Ánh Sao, mỗi vé không được thấp hơn 110 000 đồng";
    const raw: ParsedRaw = { service: "movie", movie_text: "Mưa Hè", cinema_text: "rạp Ánh Sao", date_text: "thứ Bảy", time_text: "tối", quantity: 2,
      missing: [], price_conditions: [p("unit", "lt", 110_000)] };
    for (const tamper of [false, true]) {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, raw);
      expect(draft.conditions.unitPrice).toEqual({ op: "gte", amountVnd: 110_000 });
      const m = await confirmed(sessionId, draft, { language: draft.conditions.language ?? "any" });
      const { search: s, order: o } = await firstOrder(sessionId, m.id);
      for (const x of s.options) expect(x.data.priceVnd).toBeGreaterThanOrEqual(110_000);
      if (!tamper) { expect((await payBoth(sessionId, o)).status).toBe("PAID"); continue; }
      const after = await supplierReprice(o.id, (a, kind) => kind === "ticket" ? 109_999 : a);
      const r = await payBoth(sessionId, after);
      expect(rules(r)).toContain("C6");
    }
  });

  it("nước (không dấu): “tong tu 100 000 den duoi 150 000 dong” trả đúng hóa đơn 132.000đ; nhà cung cấp thu thêm thành 162.000đ thì CHẶN", async () => {
    const text = "dong tien nuoc can ho cua toi ky thang 10/2026, tong tu 100 000 den duoi 150 000 dong";
    const raw: ParsedRaw = { service: "water", place_alias: "căn hộ của tôi", period_text: "kỳ tháng 10/2026", missing: [],
      price_conditions: [p("total", "lt", 150_000)] }; // AI mất cận dưới: ví đọc trọn câu nên sửa theo câu
    for (const tamper of [false, true]) {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, raw);
      expect(draft.conditions.budget).toEqual({ op: "range", min: { amountVnd: 100_000, inclusive: true }, max: { amountVnd: 150_000, inclusive: false } });
      const m = await confirmed(sessionId, draft);
      const { order: o } = await firstOrder(sessionId, m.id);
      expect(o.totalVnd).toBe(132_000);
      if (!tamper) { expect((await payBoth(sessionId, o)).status).toBe("PAID"); continue; }
      const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
      const change = await db.transaction((tx) => utilityApi.applyPreset!(tx, row, "overcharge"));
      if ("error" in change) throw new Error(change.error);
      const [after] = await db.update(orders).set({ ...change, version: row.version + 1 }).where(eq(orders.id, o.id)).returning();
      const r = await payBoth(sessionId, after);
      expect(r.status).toBe("BLOCKED");
      expect(rules(r)).toContain("C2");
    }
  });

  it("gói data: “giá gói phải bằng: 30 000 đồng” cạnh số điện thoại; trả được gói 30.000đ; nhà cung cấp đổi thành 30.001đ thì CHẶN", async () => {
    const text = "Mua gói 7 ngày 1GB mỗi ngày cho số 0900000101, giá gói phải bằng: 30 000 đồng";
    const raw: ParsedRaw = { service: "mobile_data", contact_alias: "0900000101", data_text: "gói 7 ngày 1GB mỗi ngày", renew_text: null, missing: [],
      price_conditions: [p("total", "lte", 30_000)] }; // AI đọc "bằng" thành "≤"
    for (const tamper of [false, true]) {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, raw);
      expect(draft.conditions.budget).toEqual({ op: "eq", amountVnd: 30_000 });
      const fill = { ...(draft.conditions.subscriberId ? {} : { subscriberId: "sub_me_mbf", contactId: "contact_me" }),
        ...(draft.conditions.gb ? {} : { gb: 1 }), ...(draft.conditions.allocation ? {} : { allocation: "daily" }) };
      const m = await confirmed(sessionId, draft, fill);
      expect(m.conditions.service === "mobile_data" && m.conditions.subscriberId).toBe("sub_me_mbf");
      const { order: o } = await firstOrder(sessionId, m.id);
      expect(o.totalVnd).toBe(30_000);
      if (!tamper) { expect((await payBoth(sessionId, o)).status).toBe("PAID"); continue; }
      const after = await supplierReprice(o.id, () => 30_001);
      const r = await payBoth(sessionId, after);
      expect(rules(r)).toContain("C2");
    }
  });

  it("hóa đơn thật sự không có điều kiện giá: không có hạn mức, không hỏi, trả đúng 420.000đ", async () => {
    const sessionId = await createSession();
    const draft = await draftOf(sessionId, "Đóng tiền điện nhà mẹ kỳ này", ELEC());
    expect(draft.conditions.budget).toBeUndefined();
    expect(draft.missing).not.toContain("budget");
    expect(draft.clarify?.budget).toBeUndefined();
    const m = await confirmed(sessionId, draft);
    const { order: o } = await firstOrder(sessionId, m.id);
    expect((await payBoth(sessionId, o)).status).toBe("PAID");
  });
});
