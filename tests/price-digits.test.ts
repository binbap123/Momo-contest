// Số tiền viết liền không đơn vị và ký hiệu so sánh trong câu tiếng Việt (hàm thuần, AI giả lập, không gọi Gemini/Groq).
// Bảng: nhiều mức tiền (cả số lẻ), mọi toán tử viết bằng chữ / ký hiệu / sát số / không dấu, thử dưới 1đ, đúng mốc, trên 1đ.
import { describe, expect, it } from "vitest";
import { readPrices } from "@/core/intent";
import { normalizeParsed, formatVnd, type ParsedRaw } from "@/core/normalize";
import { PriceCond, priceOk, type PriceOp } from "@/core/price";
import { Conditions } from "@/core/mandate";
import { INTENT_NOW } from "../eval/run-intent";

const one = (text: string) => {
  const r = readPrices(text);
  if (r.kind !== "read") return r;
  return r.items.map((it) => ({ cond: it.cond, scope: it.scope, stated: it.stated, ...(it.approx ? { approx: true } : {}), ...(it.unsure ? { unsure: true } : {}) }));
};
const dotted = (n: number) => formatVnd(n).replace("đ", "");

const FORMS: Record<PriceOp, ((n: number) => string)[]> = {
  eq: [(n) => `tổng đúng ${n}`, (n) => `tổng = ${n}`, (n) => `tổng=${n}`, (n) => `tong dung ${n}`, (n) => `tổng bằng ${dotted(n)}đ`],
  lt: [(n) => `tổng < ${n}`, (n) => `tổng<${n}`, (n) => `tổng dưới ${n}`, (n) => `tong duoi ${n}`],
  lte: [(n) => `tổng <= ${n}`, (n) => `tổng<=${n}`, (n) => `tổng ≤ ${n}`, (n) => `tổng ≤${n}`, (n) => `tổng không quá ${n}`, (n) => `tong ko qua ${n}`],
  gt: [(n) => `tổng > ${n}`, (n) => `tổng>${n}`, (n) => `tổng trên ${n}`],
  gte: [(n) => `tổng >= ${n}`, (n) => `tổng>=${n}`, (n) => `tổng ≥ ${n}`, (n) => `tổng ≥${n}`, (n) => `tổng không dưới ${n}`, (n) => `tong k duoi ${n}`],
};
// Kết quả mong đợi của [n − 1, n, n + 1]
const EXPECT: Record<PriceOp, [boolean, boolean, boolean]> = {
  lt: [true, false, false], lte: [true, true, false], gt: [false, false, true], gte: [false, true, true], eq: [false, true, false],
};
const AMOUNTS = [1_000, 70_000, 125_501, 150_000, 420_000, 2_345_678];

describe("bảng: mọi toán tử × nhiều mức tiền × nhiều cách viết, biên từng đồng", () => {
  for (const op of Object.keys(FORMS) as PriceOp[]) {
    for (const n of AMOUNTS) {
      it(`${op} ${n}`, () => {
        for (const form of FORMS[op]) {
          const text = form(n);
          expect(one(text), text).toEqual([{ cond: { op, amountVnd: n }, scope: "total", stated: true }]);
          const c = { op, amountVnd: n } as PriceCond;
          expect([n - 1, n, n + 1].map((x) => priceOk(x, c)), text).toEqual(EXPECT[op]);
        }
      });
    }
  }

  it("“tổng đúng 150000”, “tổng = 150.000đ”, “tổng=150k” cho cùng một điều kiện", () => {
    const want = [{ cond: { op: "eq", amountVnd: 150_000 }, scope: "total", stated: true }];
    for (const t of ["tổng đúng 150000", "tổng = 150.000đ", "tổng=150k", "tổng =150 nghìn", "tong = 150000d"]) expect(one(t), t).toEqual(want);
  });

  it("khoảng: giữ đúng từng cận, thử cả hai biên", () => {
    const cases: [string, number, boolean, number, boolean][] = [
      ["tổng >=100000 và <150000", 100_000, true, 150_000, false],
      ["tổng>100000 và <=150000", 100_000, false, 150_000, true],
      ["tổng ≥ 125501 và ≤ 125600", 125_501, true, 125_600, true],
      ["tổng từ 100000 đến 150000", 100_000, true, 150_000, true],
      ["tổng 100000-150000", 100_000, true, 150_000, true],
      ["tong tren 125501 nhung duoi 200000", 125_501, false, 200_000, false],
    ];
    for (const [text, lo, loIn, hi, hiIn] of cases) {
      const r = one(text);
      expect(r, text).toEqual([{ cond: { op: "range", min: { amountVnd: lo, inclusive: loIn }, max: { amountVnd: hi, inclusive: hiIn } }, scope: "total", stated: true }]);
      const c = (r as { cond: PriceCond }[])[0].cond;
      expect([lo - 1, lo, lo + 1].map((x) => priceOk(x, c)), text).toEqual([false, loIn, true]);
      expect([hi - 1, hi, hi + 1].map((x) => priceOk(x, c)), text).toEqual([true, hiIn, false]);
    }
  });
});

describe("số tiền khác số vé, giờ, ngày, dung lượng, thời hạn, số điện thoại, mã khách hàng", () => {
  it("“gói >=5GB, giá <=70000”: dung lượng không thành giá", () => {
    expect(one("gói >=5GB, giá <=70000")).toEqual([{ cond: { op: "lte", amountVnd: 70_000 }, scope: null, stated: true }]);
    expect(one("gói >= 5 GB 30 ngày, giá gói <= 125501")).toEqual([{ cond: { op: "lte", amountVnd: 125_501 }, scope: "total", stated: true }]);
  });
  it("mỗi vé và tổng trong cùng câu: giữ cả hai", () => {
    expect(one("2 vé, mỗi vé <=150000, tổng <280000")).toEqual([
      { cond: { op: "lte", amountVnd: 150_000 }, scope: "unit", stated: true },
      { cond: { op: "lt", amountVnd: 280_000 }, scope: "total", stated: true },
    ]);
    expect(one("2 ve, moi ve duoi 125501, tong khong qua 251002")).toEqual([
      { cond: { op: "lt", amountVnd: 125_501 }, scope: "unit", stated: true },
      { cond: { op: "lte", amountVnd: 251_002 }, scope: "total", stated: true },
    ]);
  });
  it.each([
    "2 vé lúc 21:30 ngày 27/11/2026",
    "2 vé đi Đà Lạt thứ Bảy, khởi hành sau 21 giờ",
    "gói 7 ngày 2GB mỗi ngày",
    "gói 30 ngày >= 5GB",
    "con dưới 10 tuổi, đi 3 người",
    "năm 2026 đóng tiền điện tháng 10",
    "số 0912345678",
    "mã khách hàng PN01004417",
    "mã KH 1004417",
    "Đóng tiền điện nhà mẹ",
  ])("không có điều kiện giá: %s", (text) => {
    expect(readPrices(text).kind).toBe("none");
  });
  it("số định danh đứng cạnh giá: chỉ giá được đọc", () => {
    expect(one("số 0912345678 giá dưới 70000")).toEqual([{ cond: { op: "lt", amountVnd: 70_000 }, scope: null, stated: true }]);
    expect(one("mã khách hàng PN01004417, tổng không quá 500000")).toEqual([{ cond: { op: "lte", amountVnd: 500_000 }, scope: "total", stated: true }]);
    expect(one("mã KH 1004417 tổng không quá 500000")).toEqual([{ cond: { op: "lte", amountVnd: 500_000 }, scope: "total", stated: true }]);
    expect(one("thuê bao 0900000101, giá gói =70000")).toEqual([{ cond: { op: "eq", amountVnd: 70_000 }, scope: "total", stated: true }]);
  });
  it("giá nêu mà chưa có cách so: giữ quy ước (số trơn, ví tô vàng); “≠” không biểu diễn được: hỏi", () => {
    expect(one("giá gói 70000")).toEqual([{ cond: { amountVnd: 70_000 }, scope: "total", stated: false }]);
    expect(one("125500/vé")).toEqual([{ cond: { amountVnd: 125_500 }, scope: "unit", stated: false }]);
    expect(one("tổng ≠ 500000")).toEqual([{ cond: { amountVnd: 500_000 }, scope: "total", stated: false, approx: true }]);
    expect(one("tổng != 500000")).toEqual([{ cond: { amountVnd: 500_000 }, scope: "total", stated: false, approx: true }]);
  });
  it("có căn cứ là tiền nhưng số quá nhỏ (“tổng đúng 500”): đánh dấu chưa chắc", () => {
    expect(one("tổng đúng 500")).toEqual([{ cond: { op: "eq", amountVnd: 500 }, scope: "total", stated: true, unsure: true }]);
  });
});

describe("AI đọc đúng, bỏ sót hoặc đọc sai: giấy ủy quyền theo câu gốc; chưa chắc thì chưa xác nhận được", () => {
  const draft = (text: string, raw: ParsedRaw) => normalizeParsed(raw, { now: INTENT_NOW, text });
  const ELEC = (extra: Partial<ParsedRaw> = {}): ParsedRaw => ({ service: "electricity", place_alias: "nhà mẹ", missing: [], ...extra });
  const pc = (scope: string, op: string, amount_vnd: number) => ({ price_conditions: [{ scope, op, amount_vnd, evidence: "" }] });
  const valid = (d: ReturnType<typeof draft>) => Conditions.safeParse(d.conditions).success;

  it("điện “tổng đúng 500000”: AI đúng / bỏ sót / đọc ≤ đều thành = 500.000đ", () => {
    for (const raw of [ELEC(pc("total", "eq", 500_000)), ELEC(), ELEC(pc("total", "lte", 500_000)), ELEC({ budget_text: "500000" })]) {
      expect(draft("Đóng điện nhà mẹ, tổng đúng 500000", raw).conditions.budget).toEqual({ op: "eq", amountVnd: 500_000 });
    }
  });
  it("điện: câu không đặt điều kiện thì không có hạn mức; AI tự thêm hạn mức mà câu không có số nào thì bỏ", () => {
    const none = draft("Đóng tiền điện nhà mẹ", ELEC());
    expect(none.conditions.budget).toBeUndefined();
    expect(none.missing).not.toContain("budget");
    const invented = draft("Đóng tiền điện nhà mẹ", ELEC(pc("total", "lte", 500_000)));
    expect(invented.conditions.budget).toBeUndefined();
  });
  it("điện: câu có số AI đọc nhưng ví chưa đọc chắc (“nhà mẹ 500000”): giữ cách so AI, để trống số, hỏi, chưa xác nhận được", () => {
    const d = draft("Đóng điện nhà mẹ 500000", ELEC(pc("total", "eq", 500_000)));
    expect(d.conditions.budget).toEqual({ op: "eq" });
    expect(d.missing).toContain("budget");
    expect(d.intent!.clarify.budget.suggest).toEqual({ label: "Dùng = 500.000đ", value: { op: "eq", amountVnd: 500_000 } });
    expect(valid(d)).toBe(false);
  });
  it("điện: tiền bằng chữ mà AI không đọc ra hạn mức: hỏi, chưa xác nhận được (khác với không đặt điều kiện)", () => {
    const d = draft("Đóng điện nhà mẹ, tối đa năm trăm nghìn", ELEC());
    expect(d.missing).toContain("budget");
    expect(valid(d)).toBe(false);
    // AI có đọc: vẫn phải chốt (hạn mức điện/nước tùy chọn nên không ngầm nhận số chưa kiểm được)
    const withAi = draft("Đóng điện nhà mẹ, tối đa năm trăm nghìn", ELEC(pc("total", "lte", 500_000)));
    expect(withAi.conditions.budget).toEqual({ op: "lte" });
    expect(withAi.intent!.clarify.budget.suggest?.value).toEqual({ op: "lte", amountVnd: 500_000 });
  });
  it("“tổng đúng 500” (thiếu đơn vị): giữ =, để trống số tiền, gợi ý theo AI; không thành ≤ 500đ", () => {
    const d = draft("Đóng điện nhà mẹ, tổng đúng 500", ELEC());
    expect(d.conditions.budget).toEqual({ op: "eq" });
    expect(d.intent!.clarify.budget.suggest?.value).toEqual({ op: "eq", amountVnd: 500_000 });
    expect(valid(d)).toBe(false);
  });
  it("vé phim “mỗi vé dưới 125500”: AI bỏ sót -> giá mỗi vé < 125.500đ, không có tổng", () => {
    const d = draft("Mua 2 vé Mưa Hè tối thứ Bảy rạp Ánh Sao, mỗi vé dưới 125500",
      { service: "movie", movie_text: "Mưa Hè", cinema_text: "rạp Ánh Sao", date_text: "thứ Bảy", time_text: "tối", quantity: 2, missing: [] });
    expect(d.conditions.unitPrice).toEqual({ op: "lt", amountVnd: 125_500 });
    expect(d.conditions.budget).toBeUndefined();
  });
  it("vé xe: AI đọc cả hai mức là tổng -> mỗi vé ≤ 150.000đ và tổng < 280.000đ", () => {
    const d = draft("Tìm 2 vé TP.HCM đi Đà Lạt thứ Bảy, mỗi vé <=150000, tổng <280000",
      { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 2, missing: [], ...pc("total", "lte", 280_000) });
    expect(d.conditions.unitPrice).toEqual({ op: "lte", amountVnd: 150_000 });
    expect(d.conditions.budget).toEqual({ op: "lt", amountVnd: 280_000 });
  });
  it("gói data: số điện thoại giữ nguyên là thuê bao, giá gói = 70.000đ", () => {
    const d = draft("Mua gói 7 ngày cho số 0900000101, giá gói =70000",
      { service: "mobile_data", contact_alias: "0900000101", data_text: "gói 7 ngày", missing: [], ...pc("total", "lte", 70_000) });
    expect(d.conditions.budget).toEqual({ op: "eq", amountVnd: 70_000 });
    expect(d.conditions.subscriberId).toBe("sub_me_mbf");
  });
  it("nước: mã khách hàng cạnh giá giữ nguyên, hạn mức đúng số", () => {
    const d = draft("Đóng tiền nước căn hộ của tôi mã khách hàng SM0581274, tổng <=400000",
      { service: "water", place_alias: "căn hộ của tôi", missing: [] });
    expect(d.conditions.budget).toEqual({ op: "lte", amountVnd: 400_000 });
    expect(d.conditions.placeId).toBe("place_can_ho");
  });
});
