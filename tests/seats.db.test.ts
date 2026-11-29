// Vé xe và vé phim trên database thật: trả tiền, ghi seat_bookings, ghế/giường không bán hai lần, đặt lại phiên.
// Bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { Conditions } from "@/core/mandate";
import type { ServiceApi } from "@/core/service-api";
import { BUS_DATE, busConditions } from "./fixtures";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("vé xe, vé phim: pay() trên database thật", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { sessions, wallets, mandates, orders, transactions, seatBookings, blockLog } = await import("@/db/schema");
  const { pay } = await import("@/core/wallet");
  const { resetSession } = await import("@/db/seed");
  const { busApi } = await import("@/services/bus/api");
  const { movieApi } = await import("@/services/movie/api");
  const db = getDb();

  const movieConditions: Conditions = {
    service: "movie", budget: { op: "lte", amountVnd: 250_000 }, escalateIf: [],
    movieId: "mua_he", cinemaIds: ["anh_sao"], date: BUS_DATE, timeFrom: "18:00", timeTo: "23:59", quantity: 2,
    language: "subtitled", seatsAdjacent: true, noCombo: true,
  };

  async function newSession() {
    const [s] = await db.insert(sessions).values({}).returning();
    await db.insert(wallets).values({ sessionId: s.id, balanceVnd: 1_000_000 });
    return s.id;
  }

  /** Tạo ủy quyền đã xác nhận, tìm, dựng đơn từ lựa chọn đầu (hoặc `optionId`), như route search/order. */
  async function orderIn(sessionId: string, api: ServiceApi, conditions: Conditions, optionId?: string) {
    const [m] = await db.insert(mandates).values({ sessionId, service: conditions.service, rawText: "thử (hư cấu)",
      conditions, status: "confirmed", expiresAt: new Date(Date.now() + 3_600_000) }).returning();
    const found = await db.transaction((tx) => api.search(tx, m));
    const id = optionId ?? found.options[0]?.id;
    if (!id) throw new Error(`Không tìm thấy lựa chọn: ${found.message}`);
    const built = await db.transaction((tx) => api.buildOrder(tx, m, id));
    if ("error" in built) throw new Error(built.error);
    const [o] = await db.insert(orders).values({ ...built, sessionId, mandateId: m.id }).returning();
    return { order: o, found };
  }

  const balance = async (sessionId: string) =>
    (await db.select().from(wallets).where(eq(wallets.sessionId, sessionId)))[0].balanceVnd;
  const seatsOf = async (sessionId: string) =>
    (await db.select().from(seatBookings).where(eq(seatBookings.sessionId, sessionId))).map((r) => `${r.showId}:${r.seatCode}`).sort();

  afterAll(async () => { await db.$client.end(); });

  it("OK-01: trả đúng đơn xe, ghi nợ 840.000đ một lần, đặt giường A04–A05; bấm lại trả biên nhận cũ", async () => {
    const s = await newSession();
    const { order } = await orderIn(s, busApi, busConditions);
    const results = await Promise.all([pay(s, order.id, 1), pay(s, order.id, 1)]); // CH-02: hai lần bấm cùng lúc
    expect(results.map((r) => r.status).sort()).toEqual(["ALREADY_PAID", "PAID"]);
    expect(await balance(s)).toBe(160_000);
    expect(await db.select().from(transactions).where(eq(transactions.orderId, order.id))).toHaveLength(1);
    expect(await seatsOf(s)).toEqual([`gcn_1930@${BUS_DATE}:A04`, `gcn_1930@${BUS_DATE}:A05`]);
  });

  it("OK-02: trả đúng đơn phim, ghi nợ 220.000đ, đặt ghế A1–A2", async () => {
    const s = await newSession();
    const { order } = await orderIn(s, movieApi, movieConditions);
    expect((await pay(s, order.id, 1)).status).toBe("PAID");
    expect(await balance(s)).toBe(780_000);
    expect(await seatsOf(s)).toEqual([`as_mh_1900_sub@${BUS_DATE}:A1`, `as_mh_1900_sub@${BUS_DATE}:A2`]);
  });

  it("giường đã bán thì tìm lại đề xuất cặp khác; đơn cũ còn giữ giường đó bị CHẶN (ghế hết), giữ số dư", async () => {
    const s = await newSession();
    const first = await orderIn(s, busApi, busConditions);
    const second = await orderIn(s, busApi, busConditions); // tạo trước khi trả đơn đầu: cùng A04–A05
    expect(second.order.details).toMatchObject({ seats: ["A04", "A05"] });
    expect((await pay(s, first.order.id, 1)).status).toBe("PAID");

    const r = await pay(s, second.order.id, 1);
    expect(r.status).toBe("BLOCKED");
    if (r.status === "BLOCKED") expect(r.live.violations.map((v) => v.rule)).toEqual(["L1"]);
    expect(await balance(s)).toBe(160_000);
    expect(await db.select().from(blockLog).where(eq(blockLog.orderId, second.order.id))).toHaveLength(1);

    const third = await orderIn(s, busApi, busConditions);
    expect(third.order.details).toMatchObject({ seats: ["A07", "A08"] });
  });

  it("CH-02: hai đơn khác nhau giành cùng cặp ghế cùng lúc thì chỉ một đơn trả được", async () => {
    const s = await newSession();
    const a = await orderIn(s, movieApi, movieConditions);
    const b = await orderIn(s, movieApi, movieConditions);
    const results = await Promise.all([pay(s, a.order.id, 1), pay(s, b.order.id, 1)]);
    expect(results.map((r) => r.status).sort()).toEqual(["BLOCKED", "PAID"]);
    expect(await balance(s)).toBe(780_000);
    expect(await seatsOf(s)).toHaveLength(2);
  });

  it("XE-01 trên đơn cuối: đổi một giường sang tầng trên thì CHẶN, không ghi giường", async () => {
    const s = await newSession();
    const { order } = await orderIn(s, busApi, busConditions);
    const change = await db.transaction((tx) => busApi.applyPreset!(tx, order, "upper_deck"));
    if ("error" in change) throw new Error(change.error);
    await db.update(orders).set({ ...change, version: 2 }).where(eq(orders.id, order.id));
    const r = await pay(s, order.id, 2);
    expect(r.status).toBe("BLOCKED");
    expect(await balance(s)).toBe(1_000_000);
    expect(await seatsOf(s)).toEqual([]);
  });

  it("PH-01 trên đơn cuối: đổi sang suất lồng tiếng thì CHẶN, không ghi ghế", async () => {
    const s = await newSession();
    const { order } = await orderIn(s, movieApi, movieConditions);
    const change = await db.transaction((tx) => movieApi.applyPreset!(tx, order, "dubbed_show"));
    if ("error" in change) throw new Error(change.error);
    await db.update(orders).set({ ...change, version: 2 }).where(eq(orders.id, order.id));
    const r = await pay(s, order.id, 2);
    expect(r.status === "BLOCKED" && r.result.violations.map((v) => v.rule)).toEqual(["M6"]);
    expect(await seatsOf(s)).toEqual([]);
  });

  it("đặt lại phiên: xoá giường đã đặt, tìm lại đề xuất lại A04–A05", async () => {
    const s = await newSession();
    const { order } = await orderIn(s, busApi, busConditions);
    expect((await pay(s, order.id, 1)).status).toBe("PAID");
    await resetSession(s);
    expect(await db.select().from(seatBookings).where(and(eq(seatBookings.sessionId, s)))).toHaveLength(0);
    const again = await orderIn(s, busApi, busConditions);
    expect(again.order.details).toMatchObject({ seats: ["A04", "A05"] });
  });
});
