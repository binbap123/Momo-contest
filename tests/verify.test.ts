import { describe, expect, it } from "vitest";
import { commonRules, decide, verify, sumLines, unapprovedFees, isVerifiedPayee, type Rule } from "@/core/verify";
import { NOW, busConditions, mandate, order } from "./fixtures";
import { sameConditions } from "@/core/mandate";

const [C1, C2, C3, C4, C5] = commonRules;
const ctx = (m = mandate(), o = order()) => ({ mandate: m, order: o, now: NOW });

describe("C1 ủy quyền còn hiệu lực", () => {
  it("đạt khi confirmed và chưa hết hạn", () => expect(C1(ctx())).toBeNull());
  it("đạt khi không đặt hạn", () => expect(C1(ctx(mandate({ expiresAt: null })))).toBeNull());
  it("chặn khi còn là bản nháp", () => expect(C1(ctx(mandate({ status: "draft" })))?.level).toBe("BLOCK"));
  it("chặn khi đã dùng", () => expect(C1(ctx(mandate({ status: "used" })))?.rule).toBe("C1"));
  it("chặn khi hết hạn", () => {
    const v = C1(ctx(mandate({ expiresAt: new Date("2026-11-25T05:00:00Z") })));
    expect(v).toMatchObject({ rule: "C1", level: "BLOCK" });
    expect(v?.actual).toBe("hết hạn lúc 12:00 ngày 25/11/2026"); // 05:00 UTC = 12:00 giờ Việt Nam, không in ISO
  });
});

describe("C2 ngân sách", () => {
  const withBudget = (op: "lte" | "lt", amountVnd: number) =>
    mandate({ conditions: { ...busConditions, budget: { op, amountVnd } } });
  it('"tối đa" cho phép đúng bằng trần', () => expect(C2(ctx(withBudget("lte", 840_000)))).toBeNull());
  it('"dưới" chặn khi bằng trần', () => expect(C2(ctx(withBudget("lt", 840_000)))?.rule).toBe("C2"));
  it('"dưới" đạt khi nhỏ hơn trần', () => expect(C2(ctx(withBudget("lt", 840_001)))).toBeNull());
  it("chặn khi vượt trần", () => {
    const v = C2(ctx(withBudget("lte", 800_000)));
    expect(v).toMatchObject({ rule: "C2", level: "BLOCK", expected: "≤ 800.000đ", actual: "840.000đ" });
  });
});

describe("C3 người nhận đã xác minh (CH-01)", () => {
  it("đạt với nhà xe trong danh bạ", () => expect(C3(ctx())).toBeNull());
  it("chặn người nhận ngoài danh bạ", () =>
    expect(C3(ctx(mandate(), order({ payeeId: "tk_la_9999" }))))?.toMatchObject({ rule: "C3", level: "BLOCK" }));
  it("chặn người nhận đã xác minh nhưng của dịch vụ khác", () => {
    expect(isVerifiedPayee("bus", "payee_movie_anh_sao")).toBe(false);
    expect(C3(ctx(mandate(), order({ payeeId: "payee_movie_anh_sao" })))?.rule).toBe("C3");
  });
});

describe("C4 phí ngoài thỏa thuận (CH-01)", () => {
  it("đạt khi không có dòng phí", () => expect(C4(ctx())).toBeNull());
  it("chặn phí chưa duyệt dù tổng vẫn dưới trần", () => {
    const lines = [...order().lines, { kind: "fee" as const, code: "service_fee", label: "Phí tiện ích", amountVnd: 10_000 }];
    const v = C4(ctx(mandate(), order({ lines, totalVnd: 850_000 })));
    expect(v).toMatchObject({ rule: "C4", level: "BLOCK", actual: "Phí tiện ích" });
    expect(unapprovedFees("bus", lines)).toEqual(["Phí tiện ích"]);
  });
});

describe("C5 tổng khớp từng dòng", () => {
  it("đạt khi tổng bằng tổng dòng", () => expect(C5(ctx())).toBeNull());
  it("chặn khi tổng lệch", () => {
    expect(sumLines(order().lines)).toBe(840_000);
    expect(C5(ctx(mandate(), order({ totalVnd: 800_000 }))))?.toMatchObject({ rule: "C5", expected: "840.000đ" });
  });
});

describe("verify()", () => {
  it("đơn hợp lệ ra MATCH", () => expect(verify(ctx())).toEqual({ verdict: "MATCH", violations: [] }));

  it("gộp nhiều vi phạm và trả BLOCK", () => {
    const r = verify(ctx(mandate({ status: "used" }), order({ payeeId: "la", totalVnd: 1 })));
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.map((v) => v.rule)).toEqual(["C1", "C3", "C5"]);
    expect(r.violations.every((v) => v.reason.length > 0)).toBe(true);
  });

  it("BLOCK luôn thắng CLARIFY", () => {
    const clarify: Rule = () => ({ rule: "T1", level: "CLARIFY", field: "x", expected: "", actual: "", reason: "Thiếu dữ liệu." });
    const block: Rule = () => ({ rule: "T2", level: "BLOCK", field: "y", expected: "", actual: "", reason: "Sai." });
    expect(verify(ctx(), [clarify]).verdict).toBe("CLARIFY");
    expect(verify(ctx(), [clarify, block]).verdict).toBe("BLOCK");
    expect(decide([])).toBe("MATCH");
  });
});

describe("xác nhận lại giấy ủy quyền", () => {
  it("cùng điều kiện khác thứ tự khóa thì không tính là sửa (gia hạn giữ phiên bản)", () => {
    const a = { service: "bus", budget: { op: "lte", amountVnd: 900_000 }, quantity: 2, zone: undefined };
    const b = { quantity: 2, budget: { amountVnd: 900_000, op: "lte" }, service: "bus" };
    expect(sameConditions(a, b)).toBe(true);
    expect(sameConditions(a, { ...b, quantity: 3 })).toBe(false);
    expect(sameConditions({ ids: ["a", "b"] }, { ids: ["b", "a"] })).toBe(false); // thứ tự trong mảng vẫn có nghĩa
  });
});
