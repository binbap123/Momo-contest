// Gói data 4G/5G: các ca nghiệm thu DATA-01 đến DATA-06 (phần không cần database).
import { describe, expect, it } from "vitest";
import { findContactInText } from "@/core/normalize";
import type { Conditions } from "@/core/mandate";
import type { OrderRow } from "@/db/schema";
import { verify } from "@/core/verify";
import { normalizeParsed } from "@/core/normalize";
import { findPackage, findSubscriber, findContactByAlias, packages, subscribers, groupOf, describeQuota } from "@/services/mobile/data";
import { detectCarrier, normalizeMsisdn } from "@/services/mobile/carriers";
import { packageExpiresAt } from "@/services/mobile/rules";
import { searchDataPackage } from "@/services/mobile/search";
import { orderFor, presetChange } from "@/services/mobile/api";
import { live } from "@/services/mobile/rules";
import { NOW, mandate, order } from "./fixtures";

// Lệnh mẫu: "Mua cho số của mẹ một gói dùng đủ 7 ngày, mỗi ngày ít nhất 2 GB, tối đa 100.000đ cả tuần, hết gói thì dừng."
const dataConditions: Extract<Conditions, { service: "mobile_data" }> = {
  service: "mobile_data", budget: { op: "lte", amountVnd: 100_000 }, escalateIf: [],
  contactId: "contact_me", subscriberId: "sub_me_mbf", days: 7, allocation: "daily", gb: 2,
  network: "any", autoRenew: false, scope: null,
};
const A = findPackage("MBF_MFB30")!, B = findPackage("MBF_D30")!, C = findPackage("MBF_MFB30_GH")!;
const subMe = findSubscriber("sub_me_mbf")!;
const subMeVtl = findSubscriber("sub_me_vtl")!;
// Số Viettel của mẹ: cần 2 GB/ngày trong 3 ngày (gói Viettel có gói 3 ngày và gói 5G)
const vtlConditions = { ...dataConditions, subscriberId: "sub_me_vtl", days: 3 };

const dataMandate = (c = dataConditions) => mandate({ service: "mobile_data", conditions: c, rawText: "Mua gói data cho mẹ (hư cấu)" });
const dataOrder = (over: Partial<OrderRow> = {}) => order({ ...orderFor(A, subMe), ...over } as Partial<OrderRow>);
const run = (o: OrderRow, m = dataMandate()) => verify({ mandate: m, order: o, now: NOW });
const rules = (o: OrderRow, m = dataMandate()) => run(o, m).violations.map((v) => v.rule);
const edited = (preset: string, base = dataOrder()) => {
  const change = presetChange(base, preset, packages);
  if ("error" in change) throw new Error(change.error);
  return { ...base, ...change } as OrderRow;
};

describe("danh mục gói theo nhà mạng (mô phỏng)", () => {
  it("nhiều nhà mạng, có gói ngày, gói toàn kỳ, cặp A/C cùng giá khác gia hạn", () => {
    expect(packages.length).toBeGreaterThanOrEqual(6);
    expect(new Set(packages.map((p) => p.id)).size).toBe(packages.length);
    expect(new Set(packages.map((p) => p.carrierId)).size).toBeGreaterThanOrEqual(2);
    expect(packages.some((p) => p.allocation === "daily") && packages.some((p) => p.allocation === "total")).toBe(true);
    expect(A.priceVnd).toBe(30_000); expect(C.priceVnd).toBe(30_000);
    expect([A.autoRenew, C.autoRenew]).toEqual([false, true]);
    expect([B.priceVnd, B.allocation, B.gb]).toEqual([30_000, "daily", 1]);
    expect(packages.every((p) => p.termsVersion.length > 0)).toBe(true);
  });
});

describe("tìm gói cho lệnh mẫu", () => {
  const r = searchDataPackage(dataConditions);
  if (r.status !== "OK") throw new Error("phải tìm được thuê bao");

  it("đề xuất gói A, rẻ nhất trong các gói đạt", () => {
    expect(r.recommendedId).toBe("MBF_MFB30");
    expect(r.options.map((o) => o.id)).toEqual(["MBF_MFB30", "MBF_7CD"]);
    expect(r.subscriber.msisdnMasked).toBe("0900 *** 101");
  });
  it("loại B vì không đủ dung lượng, C vì tự gia hạn", () => {
    const why = (id: string) => r.excluded.find((e) => e.option.id === id)?.reasons.map((m) => m.rule);
    expect(why("MBF_D30")).toEqual(["D5"]);
    expect(why("MBF_MFB30_GH")).toEqual(["D9"]);
  });
  it("DATA-06: gói 5G bị loại khỏi kết quả khi thuê bao không đủ điều kiện", () => {
    const rv = searchDataPackage(vtlConditions);
    if (rv.status !== "OK") throw new Error("phải tìm được thuê bao");
    const e = rv.excluded.find((x) => x.option.id === "VTL_5G30");
    expect(e?.reasons.map((m) => m.rule)).toContain("D4");
    expect(rv.options.some((o) => o.network === "5g")).toBe(false);
    expect(rv.recommendedId).toBe("VTL_3N");
  });
  it("chỉ xét gói của nhà mạng thuê bao", () => {
    expect([...r.options, ...r.excluded.map((e) => e.option)].every((o) => o.carrierId === "mobifone")).toBe(true);
  });
  it("yêu cầu 5G: thuê bao đủ điều kiện thì chọn gói 5G", () => {
    const r5 = searchDataPackage({ ...vtlConditions, contactId: "contact_toi", subscriberId: "sub_toi_vtl", network: "5g" });
    expect(r5.status === "OK" && r5.recommendedId).toBe("VTL_5G20");
  });
  it("thuê bao không thuộc liên hệ đã chọn thì không tìm", () => {
    expect(searchDataPackage({ ...dataConditions, subscriberId: "sub_bo_mbf" }).status).toBe("SUBSCRIBER_NOT_FOUND");
  });
  it("cần tổng 10 GB trong 7 ngày: gói 1 GB/ngày (7 GB) không đủ, gói 12 GB và 30 GB đủ", () => {
    const rt = searchDataPackage({ ...dataConditions, allocation: "total", gb: 10 });
    if (rt.status !== "OK") throw new Error("phải tìm được thuê bao");
    expect(rt.options.map((o) => o.id).slice(0, 3)).toEqual(["MBF_MFB30", "MBF_7D", "MBF_7CD"]);
    expect(rt.excluded.find((e) => e.option.id === "MBF_D30")?.reasons.map((m) => m.rule)).toEqual(["D5"]);
  });
});

describe("đơn cuối", () => {
  it("DATA-01: đơn gói A đúng thuê bao thì KHỚP", () => expect(run(dataOrder())).toEqual({ verdict: "MATCH", violations: [] }));

  it("DATA-02: thay A bằng C thì CHẶN và nêu điều kiện tự gia hạn", () => {
    const o = edited("swap_auto_renew");
    expect((o.details as { packageId: string }).packageId).toBe("MBF_MFB30_GH");
    expect(o.totalVnd).toBe(30_000); // giá giữ nguyên vẫn bị chặn
    const r = run(o);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "D9")).toMatchObject({ level: "BLOCK", actual: "tự gia hạn" });
  });

  it("bật cờ tự gia hạn trên gói A cũng bị chặn", () => {
    expect(run(edited("enable_auto_renew")).violations).toEqual([expect.objectContaining({ rule: "D9", level: "BLOCK" })]);
  });

  it("DATA-03: đổi số nhận dù cùng nhà mạng thì CHẶN vì sai thuê bao", () => {
    const o = edited("change_subscriber");
    expect((o.details as { subscriberId: string }).subscriberId).toBe("sub_bo_mbf");
    expect(o.payeeId).toBe("payee_mobile_mobifone");
    const r = run(o);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations[0]).toMatchObject({ rule: "D1", expected: "0900 *** 101", actual: "0900 *** 201" });
  });

  it("DATA-04: đưa gói B vào đơn cuối thì CHẶN và hiện dung lượng thực tế", () => {
    const r = run(edited("swap_low_quota"));
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "D5")).toMatchObject({
      expected: "2 GB/ngày trong 7 ngày", actual: "1 GB/ngày trong 7 ngày" });
  });

  it("DATA-05: đơn thiếu thông tin gia hạn thì HỎI LẠI", () => {
    const o = edited("drop_renew_field");
    expect("autoRenew" in (o.details as object)).toBe(false);
    const r = run(o);
    expect(r.verdict).toBe("CLARIFY");
    expect(r.violations).toEqual([expect.objectContaining({ rule: "D9", level: "CLARIFY" })]);
  });

  it("DATA-06: gói 5G xuất hiện trong đơn của thuê bao chỉ 4G thì CHẶN", () => {
    const m = dataMandate(vtlConditions);
    const base = order({ ...orderFor(findPackage("VTL_3N")!, subMeVtl) } as Partial<OrderRow>);
    expect(run(base, m).verdict).toBe("MATCH");
    const r = run(edited("swap_5g", base), m);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "D4")?.reason).toContain("5G");
  });

  it("phiên bản điều khoản lệch danh mục thì CHẶN", () => {
    const base = dataOrder();
    expect(rules({ ...base, details: { ...base.details, termsVersion: "2026.10-old" } })).toEqual(["D3"]);
  });

  it("giá dòng gói khác giá danh mục thì CHẶN", () => {
    const lines = [{ kind: "package" as const, code: "MBF_MFB30", label: "Gói A", amountVnd: 25_000 }];
    expect(rules(dataOrder({ lines, totalVnd: 25_000 }))).toEqual(["D3"]);
  });

  it("người nhận là nhà mạng khác thì CHẶN", () => {
    expect(rules(dataOrder({ payeeId: "payee_mobile_viettel" }))).toEqual(["D2"]);
  });

  it("CH-01: thêm phí chưa duyệt thì CHẶN bất kể tổng", () => {
    const base = dataOrder();
    const lines = [...base.lines, { kind: "fee" as const, code: "kich_hoat", label: "Phí kích hoạt", amountVnd: 5_000 }];
    expect(rules({ ...base, lines, totalVnd: 35_000 })).toEqual(["C4"]);
  });

  it("ngân sách 'dưới 30.000đ' thì gói A bị chặn", () => {
    const m = dataMandate({ ...dataConditions, budget: { op: "lt", amountVnd: 30_000 } });
    expect(rules(dataOrder(), m)).toEqual(["C2"]);
  });

  it("gói chỉ dùng cho YouTube không khớp mục đích chung", () => {
    const vid = orderFor(findPackage("MBF_YTB")!, subMe);
    expect(rules(dataOrder(vid as Partial<OrderRow>))).toEqual(expect.arrayContaining(["D5", "D6", "D8"]));
  });
});

describe("kiểm tra trước khi trừ tiền", () => {
  const tx = {} as never;
  it("gói còn trong danh mục đúng phiên bản thì đạt", async () => expect((await live.recheck(tx, dataOrder())).ok).toBe(true));
  it("phiên bản điều khoản không còn trong danh mục thì chặn", async () => {
    const base = dataOrder();
    const r = await live.recheck(tx, { ...base, details: { ...base.details, termsVersion: "cu" } });
    expect(r).toMatchObject({ ok: false, violations: [expect.objectContaining({ rule: "L1" })] });
  });
});

describe("tách lệnh: tra bí danh trong danh bạ thuê bao", () => {
  const raw = { service: "mobile_data" as const, contact_alias: "số của mẹ", budget_text: "tối đa 100.000đ",
    data_text: "đủ 7 ngày, mỗi ngày ít nhất 2 GB", renew_text: "hết gói thì dừng", missing: [] };

  it("DATA-05: 'mẹ' có hai số thì hỏi chọn số, hiện nhà mạng và số đã che", () => {
    const d = normalizeParsed(raw, { now: NOW });
    expect(d.conditions).toMatchObject({ contactId: "contact_me", gb: 2, days: 7, allocation: "daily", autoRenew: false });
    expect(d.missing).toEqual(["subscriberId"]);
    expect(d.choices?.subscriberId.map((c) => c.id)).toEqual(["sub_me_mbf", "sub_me_vtl"]);
    expect(d.choices?.subscriberId[0].label).toContain("0900 *** 101");
  });
  it("bí danh chỉ có một số thì điền luôn", () => {
    const d = normalizeParsed({ ...raw, contact_alias: "bố" }, { now: NOW });
    expect(d.conditions).toMatchObject({ contactId: "contact_bo", subscriberId: "sub_bo_mbf" });
    expect(d.missing).toEqual([]);
  });
  it("bí danh không có trong danh bạ thì hỏi lại", () => {
    expect(normalizeParsed({ ...raw, contact_alias: "chị Lan" }, { now: NOW }).missing).toContain("contactId");
    expect(findContactByAlias("Mẹ")?.id).toBe("contact_me");
  });
  it("'2 GB' không rõ mỗi ngày hay cả kỳ thì hỏi lại", () => {
    expect(normalizeParsed({ ...raw, data_text: "2 GB trong 7 ngày" }, { now: NOW }).missing).toContain("allocation");
  });
});

describe("nhà mạng theo đầu số, gói theo giờ, số nhập tay", () => {
  it("nhận diện nhà mạng từ đầu số, kể cả +84 và có dấu cách", () => {
    expect(detectCarrier("0909 274 703")?.id).toBe("mobifone");
    expect(detectCarrier("+84 98 123 4567")?.id).toBe("viettel");
    expect(detectCarrier("0912.345.678")?.id).toBe("vinaphone");
    expect(detectCarrier("0921234567")?.id).toBe("vietnamobile");
    expect(detectCarrier("0991234567")).toBeUndefined(); // đầu số không có trong bảng: không đoán
    expect(normalizeMsisdn("12345")).toBeNull();
  });
  it("số trong danh bạ khớp đúng nhà mạng theo đầu số", () => {
    expect(subscribers.every((s) => detectCarrier(s.msisdn)?.id === s.carrierId)).toBe(true);
  });
  it("gói như màn ví: MobiFone có gói giờ/1/3/7/30 ngày đúng ảnh chụp; nhà mạng nào cũng có gói 1 và 3 ngày", () => {
    const mbf = new Set(packages.filter((p) => p.carrierId === "mobifone").map(groupOf));
    expect([...mbf]).toEqual(expect.arrayContaining(["hour", "day1", "day3", "week", "month"]));
    for (const c of ["viettel", "vinaphone"]) {
      expect([...new Set(packages.filter((p) => p.carrierId === c).map(groupOf))]).toEqual(expect.arrayContaining(["day1", "day3"]));
    }
    // Mã, dung lượng, thời hạn, giá chép từ ảnh chụp màn "Nạp data" (MobiFone)
    const shot = (code: string) => { const p = findPackage(`MBF_${code}`)!; return [p.gb, p.hours ?? p.days, p.priceVnd]; };
    expect(shot("2H1")).toEqual([0.5, 2, 2_500]); expect(shot("1D7")).toEqual([2, 1, 8_800]);
    expect(shot("1D")).toEqual([6, 1, 12_500]); expect(shot("3D")).toEqual([3, 3, 19_000]);
    expect(shot("MGPVMB1")).toEqual([2, 1, 13_800]); expect(shot("MGPSMB1")).toEqual([2, 1, 16_800]);
    expect(shot("MGPVMB3")).toEqual([3, 3, 29_000]); expect(shot("MGPSMB3")).toEqual([3, 3, 39_000]);
    const h = findPackage("MBF_2H1")!;
    expect(describeQuota(h)).toBe("Tổng 500 MB trong 2 giờ");
    expect(packageExpiresAt(h, new Date(0)).getTime()).toBe(2 * 3_600_000);
  });
  it("gói theo giờ và gói quốc tế bị loại khi cần 7 ngày trong nước, kèm lý do", () => {
    const r = searchDataPackage(dataConditions);
    if (r.status !== "OK") throw new Error("phải tìm được thuê bao");
    expect(r.excluded.find((e) => e.option.id === "MBF_2H1")?.reasons.map((m) => m.rule)).toContain("D6");
    expect(r.excluded.find((e) => e.option.id === "MBF_MBRAS")?.reasons.map((m) => m.rule)).toContain("D8");
  });
  it("lệnh đọc thẳng số điện thoại: nhận nhà mạng từ đầu số, tìm gói của nhà mạng đó", () => {
    const d = normalizeParsed({ service: "mobile_data", contact_alias: "số 0912 345 678", budget_text: "tối đa 100.000đ",
      data_text: "đủ 7 ngày, mỗi ngày ít nhất 2 GB", renew_text: "hết gói thì dừng", missing: [] }, { now: NOW });
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ contactId: "tel:0912345678", subscriberId: "tel:0912345678" });
    const sub = findSubscriber("tel:0912345678")!;
    expect(sub).toMatchObject({ carrierId: "vinaphone", supports5g: false, type: "prepaid" });
    const r = searchDataPackage({ ...dataConditions, contactId: "tel:0912345678", subscriberId: "tel:0912345678" });
    expect(r.status === "OK" && r.recommendedId).toBe("VNP_DT90");
    expect(findSubscriber("tel:0991234567")).toBeUndefined();
  });
});

// Lỗi bộ đánh giá tìm ra 01/12: Gemini để trống contact_alias hoặc chỉ chép một phần vào data_text.
describe("gói data: dự phòng từ câu gốc khi Gemini bỏ sót", () => {
  it("người nhận đứng sau \"cho\": số tôi, mình, bố gõ không dấu, số đọc thẳng; \"giúp tôi\" không tính", () => {
    expect(findContactInText("Nạp data cho số tôi 1GB mỗi ngày")?.id).toBe("contact_toi");
    expect(findContactInText("Đăng ký cho mình gói 10GB")?.id).toBe("contact_toi");
    expect(findContactInText("mua data cho bo 2gb moi ngay")?.id).toBe("contact_bo");
    expect(findContactInText("Mua gói data cho số 0912345678")?.id).toBe("tel:0912345678");
    expect(findContactInText("Mua gói data 2GB mỗi ngày giúp tôi")).toBeUndefined();
  });

  it("thiếu người nhận, ngày, cách tính, loại mạng trong ô của Gemini thì đọc câu gốc", () => {
    const text = "Mua cho bố gói 4G 5GB dùng trong 30 ngày, tổng cả kỳ, tối đa 120k";
    const d = normalizeParsed({ service: "mobile_data", contact_alias: null, budget_text: "tối đa 120k", data_text: "5GB", renew_text: null, missing: [] },
      { now: NOW, text });
    expect(d.conditions).toMatchObject({ contactId: "contact_bo", subscriberId: "sub_bo_mbf", gb: 5, days: 30, allocation: "total", network: "4g" });
    expect(d.missing).toEqual([]);
  });

  it('"5GB" là dung lượng, không phải mạng 5G (lỗi có sẵn, bộ đánh giá tìm ra 01/12)', () => {
    const base = { service: "mobile_data" as const, contact_alias: "bố", budget_text: "tối đa 120k", renew_text: null, missing: [] };
    expect(normalizeParsed({ ...base, data_text: "5GB trong 30 ngày, tổng cả kỳ" }, { now: NOW }).conditions.network).toBe("any");
    expect(normalizeParsed({ ...base, data_text: "gói 5G, 5GB trong 30 ngày, tổng cả kỳ" }, { now: NOW }).conditions.network).toBe("5g");
    expect(normalizeParsed({ ...base, data_text: "4G hoặc 5G đều được, 5GB 30 ngày tổng" }, { now: NOW }).conditions.network).toBe("any");
  });
});

describe("vì sao phù hợp (đặc tả 7.3)", () => {
  it("gói đạt đủ điều kiện kèm lý do; gói bị loại không có", () => {
    const r = searchDataPackage(dataConditions);
    if (r.status !== "OK") throw new Error("không tìm được");
    const fits = r.options[0].fits!;
    expect(fits.map((f) => f.key)).toEqual(["carrier", "eligible", "quota", "days", "renew", "total"]);
    expect(r.excluded.every((e) => e.option.fits === undefined)).toBe(true);
  });
});
