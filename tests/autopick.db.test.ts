// Quyền tự chọn qua route thật trên database test: câu trả lời ngắn trên thẻ nháp (/api/mandate/reply), lượt 2/2 "điện lẫn nước"
// mang theo cách chọn kỳ (/api/mandate/manual), xác nhận + tìm với phim do ví chọn. Không gọi AI: parseRequest bị thay bằng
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
  const reply = (await import("@/app/api/mandate/reply/route")).POST;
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

  it("“rạp nào cũng được”: giao quyền chọn rạp bằng code (không tốn lượt AI), lưu vào giấy ủy quyền nháp; quyền chọn phim giữ nguyên", async () => {
    const sessionId = await createSession();
    const mandateId = await draft(sessionId, movie);
    const r = await call(reply, { sessionId, mandateId, text: "rạp nào cũng được", conditions: movie, missing: ["cinemaIds"] });
    expect(r.status).toBe(200);
    expect(r.json.conditions.cinemaIds).toBeNull();
    expect(r.json.conditions.autoPick.map((p: { field: string }) => p.field).sort()).toEqual(["cinema", "movie"]);
    expect(r.json.conditions.autoPick.find((p: { field: string }) => p.field === "cinema")).toMatchObject({ source: "reply", evidence: "rạp nào cũng được" });
    expect(r.json.missing).toEqual([]);
    const [row] = await db.select().from(mandates).where(eq(mandates.id, mandateId));
    expect((row.conditions as Record<string, unknown>).cinemaIds).toBeNull(); // giữ qua tải lại
    expect(row.status).toBe("draft"); // không tự xác nhận
  });

  it("câu hỏi và lời cấm không phải đồng ý; giấy ủy quyền đã xác nhận thì không nhận câu trả lời", async () => {
    const sessionId = await createSession();
    const mandateId = await draft(sessionId, movie);
    const q = await call(reply, { sessionId, mandateId, text: "rạp nào cũng được à?", conditions: movie, missing: ["cinemaIds"] });
    expect(q.json.note).toMatch(/câu hỏi/);
    expect(q.json.conditions.cinemaIds).toBeUndefined();
    const f = await call(reply, { sessionId, mandateId, text: "đừng chọn hộ tôi", conditions: movie, missing: ["cinemaIds"] });
    expect(f.json.note).toMatch(/không chọn thay/);
    const done = await draft(sessionId, { ...movie, cinemaIds: null }, "confirmed");
    expect((await call(reply, { sessionId, mandateId: done, text: "bạn chọn đi", conditions: movie, missing: [] })).status).toBe(409);
  });

  it("“ừ” chỉ là đồng ý khi ví vừa mời tự chọn đúng một mục", async () => {
    const sessionId = await createSession();
    const c = { ...movie, movieId: undefined, autoPick: undefined };
    const mandateId = await draft(sessionId, c);
    const none = await call(reply, { sessionId, mandateId, text: "ừ", conditions: c, missing: ["movieId", "cinemaIds"] });
    expect(none.json.note).toMatch(/Chưa rõ/);
    const yes = await call(reply, { sessionId, mandateId, text: "ừ", conditions: c, missing: ["movieId", "cinemaIds"], offered: ["movie"] });
    expect(yes.json.conditions.movieId).toBeNull();
    expect(yes.json.conditions.autoPick).toEqual([{ field: "movie", source: "reply", evidence: "ừ" }]);
    expect(yes.json.missing).toEqual(["cinemaIds"]); // rạp vẫn phải hỏi
  });

  it("điện: “kỳ nào cũng được” trả lời trên thẻ -> chọn MỘT hóa đơn kỳ cũ nhất và nêu lý do; không đổi địa điểm", async () => {
    const sessionId = await createSession();
    const c = { service: "electricity", escalateIf: [], placeId: "place_can_ho", period: null };
    const mandateId = await draft(sessionId, c);
    const r = await call(reply, { sessionId, mandateId, text: "kỳ nào cũng được", conditions: c, missing: ["billCodes"] });
    expect(r.json.conditions.placeId).toBe("place_can_ho");
    expect(r.json.conditions.billCodes).toEqual(["HDD-2609-009832"]);
    expect(r.json.autoNote).toMatch(/kỳ cũ nhất trong 2 kỳ/);
  });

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
