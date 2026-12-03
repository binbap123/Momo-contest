// Điều kiện giá trong tìm kiếm, chọn ghế và kiểm tra đơn của cả bốn dịch vụ (hàm thuần, danh mục mặc định, không gọi AI).
// Mọi nơi dùng chung priceOk (core/price.ts) nên "tìm thấy" và "kiểm tra đơn cuối" không lệch nhau.
import { describe, expect, it } from "vitest";
import { searchBus, checkBusSeatChoice, type BusConditions } from "@/services/bus/search";
import { searchMovie, type MovieConditions } from "@/services/movie/search";
import { budgetMismatch, searchDataPackage } from "@/services/mobile/search";
import { tripById } from "@/services/bus/data";
import { verify } from "@/core/verify";
import type { Conditions } from "@/core/mandate";
import { busConditions, BUS_DATE, mandate, order, NOW } from "./fixtures";

const bus = (over: Partial<BusConditions>): BusConditions => ({ ...(busConditions as BusConditions), deck: "any", seatsAdjacent: false,
  departFrom: "00:00", departTo: "23:59", escalateIf: [], ...over });
const totals = (r: ReturnType<typeof searchBus>) => r.options.map((o) => [o.tripId, o.totalVnd]);

describe("vé xe: nhóm giường đạt điều kiện giá, không chỉ nhóm rẻ nhất", () => {
  it("“tổng ≥ 900k”: chọn tổ hợp tầng đạt (bxl_2015: 2 × 450k), loại chuyến chỉ có 760–840k", () => {
    const r = searchBus(bus({ budget: { op: "gte", amountVnd: 900_000 } }), {}, NOW);
    expect(Object.fromEntries(totals(r))).toMatchObject({ bxl_2015: 900_000 });
    for (const [, t] of totals(r)) expect(t).toBeGreaterThanOrEqual(900_000);
    expect(r.excluded.find((x) => x.tripId === "gcn_1930")!.reasons.map((m) => m.rule)).toEqual(["C2"]);
  });
  it("“tổng = 930k”: chuyến chỉ có tổ hợp 1 dưới + 1 trên mới đạt (480k + 450k)", () => {
    const r = searchBus(bus({ budget: { op: "eq", amountVnd: 930_000 } }), {}, NOW);
    expect(totals(r)).toEqual([["bxl_2015", 930_000]]);
  });
  it("“tối đa 900k” (giấy cũ): kết quả như trước, nhóm rẻ nhất", () => {
    const r = searchBus(bus({ budget: { op: "lte", amountVnd: 900_000 } }), {}, NOW);
    expect(Object.fromEntries(totals(r))).toMatchObject({ gcn_0800: 700_000, gcn_1930: 840_000, bxl_2230: 760_000, bxl_2015: 900_000 });
  });
  it("giá mỗi vé “> 400k”: tầng trên 380k bị loại dù tổng nhỏ; vé 420k đạt", () => {
    const r = searchBus(bus({ budget: undefined, unitPrice: { op: "gt", amountVnd: 400_000 } }), {}, NOW);
    expect(r.options.map((o) => o.tripId).sort()).toEqual(["bxl_2015", "gcn_1930"]);
    expect(r.excluded.find((x) => x.tripId === "gcn_0800")!.reasons[0]).toMatchObject({ rule: "C6", field: "unit" });
  });
  it("người dùng tự chọn giường: vé vượt giá mỗi vé bị từ chối với lý do nêu đúng vé", () => {
    const c = bus({ unitPrice: { op: "lte", amountVnd: 460_000 } });
    const res = checkBusSeatChoice(c, tripById("bxl_2015")!, new Set(), ["A01", "B01"]);
    expect("error" in res && res.error).toMatch(/Vé A01 480.000đ vượt ngân sách mỗi vé ≤ 460.000đ/);
  });
});

describe("vé phim: một giá mỗi suất, so cả mỗi vé và tổng", () => {
  const movie: MovieConditions = { service: "movie", escalateIf: [], movieId: "mua_he", cinemaIds: ["anh_sao"], date: BUS_DATE,
    timeFrom: "00:00", timeTo: "23:59", quantity: 2, language: "any", seatsAdjacent: false, noCombo: true };
  it("“mỗi vé = 110k”: chỉ suất 110k", () => {
    const r = searchMovie({ ...movie, unitPrice: { op: "eq", amountVnd: 110_000 } }, {}, NOW);
    expect(r.options.length).toBeGreaterThan(0);
    for (const o of r.options) expect(o.priceVnd).toBe(110_000);
  });
  it("“tổng > 220k và ≤ 280k”: chỉ suất 140k (2 × 140k = 280k)", () => {
    const r = searchMovie({ ...movie, budget: { op: "range", min: { amountVnd: 220_000, inclusive: false }, max: { amountVnd: 280_000, inclusive: true } } }, {}, NOW);
    expect(r.options.map((o) => o.totalVnd)).toEqual([280_000]);
  });
});

describe("gói data: điều kiện là giá gói", () => {
  it("biên từng đồng với =, ≥", () => {
    const cond = { budget: { op: "eq", amountVnd: 70_000 } } as never;
    expect(budgetMismatch(70_000, cond)).toBeNull();
    expect(budgetMismatch(69_999, cond)?.reason).toMatch(/Giá gói 69.999đ thấp hơn điều kiện = 70.000đ/);
    expect(budgetMismatch(70_001, { budget: { op: "gte", amountVnd: 70_000 } } as never)).toBeNull();
  });
  it("tìm gói: mọi gói đạt đều đúng giá gói", () => {
    const r = searchDataPackage({ service: "mobile_data", budget: { op: "gte", amountVnd: 100_000 }, escalateIf: [], contactId: "contact_me",
      subscriberId: "sub_me_mbf", days: null, allocation: null, gb: null, network: "any", autoRenew: false, scope: null,
      autoPick: [{ field: "package", source: "text" }] });
    const ok = "options" in r ? r.options : [];
    for (const p of ok as { priceVnd: number }[]) expect(p.priceVnd).toBeGreaterThanOrEqual(100_000);
  });
});

describe("điện / nước: số tiền là số thật của hóa đơn, không đổi cho khớp điều kiện", () => {
  const elec: Conditions = { service: "electricity", escalateIf: [], placeId: "place_nha_me", period: null, billCodes: ["HDD-2610-004417"] };
  const elecOrder = () => order({ payeeId: "payee_elec_phuong_nam",
    lines: [{ kind: "bill", code: "HDD-2610-004417", label: "Tiền điện kỳ 10/2026", amountVnd: 420_000 }], totalVnd: 420_000,
    details: { service: "electricity", providerId: "dl_phuong_nam", customerCode: "PN01004417", billCodes: ["HDD-2610-004417"], periods: ["2026-10"] } });
  it("điều kiện “= 500k” không khớp hóa đơn 420k: CHẶN, đơn giữ nguyên 420k (không trả một phần, không sửa hóa đơn)", () => {
    const o = elecOrder();
    const before = JSON.stringify(o);
    const r = verify({ mandate: mandate({ service: "electricity", conditions: { ...elec, budget: { op: "eq", amountVnd: 500_000 } } }), order: o, now: NOW });
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "C2")!.reason).toMatch(/420.000đ thấp hơn điều kiện = 500.000đ/);
    expect(JSON.stringify(o)).toBe(before);
  });
  it("“≥ 400k” và “≤ 420k” cùng đạt với hóa đơn 420k", () => {
    for (const budget of [{ op: "gte", amountVnd: 400_000 }, { op: "lte", amountVnd: 420_000 }] as const) {
      const r = verify({ mandate: mandate({ service: "electricity", conditions: { ...elec, budget } }), order: elecOrder(), now: NOW });
      expect(r.violations.map((v) => v.rule)).not.toContain("C2");
    }
  });
});

describe("kiểm tra đơn cuối (verify): mỗi vé và tổng", () => {
  const run = (conditions: Conditions, o = order()) => verify({ mandate: mandate({ conditions }), order: o, now: NOW }).violations.map((v) => v.rule);
  it("đơn mẫu 2 × 420k = 840k: “= 900k” chặn, “≥ 900k” chặn, “> 840k” chặn, “≥ 840k” và “= 840k” đạt", () => {
    const b = busConditions as BusConditions;
    expect(run({ ...b, budget: { op: "eq", amountVnd: 900_000 } })).toContain("C2");
    expect(run({ ...b, budget: { op: "gte", amountVnd: 900_000 } })).toContain("C2");
    expect(run({ ...b, budget: { op: "gt", amountVnd: 840_000 } })).toContain("C2");
    expect(run({ ...b, budget: { op: "gte", amountVnd: 840_000 } })).not.toContain("C2");
    expect(run({ ...b, budget: { op: "eq", amountVnd: 840_000 } })).not.toContain("C2");
  });
  it("vé vượt giá mỗi vé: C6 chặn; đơn không có dòng vé: C6 cần làm rõ", () => {
    const b = busConditions as BusConditions;
    expect(run({ ...b, unitPrice: { op: "lt", amountVnd: 420_000 } })).toContain("C6");
    expect(run({ ...b, unitPrice: { op: "lte", amountVnd: 420_000 } })).not.toContain("C6");
    const r = verify({ mandate: mandate({ conditions: { ...b, unitPrice: { op: "lte", amountVnd: 420_000 } } }),
      order: order({ lines: [{ kind: "addon", label: "Khác", amountVnd: 840_000 }] }), now: NOW });
    expect(r.violations.find((v) => v.rule === "C6")!.level).toBe("CLARIFY");
  });
});
