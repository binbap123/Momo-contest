// Gói data 4G/5G: các ca nghiệm thu DATA-01 đến DATA-06 (phần không cần database).
import { describe, expect, it } from "vitest";
import type { Conditions } from "@/core/mandate";
import type { OrderRow } from "@/db/schema";
import { verify } from "@/core/verify";
import { normalizeParsed } from "@/core/normalize";
import { findPackage, findSubscriber, findContactByAlias, packages } from "@/services/mobile/data";
import { searchDataPackage } from "@/services/mobile/search";
import { orderFor, presetChange } from "@/services/mobile/api";
import { live } from "@/services/mobile/rules";
import { NOW, mandate, order } from "./fixtures";

// Lệnh mẫu: "Mua cho số của mẹ một gói dùng đủ 7 ngày, mỗi ngày ít nhất 2 GB, tối đa 100.000đ cả tuần, hết gói thì dừng."
const dataConditions: Extract<Conditions, { service: "mobile_data" }> = {
  service: "mobile_data", budget: { op: "lte", amountVnd: 100_000 }, escalateIf: [],
  contactId: "contact_me", subscriberId: "sub_me_may", days: 7, allocation: "daily", gb: 2,
  network: "any", autoRenew: false, scope: null,
};
const A = findPackage("MAY_7N2G")!, B = findPackage("MAY_7N7G")!, C = findPackage("MAY_7N2G_GH")!;
const subMe = findSubscriber("sub_me_may")!;

const dataMandate = (c = dataConditions) => mandate({ service: "mobile_data", conditions: c, rawText: "Mua gói data cho mẹ (hư cấu)" });
const dataOrder = (over: Partial<OrderRow> = {}) => order({ ...orderFor(A, subMe), ...over } as Partial<OrderRow>);
const run = (o: OrderRow, m = dataMandate()) => verify({ mandate: m, order: o, now: NOW });
const rules = (o: OrderRow, m = dataMandate()) => run(o, m).violations.map((v) => v.rule);
const edited = (preset: string, base = dataOrder()) => {
  const change = presetChange(base, preset, packages);
  if ("error" in change) throw new Error(change.error);
  return { ...base, ...change } as OrderRow;
};

describe("danh mục hư cấu", () => {
  it("6–8 gói, ít nhất 2 nhà mạng, có gói ngày, gói toàn kỳ, cặp A/C cùng giá khác gia hạn", () => {
    expect(packages.length).toBeGreaterThanOrEqual(6);
    expect(packages.length).toBeLessThanOrEqual(8);
    expect(new Set(packages.map((p) => p.carrierId)).size).toBeGreaterThanOrEqual(2);
    expect(packages.some((p) => p.allocation === "daily") && packages.some((p) => p.allocation === "total")).toBe(true);
    expect(A.priceVnd).toBe(89_000); expect(C.priceVnd).toBe(89_000);
    expect([A.autoRenew, C.autoRenew]).toEqual([false, true]);
    expect([B.priceVnd, B.allocation, B.gb]).toEqual([69_000, "total", 7]);
    expect(packages.every((p) => p.termsVersion.length > 0)).toBe(true);
  });
});

describe("tìm gói cho lệnh mẫu", () => {
  const r = searchDataPackage(dataConditions);
  if (r.status !== "OK") throw new Error("phải tìm được thuê bao");

  it("đề xuất gói A, rẻ nhất trong các gói đạt", () => {
    expect(r.recommendedId).toBe("MAY_7N2G");
    expect(r.options.map((o) => o.id)).toEqual(["MAY_7N2G"]);
    expect(r.subscriber.msisdnMasked).toBe("0990 *** 101");
  });
  it("loại B vì không đủ dung lượng, C vì tự gia hạn", () => {
    const why = (id: string) => r.excluded.find((e) => e.option.id === id)?.reasons.map((m) => m.rule);
    expect(why("MAY_7N7G")).toEqual(["D5"]);
    expect(why("MAY_7N2G_GH")).toEqual(["D9"]);
  });
  it("DATA-06: gói 5G bị loại khỏi kết quả khi thuê bao không đủ điều kiện", () => {
    const e = r.excluded.find((x) => x.option.id === "MAY_5G7N3G");
    expect(e?.reasons.map((m) => m.rule)).toContain("D4");
    expect(r.options.some((o) => o.network === "5g")).toBe(false);
  });
  it("chỉ xét gói của nhà mạng thuê bao", () => {
    expect([...r.options, ...r.excluded.map((e) => e.option)].every((o) => o.carrierId === "may")).toBe(true);
  });
  it("yêu cầu 5G: thuê bao đủ điều kiện thì chọn gói 5G", () => {
    const r5 = searchDataPackage({ ...dataConditions, contactId: "contact_bo", subscriberId: "sub_bo_may", network: "5g" });
    expect(r5.status === "OK" && r5.recommendedId).toBe("MAY_5G7N3G");
  });
  it("thuê bao không thuộc liên hệ đã chọn thì không tìm", () => {
    expect(searchDataPackage({ ...dataConditions, subscriberId: "sub_bo_may" }).status).toBe("SUBSCRIBER_NOT_FOUND");
  });
  it("cần tổng 10 GB trong 7 ngày: gói tổng 7 GB không đủ, gói 2 GB/ngày (14 GB) đủ", () => {
    const rt = searchDataPackage({ ...dataConditions, allocation: "total", gb: 10 });
    expect(rt.status === "OK" && rt.options.map((o) => o.id)).toEqual(["MAY_7N2G"]);
  });
});

describe("đơn cuối", () => {
  it("DATA-01: đơn gói A đúng thuê bao thì KHỚP", () => expect(run(dataOrder())).toEqual({ verdict: "MATCH", violations: [] }));

  it("DATA-02: thay A bằng C thì CHẶN và nêu điều kiện tự gia hạn", () => {
    const o = edited("swap_auto_renew");
    expect((o.details as { packageId: string }).packageId).toBe("MAY_7N2G_GH");
    expect(o.totalVnd).toBe(89_000); // giá giữ nguyên vẫn bị chặn
    const r = run(o);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "D9")).toMatchObject({ level: "BLOCK", actual: "tự gia hạn" });
  });

  it("bật cờ tự gia hạn trên gói A cũng bị chặn", () => {
    expect(run(edited("enable_auto_renew")).violations).toEqual([expect.objectContaining({ rule: "D9", level: "BLOCK" })]);
  });

  it("DATA-03: đổi số nhận dù cùng nhà mạng thì CHẶN vì sai thuê bao", () => {
    const o = edited("change_subscriber");
    expect((o.details as { subscriberId: string }).subscriberId).toBe("sub_bo_may");
    expect(o.payeeId).toBe("payee_mobile_may");
    const r = run(o);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations[0]).toMatchObject({ rule: "D1", expected: "0990 *** 101", actual: "0990 *** 201" });
  });

  it("DATA-04: đưa gói B vào đơn cuối thì CHẶN và hiện dung lượng thực tế", () => {
    const r = run(edited("swap_low_quota"));
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "D5")).toMatchObject({
      expected: "2 GB/ngày trong 7 ngày", actual: "Tổng 7 GB trong 7 ngày" });
  });

  it("DATA-05: đơn thiếu thông tin gia hạn thì HỎI LẠI", () => {
    const o = edited("drop_renew_field");
    expect("autoRenew" in (o.details as object)).toBe(false);
    const r = run(o);
    expect(r.verdict).toBe("CLARIFY");
    expect(r.violations).toEqual([expect.objectContaining({ rule: "D9", level: "CLARIFY" })]);
  });

  it("DATA-06: gói 5G xuất hiện trong đơn của thuê bao chỉ 4G thì CHẶN", () => {
    const r = run(edited("swap_5g"));
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.find((v) => v.rule === "D4")?.reason).toContain("5G");
  });

  it("phiên bản điều khoản lệch danh mục thì CHẶN", () => {
    const base = dataOrder();
    expect(rules({ ...base, details: { ...base.details, termsVersion: "2026.10-old" } })).toEqual(["D3"]);
  });

  it("giá dòng gói khác giá danh mục thì CHẶN", () => {
    const lines = [{ kind: "package" as const, code: "MAY_7N2G", label: "Gói A", amountVnd: 79_000 }];
    expect(rules(dataOrder({ lines, totalVnd: 79_000 }))).toEqual(["D3"]);
  });

  it("người nhận là nhà mạng khác thì CHẶN", () => {
    expect(rules(dataOrder({ payeeId: "payee_mobile_song_bac" }))).toEqual(["D2"]);
  });

  it("CH-01: thêm phí chưa duyệt thì CHẶN bất kể tổng", () => {
    const base = dataOrder();
    const lines = [...base.lines, { kind: "fee" as const, code: "kich_hoat", label: "Phí kích hoạt", amountVnd: 5_000 }];
    expect(rules({ ...base, lines, totalVnd: 94_000 })).toEqual(["C4"]);
  });

  it("ngân sách 'dưới 89.000đ' thì gói A bị chặn", () => {
    const m = dataMandate({ ...dataConditions, budget: { op: "lt", amountVnd: 89_000 } });
    expect(rules(dataOrder(), m)).toEqual(["C2"]);
  });

  it("gói chỉ dùng cho xem video không khớp mục đích chung", () => {
    const vid = orderFor(findPackage("MAY_VIDEO1N")!, subMe);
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
    expect(d.choices?.subscriberId.map((c) => c.id)).toEqual(["sub_me_may", "sub_me_sb"]);
    expect(d.choices?.subscriberId[0].label).toContain("0990 *** 101");
  });
  it("bí danh chỉ có một số thì điền luôn", () => {
    const d = normalizeParsed({ ...raw, contact_alias: "bố" }, { now: NOW });
    expect(d.conditions).toMatchObject({ contactId: "contact_bo", subscriberId: "sub_bo_may" });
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
