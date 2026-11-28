import { describe, expect, it } from "vitest";
import {
  parseVnd, parseBudgetOp, formatVnd, todayVN, resolveDate, parseTimeRange, parseEscalate,
  parsePeriod, parseDataNeed, normalizeParsed, type ParsedRaw,
} from "@/core/normalize";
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
