// Ca nghiệm thu ở trang Công cụ: mỗi ca chạy thật qua route (tách lệnh bằng câu mẫu lưu sẵn, xác nhận, tìm, chọn, tạo đơn,
// nhà cung cấp sửa đơn, kiểm tra) trên database test, rồi so kết quả ví với `outcome` ghi trên ca. Ca KHỚP còn trả bằng ví.
// Không gọi AI (parseRequest dùng đầu ra lưu sẵn), không gọi MoMo. Bị bỏ qua khi chưa có TEST_DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";
import { cachedParse } from "@/core/samples";
import { SCENARIOS, type Scenario } from "@/components/scenarios";

vi.mock("@/core/parseRequest", () => ({
  parseRequest: async (_s: string, text: string) => {
    const raw = cachedParse(text);
    if (!raw) throw new Error(`câu lạ: ${text}`);
    return { ok: true, raw, source: "cache" };
  },
}));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("ca nghiệm thu chạy bằng luật thật (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB;
  const { getDb } = await import("@/db");
  const { createSession } = await import("@/db/seed");
  const { pay } = await import("@/core/wallet");
  const route = {
    parse: (await import("@/app/api/mandate/parse/route")).POST,
    manual: (await import("@/app/api/mandate/manual/route")).POST,
    confirm: (await import("@/app/api/mandate/confirm/route")).POST,
    search: (await import("@/app/api/search/route")).POST,
    order: (await import("@/app/api/order/route")).POST,
    patch: (await import("@/app/api/order/route")).PATCH,
    verify: (await import("@/app/api/verify/route")).POST,
    markPaid: (await import("@/app/api/utility/mark-paid/route")).POST,
  };
  const db = getDb();
  afterAll(async () => { await db.$client.end(); });

  const call = async (fn: (r: Request) => Promise<Response>, body: unknown, method = "POST") => {
    const res = await fn(new Request("http://localhost:3000/x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, json: await res.json() };
  };

  type Run = { outcome: Scenario["outcome"]; rules: string[]; paid?: boolean; note?: string };

  /** Chạy một ca như người dùng làm theo các bước ghi trên ca. */
  async function run(s: Scenario): Promise<Run> {
    const sessionId = await createSession();
    let d = await call(route.parse, { sessionId, text: s.text });
    expect(d.status, `${s.id} tách lệnh: ${JSON.stringify(d.json)}`).toBe(200);
    if (s.turn2) { // lệnh điện + nước: bỏ lượt 1, lập lượt 2/2 như nút trên thẻ
      const next = d.json.followUp;
      expect(next?.service, `${s.id} lượt 2/2`).toBe("water");
      d = await call(route.manual, { sessionId, service: next.service, text: s.text,
        prefill: { placeId: next.placeId, period: next.period ?? null, ...(next.pick ? { pick: next.pick } : {}) } });
      expect(d.status, JSON.stringify(d.json)).toBe(200);
    }
    const draft = d.json;
    if (s.outcome === "ASK" && s.service === "mobile_data") {
      // Hai số cùng bí danh: ví hỏi chọn số, không tự đoán; chưa chọn thì không xác nhận được
      const c = await call(route.confirm, { sessionId, mandateId: draft.mandateId, conditions: draft.conditions });
      return { outcome: !draft.conditions.subscriberId && c.status !== 200 ? "ASK" : "MATCH", rules: [], note: c.json.error };
    }
    const fill = s.service === "mobile_data" && !draft.conditions.subscriberId
      ? { contactId: "contact_me", subscriberId: s.subscriber ?? "sub_me_mbf" } : {};
    const c = await call(route.confirm, { sessionId, mandateId: draft.mandateId, conditions: { ...draft.conditions, ...fill } });
    expect(c.status, `${s.id} xác nhận: ${JSON.stringify(c.json)}`).toBe(200);
    const found = await call(route.search, { sessionId, mandateId: draft.mandateId });
    expect(found.status).toBe(200);
    if (s.outcome === "ASK") {
      // Chuyến chạm điều kiện "phải hỏi": nằm ở mục cần quyết định, không phải lựa chọn tự chọn
      const esc = (found.json.escalated ?? []) as { data: { departAt?: string } }[];
      return { outcome: esc.length > 0 ? "ASK" : "MATCH", rules: [], note: esc.map((e) => e.data.departAt).join(",") };
    }
    if (s.outcome === "EXCLUDED") {
      // Lựa chọn trái điều kiện bị loại ngay ở bước tìm, kèm lý do; không nằm trong các lựa chọn tự chọn
      const ex = (found.json.excluded ?? []) as { label: string; reasons: { rule: string; reason: string }[] }[];
      const hit = ex.filter((e) => /5G/i.test(e.label) || e.reasons.some((r) => /5G/i.test(r.reason)));
      const picked = (found.json.options as { label?: string; data: { packageId?: string } }[]).some((o) => /5G/i.test(o.data.packageId ?? ""));
      return { outcome: hit.length > 0 && !picked ? "EXCLUDED" : "MATCH", rules: hit.flatMap((e) => e.reasons.map((r) => r.rule)),
        note: hit.map((e) => e.label).join(", ") };
    }
    expect(found.json.options.length, `${s.id}: có lựa chọn`).toBeGreaterThan(0);
    const first = found.json.options[0].id as string;
    const optionId = s.pick ? `${first.split(":")[0]}:${s.pick.seats.join("+")}` : first;
    const o = await call(route.order, { sessionId, mandateId: draft.mandateId, optionId,
      ...(s.pick?.consent ? { seatConsent: { seats: s.pick.seats, rules: s.pick.consent } } : {}) });
    expect(o.status, `${s.id} tạo đơn: ${JSON.stringify(o.json)}`).toBe(200);
    let order = o.json;
    if (s.preset) {
      const p = await call(route.patch, { sessionId, orderId: order.id, preset: s.preset, baseVersion: order.version }, "PATCH");
      expect(p.status, `${s.id} nhà cung cấp ${s.preset}: ${JSON.stringify(p.json)}`).toBe(200);
      order = p.json.after ?? p.json.order ?? order;
    }
    if (s.markPaid) {
      const m = await call(route.markPaid, { sessionId, orderId: order.id });
      expect(m.status, JSON.stringify(m.json)).toBe(200);
    }
    const v = await call(route.verify, { sessionId, orderId: order.id });
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const rules = (v.json.violations as { rule: string }[]).map((x) => x.rule);
    let outcome = v.json.verdict as Scenario["outcome"];
    let paid: boolean | undefined;
    if (outcome === "MATCH") paid = (await pay(sessionId, order.id, v.json.orderVersion)).status === "PAID";
    else {
      // Không KHỚP thì duyệt cũng không trừ tiền (máy chủ kiểm lại lúc trả, cả khi đơn bị sửa sau lần kiểm này)
      const r = await pay(sessionId, order.id, v.json.orderVersion);
      if (r.status === "PAID") outcome = "MATCH";
    }
    return { outcome, rules, paid };
  }

  for (const s of SCENARIOS.filter((x) => !x.needsAi)) {
    it(`${s.id} ${s.title} → ${s.outcome}${s.rule ? ` (${s.rule})` : ""}`, async () => {
      const r = await run(s);
      expect(r.outcome, `${s.id}: luật ${r.rules.join(", ")} ${r.note ?? ""}`).toBe(s.outcome);
      if (s.rule) expect(r.rules, s.id).toContain(s.rule);
      if (s.outcome === "MATCH") expect(r.paid, `${s.id}: trả được`).toBe(true);
    });
  }

  it("mỗi dịch vụ có đủ ca KHỚP, CẦN LÀM RÕ, CHẶN", () => {
    const groups: Record<string, Scenario["service"][]> = { bus: ["bus"], movie: ["movie"], utility: ["electricity", "water"], data: ["mobile_data"] };
    for (const [g, services] of Object.entries(groups)) {
      const outs = new Set(SCENARIOS.filter((s) => services.includes(s.service)).map((s) => s.outcome));
      for (const want of ["MATCH", "CLARIFY", "BLOCK"] as const) expect(outs.has(want), `${g} thiếu ca ${want}`).toBe(true);
    }
  });
});
