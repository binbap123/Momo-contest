// Bộ câu đánh giá điều kiện giá cho model thật (eval/price-cases.ts): kiểm tra bộ câu viết đúng và hàm chấm. KHÔNG gọi model;
// kết quả với Gemini/Groq chỉ có khi chạy `pnpm eval:price` (tốn lượt gọi).
import { describe, expect, it } from "vitest";
import { PriceCond } from "@/core/price";
import { PRICE_CASES, PRICE_FIELDS } from "../eval/price-cases";
import { gradePrice, priceReport, show } from "../eval/run-price";

describe("bộ câu đánh giá điều kiện giá (chưa chạy với model thật trong test)", () => {
  it("mã câu không trùng; đáp án là điều kiện hợp lệ hoặc “tầm X” chưa có cách so; câu “tầm” phải hỏi đúng trường đó", () => {
    expect(new Set(PRICE_CASES.map((c) => c.id)).size).toBe(PRICE_CASES.length);
    for (const c of PRICE_CASES) {
      for (const [k, v] of Object.entries(c.expect)) {
        expect(PRICE_FIELDS, c.id).toContain(k);
        if (v === null) continue;
        if ("op" in v) expect(PriceCond.safeParse(v).success, c.id).toBe(true);
        else expect(c.ask, c.id).toContain(k);
      }
      if (c.kind === "scope" && c.expect.pendingPrice) expect(c.ask, c.id).toContain("pendingPrice");
      if (c.service !== "bus" && c.service !== "movie") expect(c.expect.unitPrice ?? c.expect.pendingPrice, c.id).toBeUndefined();
    }
    for (const s of ["bus", "movie", "mobile_data", "electricity", "water"]) expect(PRICE_CASES.some((c) => c.service === s)).toBe(true);
    for (const op of ["lt", "lte", "gt", "gte", "eq", "range"]) {
      expect(PRICE_CASES.some((c) => Object.values(c.expect).some((v) => v && "op" in v && v.op === op)), op).toBe(true);
    }
  });

  it("hàm chấm: sai cách so, sai phạm vi, tự đặt giá khi phải để trống, hỏi thiếu / hỏi thừa đều bị tính sai", () => {
    const eqTotal = PRICE_CASES.find((x) => x.id === "pc-b01")!; // tổng đúng 860k
    const good = gradePrice(eqTotal, { conditions: { budget: { amountVnd: 860_000, op: "eq" } }, missing: [] }); // khác thứ tự khóa vẫn đúng
    expect(good.ok).toBe(true);
    expect(gradePrice(eqTotal, { conditions: { budget: { op: "lte", amountVnd: 860_000 } }, missing: [] }).ok).toBe(false);
    expect(gradePrice(eqTotal, { conditions: { unitPrice: { op: "eq", amountVnd: 860_000 } }, missing: [] }).ok).toBe(false);
    expect(gradePrice(eqTotal, { conditions: { budget: { op: "eq", amountVnd: 860_000 } }, missing: ["budget"] }).askOk).toBe(false);

    const approx = PRICE_CASES.find((x) => x.id === "pc-b05")!; // tầm 850k: giữ số, hỏi, không tự chọn ≤
    expect(gradePrice(approx, { conditions: { budget: { amountVnd: 850_000 } }, missing: ["budget"] }).ok).toBe(true);
    expect(gradePrice(approx, { conditions: { budget: { op: "lte", amountVnd: 850_000 } }, missing: [] }).ok).toBe(false);

    const none = PRICE_CASES.find((x) => x.id === "pc-u02")!; // nước, không nói hạn mức
    expect(gradePrice(none, { conditions: {}, missing: [] }).ok).toBe(true);
    expect(gradePrice(none, { conditions: { budget: { op: "lte", amountVnd: 500_000 } }, missing: [] }).ok).toBe(false);
    expect(show({ op: "range", min: { amountVnd: 1000, inclusive: false }, max: { amountVnd: 2000, inclusive: true } })).toBe("> 1.000đ và ≤ 2.000đ");
  });

  it("báo cáo tách “AI một mình” và “sau đối chiếu”, đếm cả hồi quy", () => {
    const c = PRICE_CASES[0];
    const right = gradePrice(c, { conditions: { budget: c.expect.budget }, missing: [] });
    const wrong = gradePrice(c, { conditions: {}, missing: [] });
    const base = { id: c.id, kind: c.kind, text: c.text, service: c.service };
    const md = priceReport([{ ...base, ai: wrong, final: right }, { ...base, ai: right, final: wrong }, { ...base, error: "quota" }],
      { provider: "gemini", runs: 1, cases: 1 });
    expect(md).toContain("AI sai, đối chiếu sửa đúng: 1");
    expect(md).toContain("AI đúng, đối chiếu làm sai (hồi quy): 1");
    expect(md).toContain("Lỗi gọi AI: 1");
  });
});
