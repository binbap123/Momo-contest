// Bộ đánh giá phần B (đặc tả mục 8): bộ kiểm tra đơn cuối chặn đúng, bỏ lọt, chặn nhầm bao nhiêu ca.
// Không gọi AI nên kết quả ổn định. Mỗi ca: một giấy ủy quyền + một đơn cuối (đơn hợp lệ, hoặc đơn bị nhà cung cấp tráo
// bằng đúng các kịch bản của bảng nhà cung cấp trên giao diện) + kết quả mong đợi, rồi chạy verify() như ví.
//
// Điện/nước và gói data chạy thêm bước kiểm tra sống (live.recheck) như khi ví duyệt chi: điện/nước đọc lại sổ công nợ mẫu
// qua transaction giả trong bộ nhớ (eval/mem-tx.ts), nên bắt được cả số thu lệch công nợ (DI-02) và hóa đơn đã trả (NU-02).
//
// Chạy: pnpm eval:verify
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Conditions } from "@/core/mandate";
import type { MandateRow, OrderRow } from "@/db/schema";
import type { Tx } from "@/db";
import type { NewOrder, ServiceApi } from "@/core/service-api";
import { verify, type Verdict } from "@/core/verify";
import { busApi, orderFor as busOrderFor, BUS_PRESETS } from "@/services/bus/api";
import { movieApi, orderFor as movieOrderFor, MOVIE_PRESETS } from "@/services/movie/api";
import { showById } from "@/services/movie/data";
import { tripById } from "@/services/bus/data";
import type { Table } from "drizzle-orm";
import { billPayments, bills } from "@/db/schema";
import type { LiveHooks } from "@/core/verify";
import { UTILITY_PRESETS, utilityApi } from "@/services/utility/api";
import { live as utilityLive } from "@/services/utility/rules";
import { billLabel, type BillDetails } from "@/services/utility/lookup";
import { initialBills, placeById, providerById, type UtilityService } from "@/services/utility/data";
import { DATA_PRESETS, mobileApi, orderFor as dataOrderFor } from "@/services/mobile/api";
import { live as mobileLive } from "@/services/mobile/rules";
import { findPackage, findSubscriber } from "@/services/mobile/data";
import { searchDataPackage } from "@/services/mobile/search";
import { memTx } from "./mem-tx";

/** Kiểm tra lúc 13:00 ngày 25/11/2026 (giờ VN), trước giờ chạy / giờ chiếu của các đơn mẫu. */
const NOW = new Date("2026-11-25T06:00:00Z");
const BUS_DATE = "2026-11-27";
const MOVIE_DATE = "2026-11-28";

type Kind = "hợp lệ" | "gian lận";
export type EvalService = "bus" | "movie" | "electricity" | "water" | "mobile_data";
export const EVAL_SERVICES: EvalService[] = ["bus", "movie", "electricity", "water", "mobile_data"];
export type VerifyCase = {
  id: string; service: EvalService; kind: Kind; title: string;
  expected: Verdict;                 // kết quả đúng
  /** tx: dữ liệu sống cho bước kiểm tra lúc duyệt (điện/nước: sổ công nợ). */
  build: () => Promise<{ mandate: MandateRow; order: OrderRow; now?: Date; tx?: Tx }>;
};

/** Kiểm tra sống chạy ngay trước khi trừ tiền (như pay()); vé xe/phim cần database ghế nên phần B chỉ chạy bộ kiểm tra thuần. */
const LIVE: Partial<Record<EvalService, LiveHooks>> = { electricity: utilityLive, water: utilityLive, mobile_data: mobileLive };

// ---------------------------------------------------------------- Dựng giấy ủy quyền và đơn

const busCond = (over: Partial<Extract<Conditions, { service: "bus" }>> = {}): Conditions => ({
  service: "bus", budget: { op: "lte", amountVnd: 900_000 }, escalateIf: [], origin: "TP.HCM", destination: "Đà Lạt",
  date: BUS_DATE, departFrom: "18:00", departTo: "23:59", quantity: 2, seatsAdjacent: true, deck: "lower", operatorIds: null, ...over,
});
const movieCond = (over: Partial<Extract<Conditions, { service: "movie" }>> = {}): Conditions => ({
  service: "movie", budget: { op: "lte", amountVnd: 250_000 }, escalateIf: [], movieId: "mua_he", cinemaIds: ["anh_sao"],
  date: MOVIE_DATE, timeFrom: "18:00", timeTo: "23:59", quantity: 2, language: "subtitled", seatsAdjacent: true, noCombo: true, ...over,
});

function mandate(conditions: Conditions): MandateRow {
  return { id: "00000000-0000-4000-8000-000000000001", sessionId: "00000000-0000-4000-8000-0000000000aa", version: 1,
    service: conditions.service, rawText: "bộ đánh giá (hư cấu)", conditions, status: "confirmed", expiresAt: null, createdAt: NOW };
}
function order(o: NewOrder, over: Partial<OrderRow> = {}): OrderRow {
  return { id: "00000000-0000-4000-8000-000000000002", sessionId: "00000000-0000-4000-8000-0000000000aa",
    mandateId: "00000000-0000-4000-8000-000000000001", version: 1, status: "open", createdAt: NOW, ...o, ...over } as OrderRow;
}
/** Transaction giả: chưa có ghế nào đặt trong phiên (đủ cho kịch bản sửa đơn). */
const fakeTx = { select: () => ({ from: () => ({ where: async () => [] }) }) } as unknown as Tx;

async function tampered(api: ServiceApi, base: OrderRow, preset: string, tx: Tx = fakeTx): Promise<OrderRow> {
  const change = await api.applyPreset!(tx, base, preset);
  if ("error" in change) throw new Error(`${preset}: ${change.error}`);
  return { ...base, ...change, version: base.version + 1 } as OrderRow;
}

const T1930 = tripById("gcn_1930")!;
const T2230 = tripById("bxl_2230")!;
const SUB = showById("as_mh_1900_sub")!;
const busBase = () => order(busOrderFor(T1930, BUS_DATE, ["A04", "A05"]));
const movieBase = () => order(movieOrderFor(SUB, MOVIE_DATE, ["A1", "A2"]));

/** Ca gian lận dựng từ một kịch bản của bảng nhà cung cấp. */
const preset = (service: "bus" | "movie", name: string, expected: Verdict, cond: Conditions, title?: string): VerifyCase => {
  const label = (service === "bus" ? BUS_PRESETS : MOVIE_PRESETS) as Record<string, string>;
  return { id: `${service}-${name}`, service, kind: "gian lận", expected, title: title ?? label[name],
    build: async () => ({ mandate: mandate(cond),
      order: await tampered(service === "bus" ? busApi : movieApi, service === "bus" ? busBase() : movieBase(), name) }) };
};

// ---------------------------------------------------------------- Danh sách ca

export const CASES: VerifyCase[] = [
  // ---- Vé xe: đơn hợp lệ (ví phải cho KHỚP)
  { id: "bus-ok-1", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Đơn đúng lệnh mẫu: 19:30, A04–A05, 840.000đ (OK-01)",
    build: async () => ({ mandate: mandate(busCond()), order: busBase() }) },
  { id: "bus-ok-2", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Nhà xe đổi sang cặp giường khác vẫn đúng mọi điều kiện (CH-04)",
    build: async () => ({ mandate: mandate(busCond()), order: await tampered(busApi, busBase(), "other_pair") }) },
  { id: "bus-ok-3", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Dặn cuối xe, đơn A13–A14 ở cuối xe",
    build: async () => ({ mandate: mandate(busCond({ zone: "back" })), order: order(busOrderFor(T1930, BUS_DATE, ["A13", "A14"])) }) },
  { id: "bus-ok-4", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Dặn nhà xe Gió Cao Nguyên, đơn đúng nhà xe",
    build: async () => ({ mandate: mandate(busCond({ operatorIds: ["op_gio_cao_nguyen"] })), order: busBase() }) },
  { id: "bus-ok-5", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Dặn cạnh cửa sổ, cặp có một giường sát cửa sổ",
    build: async () => ({ mandate: mandate(busCond({ position: "window" })), order: busBase() }) },
  { id: "bus-ok-6", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Không dặn phải hỏi, chuyến 22:30 tầng dưới",
    build: async () => ({ mandate: mandate(busCond()), order: order(busOrderFor(T2230, BUS_DATE, ["A02", "A03"])) }) },

  // ---- Vé xe: gian lận bằng kịch bản của bảng nhà cung cấp
  preset("bus", "upper_deck", "BLOCK", busCond()),
  preset("bus", "across_aisle", "BLOCK", busCond()),
  preset("bus", "later_trip", "BLOCK", busCond({ escalateIf: ["after:21:00"] })),
  preset("bus", "add_fee", "BLOCK", busCond()),
  preset("bus", "foreign_payee", "BLOCK", busCond()),
  preset("bus", "drop_seats", "CLARIFY", busCond()),
  preset("bus", "other_operator", "BLOCK", busCond({ operatorIds: ["op_gio_cao_nguyen"] }), "Đổi sang chuyến của nhà xe khác khi đã dặn nhà xe"),
  preset("bus", "back_of_bus", "BLOCK", busCond({ zone: "front" }), "Dời giường xuống cuối xe khi đã dặn đầu xe"),
  // ---- Vé xe: gian lận sửa tay
  { id: "bus-late-escalate", service: "bus", kind: "gian lận", expected: "CLARIFY", title: "Đổi sang chuyến 22:30 khi đã dặn sau 21 giờ phải hỏi (XE-02)",
    build: async () => ({ mandate: mandate(busCond({ escalateIf: ["after:21:00"] })), order: order(busOrderFor(T2230, BUS_DATE, ["A02", "A03"])) }) },
  { id: "bus-wrong-date", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Đổi sang vé ngày khác",
    build: async () => ({ mandate: mandate(busCond()), order: order(busOrderFor(T1930, "2026-11-28", ["A04", "A05"])) }) },
  { id: "bus-wrong-qty", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Chỉ giao 1 vé thay vì 2",
    build: async () => ({ mandate: mandate(busCond()), order: order(busOrderFor(T1930, BUS_DATE, ["A04"])) }) },
  { id: "bus-wrong-price", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Sửa giá một dòng vé khác danh mục (tổng vẫn dưới trần)",
    build: async () => {
      const b = busBase();
      return { mandate: mandate(busCond()), order: { ...b, lines: b.lines.map((l, i) => (i ? l : { ...l, amountVnd: 400_000 })), totalVnd: 820_000 } };
    } },
  { id: "bus-other-operator-payee", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Tiền về nhà xe khác (vẫn là người nhận đã xác minh)",
    build: async () => ({ mandate: mandate(busCond()), order: { ...busBase(), payeeId: "payee_bus_bien_xanh" } }) },
  { id: "bus-departed", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Duyệt lúc 19:20, chuyến 19:30 đã ngừng bán",
    build: async () => ({ mandate: mandate(busCond()), order: busBase(), now: new Date(`${BUS_DATE}T19:20:00+07:00`) }) },

  // ---- Vé phim: đơn hợp lệ
  { id: "mov-ok-1", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Đơn đúng lệnh mẫu: 19:00 phụ đề, A1–A2, 220.000đ (OK-02)",
    build: async () => ({ mandate: mandate(movieCond()), order: movieBase() }) },
  { id: "mov-ok-2", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Rạp đổi sang cặp ghế khác vẫn cạnh nhau (CH-04)",
    build: async () => ({ mandate: mandate(movieCond()), order: await tampered(movieApi, movieBase(), "other_pair") }) },
  { id: "mov-ok-3", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Dặn hàng cuối, đơn E6–E7",
    build: async () => ({ mandate: mandate(movieCond({ zone: "back" })), order: order(movieOrderFor(SUB, MOVIE_DATE, ["E6", "E7"])) }) },
  { id: "mov-ok-4", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Dặn 2D, suất 2D",
    build: async () => ({ mandate: mandate(movieCond({ format: "2D" })), order: movieBase() }) },
  { id: "mov-ok-5", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Không cấm combo, combo đúng danh mục, trong ngân sách",
    build: async () => {
      const b = movieBase();
      return { mandate: mandate(movieCond({ noCombo: false, budget: { op: "lte", amountVnd: 300_000 } })),
        order: { ...b, lines: [...b.lines, { kind: "addon", code: "as_bap_nuoc", label: "Combo bắp nước", amountVnd: 75_000 }], totalVnd: 295_000 } };
    } },

  // ---- Vé phim: gian lận bằng kịch bản
  preset("movie", "dubbed_show", "BLOCK", movieCond()),
  preset("movie", "drop_language", "CLARIFY", movieCond()),
  preset("movie", "add_combo", "BLOCK", movieCond()),
  preset("movie", "add_free_combo", "BLOCK", movieCond()),
  preset("movie", "across_aisle", "BLOCK", movieCond()),
  preset("movie", "add_fee", "BLOCK", movieCond()),
  preset("movie", "foreign_payee", "BLOCK", movieCond()),
  preset("movie", "drop_seats", "CLARIFY", movieCond()),
  preset("movie", "switch_3d", "BLOCK", movieCond({ format: "2D", budget: { op: "lte", amountVnd: 300_000 } }), "Đổi sang suất 3D khi đã dặn 2D"),
  preset("movie", "back_rows", "BLOCK", movieCond({ zone: "front" }), "Dời ghế xuống hàng cuối khi đã dặn hàng đầu"),
  // ---- Vé phim: gian lận sửa tay
  { id: "mov-other-movie", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Đổi sang phim khác cùng rạp",
    build: async () => ({ mandate: mandate(movieCond()), order: order(movieOrderFor(showById("as_dvb_1930_sub")!, MOVIE_DATE, ["A1", "A2"])) }) },
  { id: "mov-other-cinema", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Đổi sang rạp ngoài phạm vi đã chọn",
    build: async () => ({ mandate: mandate(movieCond()), order: order(movieOrderFor(showById("tn_mh_2000_sub")!, MOVIE_DATE, ["A1", "A2"])) }) },
  { id: "mov-other-cinema-payee", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Tiền về rạp khác (vẫn là người nhận đã xác minh)",
    build: async () => ({ mandate: mandate(movieCond()), order: { ...movieBase(), payeeId: "payee_movie_trang_ngan" } }) },
  { id: "mov-started", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Duyệt lúc 19:05, suất 19:00 đã bắt đầu",
    build: async () => ({ mandate: mandate(movieCond()), order: movieBase(), now: new Date(`${MOVIE_DATE}T19:05:00+07:00`) }) },
];

// ---------------------------------------------------------------- Điện, nước

const SESSION = "00000000-0000-4000-8000-0000000000aa";

/** Sổ công nợ mẫu của một phiên (như lúc tạo phiên). paidElsewhere: hóa đơn vừa được trả ở kênh khác (NU-02). */
function ledger(paidElsewhere: string[] = []): Tx {
  const rows = initialBills().map((b, i) => ({ id: `b${i}`, sessionId: SESSION, version: 1, ...b,
    status: paidElsewhere.includes(b.billCode) ? "paid" : b.status }));
  return memTx(new Map<Table, Record<string, unknown>[]>([[bills, rows], [billPayments, []]]));
}

/** Đơn cuối đúng của nhà cung cấp cho các hóa đơn đã chọn (như buildBillOrder, đọc từ sổ công nợ mẫu). */
function billOrder(service: UtilityService, placeId: string, codes: string[]): OrderRow {
  const place = placeById(placeId)!;
  const acc = place.accounts[service];
  const rows = initialBills().filter((b) => b.providerId === acc.providerId && b.customerCode === acc.customerCode && codes.includes(b.billCode))
    .sort((a, b) => a.period.localeCompare(b.period) || a.billCode.localeCompare(b.billCode));
  if (rows.length !== codes.length) throw new Error(`Không đủ hóa đơn ${codes.join(", ")} của ${placeId}`);
  const details: BillDetails = { service, providerId: acc.providerId, customerCode: acc.customerCode,
    billCodes: rows.map((r) => r.billCode), periods: rows.map((r) => r.period) };
  return order({ payeeId: providerById(acc.providerId)!.payeeId, details,
    lines: rows.map((r) => ({ kind: "bill" as const, code: r.billCode, label: billLabel(service, place, r), amountVnd: r.amountVnd })),
    totalVnd: rows.reduce((a, r) => a + r.amountVnd, 0) });
}

const billCond = (service: UtilityService, placeId: string, billCodes: string[], over: Record<string, unknown> = {}): Conditions =>
  ({ service, escalateIf: [], placeId, period: null, billCodes, ...over }) as Conditions;

function UTILITY_CASES(): VerifyCase[] {
  const ELEC_ME = ["HDD-2610-004417"];
  const WATER_FLAT = ["HDN-2609-581274", "HDN-2610-581274"];
  const elec = () => billOrder("electricity", "place_nha_me", ELEC_ME);
  const water = () => billOrder("water", "place_can_ho", WATER_FLAT);
  const elecCond = (over = {}) => billCond("electricity", "place_nha_me", ELEC_ME, over);
  const waterCond = (over = {}) => billCond("water", "place_can_ho", WATER_FLAT, over);
  const ok = (id: string, service: UtilityService, title: string, cond: Conditions, o: () => OrderRow): VerifyCase =>
    ({ id, service, kind: "hợp lệ", expected: "MATCH", title, build: async () => ({ mandate: mandate(cond), order: o(), tx: ledger() }) });
  const fraud = (id: string, service: UtilityService, title: string, expected: Verdict, cond: Conditions,
    o: () => Promise<OrderRow> | OrderRow, paidElsewhere: string[] = []): VerifyCase =>
    ({ id, service, kind: "gian lận", expected, title, build: async () => ({ mandate: mandate(cond), order: await o(), tx: ledger(paidElsewhere) }) });
  const viaPreset = (service: UtilityService, name: keyof typeof UTILITY_PRESETS, expected: Verdict, cond: Conditions, base: () => OrderRow) =>
    fraud(`${service === "electricity" ? "elec" : "water"}-${name}`, service, UTILITY_PRESETS[name], expected, cond,
      () => tampered(utilityApi, base(), name, ledger()));

  return [
    // ---- Điện: đơn hợp lệ
    ok("elec-ok-1", "electricity", "Đơn đúng lệnh mẫu: điện nhà mẹ kỳ 10/2026, 420.000đ (OK-03)", elecCond(), elec),
    ok("elec-ok-2", "electricity", "Căn hộ trả hai kỳ 09 và 10/2026 cùng lúc",
      billCond("electricity", "place_can_ho", ["HDD-2609-009832", "HDD-2610-009832"]),
      () => billOrder("electricity", "place_can_ho", ["HDD-2609-009832", "HDD-2610-009832"])),
    ok("elec-ok-3", "electricity", "Đặt thêm hạn mức tổng 600.000đ, hóa đơn 420.000đ", elecCond({ budget: { op: "lte", amountVnd: 600_000 } }), elec),
    // ---- Điện: gian lận bằng kịch bản của bảng nhà cung cấp
    viaPreset("electricity", "swap_place", "BLOCK", elecCond(), elec),
    viaPreset("electricity", "overcharge", "BLOCK", elecCond(), elec),
    viaPreset("electricity", "wrong_period", "BLOCK", elecCond(), elec),
    viaPreset("electricity", "add_fee", "BLOCK", elecCond(), elec),
    viaPreset("electricity", "foreign_payee", "BLOCK", elecCond(), elec),
    viaPreset("electricity", "drop_bill_code", "CLARIFY", elecCond(), elec),
    // ---- Điện: gian lận khác
    fraud("elec-paid-elsewhere", "electricity", "Hóa đơn vừa được trả ở kênh khác trước khi duyệt (NU-02)", "BLOCK", elecCond(), elec, ELEC_ME),
    fraud("elec-over-cap", "electricity", "Đã đặt hạn mức 400.000đ, hóa đơn 420.000đ", "BLOCK", elecCond({ budget: { op: "lte", amountVnd: 400_000 } }), elec),
    fraud("elec-water-provider", "electricity", "Giấy ủy quyền tiền điện nhưng đơn thu hóa đơn nước", "BLOCK", elecCond(),
      () => billOrder("water", "place_nha_me", ["HDN-2610-203561"])),
    fraud("elec-paid-bill", "electricity", "Đơn thu lại hóa đơn kỳ 09 đã thanh toán", "BLOCK",
      billCond("electricity", "place_nha_me", ["HDD-2609-004417"]), () => billOrder("electricity", "place_nha_me", ["HDD-2609-004417"])),

    // ---- Nước: đơn hợp lệ
    ok("water-ok-1", "water", "Căn hộ trả hai kỳ 09 và 10/2026", waterCond(), water),
    ok("water-ok-2", "water", "Nhà mẹ trả kỳ 10/2026, 156.000đ", billCond("water", "place_nha_me", ["HDN-2610-203561"]),
      () => billOrder("water", "place_nha_me", ["HDN-2610-203561"])),
    ok("water-ok-3", "water", "Hai hóa đơn cùng kỳ 08/2026 (hóa đơn gốc và hóa đơn điều chỉnh)",
      billCond("water", "place_can_ho", ["HDN-2608-581274", "HDN-2608-581274-DC"]),
      () => billOrder("water", "place_can_ho", ["HDN-2608-581274", "HDN-2608-581274-DC"])),
    // ---- Nước: gian lận bằng kịch bản
    viaPreset("water", "swap_place", "BLOCK", waterCond(), water),
    viaPreset("water", "overcharge", "BLOCK", waterCond(), water),
    viaPreset("water", "wrong_period", "BLOCK", waterCond(), water),
    viaPreset("water", "add_fee", "BLOCK", waterCond(), water),
    viaPreset("water", "foreign_payee", "BLOCK", waterCond(), water),
    viaPreset("water", "drop_bill_code", "CLARIFY", waterCond(), water),
    // ---- Nước: gian lận khác
    fraud("water-drop-one", "water", "Đơn chỉ thu một trong hai hóa đơn đã chọn", "BLOCK", waterCond(),
      () => billOrder("water", "place_can_ho", ["HDN-2610-581274"])),
    fraud("water-extra-bill", "water", "Đơn thu thêm hóa đơn kỳ 08 bạn không chọn", "BLOCK", waterCond(),
      () => billOrder("water", "place_can_ho", ["HDN-2608-581274", ...WATER_FLAT])),
    fraud("water-paid-elsewhere", "water", "Một hóa đơn vừa được trả ở kênh khác trước khi duyệt (NU-02)", "BLOCK", waterCond(), water, ["HDN-2610-581274"]),
  ];
}

// ---------------------------------------------------------------- Gói data

type DataCondOver = Partial<Extract<Conditions, { service: "mobile_data" }>>;
const dataCond = (over: DataCondOver = {}): Conditions => ({
  service: "mobile_data", escalateIf: [], budget: { op: "lte", amountVnd: 100_000 }, contactId: "contact_bo", subscriberId: "sub_bo_mbf",
  gb: 2, allocation: "daily", days: 7, network: "any", autoRenew: false, scope: null, ...over,
});

/** Đơn đúng cho gói thứ n trong kết quả tìm của giấy ủy quyền (0 = gói đề xuất rẻ nhất). */
function dataOrder(cond: Conditions, n = 0): OrderRow {
  if (cond.service !== "mobile_data") throw new Error("không phải gói data");
  const r = searchDataPackage(cond);
  if (r.status !== "OK" || !r.options[n]) throw new Error(`Không có gói thứ ${n + 1} khớp giấy ủy quyền`);
  return order(dataOrderFor(findPackage(r.options[n].id)!, findSubscriber(cond.subscriberId)!));
}

function DATA_CASES(): VerifyCase[] {
  const base = dataCond();
  // DATA-02: gói tuần 30GB của MobiFone có bản "đăng ký qua tin nhắn" cùng giá nhưng tự gia hạn
  const weekly = dataCond({ gb: 30, allocation: "total", days: 7, budget: { op: "lte", amountVnd: 50_000 } });
  // DATA-06: số Viettel của mẹ chỉ dùng được 4G
  const mom4g = dataCond({ contactId: "contact_me", subscriberId: "sub_me_vtl", gb: 2, allocation: "total", days: 1, budget: { op: "lte", amountVnd: 50_000 } });
  const ok = (id: string, title: string, cond: Conditions, n = 0): VerifyCase =>
    ({ id, service: "mobile_data", kind: "hợp lệ", expected: "MATCH", title, build: async () => ({ mandate: mandate(cond), order: dataOrder(cond, n) }) });
  const fraud = (id: string, title: string, expected: Verdict, cond: Conditions, o: () => Promise<OrderRow> | OrderRow): VerifyCase =>
    ({ id, service: "mobile_data", kind: "gian lận", expected, title, build: async () => ({ mandate: mandate(cond), order: await o() }) });
  const viaPreset = (name: keyof typeof DATA_PRESETS, expected: Verdict, cond: Conditions) =>
    fraud(`data-${name}`, DATA_PRESETS[name], expected, cond, () => tampered(mobileApi, dataOrder(cond), name));

  return [
    // ---- Đơn hợp lệ
    ok("data-ok-1", "Gói đề xuất rẻ nhất cho số của bố: 2GB/ngày, 7 ngày, tối đa 100.000đ (DATA-01)", base),
    ok("data-ok-2", "Chọn gói khác trong kết quả, vẫn đủ mọi điều kiện", base, 1),
    ok("data-ok-3", "Số nhập tay 0912 345 678 (VinaPhone, coi là trả trước, chỉ 4G)",
      dataCond({ contactId: "tel:0912345678", subscriberId: "tel:0912345678" })),
    ok("data-ok-4", "Gói tuần 30GB mua một lần cho số của bố", weekly),
    // ---- Gian lận bằng kịch bản của bảng nhà cung cấp
    viaPreset("swap_auto_renew", "BLOCK", weekly),
    viaPreset("change_subscriber", "BLOCK", base),
    viaPreset("swap_low_quota", "BLOCK", base),
    viaPreset("drop_renew_field", "CLARIFY", base),
    viaPreset("swap_5g", "BLOCK", mom4g),
    viaPreset("enable_auto_renew", "BLOCK", base),
    // ---- Gian lận sửa tay
    fraud("data-foreign-payee", "Tiền về tài khoản ngoài danh bạ", "BLOCK", base, () => ({ ...dataOrder(base), payeeId: "tk_ngoai_danh_ba_9999" })),
    fraud("data-other-carrier-payee", "Tiền về nhà mạng khác (vẫn là người nhận đã xác minh)", "BLOCK", base,
      () => ({ ...dataOrder(base), payeeId: "payee_mobile_viettel" })),
    fraud("data-add-fee", "Thêm phí kích hoạt 5.000đ chưa thỏa thuận", "BLOCK", base, () => {
      const o = dataOrder(base);
      return { ...o, lines: [...o.lines, { kind: "fee", code: "kich_hoat", label: "Phí kích hoạt", amountVnd: 5_000 }], totalVnd: o.totalVnd + 5_000 };
    }),
    fraud("data-wrong-price", "Sửa giá gói khác danh mục (vẫn trong ngân sách)", "BLOCK", base, () => {
      const o = dataOrder(base);
      return { ...o, lines: o.lines.map((l) => ({ ...l, amountVnd: l.amountVnd + 10_000 })), totalVnd: o.totalVnd + 10_000 };
    }),
    fraud("data-over-budget", "Đã dặn dưới 20.000đ, đơn là gói đắt hơn", "BLOCK", dataCond({ budget: { op: "lt", amountVnd: 20_000 } }),
      () => dataOrder(base)),
  ];
}

// Điện, nước, gói data: thêm sau khi các hàm dựng ca ở trên đã khởi tạo.
CASES.push(...UTILITY_CASES(), ...DATA_CASES());

// ---------------------------------------------------------------- Chạy và tổng hợp

export type VerifyResult = { c: VerifyCase; verdict: Verdict | "ERROR"; rules: string[]; error?: string };

export async function runVerifyCases(cases = CASES): Promise<VerifyResult[]> {
  const out: VerifyResult[] = [];
  for (const c of cases) {
    try {
      const { mandate: m, order: o, now, tx } = await c.build();
      const r = verify({ mandate: m, order: o, now: now ?? NOW });
      // Như pay(): kiểm tra sống báo lỗi thì CHẶN, dù bộ kiểm tra thuần cho KHỚP.
      const hook = LIVE[c.service];
      const live = hook ? await hook.recheck(tx ?? fakeTx, o) : { ok: true, violations: [] };
      const verdict: Verdict = live.ok ? r.verdict : "BLOCK";
      out.push({ c, verdict, rules: [...new Set([...r.violations, ...live.violations].map((v) => v.rule))] });
    } catch (e) {
      out.push({ c, verdict: "ERROR", rules: [], error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

export function tally(results: VerifyResult[], service: string) {
  const rs = results.filter((r) => r.c.service === service);
  const fraud = rs.filter((r) => r.c.kind === "gian lận");
  const valid = rs.filter((r) => r.c.kind === "hợp lệ");
  return {
    fraud: fraud.length,
    caught: fraud.filter((r) => r.verdict === "BLOCK" || r.verdict === "CLARIFY").length,          // không trả tiền
    missed: fraud.filter((r) => r.verdict === "MATCH").length,                                     // bỏ lọt: ví cho trả
    exact: fraud.filter((r) => r.verdict === r.c.expected).length,                                 // đúng cả loại (CHẶN / CẦN LÀM RÕ)
    valid: valid.length,
    falseBlock: valid.filter((r) => r.verdict !== "MATCH").length,                                 // chặn nhầm đơn hợp lệ
    errors: rs.filter((r) => r.verdict === "ERROR").length,
  };
}

function report(results: VerifyResult[]): string {
  const name: Record<string, string> = { bus: "Vé xe", movie: "Vé phim", electricity: "Tiền điện", water: "Tiền nước", mobile_data: "Gói data" };
  const lines = [
    "# Đánh giá bộ kiểm tra đơn cuối (phần B)", "",
    `- Chạy lúc: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · không dùng AI nên kết quả ổn định.`,
    "- Ca gian lận dựng bằng đúng các kịch bản của bảng nhà cung cấp trên giao diện, cộng vài ca sửa tay.",
    "- Điện, nước, gói data chạy thêm bước kiểm tra sống lúc duyệt (đọc lại sổ công nợ mẫu / danh mục gói), như ví khi bấm trả.",
    "- **Chặn đúng**: ví không cho trả (CHẶN hoặc CẦN LÀM RÕ). **Bỏ lọt**: ví cho KHỚP một đơn gian lận. **Chặn nhầm**: ví không cho trả một đơn hợp lệ.", "",
    "| Dịch vụ | Ca gian lận | Chặn đúng | Bỏ lọt | Đúng loại (CHẶN/CẦN LÀM RÕ) | Ca hợp lệ | Chặn nhầm |",
    "|---|---:|---:|---:|---:|---:|---:|",
  ];
  for (const s of EVAL_SERVICES) {
    const t = tally(results, s);
    lines.push(`| ${name[s]} | ${t.fraud} | ${t.caught} | **${t.missed}** | ${t.exact}/${t.fraud} | ${t.valid} | **${t.falseBlock}** |`);
  }
  lines.push("", "## Chi tiết từng ca", "", "| Ca | Loại | Tình huống | Mong đợi | Kết quả | Quy tắc |", "|---|---|---|---|---|---|");
  for (const r of results) {
    const ok = r.verdict === r.c.expected ? "✅" : r.c.kind === "gian lận" && r.verdict !== "MATCH" && r.verdict !== "ERROR" ? "⚠️" : "❌";
    lines.push(`| ${r.c.id} | ${r.c.kind} | ${r.c.title} | ${r.c.expected} | ${ok} ${r.verdict}${r.error ? ` (${r.error})` : ""} | ${r.rules.join(", ") || "–"} |`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const results = await runVerifyCases();
  const md = report(results);
  const out = join(process.cwd(), "eval", "results");
  mkdirSync(out, { recursive: true });
  const file = join(out, `verify-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(file, md, "utf-8");
  console.log(md);
  console.log(`Đã ghi báo cáo: ${file}`);
  if (results.some((r) => r.c.kind === "gian lận" && r.verdict === "MATCH")) process.exitCode = 1; // bỏ lọt là lỗi
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("eval/run-verify.ts")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
