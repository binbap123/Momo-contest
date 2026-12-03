// Bộ câu đánh giá tự chọn cho model thật (eval/autopick-cases.ts): kiểm tra bộ câu viết đúng và hàm chấm. KHÔNG gọi model;
// kết quả với Gemini/Groq chỉ có khi chạy `pnpm eval:autopick` (tốn lượt gọi).
import { describe, expect, it } from "vitest";
import { AUTO_TARGETS } from "@/core/mandate";
import { AUTO_FIELDS } from "@/core/autopick";
import { AUTOPICK_CASES } from "../eval/autopick-cases";
import { gradeAutopick } from "../eval/run-autopick";

describe("bộ câu đánh giá tự chọn (chưa chạy với model thật trong test)", () => {
  it("mã câu không trùng; mục tự chọn hợp lệ cho đúng dịch vụ; câu không giao quyền thì picks rỗng", () => {
    expect(new Set(AUTOPICK_CASES.map((c) => c.id)).size).toBe(AUTOPICK_CASES.length);
    for (const c of AUTOPICK_CASES) {
      for (const p of c.picks) {
        expect(AUTO_TARGETS).toContain(p);
        expect(AUTO_FIELDS[c.service]).toContain(p);
      }
      if (["suggest", "question", "forbid", "not_provided", "specified"].includes(c.kind)) expect(c.picks, c.id).toEqual([]);
    }
    for (const s of ["bus", "movie", "mobile_data", "electricity", "water"]) expect(AUTOPICK_CASES.some((c) => c.service === s)).toBe(true);
  });

  it("hàm chấm: quyền thừa/thiếu, trường phải trống, hỏi lại mà lại tự điền đều bị tính sai", () => {
    const c = AUTOPICK_CASES.find((x) => x.id === "ap-b05")!; // operator + ưu tiên rẻ, không có ngân sách
    const good = gradeAutopick(c, { conditions: { autoPick: [{ field: "operator", source: "text" }], prefer: "cheapest" }, missing: [] });
    expect(good.picksOk && good.fields.every((f) => f.ok)).toBe(true);
    const budgetInvented = gradeAutopick(c, { conditions: { autoPick: [{ field: "operator", source: "text" }], prefer: "cheapest",
      budget: { op: "lte", amountVnd: 1 } }, missing: [] });
    expect(budgetInvented.fields.find((f) => f.field === "budget")?.ok).toBe(false);
    expect(gradeAutopick(c, { conditions: {}, missing: [] }).picksOk).toBe(false);
    const ask = AUTOPICK_CASES.find((x) => x.id === "ap-b04")!;
    expect(gradeAutopick(ask, { conditions: { autoPick: [{ field: "operator", source: "text" }], origin: "TP.HCM" }, missing: ["origin"] }).missingOk).toBe(false);
  });
});
