import { describe, expect, it } from "vitest";
import {
  parseVnd, parseBudgetOp, budgetOp, formatVnd, todayVN, resolveDate, parseTimeRange, parseEscalate,
  parsePeriod, parseDataNeed, normalizeParsed, findEscalate, type ParsedRaw,
} from "@/core/normalize";
import { resolveCity } from "@/services/bus/data";
import { Conditions } from "@/core/mandate";

// Thứ Tư 25/11/2026, 13:00 giờ Việt Nam
const NOW = new Date("2026-11-25T06:00:00Z");

describe("parseVnd", () => {
  it.each([
    ["900k", 900_000],
    ["900.000đ", 900_000],
    ["900.000 VNĐ", 900_000],
    ["1,5 triệu", 1_500_000],
    ["1 triệu rưỡi", 1_500_000],
    ["tối đa 250k", 250_000],
    ["1.500.000 đồng", 1_500_000],
    ["1tr5", 1_500_000],
    ["2 củ", 2_000_000],
    ["dưới 500 nghìn", 500_000],
    ["89000", 89_000],
    ["toi da 600 nghin", 600_000],
    ["1 trieu ruoi", 1_500_000],
  ])("%s -> %d", (text, expected) => {
    expect(parseVnd(text)).toBe(expected);
  });

  it("trả null khi số viết bằng chữ hoặc không có số", () => {
    expect(parseVnd("chín trăm nghìn")).toBeNull();
    expect(parseVnd("không biết")).toBeNull();
  });
});

describe("parseBudgetOp", () => {
  it('"tối đa" là ≤, "dưới" là <', () => {
    expect(parseBudgetOp("tối đa 500k")).toBe("lte");
    expect(parseBudgetOp("dưới 500k")).toBe("lt");
    expect(parseBudgetOp("ít hơn 500k")).toBe("lt");
    expect(parseBudgetOp("500k")).toBe("lte");
  });
});

describe("formatVnd", () => {
  it("định dạng tiền Việt", () => {
    expect(formatVnd(900000)).toBe("900.000đ");
  });
});

describe("resolveDate (giờ Việt Nam)", () => {
  it("lấy ngày theo Asia/Ho_Chi_Minh, không theo UTC", () => {
    expect(todayVN(new Date("2026-11-25T18:30:00Z"))).toBe("2026-11-26");
  });
  it.each([
    ["hôm nay", "2026-11-25"],
    ["tối nay", "2026-11-25"],
    ["ngày mai", "2026-11-26"],
    ["ngày kia", "2026-11-27"],
    ["tối thứ Sáu", "2026-11-27"],
    ["thứ 7", "2026-11-28"],
    ["thứ tư", "2026-11-25"],
    ["chủ nhật", "2026-11-29"],
    ["thứ Bảy tuần sau", "2026-12-05"],
    ["12/12", "2026-12-12"],
    ["1/1", "2027-01-01"],
    ["ngày 5 tháng 12 năm 2026", "2026-12-05"],
  ])("%s -> %s", (text, expected) => {
    expect(resolveDate(text, NOW)).toEqual({ date: expected, ambiguous: false });
  });
  it('"cuối tuần" là mơ hồ', () => {
    expect(resolveDate("cuối tuần", NOW)).toEqual({ date: null, ambiguous: true });
  });
  it("ngày không tồn tại là mơ hồ", () => {
    expect(resolveDate("31/2/2027", NOW).date).toBeNull();
  });
});

describe("parseTimeRange", () => {
  it("buổi trong ngày trả khoảng đã hiểu và đánh dấu để người dùng kiểm tra", () => {
    expect(parseTimeRange("tối thứ Sáu")).toEqual({ from: "18:00", to: "23:59", assumed: true });
  });
  it("khung giờ rõ ràng", () => {
    expect(parseTimeRange("từ 18h đến 21h30")).toEqual({ from: "18:00", to: "21:30", assumed: false });
    expect(parseTimeRange("sau 21 giờ")).toEqual({ from: "21:00", to: "23:59", assumed: false });
    expect(parseTimeRange("trước 10h sáng")).toEqual({ from: "05:00", to: "10:00", assumed: false });
    expect(parseTimeRange("lúc 9 giờ tối")).toEqual({ from: "21:00", to: "21:00", assumed: false });
  });
  it("không có giờ thì null", () => {
    expect(parseTimeRange(null)).toBeNull();
    expect(parseTimeRange("thứ Sáu")).toBeNull();
  });
  it("escalate sau 21 giờ", () => {
    expect(parseEscalate("Sau 21 giờ thì hỏi tôi")).toEqual(["after:21:00"]);
  });
});

describe("parsePeriod", () => {
  it.each([
    ["kỳ tháng 10/2026", "2026-10"],
    ["tháng 10 năm 2026", "2026-10"],
    ["tháng trước", "2026-10"],
    ["tháng này", "2026-11"],
    ["tháng 12", "2025-12"],
  ])("%s -> %s", (text, expected) => {
    expect(parsePeriod(text, NOW)).toBe(expected);
  });
});

describe("parseDataNeed", () => {
  it("7 ngày, mỗi ngày 2 GB", () => {
    expect(parseDataNeed("dùng đủ 7 ngày, mỗi ngày ít nhất 2 GB")).toEqual({ gb: 2, days: 7, allocation: "daily" });
  });
  it('"2 GB" không rõ theo ngày hay cả kỳ thì allocation = null', () => {
    expect(parseDataNeed("2 GB cho chuyến đi 7 ngày").allocation).toBeNull();
  });  it("đọc được câu gõ không dấu (lỗi bộ đánh giá tìm ra 01/12)", () => {
    expect(parseDataNeed("2gb moi ngay trong 7 ngay")).toEqual({ gb: 2, days: 7, allocation: "daily" });
    expect(parseDataNeed("10GB dung chung ca tuan")).toEqual({ gb: 10, days: 7, allocation: "total" });
  });
});

describe("normalizeParsed", () => {
  const busRaw: ParsedRaw = {
    service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "tối thứ Sáu", time_text: null,
    quantity: 2, budget_text: "tối đa 900.000đ", budget_vnd_guess: null,
    seat_text: "hai giường tầng dưới cạnh nhau", escalate_text: "Sau 21 giờ thì hỏi tôi", missing: [],
  };

  it("lệnh mẫu xe khách ra điều kiện hợp lệ", () => {
    const draft = normalizeParsed(busRaw, { now: NOW });
    expect(draft.missing).toEqual([]);
    expect(draft.conditions).toMatchObject({
      service: "bus", date: "2026-11-27", departFrom: "18:00", departTo: "23:59", quantity: 2,
      budget: { op: "lte", amountVnd: 900_000 }, seatsAdjacent: true, deck: "lower", escalateIf: ["after:21:00"],
    });
    expect(draft.assumptions).toContain("departFrom");
    expect(Conditions.safeParse(draft.conditions).success).toBe(true);
  });

  it("dùng budget_vnd_guess khi số tiền viết bằng chữ và tô vàng", () => {
    const draft = normalizeParsed({ ...busRaw, budget_text: "chín trăm nghìn", budget_vnd_guess: 900_000 }, { now: NOW });
    expect(draft.conditions.budget).toEqual({ op: "lte", amountVnd: 900_000 });
    expect(draft.assumptions).toContain("budget.amountVnd");
  });

  it("thiếu ngân sách và ngày mơ hồ thì đưa vào missing (CH-05)", () => {
    const draft = normalizeParsed({ ...busRaw, budget_text: null, date_text: "cuối tuần" }, { now: NOW });
    expect(draft.missing).toEqual(expect.arrayContaining(["budget", "date"]));
  });

  it("dịch vụ không rõ", () => {
    expect(normalizeParsed({ service: "unknown", missing: [] }, { now: NOW }).missing).toEqual(["service"]);
  });

  it("data: yêu cầu tự gia hạn thì hỏi lại", () => {
    const draft = normalizeParsed({ service: "mobile_data", contact_alias: "mẹ", data_text: "7 ngày mỗi ngày 2 GB",
      budget_text: "tối đa 100.000đ", renew_text: "tự gia hạn hằng tuần", missing: [] }, { now: NOW });
    expect(draft.missing).toContain("autoRenew");
  });
});

// Hai lỗi thấy khi chạy Gemini thật (28/11): LLM bỏ chữ "dưới" khỏi budget_text, và chép "tối thứ Bảy" vào time_text.
describe("dự phòng khi LLM đặt sai trường", () => {
  const TEXT = "đặt 2 vé Mưa Hè rạp Ánh Sao tối thứ bảy bản phụ đề, không lấy bắp nước, dưới 300 nghìn";
  // Đúng đầu ra lỗi đã gặp: budget_text mất "dưới", date_text null, "tối thứ bảy" nằm ở time_text, missing có "date_text".
  const raw: ParsedRaw = {
    service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao", date_text: null, time_text: "tối thứ bảy", quantity: 2,
    language_text: "phụ đề", combo_text: "không lấy bắp nước", budget_text: "300 nghìn", budget_vnd_guess: 300_000,
    missing: ["date_text"],
  };

  it('budget_text mất "dưới": đọc lại từ câu gốc thành phép so sánh chặt (<)', () => {
    const d = normalizeParsed(raw, { now: NOW, text: TEXT });
    expect(d.conditions.budget).toEqual({ op: "lt", amountVnd: 300_000 });
  });

  it("thứ trong tuần nằm ở time_text: vẫn ra ngày, khung giờ tối, không còn hỏi ngày", () => {
    const d = normalizeParsed(raw, { now: NOW, text: TEXT });
    expect(d.conditions).toMatchObject({ date: "2026-11-28", timeFrom: "18:00", timeTo: "23:59" });
    expect(d.missing).toEqual([]);
    expect(Conditions.safeParse(d.conditions).success).toBe(true);
  });

  it("LLM đã chép đúng thì giữ nguyên kết quả", () => {
    const d = normalizeParsed({ ...raw, budget_text: "dưới 300 nghìn", date_text: "tối thứ bảy", time_text: "tối", missing: [] },
      { now: NOW, text: TEXT });
    expect(d.conditions).toMatchObject({ budget: { op: "lt", amountVnd: 300_000 }, date: "2026-11-28" });
  });

  it("không có câu gốc thì giữ cách cũ (mặc định tối đa)", () => {
    expect(normalizeParsed(raw, { now: NOW }).conditions.budget).toEqual({ op: "lte", amountVnd: 300_000 });
  });

  it("không ghi ngày ở đâu cả thì vẫn hỏi lại ngày", () => {
    expect(normalizeParsed({ ...raw, time_text: "tối" }, { now: NOW, text: TEXT }).missing).toContain("date");
  });
});

describe("budgetOp", () => {
  it.each([
    ["300 nghìn", "mua vé dưới 300 nghìn", "lt"],
    ["300 nghìn", "mua vé không quá 300 nghìn", "lte"],
    ["900k", "giường tầng dưới cạnh nhau, tối đa 900k", "lte"], // "tầng dưới" không phải từ so sánh
    ["900k", "giường tầng dưới cạnh nhau, 900k", "lte"],
    ["dưới 300k", "bất kỳ", "lt"],
    ["tối đa 300k", "câu có chữ dưới 5 người", "lte"], // budget_text đã có từ so sánh thì không đọc câu gốc
  ] as const)("budget_text %j, câu %j -> %s", (budgetText, text, op) => {
    expect(budgetOp(budgetText, text)).toBe(op);
  });
});

// Lỗi bộ đánh giá AI phát hiện ngày 30/11 (eval/results/parse-2026-11-30.md). Các raw dưới đây dựng lại đúng đầu ra Gemini đã trả.
describe("lỗi phát hiện bởi bộ đánh giá AI", () => {
  it("'1 triệu 2' là 1.200.000đ; '1 triệu 25' là 1.250.000đ; dạng cũ vẫn đúng", () => {
    expect(parseVnd("dưới 1 triệu 2")).toBe(1_200_000);
    expect(parseVnd("1 triệu 25")).toBe(1_250_000);
    expect(parseVnd("1tr5")).toBe(1_500_000);
    expect(parseVnd("tối đa 900 nghìn")).toBe(900_000);
    expect(parseVnd("1 triệu rưỡi")).toBe(1_500_000);
  });

  it("'chưa tới', 'không đến' là nhỏ hơn hẳn; hiểu cả câu không dấu", () => {
    expect(parseBudgetOp("chưa tới 900 nghìn")).toBe("lt");
    expect(parseBudgetOp("không đến 450 nghìn")).toBe("lt");
    expect(parseBudgetOp("duoi 350k")).toBe("lt");
    expect(parseBudgetOp("toi da 900k")).toBe("lte");
    expect(budgetOp("900 nghìn", "giường tầng dưới, chưa tới 900 nghìn")).toBe("lt");
  });

  it("Gemini bỏ sót 'Sau 21 giờ thì hỏi tôi': code tìm lại trong câu gốc", () => {
    expect(parseEscalate(findEscalate("Tìm 2 vé tối thứ Sáu, tối đa 900.000đ. Sau 21 giờ thì hỏi tôi."))).toEqual(["after:21:00"]);
    expect(parseEscalate(findEscalate("vé xe tối mai, quá 21h thì hỏi lại mình"))).toEqual(["after:21:00"]);
    expect(findEscalate("Đặt 1 vé ngày mai sau 20h, tối đa 500k")).toBeNull(); // khung giờ, không phải lời dặn hỏi
    expect(findEscalate("đi thứ Sáu 27/11 thì hỏi giá")).toBeNull();      // "sáu" bỏ dấu là "sau" nhưng không có giờ
    const raw: ParsedRaw = { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Sáu", time_text: "tối", quantity: 2,
      budget_text: "tối đa 900.000đ", seat_text: "giường tầng dưới cạnh nhau", missing: [] };
    const text = "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, tối đa 900.000đ cả hai vé. Sau 21 giờ thì hỏi tôi.";
    expect(normalizeParsed(raw, { now: NOW, text }).conditions.escalateIf).toEqual(["after:21:00"]);
  });

  it("câu gõ không dấu: tầng, cạnh nhau, thành phố, ngày", () => {
    expect(resolveCity("sai gon")?.id).toBe("hcm");
    expect(resolveCity("da lat")?.id).toBe("dalat");
    const raw: ParsedRaw = { service: "bus", origin: "sai gon", destination: "da lat", date_text: "toi thu sau", time_text: "toi", quantity: 2,
      budget_text: "toi da 900 nghin", seat_text: "giuong tang duoi canh nhau", missing: [] };
    const d = normalizeParsed(raw, { now: NOW });
    expect(d.conditions).toMatchObject({ origin: "TP.HCM", destination: "Đà Lạt", date: "2026-11-27", departFrom: "18:00",
      deck: "lower", seatsAdjacent: true, budget: { op: "lte", amountVnd: 900_000 } });
    expect(d.missing).toEqual([]);
  });

  it("phim không dấu: Gemini tự thêm dấu sai ('mùa hè') và bỏ rạp -> tìm lại trong câu gốc", () => {
    const text = "2 ve mua he rap anh sao toi thu bay, phu de, toi da 250 nghin";
    const raw: ParsedRaw = { service: "movie", movie_text: "mùa hè", date_text: "tối thứ bảy", time_text: "tối", quantity: 2,
      language_text: "phụ đề", budget_text: "tối đa 250 nghin", missing: [] };
    const d = normalizeParsed(raw, { now: NOW, text });
    expect(d.conditions).toMatchObject({ movieId: "mua_he", cinemaIds: ["anh_sao"], date: "2026-11-28", language: "subtitled" });
    expect(d.missing).toEqual([]);
    expect(d.assumptions).toContain("cinemaIds"); // tô vàng: code tự tìm rạp trong câu
  });

  it("'rạp nào cũng được' mà Gemini bỏ sót cinema_text: hiểu là mọi rạp, không hỏi lại", () => {
    const raw: ParsedRaw = { service: "movie", movie_text: "Mưa Hè", date_text: "thứ Bảy", time_text: "tối", quantity: 2,
      format_text: "3D", budget_text: "tối đa 300k", missing: [] };
    const d = normalizeParsed(raw, { now: NOW, text: "2 vé Mưa Hè bản 3D rạp nào cũng được tối thứ Bảy, tối đa 300k" });
    expect(d.conditions.cinemaIds).toBeNull();
    expect(d.missing).toEqual([]);
  });

  it("combo: 'có combo cũng được' không phải cấm combo (chữ 'combo' chứa 'bo'); 'bỏ combo' là cấm", () => {
    const raw = (combo_text: string): ParsedRaw => ({ service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao", date_text: "mai",
      quantity: 2, budget_text: "tối đa 300k", combo_text, missing: [] });
    expect(normalizeParsed(raw("có combo cũng được"), { now: NOW }).conditions.noCombo).toBe(false);
    expect(normalizeParsed(raw("bỏ combo"), { now: NOW }).conditions.noCombo).toBe(true);
    expect(normalizeParsed(raw("khong lay bap nuoc"), { now: NOW }).conditions.noCombo).toBe(true);
  });
});

// Lỗi lượt 2 của bộ đánh giá (30/11): Gemini bỏ sót giờ cụ thể, đặt "phụ đề" vào ô định dạng, tự đặt tên trường lạ vào missing.
describe("lỗi phát hiện bởi bộ đánh giá AI (lượt 2)", () => {
  const movieRaw = (over: Partial<ParsedRaw>): ParsedRaw => ({ service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao",
    date_text: "tối thứ Bảy", time_text: "tối", quantity: 2, budget_text: "tối đa 250k", missing: [], ...over });

  it("Gemini bỏ 'sau 20h' (chỉ còn 'tối'): giờ nói rõ trong câu thắng buổi đoán", () => {
    const text = "Đặt 2 vé Mưa Hè ở Ánh Sao tối thứ Bảy, bản thuyết minh, sau 20h, tối đa 250k";
    const d = normalizeParsed(movieRaw({ language_text: "thuyết minh" }), { now: NOW, text });
    expect(d.conditions).toMatchObject({ timeFrom: "20:00", timeTo: "23:59", language: "dubbed" });
  });

  it("lời dặn phải hỏi không bị hiểu nhầm thành khung giờ", () => {
    const text = "Tìm 2 vé tối thứ Sáu, tối đa 900k. Sau 21 giờ thì hỏi tôi.";
    const raw: ParsedRaw = { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Sáu", time_text: "tối", quantity: 2,
      budget_text: "tối đa 900k", missing: [] };
    expect(normalizeParsed(raw, { now: NOW, text }).conditions).toMatchObject({ departFrom: "18:00", departTo: "23:59", escalateIf: ["after:21:00"] });
  });

  it("Gemini bỏ sót buổi: 'chiều thứ Bảy' đọc lại từ câu gốc; 'tối đa' không bị hiểu là buổi tối", () => {
    const raw: ParsedRaw = { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 1,
      budget_text: "không đến 450 nghìn", missing: [] };
    const d = normalizeParsed(raw, { now: NOW, text: "Mua 1 vé xe từ Sài Gòn đi Đà Lạt chiều thứ Bảy, không đến 450 nghìn" });
    expect(d.conditions).toMatchObject({ departFrom: "13:00", departTo: "17:59", budget: { op: "lt", amountVnd: 450_000 } });
    const e = normalizeParsed(raw, { now: NOW, text: "Mua 1 vé xe Sài Gòn đi Đà Lạt thứ Bảy, tối đa 450k" });
    expect(e.conditions).toMatchObject({ departFrom: "00:00", departTo: "23:59" });
  });

  it("Gemini đặt 'phụ đề' vào ô định dạng hoặc bỏ trống: vẫn ra phụ đề", () => {
    expect(normalizeParsed(movieRaw({ format_text: "phụ đề" }), { now: NOW }).conditions).toMatchObject({ language: "subtitled" });
    expect(normalizeParsed(movieRaw({}), { now: NOW, text: "2 vé Mưa Hè tối mai, bản phụ đề" }).conditions.language).toBe("subtitled");
    expect(normalizeParsed(movieRaw({ format_text: "phụ đề" }), { now: NOW }).conditions.format).toBeUndefined();
  });

  it("Gemini tự đặt tên trường lạ vào missing ('operator', 'movie'): không hỏi thừa khi đã có giá trị", () => {
    const bus: ParsedRaw = { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "mai", time_text: "tối", quantity: 2,
      budget_text: "tối đa 900k", missing: ["operator"] };
    expect(normalizeParsed(bus, { now: NOW }).missing).toEqual([]);
    expect(normalizeParsed(movieRaw({ missing: ["movie", "cinema"] }), { now: NOW }).missing).toEqual([]);
  });
});
