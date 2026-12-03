// Đọc số, toán tử, phủ định và ghép cận trong điều kiện giá (hàm thuần, AI giả lập). Bốn lỗi gốc trên bản 1291247:
// "500 000 đồng" (nhóm nghìn bằng dấu cách), "bằng: 500000" (dấu hai chấm), "từ A đến dưới B" (khoảng có từ so sánh), "không được thấp hơn"
// (phủ định trước từ so sánh). Sửa theo cơ chế, không theo đúng bốn câu: mỗi nhóm thử nhiều cách viết, nhiều mức tiền và từng biên 1đ.
import { describe, expect, it } from "vitest";
import { readPrices } from "@/core/intent";
import { normalizeParsed, type ParsedRaw } from "@/core/normalize";
import { PriceCond, priceOk, priceSentence } from "@/core/price";
import { Conditions } from "@/core/mandate";
import { reviewGaps, reviewOf, splitReview } from "@/core/price-review";
import { INTENT_NOW } from "../eval/run-intent";

const conds = (text: string) => {
  const r = readPrices(text);
  return r.kind === "read" ? r.items.map((it) => ({ cond: it.cond, scope: it.scope })) : r;
};
const partial = (text: string) => {
  const r = readPrices(text);
  return r.kind === "read" ? r.items.map((it) => it.partial?.text ?? null) : r.kind;
};
const S = (op: string, amountVnd: number, scope: "unit" | "total" | null = "total") => [{ cond: { op, amountVnd }, scope }];
const R = (min: number, minIn: boolean, max: number, maxIn: boolean, scope: "unit" | "total" | null = "total") =>
  [{ cond: { op: "range", min: { amountVnd: min, inclusive: minIn }, max: { amountVnd: max, inclusive: maxIn } }, scope }];
const group = (n: number, sep = " ") => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);

describe("số tiền nhóm nghìn bằng dấu cách", () => {
  for (const n of [70_000, 125_501, 500_000, 1_250_000]) {
    it(`${group(n)}`, () => {
      for (const t of [`tổng đúng ${group(n)} đồng`, `tong dung ${group(n)} dong`, `tổng đúng ${group(n)}đ`, `tổng = ${group(n)} VND`,
        `tổng đúng ${group(n, " ")} đồng`, `tổng bằng ${group(n)}`]) {
        expect(conds(t), t).toEqual(S("eq", n));
      }
    });
  }
  it("hai đại lượng cạnh nhau không bị gộp: “2 vé 150000 mỗi vé”, “2 vé 150 000 mỗi vé”, “mua 2 150 000đ mỗi vé”", () => {
    for (const t of ["2 vé 150000 mỗi vé", "2 vé 150 000 mỗi vé", "mua 2 150 000đ mỗi vé", "lấy 2 150 000 đồng một vé"]) {
      const r = readPrices(t);
      expect(r.kind === "read" && r.items.map((x) => [(x.cond as { amountVnd: number }).amountVnd, x.scope]), t).toEqual([[150_000, "unit"]]);
    }
  });
  it("số không phải tiền giữ nguyên: số điện thoại có dấu cách, giờ, dung lượng", () => {
    expect(conds("số 0900 000 101, giá gói dưới 70 000 đồng")).toEqual(S("lt", 70_000));
    expect(readPrices("2 vé lúc 21 30 thứ Bảy").kind).toBe("none");
    expect(readPrices("gói 7 ngày 3 000 MB").kind).toBe("none");
  });
});

describe("dấu hai chấm giữa toán tử và số", () => {
  it.each([
    ["tổng phải bằng: 500000 đồng", S("eq", 500_000)],
    ["tong phai bang: 500000 dong", S("eq", 500_000)],
    ["tổng phải bằng : 500 000 đồng", S("eq", 500_000)],
    ["tổng không quá: 420000", S("lte", 420_000)],
    ["tổng: <= 125501", S("lte", 125_501)],
    ["tổng tối thiểu: 70k", S("gte", 70_000)],
  ])("%s", (t, want) => expect(conds(t)).toEqual(want));
});

describe("khoảng có từ so sánh ở từng đầu: giữ đúng cả hai cận", () => {
  it.each([
    ["tổng từ 425000 đến dưới 500000", R(425_000, true, 500_000, false)],
    ["tong tu 425000 den duoi 500000", R(425_000, true, 500_000, false)],
    ["tổng từ 425 000 đến dưới 500 000 đồng", R(425_000, true, 500_000, false)],
    ["tổng từ trên 425000 đến 500000", R(425_000, false, 500_000, true)],
    ["tổng từ trên 425k đến dưới 500k", R(425_000, false, 500_000, false)],
    ["tổng từ 425000 tới không quá 500000", R(425_000, true, 500_000, true)],
    ["tổng từ 425000 trở lên đến dưới 500000", R(425_000, true, 500_000, false)],
    ["tổng từ 425000 cho đến dưới 500000", R(425_000, true, 500_000, false)],
    ["mỗi vé từ 150000 đến dưới 200000, tổng không quá 380000", [...R(150_000, true, 200_000, false, "unit"), ...S("lte", 380_000)]],
  ])("%s", (t, want) => expect(conds(t)).toEqual(want));

  it("biên từng đồng của [425.000, 500.000) và (425.000, 500.000]", () => {
    const half = PriceCond.parse(R(425_000, true, 500_000, false)[0].cond);
    expect([424_999, 425_000, 499_999, 500_000].map((n) => priceOk(n, half))).toEqual([false, true, true, false]);
    const other = PriceCond.parse(R(425_000, false, 500_000, true)[0].cond);
    expect([425_000, 425_001, 500_000, 500_001].map((n) => priceOk(n, other))).toEqual([false, true, true, false]);
  });
});

describe("phủ định đứng trước từ so sánh: chiều ngược lại", () => {
  const GTE = ["không được thấp hơn", "khong duoc thap hon", "không được dưới", "không được ít hơn", "không được phép rẻ hơn",
    "không thể thấp hơn", "chẳng được dưới", "ko dc thap hon", "k được dưới", "đừng thấp hơn", "không nên dưới"];
  const LTE = ["không được vượt quá", "khong duoc vuot qua", "không được quá", "không được trên", "không được cao hơn", "đừng vượt quá",
    "ko dc qua", "không được hơn"];
  for (const n of [125_501, 500_000]) {
    it(`≥ ${n}`, () => {
      for (const w of GTE) {
        expect(conds(`tổng ${w} ${n}`), w).toEqual(S("gte", n));
        const c = PriceCond.parse({ op: "gte", amountVnd: n });
        expect([n - 1, n, n + 1].map((x) => priceOk(x, c))).toEqual([false, true, true]);
      }
    });
    it(`≤ ${n}`, () => {
      for (const w of LTE) expect(conds(`tổng ${w} ${n}`), w).toEqual(S("lte", n));
    });
  }
  it("“đúng” (bỏ dấu trùng “đừng”) không bị đảo; phủ định nằm sẵn trong từ so sánh không bị đảo hai lần", () => {
    expect(conds("tổng đúng dưới 400k")).toEqual(S("lt", 400_000));
    expect(conds("tổng không dưới 400k")).toEqual(S("gte", 400_000));
    expect(conds("tổng không quá 500k")).toEqual(S("lte", 500_000));
  });
  it("“không được bằng” không biểu diễn được (≠): giữ số, không tự chọn cách so", () => {
    const r = readPrices("tổng không được bằng 500000");
    expect(r.kind === "read" && r.items[0].approx).toBe(true);
  });
});

describe("đọc chưa trọn: đánh dấu, không coi một vế là toàn bộ yêu cầu", () => {
  it.each([
    ["Đóng điện nhà mẹ, tổng từ 425000", "tổng từ 425000"],
    ["Đóng điện nhà mẹ, tổng từ 425000, nhưng dưới 500000", "tổng từ 425000, nhưng dưới 500000"],
    ["Đóng điện nhà mẹ, tổng dưới 300k hoặc trên 500k", "tổng dưới 300k hoặc trên 500k"],
    ["Đóng điện nhà mẹ, tổng tối đa 500k trừ khi có phí trễ hạn", "tổng tối đa 500k trừ khi có phí trễ hạn"],
    ["Đóng điện nhà mẹ, tổng 450k tối đa 500k", "tổng 450k tối đa 500k"],
  ])("%s", (t, ev) => expect(partial(t)).toEqual([ev]));
  it("đọc trọn thì không đánh dấu (không hỏi thừa)", () => {
    for (const t of ["2 vé Đà Lạt, vé 450k, tối đa 900k cho cả hai", "không quá 500k, đừng chọn ghế cuối", "mã KH 1004417 tổng không quá 500000",
      "tổng từ 425000 đến dưới 500000", "tổng không được thấp hơn 500000", "không cần cạnh nhau, tổng tối đa 500k"]) {
      const p = partial(t);
      expect(Array.isArray(p) && p.every((x) => x === null), t).toBe(true);
    }
  });
});

describe("AI đúng / bỏ sót / trái câu: chỉ tự chốt khi hiểu trọn", () => {
  const draft = (text: string, price?: NonNullable<ParsedRaw["price_conditions"]>) =>
    normalizeParsed({ service: "electricity", place_alias: "nhà mẹ", missing: [], ...(price ? { price_conditions: price } : {}) }, { now: INTENT_NOW, text });
  const p = (op: string, amount_vnd: number) => ({ scope: "total", op, amount_vnd, evidence: "" });
  const pr = (min: number, minIn: boolean, max: number, maxIn: boolean) =>
    ({ scope: "total", op: "range", min_vnd: min, min_inclusive: minIn, max_vnd: max, max_inclusive: maxIn, evidence: "" });
  const valid = (d: ReturnType<typeof draft>) => PriceCond.safeParse(d.conditions.budget).success;
  const range = { op: "range", min: { amountVnd: 425_000, inclusive: true }, max: { amountVnd: 500_000, inclusive: false } };

  it("bốn câu gốc đọc trọn: theo câu gốc dù AI đúng, bỏ sót hay trái; không hỏi", () => {
    const cases: [string, unknown, ReturnType<typeof p | typeof pr>[]][] = [
      ["Đóng điện nhà mẹ, tổng đúng 500 000 đồng", { op: "eq", amountVnd: 500_000 }, [p("eq", 500_000), p("lte", 500_000)]],
      ["Đóng điện nhà mẹ, tổng phải bằng: 500000 đồng", { op: "eq", amountVnd: 500_000 }, [p("eq", 500_000), p("lte", 500_000)]],
      ["Đóng điện nhà mẹ, tổng từ 425000 đến dưới 500000", range, [pr(425_000, true, 500_000, false), p("lt", 500_000)]],
      ["Đóng điện nhà mẹ, tổng không được thấp hơn 500000", { op: "gte", amountVnd: 500_000 }, [p("gte", 500_000), p("lt", 500_000)]],
    ];
    for (const [text, want, ais] of cases) {
      for (const ai of [undefined, ...ais.map((x) => [x])]) {
        const d = draft(text, ai);
        expect(d.conditions.budget, `${text} / AI ${JSON.stringify(ai)}`).toEqual(want);
        expect(d.missing).not.toContain("budget");
      }
    }
  });

  it("ví chỉ nhận một cận, AI đọc khoảng: không ghi đè thành mức trần; đề xuất đúng khoảng; chưa xác nhận được tới khi chốt", () => {
    const d = draft("Đóng điện nhà mẹ, tổng từ 425000, nhưng dưới 500000", [pr(425_000, true, 500_000, false)]);
    expect(d.conditions.budget).not.toEqual({ op: "lt", amountVnd: 500_000 });
    expect(valid(d)).toBe(false);
    expect(d.missing).toContain("budget");
    const cl = d.intent!.clarify.budget;
    expect(cl.question).toContain("“tổng từ 425000, nhưng dưới 500000”");
    expect(cl.question).toContain("425.000đ ≤ tổng hóa đơn < 500.000đ");
    expect(cl.suggest).toEqual({ label: "Dùng 425.000đ ≤ tổng hóa đơn < 500.000đ", value: range });
    // Người dùng bấm dùng đề xuất: điều kiện đầy đủ, xác nhận được
    const after = { ...d.conditions, budget: cl.suggest!.value, billCodes: ["HDD-2610-004417"] };
    expect(Conditions.safeParse(after).success).toBe(true);
  });

  it("AI bỏ sót, hoặc AI trái với phần ví đọc chắc: không có đề xuất, yêu cầu nhập đủ", () => {
    for (const ai of [undefined, [p("gte", 500_000)], [p("lt", 400_000)]]) {
      const d = draft("Đóng điện nhà mẹ, tổng từ 425000, nhưng dưới 500000", ai);
      expect(valid(d)).toBe(false);
      expect(d.intent!.clarify.budget.suggest, JSON.stringify(ai)).toBeUndefined();
    }
  });

  it("“tổng từ 425000” bỏ lửng: giữ đầu dưới đã biết, đầu trên để trống; không thành ≤ 425.000đ", () => {
    const d = draft("Đóng điện nhà mẹ, tổng từ 425000");
    expect(d.conditions.budget).toEqual({ op: "range", min: { amountVnd: 425_000, inclusive: true }, max: { inclusive: true } });
    expect(valid(d)).toBe(false);
    const withAi = draft("Đóng điện nhà mẹ, tổng từ 425000", [p("gte", 425_000)]);
    expect(withAi.intent!.clarify.budget.suggest?.value).toEqual({ op: "gte", amountVnd: 425_000 });
  });

  it("AI lấy nhầm mã khách hàng làm giá: ví biết đó không phải tiền nên vẫn sửa như trước, không hỏi", () => {
    const d = draft("Đóng điện nhà mẹ mã KH 1004417, tổng không quá 500000", [p("lte", 1_004_417)]);
    expect(d.conditions.budget).toEqual({ op: "lte", amountVnd: 500_000 });
    expect(d.missing).not.toContain("budget");
  });

  it("vé xe: AI đọc thêm giá mỗi vé từ một số có trong câu mà ví bỏ qua: hỏi kèm cách hiểu của AI, không âm thầm bỏ", () => {
    const d = normalizeParsed({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 2, missing: [],
      price_conditions: [{ scope: "total", op: "lte", amount_vnd: 900_000, evidence: "" }, { scope: "unit", op: "lte", amount_vnd: 450_000, evidence: "" }] },
    { now: INTENT_NOW, text: "2 vé TP.HCM đi Đà Lạt thứ Bảy, vé 450k, tối đa 900k cho cả hai" });
    expect(d.conditions.budget).toEqual({ op: "lte", amountVnd: 900_000 });
    expect(d.conditions.unitPrice).toEqual({ op: "lte" });
    expect(d.intent!.clarify.unitPrice.suggest?.value).toEqual({ op: "lte", amountVnd: 450_000 });
  });

  it("hóa đơn không có điều kiện giá: không hạn mức, không hỏi", () => {
    const d = draft("Đóng tiền điện nhà mẹ kỳ này");
    expect(d.conditions.budget).toBeUndefined();
    expect(d.missing).not.toContain("budget");
  });
});

describe("chặn ở máy chủ (core/price-review.ts)", () => {
  const stored = { service: "electricity", placeId: "p", billCodes: ["x"], budget: { op: "lt" } };
  const review = reviewOf(stored, { budget: { question: "q", suggest: { label: "l", value: { op: "lt", amountVnd: 1 } } } });
  it("trường giá chưa đọc trọn phải có điều kiện hợp lệ: bỏ trống hay giữ nguyên bản nháp đều thiếu", () => {
    const saved = { ...stored, priceReview: review };
    expect(reviewGaps(saved, { ...stored, budget: undefined })).toEqual(["budget"]);
    expect(reviewGaps(saved, stored)).toEqual(["budget"]);
    expect(reviewGaps(saved, { ...stored, budget: { op: "lt", amountVnd: 500_000 } })).toEqual([]);
  });
  it("“Giá này áp cho”: giải quyết khi đặt vào Mỗi vé hoặc Tổng tiền", () => {
    const pending = { service: "bus", pendingPrice: { op: "eq" } };
    expect(reviewGaps(pending, { service: "bus" })).toEqual(["pendingPrice"]);
    expect(reviewGaps(pending, { service: "bus", unitPrice: { op: "eq", amountVnd: 450_000 } })).toEqual([]);
  });
  it("bản nháp đầy đủ hoặc không đặt điều kiện giá: không có gì phải xác nhận", () => {
    expect(reviewOf({ service: "electricity", budget: { op: "eq", amountVnd: 1 } }, {})).toBeNull();
    expect(reviewOf({ service: "electricity" }, {})).toBeNull();
    expect(reviewGaps({ service: "electricity" }, { service: "electricity" })).toEqual([]);
  });
  it("đọc lại: tách khóa lưu kèm khỏi điều kiện", () => {
    const { conditions, review: r } = splitReview({ ...stored, priceReview: review });
    expect(conditions).toEqual(stored);
    expect(r).toEqual(review);
  });
  it("câu đề xuất ghi đủ tên đại lượng và cận", () => {
    expect(priceSentence({ op: "range", min: { amountVnd: 425_000, inclusive: true }, max: { amountVnd: 500_000, inclusive: false } }, "tổng"))
      .toBe("425.000đ ≤ tổng < 500.000đ");
    expect(priceSentence({ op: "gte", amountVnd: 500_000 }, "mỗi vé")).toBe("mỗi vé ≥ 500.000đ");
  });
});
