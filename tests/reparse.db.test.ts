// Sửa nguyên câu rồi "Phân tích lại" qua route thật trên database test (thay cho luồng trả lời bổ sung đã bỏ).
// AI được thay bằng bảng câu -> đầu ra cố định: không gọi Gemini/Groq thật.
// Bị bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { ParsedRaw } from "@/core/normalize";
import { SAMPLES } from "@/core/samples";

const BUS = SAMPLES.find((s) => s.service === "bus")!;
const SHORT = "1 vé TP.HCM đi Đà Lạt tối thứ Sáu, tối đa 500k";
const FAIL = "câu làm AI lỗi";
const OUT: Record<string, ParsedRaw> = {
  [BUS.text]: BUS.raw,
  [SHORT]: { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "tối thứ Sáu", time_text: null, quantity: 1,
    budget_text: "tối đa 500k", budget_vnd_guess: null, seat_text: null, escalate_text: null, missing: [] },
};
vi.mock("@/core/parseRequest", () => ({
  parseRequest: async (_s: string, text: string) => OUT[text] ? { ok: true, raw: OUT[text], source: "cache" }
    : text === FAIL ? { ok: false, status: 503, message: "AI tạm lỗi (giả lập)" } : (() => { throw new Error("câu lạ: " + text); })(),
}));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("phân tích lại thay giấy ủy quyền cũ (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { mandates, transactions } = await import("@/db/schema");
  const { createSession } = await import("@/db/seed");
  const { pay } = await import("@/core/wallet");
  const parse = (await import("@/app/api/mandate/parse/route")).POST;
  const manual = (await import("@/app/api/mandate/manual/route")).POST;
  const confirm = (await import("@/app/api/mandate/confirm/route")).POST;
  const search = (await import("@/app/api/search/route")).POST;
  const order = (await import("@/app/api/order/route")).POST;
  const db = getDb();
  afterAll(async () => { await db.$client.end(); });

  const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
    const res = await fn(new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, json: await res.json() };
  };
  const statusOf = async (id: string) => (await db.select().from(mandates).where(eq(mandates.id, id)))[0].status;

  /** Câu mẫu vé xe -> xác nhận -> tìm -> tạo đơn: đủ để có một đơn trả được theo giấy cũ. */
  async function confirmedWithOrder(sessionId: string) {
    const a = await call(parse, { sessionId, text: BUS.text });
    expect(a.status).toBe(200);
    expect(a.json.conditions).toMatchObject({ deck: "lower", seatsAdjacent: true, quantity: 2, budget: { op: "lte", amountVnd: 900_000 } });
    const conf = await call(confirm, { sessionId, mandateId: a.json.mandateId, conditions: a.json.conditions });
    expect(conf.status).toBe(200);
    const s = await call(search, { sessionId, mandateId: a.json.mandateId });
    expect(s.json.options.length).toBeGreaterThan(0);
    const o = await call(order, { sessionId, mandateId: a.json.mandateId, optionId: s.json.options[0].id });
    expect(o.status).toBe(200);
    return { mandateId: a.json.mandateId as string, conditions: a.json.conditions, order: o.json as { id: string; version: number } };
  }

  it("câu mới là yêu cầu mới: không mang tầng, cạnh nhau, ngân sách, giờ hỏi lại của câu cũ; giấy cũ không trả tiền được", async () => {
    const sessionId = await createSession();
    const old = await confirmedWithOrder(sessionId);

    const b = await call(parse, { sessionId, text: SHORT, replaces: old.mandateId });
    expect(b.status).toBe(200);
    expect(b.json.mandateId).not.toBe(old.mandateId);
    expect(b.json.conditions).toMatchObject({ quantity: 1, seatsAdjacent: false, budget: { op: "lte", amountVnd: 500_000 } });
    expect(b.json.conditions.deck).not.toBe("lower");
    expect(b.json.conditions.escalateIf).toEqual([]);
    expect(await statusOf(old.mandateId)).toBe("replaced");

    // Xác nhận cũ hết hiệu lực: không xác nhận lại, không tìm, không tạo đơn, và đơn đã tạo không trả được (C1).
    expect((await call(confirm, { sessionId, mandateId: old.mandateId, conditions: old.conditions })).status).toBe(409);
    expect((await call(search, { sessionId, mandateId: old.mandateId })).status).toBe(409);
    const r = await pay(sessionId, old.order.id, old.order.version);
    expect(r.status).toBe("BLOCKED");
    if (r.status === "BLOCKED") expect(r.result.violations.map((v) => v.rule)).toContain("C1");
    expect(await db.select().from(transactions).where(eq(transactions.sessionId, sessionId))).toEqual([]);
  });

  it("giao dịch đã trả giữ nguyên: giấy đã dùng không bị đổi trạng thái khi phân tích lại", async () => {
    const sessionId = await createSession();
    const old = await confirmedWithOrder(sessionId);
    expect((await pay(sessionId, old.order.id, old.order.version)).status).toBe("PAID");
    await call(parse, { sessionId, text: SHORT, replaces: old.mandateId });
    expect(await statusOf(old.mandateId)).toBe("used");
    expect(await db.select().from(transactions).where(eq(transactions.sessionId, sessionId))).toHaveLength(1);
  });

  it("phân tích lỗi: giấy cũ vẫn bị thay (đã bắt đầu phân tích lại), route trả lỗi để giao diện giữ câu và mở nhập tay", async () => {
    const sessionId = await createSession();
    const old = await confirmedWithOrder(sessionId);
    const r = await call(parse, { sessionId, text: FAIL, replaces: old.mandateId });
    expect(r.status).toBe(503);
    expect(r.json.fallback).toBe("manual");
    expect(await statusOf(old.mandateId)).toBe("replaced");
    const m = await call(manual, { sessionId, service: "bus", text: FAIL });
    expect(m.status).toBe(200);
    expect(m.json.conditions.deck).toBeUndefined(); // nhập tay bắt đầu từ thẻ trống, không lấy lại điều kiện cũ
  });

  it("nhập tay cũng thay giấy đang hiện; mã giấy của phiên khác thì không bị đụng tới", async () => {
    const s1 = await createSession();
    const s2 = await createSession();
    const a = await call(parse, { sessionId: s1, text: BUS.text });
    await call(manual, { sessionId: s2, service: "movie", text: "", replaces: a.json.mandateId });
    expect(await statusOf(a.json.mandateId)).toBe("draft");
    await call(manual, { sessionId: s1, service: "movie", text: "", replaces: a.json.mandateId });
    expect(await statusOf(a.json.mandateId)).toBe("replaced");
  });
});
