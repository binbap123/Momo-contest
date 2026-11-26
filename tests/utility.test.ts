// Điện/nước: quy tắc thuần và tra bí danh địa điểm (không cần database).
import { describe, expect, it } from "vitest";
import { verify } from "@/core/verify";
import { normalizeParsed } from "@/core/normalize";
import type { Conditions } from "@/core/mandate";
import { resolvePlace, maskCode } from "@/services/utility/data";
import { mandate, order, NOW } from "./fixtures";

const elec: Conditions = { service: "electricity", budget: { op: "lte", amountVnd: 600_000 }, escalateIf: [], placeId: "place_nha_me", period: "2026-10" };
const water: Conditions = { service: "water", budget: { op: "lte", amountVnd: 200_000 }, escalateIf: [], placeId: "place_can_ho", period: "2026-10" };

const elecOrder = (over: Partial<Parameters<typeof order>[0]> = {}) => order({
  payeeId: "payee_elec_phuong_nam",
  lines: [{ kind: "bill", code: "HDD-2610-004417", label: "Tiền điện kỳ 10/2026", amountVnd: 420_000 }],
  totalVnd: 420_000,
  details: { service: "electricity", providerId: "dl_phuong_nam", customerCode: "PN01004417", billCode: "HDD-2610-004417", period: "2026-10" },
  ...over,
});
const run = (o = elecOrder(), cond: Conditions = elec) => verify({ mandate: mandate({ service: cond.service, conditions: cond }), order: o, now: NOW });
const rules = (r: ReturnType<typeof run>) => r.violations.map((x) => x.rule);

describe("quy tắc điện/nước", () => {
  it("đơn đúng địa điểm, kỳ, đơn vị thu thì KHỚP (OK-03)", () => {
    expect(run()).toEqual({ verdict: "MATCH", violations: [] });
  });

  it("đơn nước đúng thì KHỚP (OK-04)", () => {
    const o = order({ payeeId: "payee_water_suoi_mat",
      lines: [{ kind: "bill", code: "HDN-2610-581274", label: "Tiền nước", amountVnd: 132_000 }], totalVnd: 132_000,
      details: { service: "water", providerId: "cn_suoi_mat", customerCode: "SM0581274", billCode: "HDN-2610-581274", period: "2026-10" } });
    expect(run(o, water).verdict).toBe("MATCH");
  });

  it("cùng giá, đúng kỳ nhưng mã khách của căn hộ khác thì CHẶN và chỉ rõ địa điểm (DI-01)", () => {
    const r = run(elecOrder({ details: { service: "electricity", providerId: "dl_phuong_nam", customerCode: "PN01009832", billCode: "HDD-2610-009832", period: "2026-10" },
      lines: [{ kind: "bill", code: "HDD-2610-009832", label: "Tiền điện", amountVnd: 420_000 }] }));
    expect(r.verdict).toBe("BLOCK");
    const u2 = r.violations.find((v) => v.rule === "U2")!;
    expect(u2.expected).toBe(`${maskCode("PN01004417")} (Nhà mẹ)`);
    expect(u2.actual).toBe(`${maskCode("PN01009832")} (Căn hộ của tôi)`);
  });

  it("mã khách ngoài danh bạ thì CHẶN", () => {
    const r = run(elecOrder({ details: { service: "electricity", providerId: "dl_phuong_nam", customerCode: "PN09999999", billCode: "HDD-2610-004417", period: "2026-10" } }));
    expect(rules(r)).toContain("U2");
    expect(r.violations.find((v) => v.rule === "U2")!.actual).toContain("ngoài danh bạ");
  });

  it("đúng mã khách nhưng sai kỳ thì CHẶN (NU-01)", () => {
    const o = order({ payeeId: "payee_water_suoi_mat",
      lines: [{ kind: "bill", code: "HDN-2609-581274", label: "Tiền nước", amountVnd: 118_000 }], totalVnd: 118_000,
      details: { service: "water", providerId: "cn_suoi_mat", customerCode: "SM0581274", billCode: "HDN-2609-581274", period: "2026-09" } });
    const r = run(o, water);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "U4")).toMatchObject({ expected: "10/2026", actual: "09/2026" });
  });

  it("hóa đơn nước trên giấy ủy quyền điện thì CHẶN", () => {
    const r = run(elecOrder({ payeeId: "payee_water_song_xanh",
      details: { service: "water", providerId: "cn_song_xanh", customerCode: "SX2203561", billCode: "HDN-2610-203561", period: "2026-10" },
      lines: [{ kind: "bill", code: "HDN-2610-203561", label: "Tiền nước", amountVnd: 156_000 }], totalVnd: 156_000 }));
    expect(rules(r)).toEqual(expect.arrayContaining(["C3", "U1", "U2", "U3"]));
    expect(r.violations.find((v) => v.rule === "U1")!.reason).toContain("tiền nước");
  });

  it("đổi người nhận hoặc thêm phí thì CHẶN bất kể tổng (CH-01)", () => {
    expect(rules(run(elecOrder({ payeeId: "tk_ngoai_danh_ba_9999" })))).toEqual(expect.arrayContaining(["C3", "U3"]));
    const fee = run(elecOrder({ lines: [
      { kind: "bill", code: "HDD-2610-004417", label: "Tiền điện", amountVnd: 420_000 },
      { kind: "fee", code: "thu_ho", label: "Phí dịch vụ thu hộ", amountVnd: 5_000 }], totalVnd: 425_000 }));
    expect(fee.verdict).toBe("BLOCK");
    expect(rules(fee)).toContain("C4");
  });

  it("gộp thêm hóa đơn khác vào cùng đơn thì CHẶN", () => {
    const r = run(elecOrder({ lines: [
      { kind: "bill", code: "HDD-2610-004417", label: "Tiền điện", amountVnd: 420_000 },
      { kind: "bill", code: "HDD-2609-004417", label: "Tiền điện kỳ trước", amountVnd: 0 }] }));
    expect(rules(r)).toContain("U5");
  });

  it("đơn thiếu mã hóa đơn thì CẦN LÀM RÕ, không KHỚP", () => {
    const r = run(elecOrder({ details: { service: "electricity", providerId: "dl_phuong_nam", customerCode: "PN01004417", billCode: "", period: "2026-10" } }));
    expect(r.verdict).toBe("CLARIFY");
    expect(rules(r)).toEqual(["U0"]);
  });

  it("vi phạm xác định thắng trường còn thiếu: thiếu mã hóa đơn + sai người nhận thì CHẶN", () => {
    const r = run(elecOrder({ payeeId: "tk_ngoai_danh_ba_9999",
      details: { service: "electricity", providerId: "dl_phuong_nam", customerCode: "PN01004417", billCode: "", period: "2026-10" } }));
    expect(r.verdict).toBe("BLOCK");
  });

  it("vượt trần thì CHẶN theo C2", () => {
    expect(rules(run(elecOrder(), { ...elec, budget: { op: "lt", amountVnd: 420_000 } }))).toContain("C2");
  });
});

describe("tra bí danh địa điểm", () => {
  it.each([
    ["nhà mẹ", "place_nha_me"], ["Nhà Mẹ", "place_nha_me"], ["nhà của mẹ", "place_nha_me"],
    ["căn hộ của tôi", "place_can_ho"], ["căn hộ", "place_can_ho"], ["chung cư của tôi", "place_can_ho"],
  ])("%s -> %s", (alias, id) => {
    const r = resolvePlace(alias);
    expect(r.kind).toBe("one");
    if (r.kind === "one") expect(r.place.id).toBe(id);
  });

  it("không rõ địa điểm thì none", () => {
    expect(resolvePlace("nhà")).toEqual({ kind: "none" });
    expect(resolvePlace(null)).toEqual({ kind: "none" });
  });
});

describe("chuẩn hoá lệnh điện/nước", () => {
  it("lệnh mẫu điện ra placeId và kỳ", () => {
    const d = normalizeParsed({ service: "electricity", place_alias: "nhà mẹ", period_text: "kỳ tháng 10/2026", budget_text: "tối đa 600.000đ", missing: [] }, { now: NOW });
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ service: "electricity", placeId: "place_nha_me", period: "2026-10", budget: { op: "lte", amountVnd: 600_000 } });
    expect(d.choices).toBeUndefined();
  });

  it("thiếu địa điểm khi có hai căn nhà thì hỏi lại kèm danh sách (CH-05)", () => {
    const d = normalizeParsed({ service: "water", place_alias: null, period_text: "tháng trước", budget_text: "200k", missing: [] }, { now: NOW });
    expect(d.missing).toContain("placeId");
    expect(d.conditions.period).toBe("2026-10");
    expect(d.choices?.placeId.map((c) => c.id)).toEqual(["place_nha_me", "place_can_ho"]);
  });
});
