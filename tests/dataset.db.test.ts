// Bộ dữ liệu tùy chỉnh trên database thật: phiên gắn phiên bản bộ dữ liệu thì tìm, tạo đơn, kiểm tra, thanh toán, đặt lại
// đều dùng bộ đó; phiên khác (bộ mặc định) không thấy dữ liệu này. Gọi đúng các route như giao diện.
// Bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { Conditions } from "@/core/mandate";
import { BUS_DATE, busConditions } from "./fixtures";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("bộ dữ liệu tùy chỉnh theo phiên (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { datasetVersions, mandates, bills, seatBookings, sessions } = await import("@/db/schema");
  const { createSessionTx, createSession, resetSession } = await import("@/db/seed");
  const { cloneDataset, DEFAULT_DATASET } = await import("@/core/dataset");
  const { pay } = await import("@/core/wallet");
  const search = (await import("@/app/api/search/route")).POST;
  const order = (await import("@/app/api/order/route")).POST;
  const verifyRoute = (await import("@/app/api/verify/route")).POST;
  const catalogRoute = (await import("@/app/api/catalog/route")).POST;
  const db = getDb();

  const post = async (fn: (r: Request) => Promise<Response>, body: unknown) =>
    (await fn(new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }))).json();

  const custom = () => {
    const d = cloneDataset(DEFAULT_DATASET);
    d.bus.cities.push({ id: "phanthiet", name: "Phan Thiết", aliases: ["phanthiết", "phanthiet"] });
    d.bus.trips.push({ id: "tst_pt_1900", operatorId: "op_gio_cao_nguyen", origin: "hcm", destination: "phanthiet", departAt: "19:00",
      durationMin: 150, layoutId: "sleeper_2_1", priceVnd: { lower: 180_000, upper: 160_000 }, sold: ["A01"] });
    d.utility.bills = d.utility.bills.filter((b) => b.customerCode === "PN01004417");
    return d;
  };

  async function customSession() {
    return db.transaction(async (tx) => {
      const [v] = await tx.insert(datasetVersions).values({ data: custom(), label: "thử" }).returning();
      return { sessionId: await createSessionTx(tx, v.id, v.data), versionId: v.id };
    });
  }

  const vt: Conditions = { ...(busConditions as Extract<Conditions, { service: "bus" }>), destination: "Phan Thiết", budget: { op: "lte", amountVnd: 400_000 } };
  async function confirmedMandate(sessionId: string, conditions: Conditions) {
    const [m] = await db.insert(mandates).values({ sessionId, service: conditions.service, rawText: "thử (hư cấu)", conditions,
      status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    return m;
  }

  it("phiên dùng bộ tùy chỉnh: tìm, tạo đơn, kiểm tra và thanh toán bằng chuyến của bộ đó", async () => {
    const { sessionId } = await customSession();
    const m = await confirmedMandate(sessionId, vt);
    const found = await post(search, { sessionId, mandateId: m.id });
    expect(found.options.map((o: { data: { tripId: string } }) => o.data.tripId)).toEqual(["tst_pt_1900"]);
    const o = await post(order, { sessionId, mandateId: m.id, optionId: found.options[0].id });
    expect(o.totalVnd).toBe(360_000);
    expect(o.details).toMatchObject({ tripId: "tst_pt_1900", date: BUS_DATE });
    const v = await post(verifyRoute, { sessionId, orderId: o.id });
    expect(v.verdict).toBe("MATCH");
    const paid = await pay(sessionId, o.id, o.version);
    expect(paid.status).toBe("PAID");
    const booked = await db.select().from(seatBookings).where(eq(seatBookings.sessionId, sessionId));
    expect(booked.map((b) => b.showId)).toEqual([`tst_pt_1900@${BUS_DATE}`, `tst_pt_1900@${BUS_DATE}`]);
  });

  it("phiên khác (bộ mặc định) không thấy dữ liệu của bộ tùy chỉnh", async () => {
    const sessionId = await createSession();
    const m = await confirmedMandate(sessionId, vt);
    const found = await post(search, { sessionId, mandateId: m.id });
    expect(found.options).toEqual([]);
    const cat = await post(catalogRoute, { sessionId });
    expect(cat.datasetVersionId).toBeNull();
    expect(cat.catalog.cities.map((c: { label: string }) => c.label)).not.toContain("Phan Thiết");
  });

  it("danh mục theo phiên có dữ liệu tùy chỉnh", async () => {
    const { sessionId, versionId } = await customSession();
    const cat = await post(catalogRoute, { sessionId });
    expect(cat.datasetVersionId).toBe(versionId);
    expect(cat.catalog.cities.map((c: { label: string }) => c.label)).toContain("Phan Thiết");
  });

  it("tạo và đặt lại phiên: công nợ theo đúng bộ dữ liệu của phiên", async () => {
    const { sessionId } = await customSession();
    const count = async () => (await db.select().from(bills).where(eq(bills.sessionId, sessionId))).length;
    expect(await count()).toBe(custom().utility.bills.length);
    await db.update(bills).set({ status: "paid" }).where(and(eq(bills.sessionId, sessionId), eq(bills.billCode, "HDD-2610-004417")));
    await resetSession(sessionId);
    const after = await db.select().from(bills).where(eq(bills.sessionId, sessionId));
    expect(after).toHaveLength(custom().utility.bills.length);
    expect(after.find((b) => b.billCode === "HDD-2610-004417")?.status).toBe("unpaid");
    const [s] = await db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(s.datasetVersionId).not.toBeNull(); // đặt lại không bỏ bộ tùy chỉnh
  });

  it("phiên cũ không gắn bộ dữ liệu vẫn dùng bộ mặc định", async () => {
    const [s] = await db.insert(sessions).values({}).returning();
    const cat = await post(catalogRoute, { sessionId: s.id });
    expect(cat.datasetVersionId).toBeNull();
    expect(cat.catalog.cities.map((c: { label: string }) => c.label)).toEqual(["TP.HCM", "Đà Lạt", "Vũng Tàu", "Cần Thơ"]);
  });
});
