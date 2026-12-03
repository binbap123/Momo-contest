// Quyền tự chọn qua route thật trên database test: lượt 2/2 "điện lẫn nước" mang theo cách chọn kỳ (/api/mandate/manual),
// xác nhận + tìm với phim do ví chọn. Không gọi AI: parseRequest bị thay bằng
// hàm báo lỗi, nên câu nào cần AI thì test hỏng ngay thay vì âm thầm gọi model thật.
// Bị bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Conditions } from "@/core/mandate";
import { addDays, todayVN } from "@/core/normalize";

vi.mock("@/core/parseRequest", () => ({
  parseRequest: async () => { throw new Error("test này không được gọi AI"); },
}));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("tự chọn phương án qua route (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { mandates } = await import("@/db/schema");
  const { createSession } = await import("@/db/seed");
  const manual = (await import("@/app/api/mandate/manual/route")).POST;
  const confirm = (await import("@/app/api/mandate/confirm/route")).POST;
  const search = (await import("@/app/api/search/route")).POST;
  const db = getDb();
  afterAll(async () => { await db.$client.end(); });

  const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
    const res = await fn(new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, json: await res.json() };
  };
  const draft = async (sessionId: string, conditions: Record<string, unknown>, status: "draft" | "confirmed" = "draft") => {
    const [m] = await db.insert(mandates).values({ sessionId, service: String(conditions.service), rawText: "lệnh thử (hư cấu)",
      conditions: conditions as Conditions, status }).returning();
    return m.id;
  };
  const DAY = addDays(todayVN(new Date()), 2);
  const movie = {
    service: "movie", budget: { op: "lte", amountVnd: 200_000 }, escalateIf: [], movieId: null, date: DAY,
    timeFrom: "00:00", timeTo: "23:59", quantity: 2, language: "any", seatsAdjacent: false, noCombo: false,
    autoPick: [{ field: "movie", source: "text", evidence: "phim nào cũng được" }],
  };

  it("lượt 2/2 điện lẫn nước: mang cách chọn kỳ của lượt đầu; không có thì nhiều kỳ phải hỏi", async () => {
    const sessionId = await createSession();
    const one = await call(manual, { sessionId, service: "water", text: "đóng cả điện lẫn nước nhà mẹ, kỳ nào cũng được",
      prefill: { placeId: "place_nha_me", period: null, pick: "one" } });
    expect(one.json.conditions.billCodes).toEqual(["HDN-2609-203561"]);
    expect(one.json.conditions.autoPick).toEqual([{ field: "period", source: "text" }]);
    expect(one.json.autoNote).toMatch(/kỳ cũ nhất/);
    const ask = await call(manual, { sessionId, service: "water", text: "đóng cả điện lẫn nước nhà mẹ",
      prefill: { placeId: "place_nha_me", period: null } });
    expect(ask.json.conditions.billCodes).toBeUndefined();
    expect(ask.json.clarify.billCodes.question).toMatch(/2 hóa đơn chưa trả/);
  });

  it("phim do ví chọn: xác nhận được, tìm thấy suất và chọn sẵn một suất theo quy tắc ổn định, ngân sách là tổng tiền", async () => {
    const sessionId = await createSession();
    const c = { ...movie, cinemaIds: null };
    const mandateId = await draft(sessionId, c);
    const conf = await call(confirm, { sessionId, mandateId, conditions: c });
    expect(conf.status).toBe(200);
    const s = await call(search, { sessionId, mandateId });
    expect(["found", "choose"]).toContain(s.json.status);
    expect(s.json.recommendedId).toBe(s.json.options[0].id);
    expect(s.json.recommendNote).toMatch(/sớm nhất/);
    for (const o of s.json.options) expect(o.data.totalVnd).toBeLessThanOrEqual(200_000);
    const again = await call(search, { sessionId, mandateId });
    expect(again.json.recommendedId).toBe(s.json.recommendedId); // ổn định giữa hai lần tìm
  });
});
