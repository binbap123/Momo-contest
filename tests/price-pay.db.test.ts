// Điều kiện giá từ câu gốc tới lúc trừ tiền (nhóm C), qua route thật trên database test. AI giả lập cố ý trả sai cách so
// ("tối đa 900k" cho câu "đúng giá 900k") để thấy giấy ủy quyền theo câu gốc; không gọi Gemini/Groq/MoMo thật.
// Bị bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { ParsedRaw } from "@/core/normalize";

const LEAD = "Tìm 2 vé TP.HCM đi Đà Lạt thứ Bảy";
const RAW = (budget_text: string): ParsedRaw => ({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy",
  quantity: 2, budget_text, missing: [] });
const OUT: Record<string, ParsedRaw> = {
  [`${LEAD}, tổng đúng giá 900k`]: RAW("tối đa 900k"),
  [`${LEAD}, tổng không dưới 900k`]: RAW("dưới 900k"),
  [`${LEAD}, mỗi vé trên 400k nhưng dưới 460k`]: RAW("dưới 460k"),
  [`${LEAD}, đúng 450k`]: RAW("tối đa 450k"),
};
vi.mock("@/core/parseRequest", () => ({
  parseRequest: async (_s: string, text: string) => {
    if (!OUT[text]) throw new Error(`câu lạ: ${text}`);
    return { ok: true, raw: OUT[text], source: "cache" };
  },
}));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("điều kiện giá từ câu tới lúc trả tiền (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { mandates, orders, transactions } = await import("@/db/schema");
  const { createSession } = await import("@/db/seed");
  const { pay } = await import("@/core/wallet");
  const { busApi, orderFor } = await import("@/services/bus/api");
  const { tripById } = await import("@/services/bus/data");
  const parse = (await import("@/app/api/mandate/parse/route")).POST;
  const confirm = (await import("@/app/api/mandate/confirm/route")).POST;
  const search = (await import("@/app/api/search/route")).POST;
  const order = (await import("@/app/api/order/route")).POST;
  const db = getDb();
  afterAll(async () => { await db.$client.end(); });

  const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
    const res = await fn(new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, json: await res.json() };
  };
  /** Câu -> giấy ủy quyền đã xác nhận (đọc lại từ database, không tin bản ở client). */
  async function confirmed(sessionId: string, text: string) {
    const p = await call(parse, { sessionId, text });
    expect(p.status).toBe(200);
    expect(p.json.missing).toEqual([]);
    const c = await call(confirm, { sessionId, mandateId: p.json.mandateId, conditions: p.json.conditions });
    expect(c.status).toBe(200);
    const [m] = await db.select().from(mandates).where(eq(mandates.id, p.json.mandateId));
    return m;
  }
  /** Đơn nhà cung cấp gửi thẳng (không qua bước tìm của ví): giá danh mục của chuyến và giường cho trước. */
  async function supplierOrder(sessionId: string, mandateId: string, tripId: string, date: string, seats: string[]) {
    const o = orderFor(tripById(tripId)!, date, seats);
    const [row] = await db.insert(orders).values({ sessionId, mandateId, ...o }).returning();
    return row;
  }
  async function tamper(orderId: string, preset: string) {
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    const change = await db.transaction((tx) => busApi.applyPreset!(tx, o, preset));
    if ("error" in change) throw new Error(change.error);
    await db.update(orders).set({ ...change, version: o.version + 1 }).where(eq(orders.id, orderId));
    return o.version + 1;
  }
  const rules = (r: Awaited<ReturnType<typeof pay>>) => r.status === "BLOCKED" ? [...r.result.violations, ...r.live.violations].map((v) => v.rule) : [];
  const txCount = async (sessionId: string) => (await db.select().from(transactions).where(eq(transactions.sessionId, sessionId))).length;

  it("“tổng đúng giá 900k”: lưu = 900.000đ; tìm chỉ ra đơn đúng 900k; đơn 840k bị chặn lúc trả; đúng 900k thì trả được", async () => {
    const sessionId = await createSession();
    const m = await confirmed(sessionId, `${LEAD}, tổng đúng giá 900k`);
    expect(m.conditions.budget).toEqual({ op: "eq", amountVnd: 900_000 });
    const s = await call(search, { sessionId, mandateId: m.id });
    expect(s.json.options.length).toBeGreaterThan(0);
    for (const o of s.json.options) expect(o.data.totalVnd).toBe(900_000);
    const gcn = s.json.excluded.find((x: { tripId: string }) => x.tripId === "gcn_1930");
    expect(gcn.reasons.find((r: { rule: string }) => r.rule === "C2").reason).toMatch(/840.000đ thấp hơn điều kiện = 900.000đ/);

    // Đơn 840k của nhà cung cấp: CHẶN (C2), không ghi nợ
    const date = m.conditions.service === "bus" ? m.conditions.date : "";
    const cheap = await supplierOrder(sessionId, m.id, "gcn_1930", date, ["A04", "A05"]);
    expect(cheap.totalVnd).toBe(840_000);
    const blocked = await pay(sessionId, cheap.id, cheap.version);
    expect(rules(blocked)).toContain("C2");
    expect(await txCount(sessionId)).toBe(0);

    // Đúng 900k: trả được
    const ok = await call(order, { sessionId, mandateId: m.id, optionId: s.json.options[0].id });
    expect(ok.json.totalVnd).toBe(900_000);
    expect((await pay(sessionId, ok.json.id, ok.json.version)).status).toBe("PAID");
  });

  it("“tổng không dưới 900k”: lưu ≥ 900.000đ (không thành <); đơn 840k bị chặn; nhà cung cấp giảm giá sau khi tạo đơn cũng bị chặn", async () => {
    const sessionId = await createSession();
    const m = await confirmed(sessionId, `${LEAD}, tổng không dưới 900k`);
    expect(m.conditions.budget).toEqual({ op: "gte", amountVnd: 900_000 });
    const date = m.conditions.service === "bus" ? m.conditions.date : "";
    const cheap = await supplierOrder(sessionId, m.id, "gcn_1930", date, ["A04", "A05"]);
    expect(rules(await pay(sessionId, cheap.id, cheap.version))).toContain("C2");

    const s = await call(search, { sessionId, mandateId: m.id });
    for (const o of s.json.options) expect(o.data.totalVnd).toBeGreaterThanOrEqual(900_000);
    const o = await call(order, { sessionId, mandateId: m.id, optionId: s.json.options[0].id });
    const v2 = await tamper(o.json.id, "price_down"); // 2 × (giá − 30k): dưới 900k
    const r = await pay(sessionId, o.json.id, v2);
    expect(rules(r)).toContain("C2");
    expect(await txCount(sessionId)).toBe(0);
  });

  it("giá mỗi vé “trên 400k nhưng dưới 460k”: khoảng không gồm biên giữ từ câu tới lúc trả; một vé vượt thì chặn dù trung bình đạt", async () => {
    const sessionId = await createSession();
    const m = await confirmed(sessionId, `${LEAD}, mỗi vé trên 400k nhưng dưới 460k`);
    expect(m.conditions.service === "bus" && m.conditions.unitPrice)
      .toEqual({ op: "range", min: { amountVnd: 400_000, inclusive: false }, max: { amountVnd: 460_000, inclusive: false } });
    expect(m.conditions.budget).toBeUndefined();
    const s = await call(search, { sessionId, mandateId: m.id });
    for (const o of s.json.options) for (const t of o.data.seats) expect(o.data.seatMap.priceVnd[o.data.seatMap.seats.find((x: { code: string }) => x.code === t).deck]).toBeGreaterThan(400_000);
    // gcn_0800 (380k/350k) và bxl_2230 tầng trên (380k) bị loại vì giá mỗi vé
    expect(s.json.excluded.find((x: { tripId: string }) => x.tripId === "gcn_0800").reasons.map((r: { rule: string }) => r.rule)).toContain("C6");
    // bxl_2015: 1 giường tầng dưới 480k + 1 tầng trên 450k, trung bình 465k nhưng 480k vượt: CHẶN (C6)
    const date = m.conditions.service === "bus" ? m.conditions.date : "";
    const mixed = await supplierOrder(sessionId, m.id, "bxl_2015", date, ["A01", "B01"]);
    const prices = mixed.lines.map((l) => l.amountVnd).sort();
    expect(prices).toEqual([450_000, 480_000]);
    expect(rules(await pay(sessionId, mixed.id, mixed.version))).toContain("C6");
    // Đơn đạt: trả được; nhà cung cấp tăng giá vượt 460k thì chặn
    const o = await call(order, { sessionId, mandateId: m.id, optionId: s.json.options[0].id });
    await tamper(o.json.id, "price_up");
    const v3 = await tamper(o.json.id, "price_up"); // +60k mỗi vé: vượt 460k
    expect(rules(await pay(sessionId, o.json.id, v3))).toEqual(expect.arrayContaining(["C6"]));
    expect(await txCount(sessionId)).toBe(0);
  });

  it("“2 vé đúng 450k” chưa rõ phạm vi: không xác nhận được tới khi chọn Mỗi vé / Tổng tiền", async () => {
    const sessionId = await createSession();
    const p = await call(parse, { sessionId, text: `${LEAD}, đúng 450k` });
    expect(p.json.conditions.pendingPrice).toEqual({ op: "eq", amountVnd: 450_000 });
    expect(p.json.missing).toContain("pendingPrice");
    const blocked = await call(confirm, { sessionId, mandateId: p.json.mandateId, conditions: p.json.conditions });
    expect(blocked.status).toBe(400);
    // Chọn "Mỗi vé" trên thẻ: xác nhận được, tìm chỉ ra vé đúng 450k
    const { pendingPrice, ...rest } = p.json.conditions;
    const ok = await call(confirm, { sessionId, mandateId: p.json.mandateId, conditions: { ...rest, unitPrice: pendingPrice } });
    expect(ok.status).toBe(200);
    const s = await call(search, { sessionId, mandateId: p.json.mandateId });
    expect(s.json.options.length).toBeGreaterThan(0);
    for (const o of s.json.options) expect(o.data.totalVnd).toBe(900_000);
  });

  it("giấy ủy quyền cũ chỉ có “≤ 900.000đ” vẫn tìm và trả như trước (không bị hiểu thành =)", async () => {
    const sessionId = await createSession();
    const old = { service: "bus", budget: { op: "lte", amountVnd: 900_000 }, escalateIf: [], origin: "TP.HCM", destination: "Đà Lạt",
      departFrom: "00:00", departTo: "23:59", quantity: 2, seatsAdjacent: true, deck: "lower", operatorIds: null };
    const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const [m] = await db.insert(mandates).values({ sessionId, service: "bus", rawText: "giấy cũ (hư cấu)",
      conditions: { ...old, date } as never, status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    const s = await call(search, { sessionId, mandateId: m.id });
    expect(s.json.options.map((o: { data: { totalVnd: number } }) => o.data.totalVnd)).toContain(840_000);
    const o = await call(order, { sessionId, mandateId: m.id, optionId: s.json.options.find((x: { data: { totalVnd: number } }) => x.data.totalVnd === 840_000).id });
    expect((await pay(sessionId, o.json.id, o.json.version)).status).toBe("PAID");
  });
});
