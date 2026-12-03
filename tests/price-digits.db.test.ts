// Số tiền viết liền ("500000") và ký hiệu so sánh ("=", "<=", "≥") từ câu tới lúc trả tiền, qua route thật trên database test,
// cho cả bốn nhóm dịch vụ. AI giả lập (không gọi Gemini/Groq); MoMo giả lập (fetch bị chặn, không gọi cổng thật).
// Lỗi gốc: hóa đơn điện 420.000đ với câu "tổng đúng 500000" / "tổng = 500k" từng trả được (PAID) vì ví bỏ mất điều kiện
// (số không đơn vị không được nhận là tiền, điều kiện của AI bị coi là "AI tự thêm") hoặc đổi "=" thành "≤" (ký hiệu không được đọc).
// Bị bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import type { ParsedRaw } from "@/core/normalize";

/** Đầu ra AI giả lập theo câu; mỗi ca tự đặt (AI đọc đúng, bỏ sót, hoặc đọc sai toán tử). */
const OUT: Record<string, ParsedRaw> = {};
vi.mock("@/core/parseRequest", () => ({
  parseRequest: async (_s: string, text: string) => {
    if (!OUT[text]) throw new Error(`câu lạ: ${text}`);
    return { ok: true, raw: OUT[text], source: "cache" };
  },
}));

type AiPrice = NonNullable<ParsedRaw["price_conditions"]>[number];
const p = (scope: AiPrice["scope"], op: AiPrice["op"], amount_vnd: number, evidence = ""): AiPrice => ({ scope, op, amount_vnd, evidence });
const ELEC = (price?: AiPrice[]): ParsedRaw => ({ service: "electricity", place_alias: "nhà mẹ", missing: [], ...(price ? { price_conditions: price } : {}) });
const LEAD_BUS = "Tìm 2 vé TP.HCM đi Đà Lạt thứ Bảy";
const BUS = (price: AiPrice[]): ParsedRaw => ({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 2,
  missing: [], price_conditions: price });

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("số tiền viết liền và ký hiệu so sánh: từ câu tới lúc trả tiền (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { mandates, orders, transactions, bills } = await import("@/db/schema");
  const { createSession } = await import("@/db/seed");
  const { pay } = await import("@/core/wallet");
  const { startMomo } = await import("@/core/momo-pay");
  const { utilityApi } = await import("@/services/utility/api");
  const { busApi, orderFor } = await import("@/services/bus/api");
  const { tripById } = await import("@/services/bus/data");
  const parse = (await import("@/app/api/mandate/parse/route")).POST;
  const confirm = (await import("@/app/api/mandate/confirm/route")).POST;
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
  const rules = (r: Awaited<ReturnType<typeof pay>>) => r.status === "BLOCKED" ? [...r.result.violations, ...r.live.violations].map((v) => v.rule)
    : r.status === "ORDER_CHANGED" ? r.check.violations.map((v) => v.rule) : [];

  /** Câu -> bản nháp. */
  async function draftOf(sessionId: string, text: string, raw: ParsedRaw) {
    OUT[text] = raw;
    const r = await call(parse, { sessionId, text });
    expect(r.status).toBe(200);
    return r.json;
  }
  /** Xác nhận đúng như thẻ gửi lên (fill: các ô người dùng tự điền trên thẻ, không đụng điều kiện giá), đọc lại từ database. */
  async function confirmed(sessionId: string, draft: { mandateId: string; conditions: Record<string, unknown> }, fill: Record<string, unknown> = {}) {
    const c = await call(confirm, { sessionId, mandateId: draft.mandateId, conditions: { ...draft.conditions, ...fill } });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const [m] = await db.select().from(mandates).where(eq(mandates.id, draft.mandateId));
    return m;
  }
  /** Tìm -> chọn lựa chọn đầu -> tạo đơn qua route. */
  async function firstOrder(sessionId: string, mandateId: string) {
    const s = await call(search, { sessionId, mandateId });
    expect(s.json.options?.length, JSON.stringify(s.json).slice(0, 400)).toBeGreaterThan(0);
    const o = await call(order, { sessionId, mandateId, optionId: s.json.options[0].id });
    expect(o.status, JSON.stringify(o.json)).toBe(200);
    return { search: s.json, order: o.json as typeof orders.$inferSelect };
  }
  /** Nhà cung cấp sửa đơn sau khi đơn đã hợp lệ (như trang Công cụ): đổi giá từng dòng, tính lại tổng, tăng phiên bản. */
  async function supplierReprice(orderId: string, price: (amount: number, kind: string) => number) {
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    const lines = o.lines.map((l) => ({ ...l, amountVnd: price(l.amountVnd, l.kind) }));
    const [after] = await db.update(orders).set({ lines, totalVnd: lines.reduce((a, l) => a + l.amountVnd, 0), version: o.version + 1 })
      .where(eq(orders.id, orderId)).returning();
    return after;
  }
  /** Nhà cung cấp gửi thẳng đơn hóa đơn (không qua bước tìm của ví, không xét điều kiện giá). */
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
  /** Sổ công nợ của phiên: đặt số tiền thật của một hóa đơn (dữ liệu thử của riêng phiên này). */
  const setBill = (sessionId: string, billCode: string, amountVnd: number) =>
    db.update(bills).set({ amountVnd }).where(and(eq(bills.sessionId, sessionId), eq(bills.billCode, billCode)));

  describe("điện: hai lỗi gốc (hóa đơn 420.000đ, điều kiện tổng = 500.000đ)", () => {
    for (const text of ["Đóng điện nhà mẹ, tổng đúng 500000", "Đóng điện nhà mẹ, tổng = 500k"]) {
      it(`“${text}”: lưu = 500.000đ; tìm thì dừng và nêu không đạt; đơn tạo thẳng qua route, đơn nhà cung cấp gửi thẳng và MoMo đều bị CHẶN, không ghi nợ`, async () => {
        const sessionId = await createSession();
        const draft = await draftOf(sessionId, text, ELEC([p("total", "eq", 500_000, text.split(", ")[1])]));
        expect(draft.conditions.budget).toEqual({ op: "eq", amountVnd: 500_000 });
        const m = await confirmed(sessionId, draft);
        expect(m.conditions.budget).toEqual({ op: "eq", amountVnd: 500_000 });
        // Tìm: dừng, hiện hóa đơn 420.000đ (số thật, không đổi cho khớp) và nói rõ không đạt điều kiện; giao diện không cho tạo đơn
        const s = await call(search, { sessionId, mandateId: m.id });
        expect(s.json.status).toBe("stop");
        expect(s.json.message).toMatch(/420\.000đ không đạt điều kiện tổng tiền = 500\.000đ/);
        expect(s.json.options.map((x: { data: { totalVnd: number; withinBudget: boolean } }) => [x.data.totalVnd, x.data.withinBudget])).toEqual([[420_000, false]]);
        // Gọi thẳng route tạo đơn với lựa chọn đó (bỏ qua giao diện) rồi bấm trả: server kiểm lại đơn mới nhất và CHẶN
        const fromSearch = await call(order, { sessionId, mandateId: m.id, optionId: s.json.options[0].id });
        expect(fromSearch.status).toBe(200);
        const r1 = await pay(sessionId, fromSearch.json.id, fromSearch.json.version);
        expect(r1.status).toBe("BLOCKED");
        expect(rules(r1)).toContain("C2");
        // MoMo sandbox: CHẶN trước khi tạo yêu cầu thanh toán
        const mo = await startMomo(sessionId, fromSearch.json.id, fromSearch.json.version, "http://localhost");
        expect(mo.status).toBe("BLOCKED");
        expect(momoFetch).not.toHaveBeenCalled();
        // Nhà cung cấp gửi thẳng đơn 420.000đ (không qua bước tìm): vẫn CHẶN
        const o = await supplierBillOrder(sessionId, m.id);
        expect(o.totalVnd).toBe(420_000);
        const r2 = await pay(sessionId, o.id, o.version);
        expect(r2.status).toBe("BLOCKED");
        expect(rules(r2)).toContain("C2");
        expect(await txCount(sessionId)).toBe(0);
      });
    }

    it("hóa đơn đúng 500.000đ: “tổng đúng 500000” trả được bằng ví; MoMo tạo được yêu cầu thanh toán", async () => {
      for (const via of ["wallet", "momo"] as const) {
        const sessionId = await createSession();
        await setBill(sessionId, "HDD-2610-004417", 500_000);
        const text = "Đóng điện nhà mẹ, tổng đúng 500000";
        const m = await confirmed(sessionId, await draftOf(sessionId, text, ELEC([p("total", "eq", 500_000)])));
        const { search: s, order: o } = await firstOrder(sessionId, m.id);
        expect(s.options[0].data.withinBudget).toBe(true);
        expect(o.totalVnd).toBe(500_000);
        if (via === "wallet") {
          expect((await pay(sessionId, o.id, o.version)).status).toBe("PAID");
          expect(await txCount(sessionId)).toBe(1);
        } else {
          expect(await startMomo(sessionId, o.id, o.version, "http://localhost")).toMatchObject({ status: "REDIRECT" });
          expect(momoFetch).toHaveBeenCalledTimes(1);
        }
      }
    });

    it("AI bỏ sót điều kiện giá hoặc đọc “=” thành “≤”: giấy ủy quyền vẫn theo câu gốc (= 500.000đ), hóa đơn 420.000đ bị CHẶN", async () => {
      for (const [text, raw] of [
        ["Đóng điện nhà mẹ, tổng đúng 500000", ELEC()],
        ["Đóng điện nhà mẹ, tổng = 500k", ELEC([p("total", "lte", 500_000)])],
        ["dong dien nha me, tong=500000", ELEC([p("total", "lte", 500_000)])],
      ] as const) {
        const sessionId = await createSession();
        const draft = await draftOf(sessionId, text, raw);
        expect(draft.conditions.budget, text).toEqual({ op: "eq", amountVnd: 500_000 });
        const m = await confirmed(sessionId, draft);
        const { order: o } = await firstOrder(sessionId, m.id);
        const r = await pay(sessionId, o.id, o.version);
        expect(r.status, text).toBe("BLOCKED");
        expect(await txCount(sessionId)).toBe(0);
      }
    });

    it("chưa đọc chắc (“tổng đúng 500”, thiếu đơn vị): giữ “=”, để trống số tiền, chưa xác nhận được; chọn gợi ý thì xác nhận được", async () => {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, "Đóng điện nhà mẹ, tổng đúng 500", ELEC([p("total", "eq", 500_000)]));
      expect(draft.conditions.budget).toEqual({ op: "eq" });
      expect(draft.missing).toContain("budget");
      expect(draft.clarify.budget.suggest.value).toEqual({ op: "eq", amountVnd: 500_000 });
      const blocked = await call(confirm, { sessionId, mandateId: draft.mandateId, conditions: draft.conditions });
      expect(blocked.status).toBe(400);
      const m = await confirmed(sessionId, draft, { budget: draft.clarify.budget.suggest.value });
      expect(m.conditions.budget).toEqual({ op: "eq", amountVnd: 500_000 });
    });

    it("không đặt điều kiện giá (“Đóng điện nhà mẹ”): không có hạn mức, trả đúng số hóa đơn 420.000đ", async () => {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, "Đóng điện nhà mẹ", ELEC());
      expect(draft.conditions.budget).toBeUndefined();
      expect(draft.missing).not.toContain("budget");
      const m = await confirmed(sessionId, draft);
      const { order: o } = await firstOrder(sessionId, m.id);
      expect((await pay(sessionId, o.id, o.version)).status).toBe("PAID");
    });
  });

  it("nước (không dấu, ký hiệu viết sát): “tong =132000” trả được đúng hóa đơn 132.000đ; nhà cung cấp thu thêm sau khi đơn hợp lệ thì CHẶN", async () => {
    const text = "dong tien nuoc can ho cua toi ky thang 10/2026, tong =132000";
    const raw: ParsedRaw = { service: "water", place_alias: "căn hộ của tôi", period_text: "kỳ tháng 10/2026", missing: [],
      price_conditions: [p("total", "eq", 132_000)] };
    for (const tamper of [false, true]) {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, raw);
      expect(draft.conditions.budget).toEqual({ op: "eq", amountVnd: 132_000 });
      const m = await confirmed(sessionId, draft);
      const { order: o } = await firstOrder(sessionId, m.id);
      expect(o.totalVnd).toBe(132_000);
      if (!tamper) { expect((await pay(sessionId, o.id, o.version)).status).toBe("PAID"); continue; }
      const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
      const change = await db.transaction((tx) => utilityApi.applyPreset!(tx, row, "overcharge")); // thu thêm 30.000đ
      if ("error" in change) throw new Error(change.error);
      await db.update(orders).set({ ...change, version: row.version + 1 }).where(eq(orders.id, o.id));
      const r = await pay(sessionId, o.id, row.version + 1);
      expect(r.status).toBe("BLOCKED");
      expect(rules(r)).toContain("C2");
      expect(await txCount(sessionId)).toBe(0);
    }
  });

  it("vé xe: “mỗi vé <=460000, tổng <=1000000” giữ cả hai; vé 480k + 450k (tổng đạt, một vé vượt) bị CHẶN; nhà cung cấp tăng giá sau khi đơn hợp lệ cũng bị CHẶN", async () => {
    const text = `${LEAD_BUS}, mỗi vé <=460000, tổng <=1000000`;
    const sessionId = await createSession();
    // AI đọc sai phạm vi (cả hai là tổng): câu gốc thắng
    const draft = await draftOf(sessionId, text, BUS([p("total", "lte", 460_000), p("total", "lte", 1_000_000)]));
    expect(draft.conditions.unitPrice).toEqual({ op: "lte", amountVnd: 460_000 });
    expect(draft.conditions.budget).toEqual({ op: "lte", amountVnd: 1_000_000 });
    const m = await confirmed(sessionId, draft);
    const date = m.conditions.service === "bus" ? m.conditions.date : "";
    // Nhà cung cấp gửi đơn 1 giường tầng dưới 480k + 1 tầng trên 450k: tổng 930k đạt, vé 480k vượt
    const mixed = orderFor(tripById("bxl_2015")!, date, ["A01", "B01"]);
    const [mo] = await db.insert(orders).values({ ...mixed, sessionId, mandateId: m.id }).returning();
    expect(mo.totalVnd).toBe(930_000);
    const r1 = await pay(sessionId, mo.id, mo.version);
    expect(rules(r1)).toContain("C6");
    expect(rules(r1)).not.toContain("C2");
    // Đơn hợp lệ từ bước tìm; nhà cung cấp tăng giá (kịch bản price_up, +30k mỗi vé) rồi đặt một vé đúng 460.001đ (cao hơn mốc 1đ): CHẶN
    const { order: o } = await firstOrder(sessionId, m.id);
    for (const l of o.lines) expect(l.amountVnd).toBeLessThanOrEqual(460_000);
    const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
    const change = await db.transaction((tx) => busApi.applyPreset!(tx, row, "price_up"));
    if ("error" in change) throw new Error(change.error);
    await db.update(orders).set({ ...change, version: row.version + 1 }).where(eq(orders.id, o.id));
    let first = true;
    const latest = await supplierReprice(o.id, (a, kind) => kind === "ticket" && first ? (first = false, 460_001) : a);
    const r2 = await pay(sessionId, o.id, latest.version);
    expect(r2.status).toBe("BLOCKED");
    expect(rules(r2)).toContain("C6");
    expect(await txCount(sessionId)).toBe(0);
  });

  it("vé phim: “mỗi vé =110000” chỉ ra suất 110k và trả được; nhà cung cấp đổi giá vé thành 110.001đ thì CHẶN", async () => {
    const text = "Mua 2 vé Mưa Hè tối thứ Bảy rạp Ánh Sao, mỗi vé =110000";
    const raw: ParsedRaw = { service: "movie", movie_text: "Mưa Hè", cinema_text: "rạp Ánh Sao", date_text: "thứ Bảy", time_text: "tối", quantity: 2,
      missing: [], price_conditions: [p("unit", "lte", 110_000)] }; // AI đọc "=" thành "≤"
    for (const tamper of [false, true]) {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, raw);
      expect(draft.conditions.unitPrice).toEqual({ op: "eq", amountVnd: 110_000 });
      const m = await confirmed(sessionId, draft, { language: draft.conditions.language ?? "any" });
      const { search: s, order: o } = await firstOrder(sessionId, m.id);
      for (const x of s.options) expect(x.data.priceVnd).toBe(110_000);
      if (!tamper) { expect((await pay(sessionId, o.id, o.version)).status).toBe("PAID"); continue; }
      const after = await supplierReprice(o.id, (a, kind) => kind === "ticket" ? a + 1 : a);
      const r = await pay(sessionId, o.id, after.version);
      expect(rules(r)).toContain("C6");
      expect(await txCount(sessionId)).toBe(0);
    }
  });

  it("gói data: “giá gói <=70000” cạnh số điện thoại: số thuê bao giữ nguyên, trả được; nhà cung cấp đổi giá gói thành 70.001đ thì CHẶN", async () => {
    const text = "Mua gói 7 ngày cho số 0900000101, giá gói <=70000";
    const raw: ParsedRaw = { service: "mobile_data", contact_alias: "0900000101", data_text: "gói 7 ngày", renew_text: null, missing: [],
      price_conditions: [p("total", "lte", 70_000)] };
    for (const tamper of [false, true]) {
      const sessionId = await createSession();
      const draft = await draftOf(sessionId, text, raw);
      expect(draft.conditions.budget).toEqual({ op: "lte", amountVnd: 70_000 });
      expect(JSON.stringify(draft.conditions)).not.toMatch(/900000101[^"]*amountVnd|amountVnd":900000101/);
      // Các ô câu chưa nói (dung lượng, cách chia), người dùng chọn trên thẻ; điều kiện giá giữ nguyên
      const fill = { ...(draft.conditions.subscriberId ? {} : { subscriberId: "sub_me_mbf", contactId: "contact_me" }),
        ...(draft.conditions.gb ? {} : { gb: 1, allocation: "daily" }) };
      const m = await confirmed(sessionId, draft, fill);
      expect(m.conditions.service === "mobile_data" && m.conditions.subscriberId).toBe("sub_me_mbf");
      const { order: o } = await firstOrder(sessionId, m.id);
      expect(o.totalVnd).toBeLessThanOrEqual(70_000);
      if (!tamper) { expect((await pay(sessionId, o.id, o.version)).status).toBe("PAID"); continue; }
      const after = await supplierReprice(o.id, () => 70_001);
      const r = await pay(sessionId, o.id, after.version);
      expect(rules(r)).toContain("C2");
      expect(await txCount(sessionId)).toBe(0);
    }
  });
});
