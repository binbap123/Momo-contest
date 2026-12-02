// Nháp -> kiểm tra -> xuất bản -> phiên mới (database thật). Sửa nháp không đổi phiên bản đã xuất bản, phiên khác hay lịch sử.
// Bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Conditions } from "@/core/mandate";
import { busConditions } from "./fixtures";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("thiết kế dữ liệu: nháp và xuất bản (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { datasetVersions, datasetDrafts, sessions, mandates, orders, transactions, bills } = await import("@/db/schema");
  const { createSession } = await import("@/db/seed");
  const { pay } = await import("@/core/wallet");
  const draftRoute = await import("@/app/api/dataset/draft/route");
  const publishRoute = (await import("@/app/api/dataset/publish/route")).POST;
  const search = (await import("@/app/api/search/route")).POST;
  const order = (await import("@/app/api/order/route")).POST;
  const db = getDb();

  const call = async (fn: (r: Request) => Promise<Response>, body: unknown, method = "POST") => {
    const res = await fn(new Request("http://x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, json: await res.json() };
  };

  it("đọc nháp lần đầu: bản sao bộ dữ liệu của phiên, kèm danh mục cố định và lỗi (không có)", async () => {
    const sessionId = await createSession();
    const r = await call(draftRoute.POST, { sessionId });
    expect(r.status).toBe(200);
    expect(r.json.issues).toEqual([]);
    expect(r.json.refs.operators.length).toBeGreaterThan(0);
    expect(r.json.data.bus.trips.length).toBeGreaterThan(0);
    expect(r.json.sessionVersionId).toBeNull();
  });

  it("nháp còn lỗi vẫn lưu được nhưng không xuất bản; không tạo phiên bản hay phiên nào", async () => {
    const sessionId = await createSession();
    const { json } = await call(draftRoute.POST, { sessionId });
    json.data.bus.trips[0].priceVnd.lower = -5;
    const saved = await call(draftRoute.PUT, { sessionId, data: json.data }, "PUT");
    expect(saved.status).toBe(200);
    expect(saved.json.issues).toContainEqual(expect.objectContaining({ path: "bus.trips.0.priceVnd.lower" }));
    const pub = await call(publishRoute, { sessionId });
    expect(pub.status).toBe(422);
    expect(pub.json.issues.length).toBeGreaterThan(0);
    // Chỉ đếm những gì phiên này tạo (các file test khác chạy song song cũng tạo phiên)
    expect(await db.select().from(datasetVersions).where(eq(datasetVersions.createdBySession, sessionId))).toHaveLength(0);
    const [d] = await db.select().from(datasetDrafts).where(eq(datasetDrafts.ownerSessionId, sessionId));
    expect(d).toBeDefined(); // nháp vẫn thuộc phiên này (không chuyển sang phiên mới nào)
  });

  it("xuất bản: phiên mới dùng bộ dữ liệu mới; phiên cũ, phiên bản đã xuất bản và lịch sử không đổi khi sửa nháp tiếp", async () => {
    const oldSession = await createSession();
    const { json } = await call(draftRoute.POST, { sessionId: oldSession });
    json.data.bus.trips[0].priceVnd.lower = 200_000; // chuyến 08:00 rẻ hơn (không ảnh hưởng chuyến tối)
    json.data.bus.trips[1].priceVnd = { lower: 300_000, upper: 300_000 }; // chuyến 19:30: 2 × 300.000đ
    json.data.utility.bills = json.data.utility.bills.slice(0, 2);
    await call(draftRoute.PUT, { sessionId: oldSession, data: json.data }, "PUT");
    const pub = await call(publishRoute, { sessionId: oldSession, label: "thử" });
    expect(pub.status).toBe(200);
    const { sessionId: s2, versionId } = pub.json;
    expect(s2).not.toBe(oldSession);

    const [old] = await db.select().from(sessions).where(eq(sessions.id, oldSession));
    expect(old.datasetVersionId).toBeNull();
    expect((await db.select().from(bills).where(eq(bills.sessionId, s2))).length).toBe(2);
    const [draft] = await db.select().from(datasetDrafts).where(eq(datasetDrafts.ownerSessionId, s2));
    expect(draft.baseVersionId).toBe(versionId);
    expect(await db.select().from(datasetDrafts).where(eq(datasetDrafts.ownerSessionId, oldSession))).toHaveLength(0);

    // Phiên mới trả đơn theo giá mới
    const [m] = await db.insert(mandates).values({ sessionId: s2, service: "bus", rawText: "thử (hư cấu)", conditions: busConditions as Conditions,
      status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    const found = await call(search, { sessionId: s2, mandateId: m.id });
    const o = await call(order, { sessionId: s2, mandateId: m.id, optionId: found.json.options[0].id });
    expect(o.json.totalVnd).toBe(600_000);
    expect((await pay(s2, o.json.id, 1)).status).toBe("PAID");

    // Sửa nháp tiếp (đổi giá lần nữa): phiên bản đã xuất bản, đơn và biên nhận cũ không đổi
    const again = await call(draftRoute.POST, { sessionId: s2 });
    again.json.data.bus.trips[1].priceVnd = { lower: 999_000, upper: 999_000 };
    await call(draftRoute.PUT, { sessionId: s2, data: again.json.data }, "PUT");
    const [v] = await db.select().from(datasetVersions).where(eq(datasetVersions.id, versionId));
    expect(v.data.bus.trips[1].priceVnd.lower).toBe(300_000);
    const [ord] = await db.select().from(orders).where(eq(orders.id, o.json.id));
    expect(ord.totalVnd).toBe(600_000);
    const [t] = await db.select().from(transactions).where(eq(transactions.orderId, o.json.id));
    expect(t.amountVnd).toBe(600_000);
    // Phiên đang dùng vẫn tìm theo phiên bản đã xuất bản (chưa áp dụng nháp mới)
    const [m2] = await db.insert(mandates).values({ sessionId: s2, service: "bus", rawText: "thử (hư cấu)", conditions: busConditions as Conditions,
      status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    const found2 = await call(search, { sessionId: s2, mandateId: m2.id });
    expect(found2.json.options.length).toBeGreaterThan(0);
    expect(found2.json.options.every((x: { data: { totalVnd?: number } }) => x.data.totalVnd !== 1_998_000)).toBe(true);
  });

  it("bắt đầu lại nháp từ bộ mặc định là hành động riêng; không sửa phiên đang dùng", async () => {
    const sessionId = await createSession();
    const { json } = await call(draftRoute.POST, { sessionId });
    json.data.bus.cities = json.data.bus.cities.slice(0, 1);
    await call(draftRoute.PUT, { sessionId, data: json.data }, "PUT");
    const r = await call(draftRoute.PUT, { sessionId, reset: "default" }, "PUT");
    expect(r.json.data.bus.cities.length).toBeGreaterThan(1);
  });

  it("phiên khác không đọc được nháp của phiên này", async () => {
    const a = await createSession(), b = await createSession();
    const ra = await call(draftRoute.POST, { sessionId: a });
    ra.json.data.bus.cities[0].name = "Tên riêng của A";
    await call(draftRoute.PUT, { sessionId: a, data: ra.json.data }, "PUT");
    const rb = await call(draftRoute.POST, { sessionId: b });
    expect(rb.json.data.bus.cities[0].name).not.toBe("Tên riêng của A");
  });
});
