// Giao dịch đang làm lưu trên máy chủ, "Quay lại từ đầu", đặt lại phiên, MoMo đang chờ, nhà cung cấp sửa đơn cũ, đồng ý đổi ghế.
// Qua route thật trên database test; AI dùng đầu ra lưu sẵn của câu mẫu, MoMo giả lập bằng fetch (không gọi dịch vụ thật).
// Bị bỏ qua khi chưa có TEST_DATABASE_URL (xem tests/README.md).
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { cachedParse } from "@/core/samples";
import { SAMPLE_TEXT } from "@/components/scenarios";

vi.mock("@/core/parseRequest", () => ({
  parseRequest: async (_s: string, text: string) => {
    const raw = cachedParse(text);
    if (!raw) throw new Error(`câu lạ: ${text}`);
    return { ok: true, raw, source: "cache" };
  },
}));

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("giao dịch đang làm của phiên, bỏ lượt, đặt lại, MoMo, đổi ghế (database thật)", async () => {
  process.env.DATABASE_URL = TEST_DB; // không bao giờ chạm DATABASE_URL thật
  const { getDb } = await import("@/db");
  const { mandates, orders, transactions, wallets, seatBookings, bills, blockLog, momoAttempts, sessionFlows, datasetVersions } = await import("@/db/schema");
  const { createSession, createSessionTx } = await import("@/db/seed");
  const { cloneDataset, DEFAULT_DATASET } = await import("@/core/dataset");
  const { pay } = await import("@/core/wallet");
  const { startMomo, settleMomo } = await import("@/core/momo-pay");
  const route = {
    parse: (await import("@/app/api/mandate/parse/route")).POST,
    confirm: (await import("@/app/api/mandate/confirm/route")).POST,
    search: (await import("@/app/api/search/route")).POST,
    order: (await import("@/app/api/order/route")).POST,
    patch: (await import("@/app/api/order/route")).PATCH,
    verify: (await import("@/app/api/verify/route")).POST,
    flow: (await import("@/app/api/session/flow/route")).POST,
    save: (await import("@/app/api/session/flow/save/route")).POST,
    abandon: (await import("@/app/api/session/flow/abandon/route")).POST,
    reset: (await import("@/app/api/session/reset/route")).POST,
    markPaid: (await import("@/app/api/utility/mark-paid/route")).POST,
  };
  const db = getDb();

  // MoMo giả lập: tạo giao dịch trả payUrl; tra trạng thái theo `momoState` (1000 = đang chờ, 0 = đã trả).
  let momoState: { resultCode: number; amount?: number } = { resultCode: 1000 };
  const momoFetch = vi.fn(async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith("/create")) return new Response(JSON.stringify({ resultCode: 0, payUrl: `https://example.invalid/pay/${momoFetch.mock.calls.length}` }));
    if (u.endsWith("/query")) return new Response(JSON.stringify({ ...momoState, transId: 99, message: momoState.resultCode ? "Đang chờ" : "Thành công" }));
    return new Response(JSON.stringify({ resultCode: 0, message: "ok" })); // hoàn tiền
  });
  vi.stubGlobal("fetch", momoFetch);
  beforeEach(() => { momoState = { resultCode: 1000 }; });
  afterEach(() => momoFetch.mockClear());
  afterAll(async () => { vi.unstubAllGlobals(); await db.$client.end(); });
  const creates = () => momoFetch.mock.calls.filter(([u]) => String(u).endsWith("/create")).length;

  const call = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
    const res = await fn(new Request("http://localhost:3000/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res.status, json: await res.json() };
  };
  const balance = async (s: string) => (await db.select().from(wallets).where(eq(wallets.sessionId, s)))[0].balanceVnd;
  const txCount = async (s: string) => (await db.select().from(transactions).where(eq(transactions.sessionId, s))).length;
  const snapshot = async (s: string) => (await call(route.flow, { sessionId: s })).json;

  /** Câu mẫu → bản nháp → xác nhận → tìm → đơn (lựa chọn đầu, hoặc optionId). */
  async function toOrder(sessionId: string, text: string, opts: { optionId?: string; seatConsent?: unknown; fill?: Record<string, unknown> } = {}) {
    const d = await call(route.parse, { sessionId, text });
    expect(d.status, JSON.stringify(d.json)).toBe(200);
    const c = await call(route.confirm, { sessionId, mandateId: d.json.mandateId, conditions: { ...d.json.conditions, ...opts.fill } });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const s = await call(route.search, { sessionId, mandateId: d.json.mandateId });
    const optionId = opts.optionId ?? s.json.options[0].id;
    const o = await call(route.order, { sessionId, mandateId: d.json.mandateId, optionId, ...(opts.seatConsent ? { seatConsent: opts.seatConsent } : {}) });
    return { mandateId: d.json.mandateId as string, search: s.json, order: o };
  }

  it("phiên chưa có giao dịch (kể cả phiên cũ, chưa có dòng session_flows): không đoán đơn", async () => {
    const s = await createSession();
    const snap = await snapshot(s);
    expect(snap).toMatchObject({ epoch: 0, mandate: null, order: null, momo: null, momoPending: false });
    // Phiên có đơn đã trả trong lịch sử nhưng giao dịch đang làm đã bỏ: vẫn "chưa có đơn".
    const { order } = await toOrder(s, SAMPLE_TEXT.electricity);
    expect((await pay(s, order.json.id, 1)).status).toBe("PAID");
    const ab = await call(route.abandon, { sessionId: s, epoch: 0 });
    expect(ab.status).toBe(200);
    expect(await snapshot(s)).toMatchObject({ epoch: 1, mandate: null, order: null });
  });

  it("máy chủ ghi giao dịch đang làm ở từng bước; tab mới đọc được, phiên khác không thấy", async () => {
    const s = await createSession(), other = await createSession();
    const d = await call(route.parse, { sessionId: s, text: SAMPLE_TEXT.bus });
    let snap = await snapshot(s);
    expect(snap.mandate).toMatchObject({ mandateId: d.json.mandateId, status: "draft" });
    expect(snap.order).toBeNull();
    await call(route.confirm, { sessionId: s, mandateId: d.json.mandateId, conditions: d.json.conditions });
    const found = await call(route.search, { sessionId: s, mandateId: d.json.mandateId });
    const o = await call(route.order, { sessionId: s, mandateId: d.json.mandateId, optionId: found.json.options[0].id });
    snap = await snapshot(s);
    expect(snap.mandate.status).toBe("confirmed");
    expect(snap.order).toMatchObject({ id: o.json.id, version: 1, totalVnd: 840_000 });
    expect(snap.paid).toBe(false);
    expect(await snapshot(other)).toMatchObject({ mandate: null, order: null });
    // Bản nháp giao diện: lưu, đọc lại; phiên khác không đọc được bản của phiên này.
    const saved = await call(route.save, { sessionId: s, epoch: 0, tabId: "tab-a", ui: { text: "câu đang gõ", selected: "x" } });
    expect(saved.status).toBe(200);
    expect((await snapshot(s)).ui).toEqual({ text: "câu đang gõ", selected: "x" });
    expect((await snapshot(other)).ui).toBeNull();
    // Chọn lại ở bước 3 rồi tạo đơn mới: đơn cũ của lượt bị thay, tab cũ không trả được.
    const o2 = await call(route.order, { sessionId: s, mandateId: d.json.mandateId, optionId: found.json.options[1]?.id ?? found.json.options[0].id });
    expect((await snapshot(s)).order.id).toBe(o2.json.id);
    expect((await pay(s, o.json.id, 1)).status).toBe("ORDER_NOT_OPEN");
    expect(await balance(s)).toBe(5_000_000);
  });

  it("Quay lại từ đầu: đơn chưa trả và xác nhận cũ hết hiệu lực (kể cả từ tab cũ); bản lưu muộn bị từ chối; giữ số dư, biên nhận", async () => {
    const s = await createSession();
    const paidOne = await toOrder(s, SAMPLE_TEXT.water);
    expect((await pay(s, paidOne.order.json.id, 1)).status).toBe("PAID");
    const afterPaid = await balance(s);
    const { mandateId, order } = await toOrder(s, SAMPLE_TEXT.bus);
    const ab = await call(route.abandon, { sessionId: s, epoch: 0 });
    expect(ab.json).toMatchObject({ ok: true, epoch: 1 });
    // Tab cũ còn giữ đơn và xác nhận cũ:
    expect((await pay(s, order.json.id, 1)).status).toBe("ORDER_NOT_OPEN");
    expect((await startMomo(s, order.json.id, 1, "http://x")).status).toBe("ORDER_NOT_OPEN");
    expect(creates()).toBe(0);
    const again = await call(route.confirm, { sessionId: s, mandateId, conditions: (await db.select().from(mandates).where(eq(mandates.id, mandateId)))[0].conditions });
    expect(again.status).toBe(409);
    expect((await call(route.order, { sessionId: s, mandateId, optionId: "gcn_1930:A04+A05" })).status).toBe(409);
    // Tab cũ tự lưu muộn (epoch 0): bị từ chối, không hồi sinh giao dịch đã bỏ.
    const late = await call(route.save, { sessionId: s, epoch: 0, tabId: "old", ui: { text: SAMPLE_TEXT.bus } });
    expect(late.status).toBe(409);
    expect(late.json).toMatchObject({ code: "STALE_EPOCH", epoch: 1 });
    expect(await snapshot(s)).toMatchObject({ epoch: 1, mandate: null, order: null, ui: null });
    // Tab cũ bấm "Quay lại từ đầu" lần nữa với epoch cũ: không đụng giao dịch mới của tab khác.
    const fresh = await toOrder(s, SAMPLE_TEXT.movie);
    expect((await call(route.abandon, { sessionId: s, epoch: 0 })).status).toBe(409);
    expect((await snapshot(s)).order.id).toBe(fresh.order.json.id);
    // Số dư và biên nhận của lượt đã trả còn nguyên.
    expect(await balance(s)).toBe(afterPaid);
    expect(await txCount(s)).toBe(1);
  });

  it("đặt lại toàn bộ phiên (bộ tùy chỉnh): số dư, đơn, biên nhận, nhật ký chặn, ghế, công nợ về ban đầu; tab cũ không ghi được; phiên khác giữ nguyên", async () => {
    const ds = cloneDataset(DEFAULT_DATASET);
    ds.utility.bills = ds.utility.bills.map((b) => (b.billCode === "HDD-2610-004417" ? { ...b, amountVnd: 430_000 } : b));
    const { s, versionId } = await db.transaction(async (tx) => {
      const [v] = await tx.insert(datasetVersions).values({ data: ds, label: "thử đặt lại" }).returning();
      return { s: await createSessionTx(tx, v.id, v.data), versionId: v.id };
    });
    const other = await createSession();
    const otherBus = await toOrder(other, SAMPLE_TEXT.bus);
    expect((await pay(other, otherBus.order.json.id, 1)).status).toBe("PAID");

    const bus = await toOrder(s, SAMPLE_TEXT.bus);
    expect((await pay(s, bus.order.json.id, 1)).status).toBe("PAID");
    const elec = await toOrder(s, SAMPLE_TEXT.electricity);
    expect(elec.order.json.totalVnd).toBe(430_000); // hóa đơn của bộ tùy chỉnh
    await call(route.patch, { sessionId: s, orderId: elec.order.json.id, preset: "overcharge" });
    expect((await call(route.verify, { sessionId: s, orderId: elec.order.json.id })).json.verdict).toBe("BLOCK");
    expect((await db.select().from(blockLog).where(eq(blockLog.sessionId, s))).length).toBeGreaterThan(0);
    await call(route.save, { sessionId: s, epoch: 0, tabId: "a", ui: { text: "nháp" } });

    const r = await call(route.reset, { sessionId: s });
    expect(r.json).toMatchObject({ reset: true, epoch: 1 });
    expect(await balance(s)).toBe(5_000_000);
    expect(await txCount(s)).toBe(0);
    expect(await db.select().from(orders).where(eq(orders.sessionId, s))).toHaveLength(0);
    expect(await db.select().from(blockLog).where(eq(blockLog.sessionId, s))).toHaveLength(0);
    expect(await db.select().from(seatBookings).where(eq(seatBookings.sessionId, s))).toHaveLength(0);
    const [bill] = await db.select().from(bills).where(and(eq(bills.sessionId, s), eq(bills.billCode, "HDD-2610-004417")));
    expect(bill).toMatchObject({ status: "unpaid", amountVnd: 430_000 }); // về đúng bộ tùy chỉnh, không phải bộ mặc định
    expect(await snapshot(s)).toMatchObject({ epoch: 1, mandate: null, order: null, ui: null });
    // Ghế đã bán sẵn trong dữ liệu (A01, A06 của chuyến 19:30) vẫn bán; A04–A05 trống lại.
    const again = await toOrder(s, SAMPLE_TEXT.bus);
    expect(again.order.json.details.seats).toEqual(["A04", "A05"]);
    expect(again.search.options[0].data.seatMap.taken).toEqual(expect.arrayContaining(["A01", "A06"]));
    // Tab cũ lưu muộn bản nháp trước khi đặt lại: bị từ chối.
    expect((await call(route.save, { sessionId: s, epoch: 0, tabId: "a", ui: { text: "nháp cũ" } })).status).toBe(409);
    // Phiên khác không bị đụng.
    expect(await balance(other)).toBe(5_000_000 - 840_000);
    expect(await txCount(other)).toBe(1);
    const [sess] = await db.select().from(datasetVersions).where(eq(datasetVersions.id, versionId));
    expect(sess).toBeDefined();
  });

  it("MoMo đang chờ: bấm lại không tạo giao dịch mới; đặt lại / bỏ lượt bị từ chối; kết quả về lúc tab đóng vẫn ghi đúng", async () => {
    const s = await createSession();
    const { order } = await toOrder(s, SAMPLE_TEXT.electricity);
    const first = await startMomo(s, order.json.id, 1, "http://localhost:3000");
    expect(first.status).toBe("REDIRECT");
    expect(creates()).toBe(1);
    // Tải lại trang / bấm lần nữa: cùng giao dịch, không gọi tạo mới.
    const second = await startMomo(s, order.json.id, 1, "http://localhost:3000");
    expect(second).toMatchObject({ status: "REDIRECT", resumed: true, momoOrderId: (first as { momoOrderId: string }).momoOrderId });
    expect(creates()).toBe(1);
    // Tab vừa mở đọc được giao dịch đang chờ của đơn đang làm.
    const snap = await snapshot(s);
    expect(snap.momo).toMatchObject({ momoOrderId: (first as { momoOrderId: string }).momoOrderId, orderVersion: 1, amountVnd: 420_000 });
    expect(snap.momoPending).toBe(true);
    // Đặt lại phiên và "Quay lại từ đầu" kiểm tra trên máy chủ (tab gọi không cần biết có giao dịch chờ).
    const rs = await call(route.reset, { sessionId: s });
    expect(rs.status).toBe(409);
    expect(rs.json.code).toBe("MOMO_PENDING");
    expect((await call(route.abandon, { sessionId: s, epoch: 0 })).status).toBe(409);
    expect((await snapshot(s)).order.id).toBe(order.json.id);
    // MoMo báo đã trả (IPN) lúc tab đóng: ghi biên nhận một lần, lượt MoMo chuyển "paid", tab mở lại thấy đã trả.
    momoState = { resultCode: 0, amount: 420_000 };
    const ipn = await settleMomo((first as { momoOrderId: string }).momoOrderId, undefined);
    expect(ipn.status).toBe("PAID");
    const reopened = await snapshot(s);
    expect(reopened).toMatchObject({ paid: true, momo: null, momoPending: false });
    const [att] = await db.select().from(momoAttempts).where(eq(momoAttempts.sessionId, s));
    expect(att.status).toBe("paid");
    expect(await balance(s)).toBe(5_000_000); // MoMo thu, số dư ví thử nghiệm không đổi
    expect(await txCount(s)).toBe(1);
    // Giờ đặt lại được; IPN đến muộn lần nữa không ghi vào phiên đã đặt lại.
    expect((await call(route.reset, { sessionId: s })).status).toBe(200);
    expect((await settleMomo((first as { momoOrderId: string }).momoOrderId, undefined)).status).toBe("NOT_FOUND");
    expect(await txCount(s)).toBe(0);
    expect(await db.select().from(momoAttempts).where(eq(momoAttempts.sessionId, s))).toHaveLength(0);
  });

  it("nhà cung cấp sửa đơn trên bản cũ: 409 kèm đơn mới nhất, không ghi đè; ví/MoMo đọc phiên bản mới, không tự trả", async () => {
    const s = await createSession();
    const { order } = await toOrder(s, SAMPLE_TEXT.bus);
    const p1 = await call(route.patch, { sessionId: s, orderId: order.json.id, preset: "other_pair", baseVersion: 1 });
    expect(p1.status).toBe(200);
    expect(p1.json.after.version).toBe(2);
    const stale = await call(route.patch, { sessionId: s, orderId: order.json.id, preset: "add_fee", baseVersion: 1 });
    expect(stale.status).toBe(409);
    expect(stale.json).toMatchObject({ code: "ORDER_CONFLICT", order: { version: 2 } });
    // Ví vẫn cầm phiên bản 1: đơn đổi nhưng vẫn đúng mọi điều kiện -> báo đổi, không trừ tiền, không tạo MoMo.
    const w = await pay(s, order.json.id, 1);
    expect(w).toMatchObject({ status: "ORDER_CHANGED", currentVersion: 2, check: { verdict: "MATCH" } });
    const m = await startMomo(s, order.json.id, 1, "http://x");
    expect(m.status).toBe("ORDER_CHANGED");
    expect(creates()).toBe(0);
    expect(await txCount(s)).toBe(0);
    // Hóa đơn vừa được trả ở kênh khác (thay đổi trạng thái dịch vụ, đơn giữ phiên bản): chặn, không ghi nợ.
    const e = await toOrder(s, SAMPLE_TEXT.electricity);
    expect((await call(route.markPaid, { sessionId: s, orderId: e.order.json.id })).status).toBe(200);
    expect((await pay(s, e.order.json.id, 1)).status).toBe("BLOCKED");
    expect((await startMomo(s, e.order.json.id, 1, "http://x")).status).toBe("BLOCKED");
    expect(creates()).toBe(0);
    expect(await balance(s)).toBe(5_000_000);
  });

  it("đổi giường trái lời dặn: không đồng ý thì không tạo đơn; đồng ý thì chỉ đúng các giường đó được miễn, giá vẫn kiểm", async () => {
    const s = await createSession();
    const base = await toOrder(s, SAMPLE_TEXT.bus);
    const trip = base.search.options[0].data.tripId as string;
    const [m] = await db.select().from(mandates).where(eq(mandates.id, base.mandateId));
    const make = (optionId: string, seatConsent?: unknown) =>
      call(route.order, { sessionId: s, mandateId: base.mandateId, optionId, ...(seatConsent ? { seatConsent } : {}) });
    // A04 tầng dưới + B04 tầng trên, không cạnh nhau: chưa đồng ý -> lỗi B7.
    const no = await make(`${trip}:A04+B04`);
    expect(no.status).toBe(422);
    expect(no.json.error).toMatch(/tầng/);
    // Đồng ý cho tập giường khác: không miễn.
    expect((await make(`${trip}:A04+B04`, { seats: ["A04", "B05"], rules: ["B7", "B8"] })).status).toBe(422);
    // Đồng ý chỉ tầng (B7) nhưng còn lỗi cạnh nhau (B8): không miễn B8.
    expect((await make(`${trip}:A04+B04`, { seats: ["A04", "B04"], rules: ["B7"] })).json.error).toMatch(/cạnh nhau/);
    // Đồng ý đúng: đơn mang sự đồng ý, kiểm tra KHỚP, trả được.
    const ok = await make(`${trip}:A04+B04`, { seats: ["B04", "A04"], rules: ["B7", "B8", "B13"] });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.seatConsent).toMatchObject({ seats: ["A04", "B04"], rules: ["B7", "B8"], mandateVersion: m.version, scope: expect.stringContaining(trip) });
    expect((await call(route.verify, { sessionId: s, orderId: ok.json.id })).json.verdict).toBe("MATCH");
    // Nhà cung cấp đổi một giường lên tầng trên khác sau khi người dùng đồng ý: sự đồng ý cũ không dùng lại.
    const p = await call(route.patch, { sessionId: s, orderId: ok.json.id, preset: "upper_deck", baseVersion: 1 });
    expect(p.status).toBe(200);
    const changed = await pay(s, ok.json.id, 1);
    expect(changed.status).toBe("ORDER_CHANGED");
    expect(changed.status === "ORDER_CHANGED" && changed.check.violations.map((v) => v.rule)).toEqual(expect.arrayContaining(["B7"]));
    expect(await txCount(s)).toBe(0);
    // Đồng ý đổi giường không nới giá: chuyến có giá tầng trên khác vẫn bị kiểm giá.
    const ok2 = await make(`${trip}:A04+B04`, { seats: ["A04", "B04"], rules: ["B7", "B8"] });
    expect((await pay(s, ok2.json.id, 1)).status).toBe("PAID");
    expect(await balance(s)).toBe(5_000_000 - 840_000);
    // Giường vừa bán ở tab khác: đồng ý cũng không tạo được đơn cho giường đó.
    const taken = await make(`${trip}:A04+B04`, { seats: ["A04", "B04"], rules: ["B7", "B8"] });
    expect(taken.status).toBe(409); // giấy ủy quyền đã dùng
    expect((await db.select().from(seatBookings).where(eq(seatBookings.sessionId, s))).map((r) => r.seatCode).sort()).toEqual(["A04", "B04"]);
  });

  it("đổi ghế phim không cạnh nhau: đồng ý thì KHỚP; giá vé vẫn áp; xác nhận lại điều kiện mới làm đơn cũ hết hiệu lực", async () => {
    const s = await createSession();
    const base = await toOrder(s, SAMPLE_TEXT.movie);
    const show = base.search.options[0].data.showId as string;
    const make = (optionId: string, seatConsent?: unknown) =>
      call(route.order, { sessionId: s, mandateId: base.mandateId, optionId, ...(seatConsent ? { seatConsent } : {}) });
    expect((await make(`${show}:A1+C5`)).status).toBe(422);
    const ok = await make(`${show}:A1+C5`, { seats: ["A1", "C5"], rules: ["M9"] });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect((await call(route.verify, { sessionId: s, orderId: ok.json.id })).json.verdict).toBe("MATCH");
    // Sửa điều kiện (phiên bản mới): đơn theo điều kiện cũ bị hủy, sự đồng ý gắn phiên bản cũ không dùng được.
    const [m] = await db.select().from(mandates).where(eq(mandates.id, base.mandateId));
    const c = await call(route.confirm, { sessionId: s, mandateId: base.mandateId, conditions: { ...m.conditions, timeTo: "23:30" } });
    expect(c.json.version).toBe(2);
    expect((await pay(s, ok.json.id, 1)).status).toBe("ORDER_NOT_OPEN");
    const [o] = await db.select().from(orders).where(eq(orders.id, ok.json.id));
    expect(o.status).toBe("cancelled");
    expect((await snapshot(s)).order).toBeNull();
    // Session flows có đúng một dòng cho phiên.
    expect(await db.select().from(sessionFlows).where(eq(sessionFlows.sessionId, s))).toHaveLength(1);
  });
});
