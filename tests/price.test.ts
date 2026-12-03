// Bộ so sánh giá dùng chung (core/price.ts) và schema điều kiện giá: biên từng đồng, khoảng, khoảng rỗng, dữ liệu cũ.
import { describe, expect, it } from "vitest";
import { PriceCond, priceCap, priceLabel, priceOk, priceReason, rangeIssue, ticketPriceIssues, type PriceRange } from "@/core/price";
import { Conditions } from "@/core/mandate";
import { busConditions, BUS_DATE } from "./fixtures";

const movieConditions = { service: "movie", budget: { op: "lte", amountVnd: 250_000 }, escalateIf: [], movieId: "mua_he", cinemaIds: ["anh_sao"],
  date: BUS_DATE, timeFrom: "18:00", timeTo: "23:59", quantity: 2, language: "subtitled", seatsAdjacent: true, noCombo: true };
const dataConditions = { service: "mobile_data", budget: { op: "lte", amountVnd: 100_000 }, escalateIf: [], contactId: "ct_me",
  subscriberId: "sub_me_vnp", days: 7, allocation: "daily", gb: 2, network: "any", autoRenew: false, scope: null };
const elecConditions = { service: "electricity", escalateIf: [], placeId: "place_nha_me", period: null, billCodes: ["HDD-2610-004417"] };

const A = 150_000;
const at = (op: "lt" | "lte" | "gt" | "gte" | "eq") => ({ op, amountVnd: A });
const range = (min: number, minIn: boolean, max: number, maxIn: boolean): PriceRange =>
  ({ op: "range", min: { amountVnd: min, inclusive: minIn }, max: { amountVnd: max, inclusive: maxIn } });

describe("biên từng đồng: 149.999 / 150.000 / 150.001 với mọi toán tử", () => {
  const table: [string, ReturnType<typeof at>, [boolean, boolean, boolean]][] = [
    ["< 150k", at("lt"), [true, false, false]],
    ["≤ 150k", at("lte"), [true, true, false]],
    ["> 150k", at("gt"), [false, false, true]],
    ["≥ 150k", at("gte"), [false, true, true]],
    ["= 150k", at("eq"), [false, true, false]],
  ];
  for (const [name, c, [below, equal, above]] of table) {
    it(name, () => {
      expect(priceOk(149_999, c)).toBe(below);
      expect(priceOk(150_000, c)).toBe(equal);
      expect(priceOk(150_001, c)).toBe(above);
    });
  }
  it("số không nguyên đồng không bao giờ đạt (kể cả =)", () => {
    expect(priceOk(150_000.5, at("lte"))).toBe(false);
    expect(priceOk(149_999.9, at("lt"))).toBe(false);
  });
});

describe("khoảng có / không gồm biên", () => {
  it("[100k, 150k]: gồm cả hai đầu", () => {
    const r = range(100_000, true, 150_000, true);
    expect([99_999, 100_000, 100_001, 149_999, 150_000, 150_001].map((x) => priceOk(x, r))).toEqual([false, true, true, true, true, false]);
  });
  it("(100k, 150k): không gồm hai đầu", () => {
    const r = range(100_000, false, 150_000, false);
    expect([100_000, 100_001, 149_999, 150_000].map((x) => priceOk(x, r))).toEqual([false, true, true, false]);
  });
  it("[100k, 150k) và (100k, 150k]", () => {
    expect([100_000, 150_000].map((x) => priceOk(x, range(100_000, true, 150_000, false)))).toEqual([true, false]);
    expect([100_000, 150_000].map((x) => priceOk(x, range(100_000, false, 150_000, true)))).toEqual([false, true]);
  });
  it("khoảng ngược hoặc rỗng: báo lỗi tại trường, không tự đảo biên", () => {
    expect(rangeIssue(range(150_000, true, 100_000, true))).toMatch(/lớn hơn/);
    expect(rangeIssue(range(150_000, false, 150_000, true))).toMatch(/rỗng/);
    expect(rangeIssue(range(150_000, true, 150_001, false))).toBeNull(); // chỉ còn đúng 150.000đ
    expect(rangeIssue(range(150_000, false, 150_001, false))).toMatch(/rỗng/); // số nguyên đồng: không có số nào giữa hai đầu
    const bad = PriceCond.safeParse(range(150_000, true, 100_000, true));
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].path).toEqual(["max"]);
  });
  it("nhãn hiển thị rõ ký hiệu", () => {
    expect(priceLabel(range(100_000, true, 150_000, true))).toBe("≥ 100.000đ và ≤ 150.000đ");
    expect(priceLabel(range(100_000, false, 150_000, false))).toBe("> 100.000đ và < 150.000đ");
    expect(priceLabel(at("eq"))).toBe("= 150.000đ");
    expect(priceLabel(at("gte"))).toBe("≥ 150.000đ");
  });
});

describe("không có trần không phải chi không giới hạn", () => {
  it("≥ và > không có trần; ≤, <, =, khoảng có trần", () => {
    expect(priceCap(at("gte"))).toBeNull();
    expect(priceCap(at("gt"))).toBeNull();
    expect(priceCap(at("lte"))).toBe(150_000);
    expect(priceCap(at("lt"))).toBe(149_999);
    expect(priceCap(at("eq"))).toBe(150_000);
    expect(priceCap(range(100_000, true, 150_000, false))).toBe(149_999);
  });
  it("lý do nói đúng chiều: thấp hơn điều kiện = / ≥; vượt ngân sách ≤", () => {
    expect(priceReason("Tổng tiền", 840_000, { op: "eq", amountVnd: 900_000 })).toBe("Tổng tiền 840.000đ thấp hơn điều kiện = 900.000đ.");
    expect(priceReason("Tổng tiền", 840_000, { op: "gte", amountVnd: 900_000 })).toBe("Tổng tiền 840.000đ thấp hơn điều kiện ≥ 900.000đ.");
    expect(priceReason("Tổng tiền", 950_000, { op: "lte", amountVnd: 900_000 })).toBe("Tổng tiền 950.000đ vượt ngân sách ≤ 900.000đ.");
  });
});

describe("mỗi vé và tổng tiền: cả hai phải đạt, không lấy trung bình", () => {
  const t = (...a: number[]) => a.map((amountVnd, i) => ({ code: `G${i + 1}`, amountVnd }));
  it("vé giá khác nhau: một vé vượt mức mỗi vé thì vi phạm dù trung bình đạt", () => {
    const issues = ticketPriceIssues({ unitPrice: { op: "lte", amountVnd: 150_000 } }, t(100_000, 180_000));
    expect(issues.map((i) => i.rule)).toEqual(["C6"]);
    expect(issues[0].actual).toBe("G2 180.000đ");
  });
  it("2 vé đúng 150k mỗi vé, tổng 300k ≤ 300k: đạt; tổng tính cả combo/phí thì so tổng sau cùng", () => {
    const c = { unitPrice: { op: "eq" as const, amountVnd: 150_000 }, budget: { op: "lte" as const, amountVnd: 300_000 } };
    expect(ticketPriceIssues(c, t(150_000, 150_000))).toEqual([]);
    expect(ticketPriceIssues(c, t(150_000, 150_000), 320_000).map((i) => i.rule)).toEqual(["C2"]);
  });
  it("tổng = 150k cho 2 vé: 2 × 75k đạt, 2 × 70k không", () => {
    const c = { budget: { op: "eq" as const, amountVnd: 150_000 } };
    expect(ticketPriceIssues(c, t(75_000, 75_000))).toEqual([]);
    expect(ticketPriceIssues(c, t(70_000, 70_000)).map((i) => i.rule)).toEqual(["C2"]);
  });
});

describe("schema: dữ liệu cũ giữ nghĩa, dữ liệu mới hợp lệ", () => {
  it("giấy ủy quyền cũ chỉ có lte / lt vẫn đọc được, không bị đổi thành =", () => {
    const old = Conditions.parse({ ...busConditions, budget: { op: "lte", amountVnd: 900_000 } });
    expect(old.budget).toEqual({ op: "lte", amountVnd: 900_000 });
    expect(Conditions.parse({ ...busConditions, budget: { op: "lt", amountVnd: 900_000 } }).budget).toEqual({ op: "lt", amountVnd: 900_000 });
  });
  it("năm toán tử và khoảng đều hợp lệ; số lẻ đồng hoặc âm bị từ chối", () => {
    for (const op of ["lt", "lte", "gt", "gte", "eq"]) expect(PriceCond.safeParse({ op, amountVnd: A }).success).toBe(true);
    expect(PriceCond.safeParse(range(100_000, true, 150_000, false)).success).toBe(true);
    expect(PriceCond.safeParse({ op: "eq", amountVnd: 150_000.5 }).success).toBe(false);
    expect(PriceCond.safeParse({ op: "gte", amountVnd: -1 }).success).toBe(false);
    expect(PriceCond.safeParse({ op: "about", amountVnd: A }).success).toBe(false);
    expect(PriceCond.safeParse({ amountVnd: A }).success).toBe(false); // "tầm 150k": chưa có cách so thì chưa hợp lệ
  });
  it("xe / phim: chỉ giá mỗi vé là đủ; không có cả hai thì báo tại ô giá", () => {
    const noBudget: Record<string, unknown> = { ...movieConditions }; delete noBudget.budget;
    expect(Conditions.safeParse({ ...noBudget, unitPrice: { op: "lte", amountVnd: 120_000 } }).success).toBe(true);
    const none = Conditions.safeParse(noBudget);
    expect(none.success).toBe(false);
    expect(none.error?.issues.map((i) => i.path.join("."))).toContain("budget");
  });
  it("chưa rõ mỗi vé hay tổng (pendingPrice): chưa xác nhận được", () => {
    const noBudget: Record<string, unknown> = { ...busConditions }; delete noBudget.budget;
    const r = Conditions.safeParse({ ...noBudget, pendingPrice: { op: "eq", amountVnd: 150_000 } });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join("."))).toEqual(["pendingPrice"]);
  });
  it("gói data vẫn bắt buộc giá gói; điện nước hạn mức tùy chọn nhưng nhận đủ toán tử", () => {
    expect(Conditions.safeParse(dataConditions).success).toBe(true);
    const noBudget: Record<string, unknown> = { ...dataConditions }; delete noBudget.budget;
    expect(Conditions.safeParse(noBudget).success).toBe(false);
    expect(Conditions.safeParse({ ...elecConditions, budget: { op: "gte", amountVnd: 100_000 } }).success).toBe(true);
  });
});
