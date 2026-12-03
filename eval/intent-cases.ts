// Bộ mẫu cho bước đối chiếu ý nghĩa (src/core/intent.ts). Mỗi mẫu: câu người dùng gõ, đầu ra AI giả lập (có chỗ cố tình sai,
// bỏ sót hoặc tự thêm) và kết quả mong đợi. Không gọi AI thật. Chấm bằng eval/run-intent.ts (trước/sau khi có bước đối chiếu).
import type { ParsedRaw } from "@/core/normalize";
import { SAMPLES } from "@/core/samples";

export const ABSENT = "$absent";
export type IntentCase = {
  id: string;
  group: "ngân sách" | "tuyến xe" | "ghế cạnh nhau" | "combo" | "gia hạn" | "không hỏi thừa";
  text: string;
  /** Đầu ra AI giả lập (đúng hợp đồng JSON). */
  ai: ParsedRaw;
  /** Giá trị mong đợi trong conditions sau chuẩn hoá; ABSENT = phải để trống (chờ người dùng chốt hoặc không có). */
  expect: Record<string, unknown>;
  /** Trường phải được hỏi (nằm trong missing). Không khai = câu đủ thông tin: không được hỏi gì. */
  ask?: string[];
  /** Ví chưa hỗ trợ đúng yêu cầu này (phải hỏi lại, không âm thầm đổi ý). */
  unsupported?: boolean;
};

const BUS = (over: Partial<ParsedRaw>): ParsedRaw => ({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy",
  quantity: 2, budget_text: "tối đa 900k", missing: [], ...over });
const MOVIE = (over: Partial<ParsedRaw>): ParsedRaw => ({ service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao", date_text: "tối thứ Bảy",
  quantity: 2, budget_text: "tối đa 250k", missing: [], ...over });
// "bố" có đúng một số trong danh bạ; "mẹ" có hai số nên ví hỏi chọn số (câu hỏi chính đáng, ca DATA-05).
const DATA = (over: Partial<ParsedRaw>): ParsedRaw => ({ service: "mobile_data", contact_alias: "bố", data_text: "7 ngày, mỗi ngày 2GB",
  budget_text: "tối đa 100k", missing: [], ...over });

const bus = "Tìm 2 vé từ TP.HCM đi Đà Lạt thứ Bảy";
const movie = "Mua 2 vé phim Mưa Hè ở rạp Ánh Sao tối thứ Bảy";
const data = "Mua cho bố gói 7 ngày, mỗi ngày 2GB";

export const INTENT_CASES: IntentCase[] = [
  // ---------------------------------------------------------------- Ngân sách
  { id: "NS-01", group: "ngân sách", text: `${bus}, dưới 900k`, ai: BUS({ budget_text: "tối đa 900k" }), expect: { budget: { op: "lt", amountVnd: 900_000 } } },
  { id: "NS-02", group: "ngân sách", text: `${bus}, tối đa 900k`, ai: BUS({ budget_text: "dưới 900k" }), expect: { budget: { op: "lte", amountVnd: 900_000 } } },
  { id: "NS-03", group: "ngân sách", text: `${bus}, dưới 900k`, ai: BUS({ budget_text: "900k" }), expect: { budget: { op: "lt", amountVnd: 900_000 } } },
  { id: "NS-04", group: "ngân sách", text: `${bus}, tối đa 900k`, ai: BUS({ budget_text: "tối đa 800k" }), expect: { budget: { op: "lte", amountVnd: 900_000 } } },
  { id: "NS-05", group: "ngân sách", text: bus, ai: BUS({ budget_text: "tối đa 1 triệu" }), expect: { budget: ABSENT }, ask: ["budget"] },
  // Giá mỗi vé giờ là điều kiện riêng (unitPrice), không gộp thành tổng và không phải hỏi lại.
  { id: "NS-06", group: "ngân sách", text: `${bus}, mỗi vé dưới 450k`, ai: BUS({ budget_text: "dưới 900k" }),
    expect: { budget: ABSENT, unitPrice: { op: "lt", amountVnd: 450_000 } } },
  { id: "NS-07", group: "ngân sách", text: `${bus}, 900k, à không, tối đa 800k`, ai: BUS({ budget_text: "900k" }), expect: { budget: { op: "lte", amountVnd: 800_000 } } },
  { id: "NS-08", group: "ngân sách", text: `${bus}, khoảng 900k`, ai: BUS({ budget_text: "tối đa 900k" }), expect: { budget: { amountVnd: 900_000 } }, ask: ["budget"] }, // giữ số, hỏi cách so
  { id: "NS-09", group: "ngân sách", text: `${bus}, tối đa 1tr5`, ai: BUS({ budget_text: "tối đa 1tr5" }), expect: { budget: { op: "lte", amountVnd: 1_500_000 } } },
  { id: "NS-10", group: "ngân sách", text: "tim 2 ve tu tphcm di da lat thu bay toi da 900k", ai: BUS({ origin: "tphcm", destination: "da lat", date_text: "thu bay", budget_text: "toi da 900k" }),
    expect: { budget: { op: "lte", amountVnd: 900_000 }, origin: "TP.HCM", destination: "Đà Lạt" } },
  { id: "NS-11", group: "ngân sách", text: `${bus}, hai giường tầng dưới, tối đa 900.000đ`, ai: BUS({ seat_text: "hai giường tầng dưới", budget_text: "tối đa 900.000đ" }),
    expect: { budget: { op: "lte", amountVnd: 900_000 }, deck: "lower" } },
  { id: "NS-12", group: "ngân sách", text: "Tìm 2 vé từ TP.HCM đi Đà Lạt ngày 28/11 sau 19h, tối đa 900k", ai: BUS({ date_text: "ngày 28/11", time_text: "sau 19h" }),
    expect: { budget: { op: "lte", amountVnd: 900_000 }, date: "2026-11-28", departFrom: "19:00" } },
  { id: "NS-13", group: "ngân sách", text: "Tìm 2 vé từ TP.HCM đi Đà Lạt thứ Bảy, giá tầm 400k một vé, tổng tối đa 800k", ai: BUS({ budget_text: "tầm 400k" }),
    expect: { budget: { op: "lte", amountVnd: 800_000 } } },
  { id: "NS-14", group: "ngân sách", text: "Mua 1 vé phim Mưa Hè ở rạp Ánh Sao tối thứ Bảy, tối đa 120k một vé", ai: MOVIE({ quantity: 1, budget_text: "tối đa 120k" }),
    expect: { budget: { op: "lte", amountVnd: 120_000 } } },
  { id: "NS-15", group: "ngân sách", text: `${bus}, tối đa năm trăm nghìn`, ai: BUS({ budget_text: "tối đa năm trăm nghìn", budget_vnd_guess: 500_000 }),
    expect: { budget: { op: "lte", amountVnd: 500_000 } } },
  { id: "NS-16", group: "ngân sách", text: "Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026.", ai: { service: "electricity", place_alias: "nhà mẹ", period_text: "kỳ tháng 10/2026", missing: [] },
    expect: { budget: ABSENT, placeId: "place_nha_me" } },
  { id: "NS-17", group: "ngân sách", text: "Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026.", ai: { service: "electricity", place_alias: "nhà mẹ", period_text: "kỳ tháng 10/2026", budget_text: "tối đa 500k", missing: [] },
    expect: { budget: ABSENT } },
  { id: "NS-18", group: "ngân sách", text: "Đóng tiền nước căn hộ của tôi, khoảng 300k thôi", ai: { service: "water", place_alias: "căn hộ của tôi", budget_text: "tối đa 300k", missing: [] },
    expect: { budget: { amountVnd: 300_000 } }, ask: ["budget"] }, // "khoảng": giữ số, hỏi cách so (không tự thành ≤ hay =)
  { id: "NS-19", group: "ngân sách", text: "Đóng tiền nước căn hộ của tôi, tối đa 300k", ai: { service: "water", place_alias: "căn hộ của tôi", missing: [] },
    expect: { budget: { op: "lte", amountVnd: 300_000 } } },
  { id: "NS-20", group: "ngân sách", text: `${data}, dưới 100k cả tuần, không tự gia hạn`, ai: DATA({ budget_text: "tối đa 100k", renew_text: "không tự gia hạn" }),
    expect: { budget: { op: "lt", amountVnd: 100_000 }, gb: 2, days: 7 } },

  // ---------------------------------------------------------------- Tuyến xe
  { id: "TX-01", group: "tuyến xe", text: "Tìm 2 vé đi Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({}), expect: { origin: ABSENT, destination: "Đà Lạt" }, ask: ["origin"] },
  { id: "TX-02", group: "tuyến xe", text: "Tìm 2 vé từ Đà Lạt về Sài Gòn thứ Bảy, tối đa 900k", ai: BUS({}), expect: { origin: "Đà Lạt", destination: "TP.HCM" } },
  { id: "TX-03", group: "tuyến xe", text: "Tìm 2 vé từ Sài Gòn đi Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({ origin: null }), expect: { origin: "TP.HCM", destination: "Đà Lạt" } },
  { id: "TX-04", group: "tuyến xe", text: "tim 2 ve tu sai gon di da lat thu bay toi da 900k", ai: BUS({ origin: "sai gon", destination: "da lat", date_text: "thu bay", budget_text: "toi da 900k" }),
    expect: { origin: "TP.HCM", destination: "Đà Lạt" } },
  { id: "TX-05", group: "tuyến xe", text: "2 vé SG đi Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({ origin: "SG" }), expect: { origin: "TP.HCM", destination: "Đà Lạt" } },
  { id: "TX-06", group: "tuyến xe", text: "Tìm 2 vé đi Đà Lạt thứ Bảy, tối đa 900k, không phải từ TP.HCM", ai: BUS({}), expect: { origin: ABSENT }, ask: ["origin"] },
  { id: "TX-07", group: "tuyến xe", text: "Tìm 2 vé từ Nha Trang đi Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({}), expect: { origin: ABSENT, destination: "Đà Lạt" }, ask: ["origin"] },
  { id: "TX-08", group: "tuyến xe", text: "Tìm 2 vé từ Nha Trang đi Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({ origin: "Nha Trang" }), expect: { origin: ABSENT }, ask: ["origin"] },
  { id: "TX-09", group: "tuyến xe", text: "Đặt vé khứ hồi TP.HCM - Đà Lạt thứ Bảy, 2 vé, tối đa 900k", ai: BUS({}), expect: { destination: ABSENT }, ask: ["destination"], unsupported: true },
  { id: "TX-10", group: "tuyến xe", text: "Tìm 2 vé TP.HCM - Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({ origin: "Đà Lạt", destination: "TP.HCM" }), expect: { origin: "TP.HCM", destination: "Đà Lạt" } },
  { id: "TX-11", group: "tuyến xe", text: "Tìm 2 vé đi Đà Lạt từ TP.HCM thứ Bảy, tối đa 900k", ai: BUS({}), expect: { origin: "TP.HCM", destination: "Đà Lạt" } },
  { id: "TX-12", group: "tuyến xe", text: "Tìm 2 vé TP.HCM đi Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({ destination: null }), expect: { origin: "TP.HCM", destination: "Đà Lạt" } },

  // ---------------------------------------------------------------- Ghế/giường cạnh nhau
  { id: "GH-01", group: "ghế cạnh nhau", text: `${bus}, hai giường tầng dưới cạnh nhau, tối đa 900k`, ai: BUS({ seat_text: "tầng dưới" }), expect: { seatsAdjacent: true, deck: "lower" } },
  { id: "GH-02", group: "ghế cạnh nhau", text: `${bus}, không cần cạnh nhau, tối đa 900k`, ai: BUS({ seat_text: "cạnh nhau" }), expect: { seatsAdjacent: false } },
  { id: "GH-03", group: "ghế cạnh nhau", text: `${bus}, ngồi riêng cũng được, tối đa 900k`, ai: BUS({ seat_text: "ngồi cạnh nhau" }), expect: { seatsAdjacent: false } },
  { id: "GH-04", group: "ghế cạnh nhau", text: `${movie}, hai ghế không cạnh nhau, tối đa 250k`, ai: MOVIE({ seat_text: "hai ghế cạnh nhau" }),
    expect: { seatsAdjacent: ABSENT }, ask: ["seatsAdjacent"], unsupported: true },
  { id: "GH-05", group: "ghế cạnh nhau", text: `${movie}, đừng xếp hai ghế xa nhau, tối đa 250k`, ai: MOVIE({ seat_text: "đừng xếp hai ghế xa nhau" }),
    expect: { seatsAdjacent: ABSENT }, ask: ["seatsAdjacent"] },
  { id: "GH-06", group: "ghế cạnh nhau", text: `${movie}, hai ghế cùng hàng, tối đa 250k`, ai: MOVIE({ seat_text: "cùng hàng" }), expect: { seatsAdjacent: false } },
  { id: "GH-07", group: "ghế cạnh nhau", text: `${bus}, giường cạnh cửa sổ, tối đa 900k`, ai: BUS({ seat_text: "cạnh cửa sổ" }), expect: { seatsAdjacent: false, position: "window" } },
  { id: "GH-08", group: "ghế cạnh nhau", text: `${movie}, hai ghế cạnh nhau, tối đa 250k`, ai: MOVIE({ seat_text: "hai ghế cạnh nhau" }), expect: { seatsAdjacent: true } },
  { id: "GH-09", group: "ghế cạnh nhau", text: `${movie}, không phải ngồi cạnh nhau cũng được, tối đa 250k`, ai: MOVIE({ seat_text: "ngồi cạnh nhau" }), expect: { seatsAdjacent: false } },
  { id: "GH-10", group: "ghế cạnh nhau", text: `${bus}, hai giường liền nhau, tối đa 900k`, ai: BUS({ seat_text: null }), expect: { seatsAdjacent: true } },
  { id: "GH-11", group: "ghế cạnh nhau", text: `${bus}, đừng xếp cạnh nhau, tối đa 900k`, ai: BUS({ seat_text: "cạnh nhau" }),
    expect: { seatsAdjacent: ABSENT }, ask: ["seatsAdjacent"], unsupported: true },
  { id: "GH-12", group: "ghế cạnh nhau", text: `${bus}, cạnh nhau hay không cũng được, tối đa 900k`, ai: BUS({ seat_text: "cạnh nhau" }), expect: { seatsAdjacent: false } },

  // ---------------------------------------------------------------- Combo
  { id: "CB-01", group: "combo", text: `${movie}, không combo, tối đa 250k`, ai: MOVIE({ combo_text: null }), expect: { noCombo: true } },
  { id: "CB-02", group: "combo", text: `${movie}, có combo cũng được, tối đa 250k`, ai: MOVIE({ combo_text: "không combo" }), expect: { noCombo: false } },
  { id: "CB-03", group: "combo", text: `${movie}, chỉ mua vé thôi, tối đa 250k`, ai: MOVIE({}), expect: { noCombo: true } },
  { id: "CB-04", group: "combo", text: `${movie}, không thêm bắp nước, tối đa 250k`, ai: MOVIE({ combo_text: "không thêm bắp nước" }), expect: { noCombo: true } },
  { id: "CB-05", group: "combo", text: `${movie}, không cần combo, tối đa 250k`, ai: MOVIE({ combo_text: "không cần combo" }), expect: { noCombo: true } },
  { id: "CB-06", group: "combo", text: `${movie}, không bắt buộc có combo, tối đa 250k`, ai: MOVIE({ combo_text: "không bắt buộc có combo" }), expect: { noCombo: false } },
  { id: "CB-07", group: "combo", text: `${movie}, mua thêm một combo bắp nước, tối đa 250k`, ai: MOVIE({ combo_text: "mua thêm một combo" }),
    expect: { noCombo: ABSENT }, ask: ["noCombo"], unsupported: true },
  { id: "CB-08", group: "combo", text: `${movie}, không combo trừ khi miễn phí, tối đa 250k`, ai: MOVIE({ combo_text: "không combo" }),
    expect: { noCombo: ABSENT }, ask: ["noCombo"], unsupported: true },
  { id: "CB-09", group: "combo", text: `${movie}, tối đa 250k`, ai: MOVIE({}), expect: { noCombo: false } },
  { id: "CB-10", group: "combo", text: `${movie}, không cần bỏ combo, tối đa 250k`, ai: MOVIE({ combo_text: "không cần bỏ combo" }), expect: { noCombo: false } },

  // ---------------------------------------------------------------- Gia hạn
  { id: "GHN-01", group: "gia hạn", text: `${data}, tối đa 100k, không tự gia hạn`, ai: DATA({ renew_text: "tự gia hạn" }), expect: { autoRenew: false } },
  { id: "GHN-02", group: "gia hạn", text: `${data}, tối đa 100k, tự gia hạn`, ai: DATA({ renew_text: "tự gia hạn" }),
    expect: { autoRenew: ABSENT }, ask: ["autoRenew"], unsupported: true },
  { id: "GHN-03", group: "gia hạn", text: `${data}, tối đa 100k, hết gói thì dừng`, ai: DATA({ renew_text: "hết gói thì dừng" }), expect: { autoRenew: false } },
  { id: "GHN-04", group: "gia hạn", text: `${data}, tối đa 100k`, ai: DATA({}), expect: { autoRenew: false, days: 7 } },
  { id: "GHN-05", group: "gia hạn", text: `${data}, tối đa 100k, không cần tắt tự gia hạn`, ai: DATA({ renew_text: "không cần tắt tự gia hạn" }),
    expect: { autoRenew: ABSENT }, ask: ["autoRenew"], unsupported: true },
  { id: "GHN-06", group: "gia hạn", text: `${data}, tối đa 100k, chỉ gia hạn nếu hỏi tôi trước`, ai: DATA({ renew_text: "chỉ gia hạn nếu hỏi tôi trước" }),
    expect: { autoRenew: ABSENT }, ask: ["autoRenew"], unsupported: true },
  { id: "GHN-07", group: "gia hạn", text: `${data}, tối đa 100k, mua một lần thôi`, ai: DATA({ renew_text: null }), expect: { autoRenew: false } },
  { id: "GHN-08", group: "gia hạn", text: `${data}, tối đa 100k, không tự đăng ký lại`, ai: DATA({ renew_text: "không tự đăng ký lại" }), expect: { autoRenew: false } },

  // ---------------------------------------------------------------- Không hỏi thừa (câu đủ thông tin, AI trả đúng)
  ...SAMPLES.map((s, i) => ({ id: `KH-0${i + 1}`, group: "không hỏi thừa" as const, text: s.text, ai: s.raw, expect: {},
    ...(s.service === "mobile_data" ? { ask: ["subscriberId"] } : {}) })),
  { id: "KH-07", group: "không hỏi thừa", text: `${movie}, tối đa 250k`, ai: MOVIE({}), expect: { format: ABSENT } },
  { id: "KH-08", group: "không hỏi thừa", text: "Tìm 2 vé Sài Gòn đi Đà Lạt thứ Bảy, tối đa 900k", ai: BUS({ origin: "Sài Gòn" }), expect: { origin: "TP.HCM" } },
  { id: "KH-09", group: "không hỏi thừa", text: "Đóng tiền nước căn hộ của tôi", ai: { service: "water", place_alias: "căn hộ của tôi", missing: [] }, expect: { budget: ABSENT } },
  { id: "KH-10", group: "không hỏi thừa", text: `${data}, tối đa 100k, không tự gia hạn`, ai: DATA({ renew_text: "không tự gia hạn" }), expect: { autoRenew: false } },
];
