// Hiểu điều kiện giá trong câu tiếng Việt tự nhiên (nhóm D): toán tử, phủ định, khoảng, phạm vi mỗi vé / tổng, không dấu, cách nói tắt.
// Đầu ra AI giả lập (không gọi Gemini/Groq): câu gốc là căn cứ, nên AI cố ý trả sai cách so để thấy ví sửa theo câu.
import { describe, expect, it } from "vitest";
import { readPrices } from "@/core/intent";
import { normalizeParsed, type ParsedRaw } from "@/core/normalize";
import { INTENT_NOW } from "../eval/run-intent";

const one = (text: string, opts?: { singleUnit?: boolean }) => {
  const r = readPrices(text, opts);
  if (r.kind !== "read") return r;
  return r.items.map((it) => ({ cond: it.cond, scope: it.scope, stated: it.stated, approx: it.approx }));
};
const S = (op: string, amountVnd: number, scope: "unit" | "total" | null = null) => [{ cond: { op, amountVnd }, scope, stated: true, approx: false }];
const R = (lo: number, loIn: boolean, hi: number, hiIn: boolean, scope: "unit" | "total" | null = null) =>
  [{ cond: { op: "range", min: { amountVnd: lo, inclusive: loIn }, max: { amountVnd: hi, inclusive: hiIn } }, scope, stated: true, approx: false }];

describe("toán tử: đúng chiều, không mặc định thành ≤", () => {
  it.each([
    ["đúng giá 150k", S("eq", 150_000)],
    ["đúng 150k", S("eq", 150_000)],
    ["dung gia 150k (không dấu)", S("eq", 150_000)],
    ["không dưới 150k", S("gte", 150_000)],
    ["khong duoi 150k", S("gte", 150_000)],
    ["tối thiểu 150k", S("gte", 150_000)],
    ["ít nhất 150 nghìn", S("gte", 150_000)],
    ["150k trở lên", S("gte", 150_000)],
    ["trên 150k", S("gt", 150_000)],
    ["hơn 150k", S("gt", 150_000)],
    ["dưới 150k", S("lt", 150_000)],
    ["rẻ hơn 150k", S("lt", 150_000)],
    ["tối đa 150k", S("lte", 150_000)],
    ["không quá 150k", S("lte", 150_000)],
    ["không hơn 150k", S("lte", 150_000)],
    ["150k đổ lại", S("lte", 150_000)],
  ])("%s", (text, want) => { expect(one(text)).toEqual(want); });

  it("tầm / khoảng: giữ số, chưa có cách so (không thành đúng giá, không thành ≤)", () => {
    expect(one("tầm 150k")).toEqual([{ cond: { amountVnd: 150_000 }, scope: null, stated: false, approx: true }]);
    expect(one("khoảng 150 nghìn")).toEqual([{ cond: { amountVnd: 150_000 }, scope: null, stated: false, approx: true }]);
  });
  it("số trơn: không có từ so sánh thì stated = false (ví tô vàng, không coi là đã hiểu)", () => {
    expect(one("vé đi Đà Lạt 900k")).toEqual([{ cond: { amountVnd: 900_000 }, scope: null, stated: false, approx: false }]);
  });
});

describe("khoảng giá", () => {
  it.each([
    ["từ 100k đến 150k", R(100_000, true, 150_000, true)],
    ["tu 100k den 150k", R(100_000, true, 150_000, true)],
    ["100-150k (số đầu mượn đơn vị)", R(100_000, true, 150_000, true)],
    ["giữa 100k và 150k", R(100_000, true, 150_000, true)],
    ["khoảng 100k đến 150k (khoảng hai đầu, không phải ước chừng)", R(100_000, true, 150_000, true)],
    ["trên 100k nhưng dưới 150k", R(100_000, false, 150_000, false)],
    ["không dưới 100k, không quá 150k", R(100_000, true, 150_000, true)],
    ["ít nhất 100k và dưới 150k", R(100_000, true, 150_000, false)],
  ])("%s", (text, want) => { expect(one(text)).toEqual(want); });

  it("khoảng ngược: giữ nguyên hai đầu (không tự đảo), Zod báo lỗi tại trường", () => {
    expect(one("từ 150k đến 100k")).toEqual(R(150_000, true, 100_000, true));
  });
});

describe("không nhầm với thứ không phải giá", () => {
  it("tầng trên / tầng dưới / giường dưới là vị trí, không phải toán tử", () => {
    expect(one("2 giường tầng dưới 450k mỗi vé")).toEqual([{ cond: { amountVnd: 450_000 }, scope: "unit", stated: false, approx: false }]);
    expect(one("ngồi tầng trên, tối đa 900k")).toEqual(S("lte", 900_000));
  });
  it("200k là tiền; “k gia hạn” không phải tiền", () => {
    expect(one("gói 7 ngày, k gia hạn, tối đa 200k")).toEqual(S("lte", 200_000));
    expect(readPrices("k gia hạn nha").kind).toBe("none");
  });
  it("tối thiểu 5GB là dung lượng; tối thiểu 50k là giá", () => {
    expect(readPrices("mỗi ngày tối thiểu 5GB").kind).toBe("none");
    expect(one("gói tối thiểu 50k")).toEqual(S("gte", 50_000, "total"));
  });
});

describe("phạm vi: mỗi vé hay tổng", () => {
  it.each([
    ["2 vé, mỗi vé đúng 150k", S("eq", 150_000, "unit")],
    ["2 vé, giá vé 150k trở lên", S("gte", 150_000, "unit")],
    ["2 vé, 150k/vé", [{ cond: { amountVnd: 150_000 }, scope: "unit", stated: false, approx: false }]],
    ["2 vé, tổng đúng 300k", S("eq", 300_000, "total")],
    ["2 vé, cả hai vé không dưới 300k", S("gte", 300_000, "total")],
  ])("%s", (text, want) => { expect(one(text)).toEqual(want); });

  it("vừa mỗi vé vừa tổng: giữ cả hai", () => {
    expect(one("2 vé, mỗi vé dưới 450k, tổng tối đa 800k")).toEqual([...S("lt", 450_000, "unit"), ...S("lte", 800_000, "total")]);
  });
  it("một mức chưa rõ phạm vi đi cùng mức đã rõ: mức kia là phạm vi còn lại", () => {
    expect(one("2 vé đúng 150k, tổng tối đa 300k")).toEqual([...S("eq", 150_000, "unit"), ...S("lte", 300_000, "total")]);
  });
  it("1 vé: giá mỗi vé là tổng", () => {
    expect(one("1 vé, mỗi vé đúng 150k", { singleUnit: true })).toEqual(S("eq", 150_000, "total"));
  });
});

describe("gán vào giấy ủy quyền (AI giả lập trả sai, câu gốc thắng)", () => {
  const BUS = (over: Partial<ParsedRaw> = {}): ParsedRaw => ({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy",
    quantity: 2, budget_text: "tối đa 900k", missing: [], ...over });
  const draft = (text: string, raw = BUS()) => normalizeParsed(raw, { now: INTENT_NOW, text });
  const lead = "Tìm 2 vé TP.HCM đi Đà Lạt thứ Bảy";

  it("“tổng đúng giá 900k” -> = 900.000đ (không phải ≤)", () => {
    const d = draft(`${lead}, tổng đúng giá 900k`);
    expect(d.conditions.budget).toEqual({ op: "eq", amountVnd: 900_000 });
    expect(d.missing).toEqual([]);
  });
  it("“tổng không dưới 900k” -> ≥ 900.000đ (không phải <)", () => {
    expect(draft(`${lead}, tổng không dưới 900k`).conditions.budget).toEqual({ op: "gte", amountVnd: 900_000 });
  });
  it("“2 vé đúng 150k” không rõ phạm vi: hỏi Mỗi vé / Tổng tiền, chưa xác nhận được", () => {
    const d = draft(`${lead}, đúng 150k`);
    expect(d.conditions.budget).toBeUndefined();
    expect(d.conditions.pendingPrice).toEqual({ op: "eq", amountVnd: 150_000 });
    expect(d.missing).toContain("pendingPrice");
    expect(d.intent!.clarify.pendingPrice.question).toMatch(/mỗi vé hay tổng tiền/);
  });
  it("“mỗi vé dưới 450k” -> giá mỗi vé, không có tổng, không hỏi", () => {
    const d = draft(`${lead}, mỗi vé dưới 450k`);
    expect(d.conditions.unitPrice).toEqual({ op: "lt", amountVnd: 450_000 });
    expect(d.conditions.budget).toBeUndefined();
    expect(d.missing).toEqual([]);
  });
  it("“từ 100k đến 150k mỗi vé” -> khoảng mỗi vé gồm hai đầu", () => {
    expect(draft(`${lead}, mỗi vé từ 100k đến 150k`).conditions.unitPrice)
      .toEqual({ op: "range", min: { amountVnd: 100_000, inclusive: true }, max: { amountVnd: 150_000, inclusive: true } });
  });
  it("“tầm 900k”: giữ số, hỏi cách so, có gợi ý chứ không tự chọn", () => {
    const d = draft(`${lead}, tầm 900k`);
    expect(d.conditions.budget).toEqual({ amountVnd: 900_000 });
    expect(d.missing).toContain("budget");
    expect(d.intent!.clarify.budget.suggest).toEqual({ label: "Dùng ≤ 900.000đ", value: { op: "lte", amountVnd: 900_000 } });
  });
  it("“dưới 900k” / “tối đa 900k” không nói phạm vi: tổng đơn như trước (dữ liệu cũ giữ nghĩa)", () => {
    expect(draft(`${lead}, dưới 900k`).conditions.budget).toEqual({ op: "lt", amountVnd: 900_000 });
    expect(draft(`${lead}, tối đa 900k`).conditions.budget).toEqual({ op: "lte", amountVnd: 900_000 });
  });
  it("câu cụt, không chủ ngữ, không dấu, nói tắt (“k dưới” = không dưới)", () => {
    expect(one("ko qua 500k")).toEqual(S("lte", 500_000));
    expect(one("hok duoi 500k")).toEqual(S("gte", 500_000));
    const d = draft("2 ve sg di da lat t7, moi ve k duoi 300k", BUS({ budget_text: null }));
    expect(d.conditions.unitPrice).toEqual({ op: "gte", amountVnd: 300_000 });
    expect(draft("dl t7 2 vé tổng 1tr2 trở xuống", BUS({ budget_text: null })).conditions.budget).toEqual({ op: "lte", amountVnd: 1_200_000 });
  });
  it("gói data: giá gói = 70k; điện nước: hạn mức đúng số không đổi hóa đơn", () => {
    const data = normalizeParsed({ service: "mobile_data", contact_alias: "mẹ", data_text: "7 ngày 2GB mỗi ngày", missing: [] },
      { now: INTENT_NOW, text: "Mua cho mẹ gói 7 ngày mỗi ngày 2GB, giá gói đúng 70k" });
    expect(data.conditions.budget).toEqual({ op: "eq", amountVnd: 70_000 });
    const water = normalizeParsed({ service: "water", place_alias: "căn hộ của tôi", missing: [] },
      { now: INTENT_NOW, text: "Đóng tiền nước căn hộ của tôi, tổng không quá 500k" });
    expect(water.conditions.budget).toEqual({ op: "lte", amountVnd: 500_000 });
  });
});

describe("vế từ chối: điều kiện là chiều ngược lại, tô vàng và ghi rõ cách hiểu", () => {
  const inv = (op: string, amountVnd: number, scope: "unit" | "total" | null = null) => [{ cond: { op, amountVnd }, scope, stated: true, approx: false }];
  it.each([
    ["đừng lấy vé dưới 400k mỗi vé", inv("gte", 400_000, "unit")],
    ["không mua gói rẻ hơn 50k", inv("gte", 50_000, "total")],
    ["dung chon ve tren 500k", inv("lte", 500_000)],
    ["nếu hóa đơn trên 600 nghìn thì đừng trả", inv("lte", 600_000)],
    ["tổng quá 900k thì thôi", inv("lte", 900_000, "total")], // "quá" là "trên" (từ khoảng price-bounds); vế từ chối -> ≤
    ["trên 1 triệu thì hỏi tôi", inv("lte", 1_000_000)],
    ["dưới 300k thì trả", inv("lt", 300_000)], // vế đồng ý: giữ nguyên chiều
  ])("%s", (text, want) => {
    const r = readPrices(text);
    if (want === null) { expect(r.kind === "read" && r.items[0].stated).toBe(false); return; }
    expect(one(text)).toEqual(want);
    expect(r.kind === "read" && !!r.items[0].inverted).toBe(text !== "dưới 300k thì trả");
  });
  it("không đảo nhầm: phủ định nằm ở vế khác hoặc là một phần của từ so sánh", () => {
    expect(one("không quá 500k, đừng chọn ghế cuối")).toEqual(S("lte", 500_000));
    expect(one("không dưới 400k")).toEqual(S("gte", 400_000));
    expect(one("đừng lấy giường tầng dưới, tối đa 900k")).toEqual(S("lte", 900_000));
    const r = readPrices("không lấy vé đúng 400k"); // "≠" không biểu diễn được: để thiếu cách so cho người dùng chọn
    expect(r.kind === "read" && r.items[0]).toMatchObject({ cond: { amountVnd: 400_000 }, approx: true });
  });
  it("trên giấy ủy quyền: điều kiện đảo chiều được tô vàng, ghi “hiểu là …”, vẫn xác nhận được", () => {
    const d = normalizeParsed({ service: "electricity", place_alias: "nhà mẹ", missing: [] },
      { now: INTENT_NOW, text: "Trả tiền điện nhà mẹ kỳ này, nếu hóa đơn trên 600 nghìn thì đừng trả" });
    expect(d.conditions.budget).toEqual({ op: "lte", amountVnd: 600_000 });
    expect(d.assumptions).toContain("budget");
    expect(d.intent!.corrections.map((c) => c.message).join(" ")).toMatch(/hiểu là ≤ 600\.000đ|≤ 600\.000đ/);
  });
});
