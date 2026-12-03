// Điện/nước: quy tắc thuần và tra bí danh địa điểm (không cần database).
import { describe, expect, it } from "vitest";
import { verify } from "@/core/verify";
import { normalizeParsed, solePlaceFor } from "@/core/normalize";
import type { Conditions } from "@/core/mandate";
import { resolvePlace, maskCode, dueDateOf } from "@/services/utility/data";
import { preselect } from "@/services/utility/lookup";
import { mandate, order, NOW } from "./fixtures";

const elec: Conditions = { service: "electricity", escalateIf: [], placeId: "place_nha_me", period: null, billCodes: ["HDD-2610-004417"] };
const water: Conditions = { service: "water", escalateIf: [], placeId: "place_can_ho", period: null, billCodes: ["HDN-2610-581274"] };
/** Chi tiết đơn điện/nước: một hoặc nhiều hóa đơn của cùng mã khách. */
const det = (service: "electricity" | "water", providerId: string, customerCode: string, bills: [string, string][]) =>
  ({ service, providerId, customerCode, billCodes: bills.map((b) => b[0]), periods: bills.map((b) => b[1]) });

const elecOrder = (over: Partial<Parameters<typeof order>[0]> = {}) => order({
  payeeId: "payee_elec_phuong_nam",
  lines: [{ kind: "bill", code: "HDD-2610-004417", label: "Tiền điện kỳ 10/2026", amountVnd: 420_000 }],
  totalVnd: 420_000,
  details: det("electricity", "dl_phuong_nam", "PN01004417", [["HDD-2610-004417", "2026-10"]]),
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
      details: det("water", "cn_suoi_mat", "SM0581274", [["HDN-2610-581274", "2026-10"]]) });
    expect(run(o, water).verdict).toBe("MATCH");
  });

  it("cùng giá, đúng kỳ nhưng mã khách của căn hộ khác thì CHẶN và chỉ rõ địa điểm (DI-01)", () => {
    const r = run(elecOrder({ details: det("electricity", "dl_phuong_nam", "PN01009832", [["HDD-2610-009832", "2026-10"]]),
      lines: [{ kind: "bill", code: "HDD-2610-009832", label: "Tiền điện", amountVnd: 420_000 }] }));
    expect(r.verdict).toBe("BLOCK");
    const u2 = r.violations.find((v) => v.rule === "U2")!;
    expect(u2.expected).toBe(`${maskCode("PN01004417")} (Nhà mẹ)`);
    expect(u2.actual).toBe(`${maskCode("PN01009832")} (Căn hộ của tôi)`);
  });

  it("mã khách ngoài danh bạ thì CHẶN", () => {
    const r = run(elecOrder({ details: det("electricity", "dl_phuong_nam", "PN09999999", [["HDD-2610-004417", "2026-10"]]) }));
    expect(rules(r)).toContain("U2");
    expect(r.violations.find((v) => v.rule === "U2")!.actual).toContain("ngoài danh bạ");
  });

  it("đúng mã khách nhưng hóa đơn kỳ khác người dùng không chọn thì CHẶN (NU-01)", () => {
    const o = order({ payeeId: "payee_water_suoi_mat",
      lines: [{ kind: "bill", code: "HDN-2609-581274", label: "Tiền nước", amountVnd: 118_000 }], totalVnd: 118_000,
      details: det("water", "cn_suoi_mat", "SM0581274", [["HDN-2609-581274", "2026-09"]]) });
    const r = run(o, water);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "U4")).toMatchObject({ expected: "HDN-2610-581274", actual: "HDN-2609-581274 (kỳ 09/2026)" });
    expect(r.violations.find((v) => v.rule === "U4")!.reason).toContain("không chọn");
  });

  it("hóa đơn nước trên giấy ủy quyền điện thì CHẶN", () => {
    const r = run(elecOrder({ payeeId: "payee_water_song_xanh",
      details: det("water", "cn_song_xanh", "SX2203561", [["HDN-2610-203561", "2026-10"]]),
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

  it("gộp thêm dòng hóa đơn không có trong chi tiết đơn thì CHẶN", () => {
    const r = run(elecOrder({ lines: [
      { kind: "bill", code: "HDD-2610-004417", label: "Tiền điện", amountVnd: 420_000 },
      { kind: "bill", code: "HDD-2609-004417", label: "Tiền điện kỳ trước", amountVnd: 0 }] }));
    expect(rules(r)).toContain("U5");
  });

  it("chọn nhiều hóa đơn: đơn gồm đúng các hóa đơn đã chọn thì KHỚP", () => {
    const cond: Conditions = { ...water, billCodes: ["HDN-2609-581274", "HDN-2610-581274"] };
    const o = order({ payeeId: "payee_water_suoi_mat",
      lines: [{ kind: "bill", code: "HDN-2609-581274", label: "Tiền nước kỳ 09", amountVnd: 118_000 },
        { kind: "bill", code: "HDN-2610-581274", label: "Tiền nước kỳ 10", amountVnd: 132_000 }], totalVnd: 250_000,
      details: det("water", "cn_suoi_mat", "SM0581274", [["HDN-2609-581274", "2026-09"], ["HDN-2610-581274", "2026-10"]]) });
    expect(run(o, cond)).toEqual({ verdict: "MATCH", violations: [] });
  });

  it("chọn hai hóa đơn nhưng đơn chỉ có một thì CHẶN vì thiếu hóa đơn đã chọn", () => {
    const cond: Conditions = { ...water, billCodes: ["HDN-2609-581274", "HDN-2610-581274"] };
    const o = order({ payeeId: "payee_water_suoi_mat",
      lines: [{ kind: "bill", code: "HDN-2610-581274", label: "Tiền nước", amountVnd: 132_000 }], totalVnd: 132_000,
      details: det("water", "cn_suoi_mat", "SM0581274", [["HDN-2610-581274", "2026-10"]]) });
    const r = run(o, cond);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "U4")!.reason).toContain("thiếu hóa đơn bạn đã chọn: HDN-2609-581274");
  });

  it("không đặt hạn mức thì không áp C2; đặt hạn mức thì vẫn kiểm tra", () => {
    expect(rules(run())).not.toContain("C2");
    expect(rules(run(elecOrder(), { ...elec, budget: { op: "lte", amountVnd: 400_000 } }))).toContain("C2");
  });

  it("đơn thiếu mã hóa đơn thì CẦN LÀM RÕ, không KHỚP", () => {
    const r = run(elecOrder({ details: det("electricity", "dl_phuong_nam", "PN01004417", [["", "2026-10"]]) }));
    expect(r.verdict).toBe("CLARIFY");
    expect(rules(r)).toEqual(["U0"]);
  });

  it("vi phạm xác định thắng trường còn thiếu: thiếu mã hóa đơn + sai người nhận thì CHẶN", () => {
    const r = run(elecOrder({ payeeId: "tk_ngoai_danh_ba_9999",
      details: det("electricity", "dl_phuong_nam", "PN01004417", [["", "2026-10"]]) }));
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
  it("lệnh mẫu điện ra placeId và kỳ, không bắt buộc ngân sách", () => {
    const d = normalizeParsed({ service: "electricity", place_alias: "nhà mẹ", period_text: "kỳ tháng 10/2026", budget_text: null, missing: ["budget"] }, { now: NOW });
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ service: "electricity", placeId: "place_nha_me", period: "2026-10" });
    expect(d.conditions.budget).toBeUndefined();
    expect(d.choices).toBeUndefined();
  });

  it("người dùng vẫn nói hạn mức thì giữ làm hạn mức tổng; không nói kỳ thì không hỏi kỳ", () => {
    const d = normalizeParsed({ service: "water", place_alias: "căn hộ", period_text: null, budget_text: "tối đa 300k", missing: [] }, { now: NOW });
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ period: null, budget: { op: "lte", amountVnd: 300_000 } });
  });

  it("chọn sẵn hóa đơn theo kỳ trong câu lệnh; không nói kỳ thì chỉ chọn sẵn khi còn một hóa đơn", () => {
    const list = [
      { billCode: "A", period: "2026-09", amountVnd: 1, dueDate: "2026-10-20" },
      { billCode: "B", period: "2026-10", amountVnd: 2, dueDate: "2026-11-20" },
    ];
    expect(preselect(list, "2026-10")).toEqual(["B"]);
    // Không nói kỳ, còn nhiều kỳ: không tự chọn hết (CH-05), để người dùng chọn; nói rõ "trả hết" thì chọn tất cả;
    // "kỳ nào cũng được" thì chọn MỘT kỳ cũ nhất; còn đúng một hóa đơn thì chọn sẵn hóa đơn đó.
    expect(preselect(list, null)).toEqual([]);
    expect(preselect(list, null, "all")).toEqual(["A", "B"]);
    expect(preselect(list, null, "one")).toEqual(["A"]);
    expect(preselect(list.slice(1), null)).toEqual(["B"]);
    expect(preselect(list, "2026-07")).toEqual([]);
    expect(dueDateOf("2026-10")).toBe("2026-12-05");
    expect(dueDateOf("2026-11")).toBe("2027-01-05");
    expect(dueDateOf("2026-12")).toBe("2027-02-05");
  });

  it("thiếu địa điểm khi có nhiều địa điểm thì hỏi lại kèm danh sách (CH-05)", () => {
    const d = normalizeParsed({ service: "water", place_alias: null, period_text: "tháng trước", budget_text: "200k", missing: [] }, { now: NOW });
    expect(d.missing).toContain("placeId");
    expect(d.conditions.period).toBe("2026-10");
    expect(d.choices?.placeId.map((c) => c.id)).toEqual(["place_nha_me", "place_can_ho", "place_nha_bo"]);
    expect(d.assumptions).not.toContain("placeId");
  });

  it("câu nhắc hai địa điểm thì hỏi lại dù Gemini chỉ lấy một nơi (lỗi bộ đánh giá tìm ra 01/12)", () => {
    const raw = { service: "electricity" as const, place_alias: "nhà mẹ", period_text: "tháng 10", budget_text: null, missing: [] };
    const d = normalizeParsed(raw, { now: NOW, text: "Đóng tiền điện nhà mẹ với căn hộ tháng 10" });
    expect(d.missing).toContain("placeId");
    expect(d.conditions.placeId).toBeUndefined();
    expect(d.choices?.placeId.map((c) => c.id).sort()).toEqual(["place_can_ho", "place_nha_me"]);
    // Một nơi nói theo hai cách ("nhà của mẹ" chứa "mẹ") vẫn là một nơi
    expect(normalizeParsed(raw, { now: NOW, text: "Đóng tiền điện nhà của mẹ tháng 10" }).conditions.placeId).toBe("place_nha_me");
  });

  it("danh bạ chỉ có một nơi cho dịch vụ đó thì dùng luôn nơi đó (vẫn tô vàng để kiểm tra), nhiều nơi thì hỏi", () => {
    const acc = { providerId: "p", customerCode: "c" };
    const one = { id: "p1", accounts: { electricity: acc, water: acc } };
    const two = { id: "p2", accounts: { electricity: acc, water: acc } };
    const noWater = { id: "p3", accounts: { electricity: acc } as never };
    expect(solePlaceFor("electricity", [one])?.id).toBe("p1");
    expect(solePlaceFor("electricity", [one, two])).toBeNull();
    expect(solePlaceFor("water", [one, noWater])?.id).toBe("p1"); // chỉ đếm nơi có mã khách cho dịch vụ đó
    expect(solePlaceFor("electricity", [])).toBeNull();
    // Dữ liệu mẫu có hai địa điểm nên "tiền điện tháng này" vẫn phải hỏi
    expect(solePlaceFor("electricity")).toBeNull();
  });
});

// Lỗi tìm thấy khi chạy thật 01/12: Gemini đặt "mẹ" vào contact_alias (ô gói data), để trống place_alias -> câu tự gõ không ra địa điểm.
describe("địa điểm và kỳ khi Gemini bỏ sót", () => {
  const base = { service: "electricity" as const, period_text: "tháng 10/2026", budget_text: null, missing: [] };

  it("'mẹ' nằm ở contact_alias vẫn ra nhà mẹ", () => {
    const d = normalizeParsed({ ...base, contact_alias: "mẹ" }, { now: NOW, text: "Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026" });
    expect(d.conditions.placeId).toBe("place_nha_me");
    expect(d.missing).toEqual([]);
  });

  it("không có bí danh nào: tìm trong câu gốc, kể cả gõ không dấu; bí danh dài nhất thắng", () => {
    expect(normalizeParsed(base, { now: NOW, text: "Đóng tiền điện căn hộ của tôi tháng 10/2026" }).conditions.placeId).toBe("place_can_ho");
    expect(normalizeParsed(base, { now: NOW, text: "dong tien dien nha me thang 10/2026" }).conditions.placeId).toBe("place_nha_me");
    expect(normalizeParsed(base, { now: NOW, text: "dong tien dien can ho cua toi" }).conditions.placeId).toBe("place_can_ho");
  });

  it("câu không dấu không khớp nhầm bí danh một chữ ('ma', 'me'); hai nơi cùng được nhắc thì hỏi", () => {
    expect(normalizeParsed(base, { now: NOW, text: "dong tien dien ma khach PN01" }).missing).toContain("placeId");
    const d = normalizeParsed(base, { now: NOW, text: "Đóng tiền điện nhà mẹ và căn hộ của tôi" });
    expect(d.missing).toContain("placeId");
  });

  it("kỳ gõ không dấu; Gemini bỏ trống kỳ thì đọc lại câu gốc", () => {
    expect(normalizeParsed({ ...base, place_alias: "nhà mẹ", period_text: "thang truoc" }, { now: NOW }).conditions.period).toBe("2026-10");
    expect(normalizeParsed({ ...base, place_alias: "nhà mẹ", period_text: null }, { now: NOW, text: "dong dien nha me thang 9/2026" })
      .conditions.period).toBe("2026-09");
    expect(normalizeParsed({ ...base, place_alias: "nhà mẹ", period_text: null }, { now: NOW, text: "Đóng tiền điện nhà mẹ" }).conditions.period)
      .toBeNull();
  });
});

// Đặc tả 4.3: "đóng cả điện lẫn nước" -> mời tạo hai lượt duyệt chi riêng, không hỏi một trường lạ.
describe("lệnh có cả điện lẫn nước", () => {
  const text = "Đóng cả tiền điện lẫn tiền nước nhà mẹ kỳ tháng 10/2026";
  const raw = (over = {}) => ({ service: "electricity" as const, place_alias: "nhà mẹ", period_text: "kỳ tháng 10/2026",
    budget_text: null, missing: ["multiple_services"], ...over });

  it("thẻ đầu là tiền điện, lượt sau là tiền nước cùng địa điểm và kỳ; 'multiple_services' không thành trường phải hỏi", () => {
    const d = normalizeParsed(raw(), { now: NOW, text });
    expect(d.service).toBe("electricity");
    expect(d.missing).toEqual([]);
    expect(d.followUp).toEqual({ service: "water", placeId: "place_nha_me", period: "2026-10" });
  });

  it("Gemini bỏ sót 'multiple_services': câu gốc vẫn cho biết còn lượt nước (cả câu gõ không dấu)", () => {
    expect(normalizeParsed(raw({ missing: [] }), { now: NOW, text }).followUp?.service).toBe("water");
    const d = normalizeParsed(raw({ missing: [], place_alias: "nhà mẹ" }), { now: NOW, text: "dong dien nuoc nha me thang 10/2026" });
    expect(d.followUp?.service).toBe("water");
  });

  it("thẻ đầu là tiền nước thì lượt sau là tiền điện; chưa rõ địa điểm thì lượt sau cũng chưa có địa điểm", () => {
    const d = normalizeParsed(raw({ service: "water", place_alias: null }), { now: NOW, text: "Trả tiền nước và tiền điện tháng 10/2026" });
    expect(d.followUp).toEqual({ service: "electricity", period: "2026-10" });
    expect(d.missing).toEqual(["placeId"]);
  });

  it("nút câu mẫu 'Tiền điện/nước' dùng đầu ra lưu sẵn: lượt 1 điện, lượt 2 nước nhà mẹ kỳ 10/2026", async () => {
    const { cachedParse, SAMPLES } = await import("@/core/samples");
    const s = SAMPLES.find((x) => x.label === "Tiền điện/nước")!;
    const d = normalizeParsed(cachedParse(s.text)!, { now: NOW, text: s.text });
    expect(d.conditions).toMatchObject({ service: "electricity", placeId: "place_nha_me", period: "2026-10" });
    expect(d.missing).toEqual([]);
    expect(d.followUp).toEqual({ service: "water", placeId: "place_nha_me", period: "2026-10" });
    expect(SAMPLES.filter((x) => !x.hidden).map((x) => x.label)).toEqual(["Vé xe", "Tiền điện/nước", "Vé phim", "Gói data"]);
    expect(cachedParse("Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026.")).not.toBeNull(); // câu điện riêng vẫn lưu sẵn
  });

  it("Gemini không xếp được dịch vụ ('unknown') nhưng câu có cả hai: bắt đầu từ tiền điện", () => {
    const d = normalizeParsed(raw({ service: "unknown" }), { now: NOW, text });
    expect(d.service).toBe("electricity");
    expect(d.followUp?.service).toBe("water");
  });

  it("chỉ một dịch vụ thì không có lượt sau; 'điện thoại' không bị hiểu là tiền điện", () => {
    expect(normalizeParsed(raw({ missing: [] }), { now: NOW, text: "Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026" }).followUp).toBeUndefined();
    const w = normalizeParsed(raw({ service: "water", missing: [] }), { now: NOW, text: "Đóng tiền nước nhà mẹ, xong nhắn điện thoại cho tôi" });
    expect(w.followUp).toBeUndefined();
  });

  it("nhiều dịch vụ khác loại (vé xe + tiền điện): báo giao việc riêng, không có nút lập lượt", () => {
    const d = normalizeParsed(raw({ missing: ["multiple_services"] }), { now: NOW, text: "Đóng tiền điện nhà mẹ tháng 10/2026 rồi đặt vé xe đi Đà Lạt" });
    expect(d.followUp).toEqual({ service: null });
    expect(d.missing).toEqual([]);
  });
});
