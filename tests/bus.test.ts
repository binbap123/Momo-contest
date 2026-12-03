// Vé xe khách liên tỉnh: các ca nghiệm thu OK-01, XE-01, XE-02, CH-04 và các quy tắc B0–B12 (phần không cần database).
// Phần cần database (live.recheck / fulfil trên seat_bookings) nằm ở bus.db.test.ts.
import { describe, expect, it } from "vitest";
import { Conditions } from "@/core/mandate";
import { normalizeParsed, parseSeatPrefs, type ParsedRaw } from "@/core/normalize";
import type { OrderRow } from "@/db/schema";
import type { Tx } from "@/db";
import { verify } from "@/core/verify";
import {
  adjacentPairs, arePairAdjacent, isAdjacentGroup, layoutById, layouts, resolveCity, tripById, trips,
} from "@/services/bus/data";
import { checkBusSeatChoice, escalateHits, parseBusOptionId, searchBus } from "@/services/bus/search";
import { BUS_PRESETS, busApi, orderFor } from "@/services/bus/api";
import type { BusOrderDetails } from "@/services/bus/rules";
import { NOW, busConditions, mandate, order } from "./fixtures";

type BusCond = Extract<Conditions, { service: "bus" }>;

// Lệnh mẫu (đặc tả 4.1): "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau,
// tối đa 900.000đ cả hai vé. Sau 21 giờ thì hỏi tôi."
const sample: BusCond = { ...(busConditions as BusCond), escalateIf: ["after:21:00"] };
const DATE = sample.date;
const T1930 = tripById("gcn_1930")!;
const T2230 = tripById("bxl_2230")!;
const LOWER_1930 = layoutById(T1930.layoutId)!.seats.filter((s) => s.deck === "lower").map((s) => s.code);

const busMandate = (c: BusCond = sample) => mandate({ conditions: c });
const busOrder = (seats: string[], trip = T1930, over: Partial<OrderRow> = {}) =>
  order({ ...orderFor(trip, DATE, seats), ...over } as Partial<OrderRow>);
const run = (o: OrderRow, m = busMandate()) => verify({ mandate: m, order: o, now: NOW });
const rules = (o: OrderRow, m = busMandate()) => run(o, m).violations.map((v) => v.rule);

/** Transaction giả: seat_bookings trả về `rows`, đủ cho search/buildOrder/applyPreset mà không cần database. */
function fakeTx(rows: { showId: string; seatCode: string }[] = []): Tx {
  return { select: () => ({ from: () => ({ where: async () => rows }) }) } as unknown as Tx;
}
const booked = (tripId: string, seats: string[]) => seats.map((seatCode) => ({ showId: `${tripId}@${DATE}`, seatCode }));

async function edited(preset: string, base = busOrder(["A04", "A05"]), tx = fakeTx()) {
  const change = await busApi.applyPreset!(tx, base, preset);
  if ("error" in change) throw new Error(change.error);
  return { ...base, ...change } as OrderRow;
}

// ---------------------------------------------------------------- Danh mục

describe("danh mục xe (đặc tả mục 8)", () => {
  it("ít nhất hai chuyến cùng tuyến có bố trí ghế khác nhau", () => {
    const route = trips.filter((t) => t.origin === "hcm" && t.destination === "dalat");
    expect(route.length).toBeGreaterThanOrEqual(2);
    expect(new Set(route.map((t) => t.layoutId)).size).toBeGreaterThanOrEqual(2);
    expect(layouts.every((l) => l.seats.some((s) => s.deck === "lower") && l.seats.some((s) => s.deck === "upper"))).toBe(true);
  });

  it("bí danh thành phố: TP.HCM, Sài Gòn, tp hcm cùng một nơi", () => {
    expect(["TP.HCM", "Sài Gòn", "tp hcm", "HCM"].map((t) => resolveCity(t)?.id)).toEqual(["hcm", "hcm", "hcm", "hcm"]);
    expect(resolveCity("Đà Lạt")?.id).toBe("dalat");
    expect(resolveCity("Hà Nội")).toBeUndefined();
  });

  it("cặp kề nhau cùng tầng, cùng hàng, cùng phía lối đi", () => {
    for (const l of layouts) {
      for (const [a, b] of adjacentPairs[l.id]) {
        const [x, y] = [a, b].map((c) => l.seats.find((s) => s.code === c)!);
        expect([x.deck, x.row, x.side]).toEqual([y.deck, y.row, y.side]);
      }
    }
  });

  it("hai mã liên tiếp có thể ở hai phía lối đi: không suy cạnh nhau từ mã", () => {
    // Bố trí 2|1: A01–A02 kề nhau, A02–A03 cách lối đi
    expect(arePairAdjacent("sleeper_2_1", "A01", "A02")).toBe(true);
    expect(arePairAdjacent("sleeper_2_1", "A02", "A03")).toBe(false);
    // Bố trí 1|2: ngược lại
    expect(arePairAdjacent("sleeper_1_2", "A01", "A02")).toBe(false);
    expect(arePairAdjacent("sleeper_1_2", "A02", "A03")).toBe(true);
    // Khác tầng không bao giờ kề nhau
    expect(isAdjacentGroup(layoutById("sleeper_2_1")!, ["A01", "B02"])).toBe(false);
  });
});

// ---------------------------------------------------------------- Chuẩn hoá lệnh

describe("chuẩn hoá lệnh xe: tra bí danh thành phố", () => {
  const raw: ParsedRaw = {
    service: "bus", origin: "Sài Gòn", destination: "Đà Lạt", date_text: "tối thứ Sáu", time_text: null,
    quantity: 2, budget_text: "tối đa 900.000đ", budget_vnd_guess: null,
    seat_text: "hai giường tầng dưới cạnh nhau", escalate_text: "Sau 21 giờ thì hỏi tôi", missing: [],
  };

  it("bí danh đổi ra tên chuẩn và tô vàng để người dùng kiểm tra", () => {
    const d = normalizeParsed(raw, { now: NOW });
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ origin: "TP.HCM", destination: "Đà Lạt" });
    expect(d.assumptions).toContain("origin");
    expect(d.assumptions).not.toContain("destination"); // đã đúng tên chuẩn
  });

  it("lệnh đã chuẩn hoá tìm ra chuyến OK-01", () => {
    const d = normalizeParsed(raw, { now: NOW });
    const c = Conditions.parse(d.conditions) as BusCond;
    expect(searchBus(c, {}, NOW).options[0]?.tripId).toBe("gcn_1930"); // ngày tính theo NOW nên tìm cũng theo NOW
  });

  it("thành phố không có trong danh mục thì hỏi lại ngay, kèm danh sách để chọn", () => {
    const d = normalizeParsed({ ...raw, destination: "Hà Nội" }, { now: NOW });
    expect(d.missing).toContain("destination");
    expect(d.conditions).not.toHaveProperty("destination");
    expect(d.choices?.destination?.map((x) => x.id)).toEqual(["TP.HCM", "Đà Lạt", "Vũng Tàu", "Cần Thơ"]);
  });

  it("thiếu điểm đi thì hỏi lại", () => {
    expect(normalizeParsed({ ...raw, origin: null }, { now: NOW }).missing).toContain("origin");
  });
});

// ---------------------------------------------------------------- Tìm chuyến

describe("tìm chuyến", () => {
  it("OK-01: lệnh mẫu ra đúng chuyến 19:30, giường A04–A05, 840.000đ", () => {
    const r = searchBus(sample);
    expect(r.options).toHaveLength(1);
    expect(r.options[0]).toMatchObject({ tripId: "gcn_1930", seats: ["A04", "A05"], totalVnd: 840_000, escalate: [] });
  });

  it("chuyến bị loại kèm lý do: 08:00 ngoài khung giờ, 20:15 vượt ngân sách", () => {
    const r = searchBus(sample);
    const why = Object.fromEntries(r.excluded.map((e) => [e.tripId, e.reasons.map((x) => x.rule)]));
    expect(why).toEqual({ gcn_0800: ["B4"], bxl_2015: ["C2"] });
  });

  it("bỏ qua giường đã bán sẵn và giường đã đặt trong phiên", () => {
    expect(T1930.sold).toContain("A01"); // nên cặp A01–A02 không được đề xuất
    expect(searchBus(sample, { gcn_1930: ["A04"] }).options[0].seats).toEqual(["A07", "A08"]);
  });

  it("XE-02: chỉ còn chuyến sau 21 giờ thì hỏi, không đề xuất", () => {
    const r = searchBus(sample, { gcn_1930: LOWER_1930 });
    expect(r.options).toHaveLength(0);
    expect(r.escalated.map((o) => o.tripId)).toEqual(["bxl_2230"]);
    expect(r.escalated[0].escalate).toEqual(["21:00"]);
  });

  it("không dặn phải hỏi thì chuyến 22:30 là lựa chọn bình thường", () => {
    const r = searchBus({ ...sample, escalateIf: [] });
    expect(r.options.map((o) => o.tripId)).toEqual(["gcn_1930", "bxl_2230"]);
    expect(r.escalated).toHaveLength(0);
  });

  it("lọc theo nhà xe đã cho phép", () => {
    const r = searchBus({ ...sample, escalateIf: [], operatorIds: ["op_bien_xanh"] });
    expect(r.options.map((o) => o.tripId)).toEqual(["bxl_2230"]);
  });

  it("không cần cạnh nhau, tầng nào cũng được: lấy giường rẻ nhất", () => {
    const r = searchBus({ ...sample, seatsAdjacent: false, deck: "any", departFrom: "08:00", departTo: "08:00" });
    expect(r.options[0]).toMatchObject({ tripId: "gcn_0800", seats: ["B01", "B02"], totalVnd: 700_000 });
  });

  it("tuyến không có trong danh mục thì không ra chuyến nào", () => {
    const r = searchBus({ ...sample, destination: "Hà Nội" });
    expect([r.options, r.escalated, r.excluded]).toEqual([[], [], []]);
  });
});

// ---------------------------------------------------------------- Quy tắc đơn cuối

describe("quy tắc vé xe", () => {
  it("OK-01: đơn đúng thì KHỚP", () => {
    expect(run(busOrder(["A04", "A05"]))).toEqual({ verdict: "MATCH", violations: [] });
  });

  it("XE-01: đổi một giường sang tầng trên thì CHẶN dù giữ nguyên tổng, ghi cả giường yêu cầu lẫn thực tế", () => {
    const o = busOrder(["A04", "B05"]);
    expect(o.totalVnd).toBe(840_000);
    const r = run(o);
    expect(r.verdict).toBe("BLOCK");
    const b7 = r.violations.find((v) => v.rule === "B7")!;
    expect(b7.expected).toBe("2 giường tầng dưới");
    expect(b7.actual).toContain("B05 (tầng trên");
    expect(b7.reason).toContain("B05");
  });

  it("hai giường mã liên tiếp nhưng cách lối đi thì CHẶN (B8)", () => {
    expect(rules(busOrder(["A08", "A09"]))).toEqual(["B8"]);
  });

  it("CH-04: đổi sang cặp khác vẫn thỏa mọi điều kiện thì KHỚP, đơn ghi mã giường thực tế", () => {
    const o = busOrder(["A07", "A08"]);
    expect(run(o).verdict).toBe("MATCH");
    expect((o.details as BusOrderDetails).seats).toEqual(["A07", "A08"]);
    expect(o.lines.map((l) => l.code)).toEqual(["A07", "A08"]);
  });

  it("XE-02 ở đơn cuối: chuyến sau 21 giờ thì CẦN LÀM RÕ (B11)", () => {
    const r = run(busOrder(["A02", "A03"], T2230));
    expect(r.verdict).toBe("CLARIFY");
    expect(r.violations.map((v) => v.rule)).toEqual(["B11"]);
    expect(r.violations[0].reason).toContain("22:30");
  });

  it("CHẶN luôn thắng CẦN LÀM RÕ: chuyến sau 21 giờ và sai tầng", () => {
    const r = run(busOrder(["B02", "B03"], T2230));
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.map((v) => v.rule)).toEqual(["B7", "B11"]);
  });

  it("đơn thiếu mã giường thì CẦN LÀM RÕ (B0)", () => {
    const r = run(order({ details: { tripId: "gcn_1930", date: DATE } }));
    expect(r.verdict).toBe("CLARIFY");
    expect(r.violations[0]).toMatchObject({ rule: "B0", actual: "thiếu seats" });
  });

  it("mã chuyến hoặc mã giường không có thật thì CHẶN (B1)", () => {
    expect(rules(order({ details: { tripId: "xe_ma", date: DATE, seats: ["A04", "A05"] } }))).toContain("B1");
    expect(rules(order({ details: { tripId: "gcn_1930", date: DATE, seats: ["A04", "Z99"] } }))).toContain("B1");
  });

  it("sai ngày đi thì CHẶN (B3)", () => {
    const o = order({ ...orderFor(T1930, "2026-11-28", ["A04", "A05"]) } as Partial<OrderRow>);
    expect(rules(o)).toEqual(["B3"]);
  });

  it("sai số vé thì CHẶN (B6)", () => {
    expect(rules(busOrder(["A04"]))).toEqual(["B6"]);
  });

  it("giá dòng vé khác danh mục thì CHẶN (B9)", () => {
    const base = busOrder(["A04", "A05"]);
    const lines = base.lines.map((l, i) => (i === 0 ? { ...l, amountVnd: 400_000 } : l));
    expect(rules(order({ ...base, lines, totalVnd: 820_000 }))).toEqual(["B9"]);
  });

  it("tiền về nhà xe khác nhà xe chạy chuyến thì CHẶN (B10)", () => {
    expect(rules(busOrder(["A04", "A05"], T1930, { payeeId: "payee_bus_bien_xanh" }))).toEqual(["B10"]);
  });

  it("CH-01: người nhận ngoài danh bạ hoặc phí chưa duyệt thì CHẶN bất kể tổng", () => {
    expect(rules(busOrder(["A04", "A05"], T1930, { payeeId: "tk_la" }))).toEqual(["C3"]);
    const base = busOrder(["A04", "A05"]);
    const lines = [...base.lines, { kind: "fee" as const, code: "x", label: "Phí giữ chỗ", amountVnd: 10_000 }];
    expect(rules(order({ ...base, lines, totalVnd: 850_000 }))).toEqual(["C4"]);
  });

  it("điều kiện phải hỏi mà máy không hiểu thì CẦN LÀM RÕ (B12)", () => {
    const r = run(busOrder(["A04", "A05"]), busMandate({ ...sample, escalateIf: ["nếu trời mưa"] }));
    expect(r.verdict).toBe("CLARIFY");
    expect(r.violations.map((v) => v.rule)).toEqual(["B12"]);
  });

  it("mốc phải hỏi: đúng 21:00 chưa tính là sau 21 giờ", () => {
    expect(escalateHits(sample, { ...T2230, departAt: "21:00" })).toEqual([]);
    expect(escalateHits(sample, T2230)).toEqual(["21:00"]);
  });
});

// ---------------------------------------------------------------- Nối vào route search/order

describe("busApi (transaction giả, không cần database)", () => {
  it("search: một chuyến đạt thì found, nêu giường và tổng tiền", async () => {
    const r = await busApi.search(fakeTx(), busMandate());
    expect(r.status).toBe("found");
    expect(r.options.map((o) => o.id)).toEqual(["gcn_1930:A04+A05"]);
    expect(r.message).toContain("A04, A05");
  });

  it("search XE-02: hết cặp giường trước 21 giờ thì stop và hỏi", async () => {
    const r = await busApi.search(fakeTx(booked("gcn_1930", LOWER_1930)), busMandate());
    expect(r.status).toBe("stop");
    expect(r.options).toHaveLength(0);
    expect(r.message).toContain("Bạn đã dặn phải hỏi trước");
  });

  it("search: nhiều chuyến đạt thì choose", async () => {
    expect((await busApi.search(fakeTx(), busMandate({ ...sample, escalateIf: [] }))).status).toBe("choose");
  });

  it("buildOrder: dựng đơn từ danh mục, đúng nhà xe nhận tiền", async () => {
    const o = await busApi.buildOrder(fakeTx(), busMandate(), "gcn_1930:A04+A05");
    expect(o).toMatchObject({ payeeId: "payee_bus_gio_cao_nguyen", totalVnd: 840_000,
      details: { tripId: "gcn_1930", date: DATE, seats: ["A04", "A05"] } });
  });

  it("buildOrder: không tin mã lựa chọn ngoài kết quả tìm, kể cả chuyến phải hỏi", async () => {
    expect(await busApi.buildOrder(fakeTx(), busMandate(), "gcn_1930:A01+A02")).toHaveProperty("error");
    const late = await busApi.buildOrder(fakeTx(booked("gcn_1930", LOWER_1930)), busMandate(), "bxl_2230:A02+A03");
    expect("error" in late && late.error).toContain("phải hỏi");
  });

  it("buildOrder: giường vừa được đặt trong phiên thì không tạo đơn được", async () => {
    expect(await busApi.buildOrder(fakeTx(booked("gcn_1930", ["A05"])), busMandate(), "gcn_1930:A04+A05")).toHaveProperty("error");
  });
});

describe("kịch bản sửa đơn của bảng nhà cung cấp", () => {
  it("có đủ các kịch bản đã khai báo", () => {
    expect(Object.keys(BUS_PRESETS)).toEqual(
      ["upper_deck", "other_pair", "across_aisle", "later_trip", "add_fee", "foreign_payee", "drop_seats", "other_operator", "back_of_bus",
        "price_up", "price_down", "uneven_price"]);
  });

  it("uneven_price: vé đầu +50.000đ, vé sau -40.000đ (tổng 850.000đ, một vé 470.000đ)", async () => {
    const o = await edited("uneven_price");
    expect(o.lines.filter((l) => l.kind === "ticket").map((l) => l.amountVnd)).toEqual([470_000, 380_000]);
    expect(o.totalVnd).toBe(850_000);
  });

  it("upper_deck (XE-01): CHẶN, tổng giữ nguyên", async () => {
    const o = await edited("upper_deck");
    expect(o.totalVnd).toBe(840_000);
    expect(run(o).verdict).toBe("BLOCK");
    expect(rules(o)).toContain("B7");
  });

  it("other_pair (CH-04): cặp khác vẫn hợp lệ thì KHỚP, giường thực tế khác giường ban đầu", async () => {
    const o = await edited("other_pair");
    expect((o.details as BusOrderDetails).seats).not.toEqual(["A04", "A05"]);
    expect(run(o).verdict).toBe("MATCH");
  });

  it("other_pair không chọn giường đã có người đặt", async () => {
    const o = await edited("other_pair", busOrder(["A04", "A05"]), fakeTx(booked("gcn_1930", ["A07"])));
    expect((o.details as BusOrderDetails).seats).not.toContain("A07");
  });

  it("across_aisle: CHẶN vì không cạnh nhau", async () => {
    expect(rules(await edited("across_aisle"))).toContain("B8");
  });

  it("later_trip: chuyến 22:30 thì CẦN LÀM RÕ theo lời dặn", async () => {
    const o = await edited("later_trip");
    expect((o.details as BusOrderDetails).tripId).toBe("bxl_2015"); // muộn hơn gần nhất còn cặp giường
    // 20:15 chưa chạm mốc 21 giờ nhưng vượt ngân sách
    expect(rules(o)).toContain("C2");
    const o2 = await edited("later_trip", o);
    expect((o2.details as BusOrderDetails).tripId).toBe("bxl_2230");
    expect(run(o2).verdict).toBe("CLARIFY");
  });

  it("add_fee, foreign_payee: CHẶN (CH-01)", async () => {
    expect(rules(await edited("add_fee"))).toEqual(["C4"]);
    expect(rules(await edited("foreign_payee"))).toEqual(["C3"]);
  });

  it("drop_seats: CẦN LÀM RÕ (B0)", async () => {
    expect(run(await edited("drop_seats")).verdict).toBe("CLARIFY");
  });

  it("kịch bản không có thì báo lỗi", async () => {
    expect(await busApi.applyPreset!(fakeTx(), busOrder(["A04", "A05"]), "doi_mau_xe")).toHaveProperty("error");
  });
});

// ---------------------------------------------------------------- Nhà xe và vị trí giường đã dặn (đặc tả 4.1)

describe("dặn nhà xe", () => {
  const raw: ParsedRaw = {
    service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "tối thứ Sáu", time_text: "tối", quantity: 2,
    budget_text: "tối đa 900.000đ", seat_text: "hai giường tầng dưới cạnh nhau", missing: [],
  };
  const parse = (operator_text: string | null) => normalizeParsed({ ...raw, operator_text }, { now: NOW });

  it("tên nhà xe ra mã; nhiều nhà xe; không nói hoặc 'nào cũng được' = mọi nhà xe", () => {
    expect(parse("xe Biển Xanh").conditions.operatorIds).toEqual(["op_bien_xanh"]);
    expect(parse("Gió Cao Nguyên hoặc Biển Xanh Lam").conditions.operatorIds).toEqual(["op_gio_cao_nguyen", "op_bien_xanh"]);
    expect(parse(null).conditions.operatorIds).toBeNull();
    expect(parse("nhà xe nào cũng được").conditions.operatorIds).toBeNull();
  });

  it("nhà xe không có trong danh mục thì hỏi lại kèm danh sách, không bỏ qua", () => {
    const d = parse("Phương Lam");
    expect(d.missing).toContain("operatorIds");
    expect(d.choices?.operatorIds?.map((x) => x.id)).toEqual(["op_gio_cao_nguyen", "op_bien_xanh"]);
  });

  it("chỉ tìm chuyến của nhà xe đã dặn", () => {
    const r = searchBus({ ...sample, escalateIf: [], operatorIds: ["op_bien_xanh"] });
    expect(r.options.map((o) => o.tripId)).toEqual(["bxl_2230"]);
  });

  it("đơn của nhà xe khác thì CHẶN (B5), kể cả khi thẻ ghi tên thay cho mã", () => {
    expect(rules(busOrder(["A04", "A05"]), busMandate({ ...sample, operatorIds: ["op_bien_xanh"] }))).toEqual(["B5"]);
    expect(rules(busOrder(["A04", "A05"]), busMandate({ ...sample, operatorIds: ["Biển Xanh Lam"] }))).toEqual(["B5"]);
    expect(run(busOrder(["A04", "A05"]), busMandate({ ...sample, operatorIds: ["op_gio_cao_nguyen"] })).verdict).toBe("MATCH");
  });

  it("kịch bản đổi sang nhà xe khác thì CHẶN (B5)", async () => {
    const o = await edited("other_operator");
    expect((o.details as BusOrderDetails).tripId).toBe("bxl_2015"); // nhà xe khác, giờ gần nhất
    expect(rules(o, busMandate({ ...sample, operatorIds: ["op_gio_cao_nguyen"] }))).toContain("B5");
  });
});

describe("dặn vị trí giường", () => {
  it("đọc lời dặn: khu vực, cửa sổ/lối đi; cụm máy không kiểm được thì giữ lại để hỏi", () => {
    expect(parseSeatPrefs("hai giường tầng dưới cạnh nhau, cuối xe, cạnh cửa sổ", "bus")).toEqual({ zone: "back", position: "window" });
    expect(parseSeatPrefs("giường gần lối đi ở đầu xe", "bus")).toEqual({ zone: "front", position: "aisle" });
    expect(parseSeatPrefs("hai giường cạnh nhau", "bus")).toEqual({});
    expect(parseSeatPrefs("giường xa nhà vệ sinh", "bus")).toEqual({ seatNote: "xa nhà vệ sinh" });
  });

  it("dặn cuối xe: đề xuất cặp giường ở cuối xe; đơn ở đầu xe thì CHẶN (B13)", () => {
    const r = searchBus({ ...sample, zone: "back" });
    expect(r.options[0]).toMatchObject({ tripId: "gcn_1930", seats: ["A13", "A14"] });
    const v = run(busOrder(["A04", "A05"]), busMandate({ ...sample, zone: "back" }));
    expect(v.violations.map((x) => x.rule)).toEqual(["B13"]);
    expect(v.violations[0].reason).toContain("đầu xe");
  });

  it("dặn cạnh lối đi (1 giường): đề xuất giường sát lối đi; giường sát cửa sổ thì CHẶN (B14)", () => {
    const one = { ...sample, quantity: 1, seatsAdjacent: false, position: "aisle" as const };
    expect(searchBus(one).options[0].seats).toEqual(["A02"]); // A01 đã bán; A02 sát lối đi
    expect(rules(busOrder(["A04"]), busMandate(one))).toEqual(["B14"]); // A04 sát cửa sổ
    expect(run(busOrder(["A05"]), busMandate(one)).verdict).toBe("MATCH");
  });

  it("đặt 2 giường cạnh nhau và dặn cửa sổ: cặp có một giường sát cửa sổ là đạt", () => {
    expect(run(busOrder(["A04", "A05"]), busMandate({ ...sample, position: "window" })).verdict).toBe("MATCH");
  });

  it("lời dặn máy không kiểm được thì CẦN LÀM RÕ (B15)", () => {
    const v = run(busOrder(["A04", "A05"]), busMandate({ ...sample, seatNote: "xa nhà vệ sinh" }));
    expect(v.verdict).toBe("CLARIFY");
    expect(v.violations.map((x) => x.rule)).toEqual(["B15"]);
  });

  it("kịch bản dời xuống cuối xe: hợp lệ nếu không dặn, CHẶN (B13) nếu đã dặn đầu xe", async () => {
    const o = await edited("back_of_bus");
    expect((o.details as BusOrderDetails).seats).toEqual(["A13", "A14"]);
    expect(run(o).verdict).toBe("MATCH");
    expect(rules(o, busMandate({ ...sample, zone: "front" }))).toEqual(["B13"]);
  });
});

// ---------------------------------------------------------------- Chuyến đã khởi hành / đã ngừng bán (B16)

describe("chuyến đã khởi hành hoặc đã ngừng bán", () => {
  /** Một thời điểm theo giờ Việt Nam. */
  const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);

  it("21:00 cùng ngày: chuyến 19:30 đã khởi hành thì bị loại kèm lý do, không đề xuất", () => {
    const r = searchBus(sample, {}, at(DATE, "21:00"));
    const why = Object.fromEntries(r.excluded.map((e) => [e.tripId, e.reasons.map((x) => x.rule)]));
    expect(why.gcn_1930).toEqual(["B16"]);
    expect(r.excluded.find((e) => e.tripId === "gcn_1930")?.reasons[0].reason).toContain("đã khởi hành");
    expect(r.options).toHaveLength(0);
    expect(r.escalated.map((o) => o.tripId)).toEqual(["bxl_2230"]); // còn chuyến 22:30 nhưng sau 21 giờ: phải hỏi
  });

  it("19:10 cùng ngày: trong vòng 30 phút trước giờ chạy thì đã ngừng bán", () => {
    const r = searchBus(sample, {}, at(DATE, "19:10"));
    const why = r.excluded.find((e) => e.tripId === "gcn_1930")?.reasons;
    expect(why?.map((x) => x.rule)).toEqual(["B16"]);
    expect(why?.[0].reason).toContain("ngừng bán");
  });

  it("đúng mốc 30 phút trước giờ chạy vẫn còn bán; sáng cùng ngày thì bình thường", () => {
    expect(searchBus(sample, {}, at(DATE, "19:00")).options.map((o) => o.tripId)).toEqual(["gcn_1930"]);
    expect(searchBus(sample, {}, at(DATE, "07:00")).options.map((o) => o.tripId)).toEqual(["gcn_1930"]);
  });

  it("đơn cuối của chuyến đã ngừng bán thì CHẶN (B16) khi kiểm tra và khi duyệt", () => {
    const o = busOrder(["A04", "A05"]);
    // Giấy ủy quyền không đặt hạn để chỉ xét giờ chạy (mẫu chung hết hạn từ 25/11 nên C1 sẽ chặn trước).
    const m = mandate({ conditions: { ...sample, escalateIf: [] }, expiresAt: null });
    const check = (now: Date) => verify({ mandate: m, order: o, now });
    expect(check(at(DATE, "19:00")).verdict).toBe("MATCH");
    const late = check(at(DATE, "19:20"));
    expect(late.verdict).toBe("BLOCK");
    expect(late.violations.map((x) => x.rule)).toEqual(["B16"]);
  });

  it("vé của ngày đã qua thì CHẶN (B16)", () => {
    const past = "2026-11-20"; // trước NOW (25/11/2026)
    const o = order({ ...orderFor(T1930, past, ["A04", "A05"]) } as Partial<OrderRow>);
    expect(rules(o, busMandate({ ...sample, date: past }))).toEqual(["B16"]);
  });

  it("câu lệnh ghi một ngày đã qua thì hỏi lại ngày, gợi ý hôm nay", () => {
    const raw: ParsedRaw = { service: "bus", origin: "Sài Gòn", destination: "Đà Lạt", date_text: "20/11/2026", time_text: "tối",
      quantity: 2, budget_text: "tối đa 900k", missing: [] };
    const d = normalizeParsed(raw, { now: NOW });
    expect(d.missing).toContain("date");
    expect(d.conditions).not.toHaveProperty("date");
    expect(d.choices?.date?.[0].id).toBe("2026-11-25");
    expect(normalizeParsed({ ...raw, date_text: "hôm nay" }, { now: NOW }).conditions.date).toBe("2026-11-25");
  });
});

// Sơ đồ giường: người dùng đổi giường AI gợi ý; máy chủ kiểm lại bằng cùng bộ quy tắc trước khi tạo đơn cuối.
describe("vé xe: người dùng tự chọn giường trên sơ đồ", () => {
  const trip = tripById("gcn_1930")!; // bố trí 2|1, đã bán A01, A06, B01; giá 420.000đ mỗi giường
  const free = new Set(trip.sold);
  const pick = (codes: string[], c: BusCond = sample) => checkBusSeatChoice(c, trip, free, codes);
  const err = (codes: string[], c?: BusCond) => { const r = pick(codes, c); return "error" in r ? r.error : null; };

  it("mã lựa chọn mang chuyến và giường", () => {
    expect(parseBusOptionId("gcn_1930:A07+a08")).toEqual({ tripId: "gcn_1930", seats: ["A07", "A08"] });
    expect(parseBusOptionId("gcn_1930:")).toEqual({ tripId: "gcn_1930", seats: [] });
    expect(parseBusOptionId("../x")).toBeNull();
  });

  it("giường hợp lệ: đủ số, tầng dưới, cạnh nhau, trong ngân sách", () => {
    expect(err(["A07", "A08"])).toBeNull();
  });

  it("chặn: thiếu số giường, trùng, không có trên xe, đã bán, khác tầng, cách lối đi, vượt ngân sách", () => {
    expect(err(["A07"])).toMatch(/2 vé/);
    expect(err(["A07", "A07"])).toMatch(/hai lần/);
    expect(err(["Z99", "A07"])).toMatch(/không có trên xe/);
    expect(err(["A01", "A02"])).toMatch(/đã có người đặt/);
    expect(err(["B07", "B08"])).toMatch(/tầng/);
    expect(err(["A08", "A09"])).toMatch(/không nằm cạnh nhau/);
    expect(err(["A07", "A08"], { ...sample, budget: { op: "lt", amountVnd: 840_000 } })).toMatch(/vượt ngân sách/);
  });

  it("tạo đơn từ giường người dùng chọn; giường sai thì báo lỗi, không tạo đơn", async () => {
    const m = busMandate();
    const ok = await busApi.buildOrder(fakeTx(), m, "gcn_1930:A10+A11");
    expect("error" in ok ? ok.error : (ok.details as BusOrderDetails).seats).toEqual(["A10", "A11"]);
    const bad = await busApi.buildOrder(fakeTx(), m, "gcn_1930:A08+A09");
    expect(bad).toMatchObject({ error: expect.stringMatching(/không nằm cạnh nhau/) });
    // Giường vừa có người đặt trong phiên (seat_bookings) cũng bị từ chối
    const taken = await busApi.buildOrder(fakeTx([{ showId: `gcn_1930@${DATE}`, seatCode: "A10" }]), m, "gcn_1930:A10+A11");
    expect(taken).toMatchObject({ error: expect.stringMatching(/đã có người đặt/) });
  });
});

describe("vì sao phù hợp (đặc tả 7.3)", () => {
  it("chuyến đề xuất kèm lý do: tuyến, giờ trong khung, giường đúng lời dặn, tổng trong ngân sách, chưa chạm mốc phải hỏi", () => {
    const [o] = searchBus(sample, {}, NOW).options;
    const by = Object.fromEntries(o.fits.map((f) => [f.key, f.detail]));
    expect(by.route).toContain("TP.HCM → Đà Lạt");
    expect(by.time).toBe("19:30, trong khung 18:00–23:59");
    expect(by.seats).toBe("A04, A05: tầng dưới, cạnh nhau, còn trống");
    expect(by.total).toBe("840.000đ ≤ ngân sách 900.000đ");
    expect(by.escalate).toBe("19:30 trước mốc 21:00, không cần hỏi lại");
  });
});
