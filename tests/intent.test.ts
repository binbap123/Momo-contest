// Đối chiếu ý nghĩa đầu ra AI với câu gốc (src/core/intent.ts): ngân sách, tuyến xe, ghế cạnh nhau, combo, gia hạn.
// Không gọi AI: đầu ra AI giả lập. Chỉ số trước/sau trên bộ mẫu eval/intent-cases.ts.
import { describe, expect, it } from "vitest";
import { applyIntent, findCityMentions, foldWithMap, readAdjacent, readPrices, readCombo, readRenew } from "@/core/intent";
import { normalizeParsed, type ParsedRaw } from "@/core/normalize";
import { Conditions } from "@/core/mandate";
import { readParsedRaw } from "@/core/parseSchema";
import { scoreIntent, INTENT_NOW } from "../eval/run-intent";

const NOW = INTENT_NOW;
const draftOf = (raw: ParsedRaw, text: string) => normalizeParsed(raw, { now: NOW, text });
/** Một điều kiện giá đọc được -> dạng gọn để so; nhiều điều kiện / hỏi lại / không có thì trả nguyên. */
const one = (text: string, opts?: { singleUnit?: boolean }) => {
  const r = readPrices(text, opts);
  if (r.kind !== "read" || r.items.length !== 1) return r;
  const it = r.items[0], c = it.cond as { op?: string; amountVnd?: number };
  return { kind: it.approx ? "approx" : "one", op: it.stated ? c.op : null, amount: c.amountVnd, scope: it.scope, ev: it.ev };
};
const BUS: ParsedRaw = { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 2, budget_text: "tối đa 900k", missing: [] };

describe("cặp câu chỉ khác một cụm", () => {
  it("dưới / tối đa", () => {
    expect(one("Tìm 2 vé, dưới 900k")).toMatchObject({ kind: "one", op: "lt", amount: 900_000 });
    expect(one("Tìm 2 vé, tối đa 900k")).toMatchObject({ kind: "one", op: "lte", amount: 900_000 });
  });
  it("cạnh nhau / không cần cạnh nhau", () => {
    expect(readAdjacent("hai ghế cạnh nhau").kind).toBe("require");
    expect(readAdjacent("hai ghế không cần cạnh nhau").kind).toBe("not_required");
  });
  it("không combo / có combo cũng được", () => {
    expect(readCombo("không combo").kind).toBe("forbid");
    expect(readCombo("có combo cũng được").kind).toBe("not_required");
  });
  it("không tự gia hạn / tự gia hạn", () => {
    expect(readRenew("không tự gia hạn").kind).toBe("forbid");
    expect(readRenew("tự gia hạn").kind).toBe("require");
  });
});

describe("ngân sách: đọc đúng số tiền và vai trò", () => {
  it.each([
    ["không nhầm số vé, giờ, ngày, GB, số điện thoại, tầng dưới với tiền", "2 vé thứ Bảy 28/11 sau 19h, tầng dưới, 2GB, gọi 0912345678, tối đa 900k", { kind: "one", op: "lte", amount: 900_000 }],
    ["dạng tiền: 1tr5", "tối đa 1tr5", { kind: "one", amount: 1_500_000 }],
    ["dạng tiền: 900.000đ", "không quá 900.000đ", { kind: "one", op: "lte", amount: 900_000 }],
    ["dạng tiền: triệu rưỡi không dấu", "toi da 1 trieu ruoi", { kind: "one", op: "lte", amount: 1_500_000 }],
    // Đổi theo yêu cầu điều kiện giá đầy đủ: giá mỗi vé và "trên" giờ là điều kiện đọc được (trước đây phải hỏi lại).
    ["800k/vé là giá từng vé", "800k/vé", { kind: "one", op: null, amount: 800_000, scope: "unit" }],
    ["mỗi vé dưới 450k là giá từng vé", "2 vé, mỗi vé dưới 450k", { kind: "one", op: "lt", amount: 450_000, scope: "unit" }],
    ["tầm giá 900k là ước chừng, không phải đúng giá", "Tìm 2 vé tầm giá 900k", { kind: "approx", op: null, amount: 900_000 }],
    ["không hơn 900k là tối đa", "không hơn 900k", { kind: "one", op: "lte", amount: 900_000 }],
    ["câu sửa ý lấy mức sau", "900k, à không, tối đa 800k", { kind: "one", op: "lte", amount: 800_000 }],
    ["giá tham khảo và ngân sách tổng", "vé 450k, tối đa 900k cho cả hai", { kind: "one", op: "lte", amount: 900_000, scope: "total" }],
    ["hai mức cùng vai trò thì hỏi", "tối đa 800k hoặc tối đa 900k", { kind: "clarify", reason: "multiple" }],
    ["trên 500k là lớn hơn hẳn", "trên 500k", { kind: "one", op: "gt", amount: 500_000 }],
    ["không có tiền", "Tìm 2 vé đi Đà Lạt", { kind: "none" }],
  ])("%s", (_, text, want) => { expect(one(text)).toMatchObject(want); });

  it("1 vé: giá mỗi vé cũng là ngân sách cả đơn", () => {
    expect(one("1 vé, 120k một vé", { singleUnit: true })).toMatchObject({ kind: "one", amount: 120_000, scope: "total" });
  });

  it("tiền nói bằng chữ: không kết luận AI bịa", () => {
    expect(readPrices("tối đa năm trăm nghìn")).toEqual({ kind: "none", moneyWords: true });
    expect(readPrices("Đóng tiền điện nhà mẹ")).toEqual({ kind: "none", moneyWords: false }); // "đóng tiền" không phải số tiền
  });
});

describe("tuyến xe", () => {
  const roles = (t: string) => findCityMentions(t).mentions.map((m) => `${m.city.id}:${m.role ?? "-"}${m.negated ? ":phủ định" : ""}`);
  it("nhận vai trò: từ X đến Y, X đi Y, đi Y từ X, X - Y", () => {
    expect(roles("từ Sài Gòn đến Đà Lạt")).toEqual(["hcm:origin", "dalat:destination"]);
    expect(roles("TP.HCM đi Đà Lạt")).toEqual(["hcm:origin", "dalat:destination"]);
    expect(roles("đi Đà Lạt từ sg")).toEqual(["dalat:destination", "hcm:origin"]);
    expect(roles("2 vé TP.HCM - Đà Lạt")).toEqual(["hcm:origin", "dalat:destination"]); // "vé" không phải "về"
    expect(roles("tu sai gon di da lat")).toEqual(["hcm:origin", "dalat:destination"]);
  });
  it("chỉ nói điểm đến, tên không có vai trò, vế phủ định, chặng nhiều", () => {
    expect(roles("đi Đà Lạt")).toEqual(["dalat:destination"]);
    expect(roles("vé Đà Lạt cho 2 người")).toEqual(["dalat:-"]);
    expect(roles("đi Đà Lạt, không phải từ TP.HCM")).toEqual(["dalat:destination", "hcm:origin:phủ định"]);
    expect(findCityMentions("vé khứ hồi TP.HCM - Đà Lạt").multiLeg).toBe(true);
  });
  it("không chỉ dò chuỗi: 'Lạt' hay 'Sài' đứng riêng không phải thành phố", () => {
    expect(roles("lạt quá, sài tiền ít thôi")).toEqual([]);
  });
});

describe("ghế cạnh nhau, combo, gia hạn: phủ định và ngoại lệ", () => {
  it.each([
    ["không phải ngồi cạnh nhau cũng được", "not_required"],
    ["cạnh nhau hay không cũng được", "not_required"],
    ["ngồi riêng cũng được", "not_required"],
    ["không ngồi cạnh nhau", "unsupported"],
    ["đừng xếp cạnh nhau", "unsupported"],
    ["đừng xếp hai ghế xa nhau", "unclear"],
    ["2 ghế cạnh nhau nếu được", "unclear"],
    ["ngồi chung một hàng", "none"],
    ["cùng tầng, cùng hàng", "none"],
    ["giường cạnh cửa sổ", "none"],
    ["không combo, hai ghế cạnh nhau", "require"],
  ])("ghế: %s -> %s", (text, kind) => { expect(readAdjacent(text).kind).toBe(kind); });

  it.each([
    ["không cần combo", "forbid"], ["combo thì không cần", "forbid"], ["chỉ mua vé", "forbid"], ["lấy vé thôi", "forbid"],
    ["không thêm bắp nước", "forbid"], ["không bắt buộc có combo", "not_required"], ["không cần bỏ combo", "not_required"],
    ["mua thêm một combo", "unsupported"], ["không combo trừ khi miễn phí", "unsupported"], ["có bắp nước thì tốt", "unclear"],
  ])("combo: %s -> %s", (text, kind) => { expect(readCombo(text).kind).toBe(kind); });

  it.each([
    ["mua một lần", "forbid"], ["hết gói thì dừng", "forbid"], ["không tự đăng ký lại", "forbid"], ["đừng tự gia hạn", "forbid"],
    ["hết gói tự mua tiếp", "require"], ["không cần tắt tự gia hạn", "unsupported"], ["chỉ gia hạn nếu hỏi tôi trước", "unsupported"],
    ["dùng 7 ngày", "none"],
  ])("gia hạn: %s -> %s", (text, kind) => { expect(readRenew(text).kind).toBe(kind); });
});

describe("đoạn trích nằm đúng vị trí trên câu gốc", () => {
  it("kể cả câu gõ kiểu tổ hợp (NFD, bàn phím macOS)", () => {
    const nfd = "Tìm 2 vé, dưới 900k".normalize("NFD");
    const f = foldWithMap(nfd);
    expect(f.s).toBe("tim 2 ve, duoi 900k");
    const b = readPrices(nfd);
    expect(b.kind === "read" && b.items[0].ev.text).toBe("dưới 900k");
  });
  it("đoạn trích trên câu NFC cắt đúng chỗ", () => {
    const text = "Mua 2 vé, hai ghế không cần cạnh nhau, tối đa 250k";
    const a = readAdjacent(text);
    expect(text.slice(a.ev!.start, a.ev!.end)).toBe("không cần cạnh nhau");
  });
});

describe("áp vào bản nháp", () => {
  it("hiệu chỉnh chắc chắn: sửa, báo ngắn, không hỏi lại", () => {
    const d = draftOf({ ...BUS, budget_text: "tối đa 900k" }, "Tìm 2 vé từ TP.HCM đi Đà Lạt thứ Bảy, dưới 900k");
    expect(d.conditions.budget).toEqual({ op: "lt", amountVnd: 900_000 });
    expect(d.missing).toEqual([]);
    expect(d.intent!.corrections).toEqual([{ field: "budget", message: "Ngân sách “dưới 900k”: < 900.000đ (AI: ≤ 900.000đ)" }]);
    expect(d.intent!.clarify).toEqual({});
  });

  it("metadata không lẫn vào điều kiện (không tới bước thanh toán)", () => {
    const d = draftOf({ ...BUS, budget_text: "tối đa 900k" }, "Tìm 2 vé từ TP.HCM đi Đà Lạt thứ Bảy, dưới 900k");
    expect(Object.keys(d.conditions)).not.toContain("intent");
    expect(JSON.stringify(d.conditions)).not.toContain("AI hiểu");
  });

  it("câu thiếu: không đoán điểm đi; bổ sung trên thẻ rồi xác nhận được", () => {
    const d = draftOf(BUS, "Tìm 2 vé đi Đà Lạt thứ Bảy, tối đa 900k");
    expect(d.conditions.origin).toBeUndefined();
    expect(d.missing).toContain("origin");
    expect(Conditions.safeParse(d.conditions).success).toBe(false); // route xác nhận từ chối khi còn trống
    expect(Conditions.safeParse({ ...d.conditions, origin: "TP.HCM" }).success).toBe(true); // người dùng chọn trên thẻ
  });

  it("nhiều chỗ cần làm rõ gom trong một thẻ, mỗi trường một câu hỏi", () => {
    const d = draftOf({ ...BUS, seat_text: "không ngồi cạnh nhau" }, "Tìm 2 vé đi Đà Lạt thứ Bảy, khoảng 900k, không ngồi cạnh nhau");
    expect(new Set(d.missing)).toEqual(new Set(["origin", "budget", "seatsAdjacent"]));
    expect(Object.keys(d.intent!.clarify).sort()).toEqual(["budget", "seatsAdjacent"]); // điểm đi dùng câu hỏi chung "Bạn đi từ đâu?"
    expect(d.intent!.clarify.budget.suggest).toEqual({ label: "Dùng ≤ 900.000đ", value: { op: "lte", amountVnd: 900_000 } });
    const filled = { ...d.conditions, origin: "TP.HCM", budget: { op: "lte", amountVnd: 900_000 }, seatsAdjacent: false };
    expect(Conditions.safeParse(filled).success).toBe(true);
  });

  it("không nhận ra cách nói: giữ giá trị AI, tô vàng, không xoá, không chặn", () => {
    // AI trả false, câu dùng cách nói lạ: giữ false như cũ, không hỏi.
    const d = draftOf({ ...BUS, seat_text: "hai giường kê sát vách" }, "Tìm 2 vé từ TP.HCM đi Đà Lạt thứ Bảy, hai giường kê sát vách, tối đa 900k");
    expect(d.conditions.seatsAdjacent).toBe(false);
    expect(d.missing).toEqual([]);
    // AI trả true mà bộ kiểm tra không thấy lời dặn: không xoá (có thể là cách nói lạ), tô vàng để người dùng xem.
    const kept = draftOf({ ...BUS, seat_text: "cạnh nhau" }, "Tìm 2 vé từ TP.HCM đi Đà Lạt thứ Bảy, hai giường kê sát vách, tối đa 900k");
    expect(kept.conditions.seatsAdjacent).toBe(true);
    expect(kept.assumptions).toContain("seatsAdjacent");
    expect(kept.missing).toEqual([]);
  });

  it("không dặn gia hạn: mặc định mua một lần, ghi là mặc định của ví, không hỏi", () => {
    const d = draftOf({ service: "mobile_data", contact_alias: "bố", data_text: "7 ngày, mỗi ngày 2GB", budget_text: "tối đa 100k", missing: [] },
      "Mua cho bố gói 7 ngày, mỗi ngày 2GB, tối đa 100k");
    expect(d.conditions.autoRenew).toBe(false);
    expect(d.intent!.defaults).toEqual(["autoRenew"]);
    expect(d.assumptions).not.toContain("autoRenew");
    expect(d.missing).toEqual([]);
  });

  it("hóa đơn: không đặt trần thì không hỏi; trần mơ hồ thì giữ hạn mức đang bật nhưng phải điền số", () => {
    const none = draftOf({ service: "water", place_alias: "căn hộ của tôi", missing: [] }, "Đóng tiền nước căn hộ của tôi");
    expect(none.conditions.budget).toBeUndefined();
    expect(none.missing).toEqual([]);
    const vague = draftOf({ service: "water", place_alias: "căn hộ của tôi", budget_text: "tối đa 300k", missing: [] }, "Đóng tiền nước căn hộ của tôi, khoảng 300k thôi");
    // "khoảng 300k": giữ số, chưa có cách so nên phải chọn (<, ≤, =, ≥, >), không tự thành ≤ hay =.
    expect(vague.conditions.budget).toEqual({ amountVnd: 300_000 });
    expect(vague.missing).toContain("budget");
  });

  it("AI ghi vào missing một trường đã rõ trong câu: bỏ câu hỏi thừa", () => {
    const d = draftOf({ ...BUS, origin: null, missing: ["origin"] }, "Tìm 2 vé từ Sài Gòn đi Đà Lạt thứ Bảy, tối đa 900k");
    expect(d.conditions.origin).toBe("TP.HCM");
    expect(d.missing).toEqual([]);
  });

  it("không có câu gốc (nhập tay): không đối chiếu, không đòi bằng chứng", () => {
    const d = normalizeParsed(BUS, { now: NOW, text: "" });
    expect(d.intent).toBeUndefined();
    expect(d.conditions.origin).toBe("TP.HCM");
  });

  it("applyIntent không sửa bản nháp đầu vào (chạy lại cho cùng kết quả)", () => {
    const base = normalizeParsed(BUS, { now: NOW, text: "x", intent: false });
    const snapshot = JSON.stringify(base);
    const a = applyIntent(base, "Tìm 2 vé đi Đà Lạt thứ Bảy, dưới 900k");
    const b = applyIntent(base, "Tìm 2 vé đi Đà Lạt thứ Bảy, dưới 900k");
    expect(JSON.stringify(base)).toBe(snapshot);
    expect(a).toEqual(b);
  });

  it("Gemini và Groq trả cùng nội dung (bỏ trống hay null) thì cùng kết quả sau đối chiếu", () => {
    const text = "Tìm 2 vé đi Đà Lạt từ Sài Gòn thứ Bảy, dưới 900k, hai giường không cần cạnh nhau";
    const sparse: ParsedRaw = { ...BUS, seat_text: "cạnh nhau" };
    const full = Object.fromEntries(Object.entries({ ...sparse }).map(([k, v]) => [k, v ?? null]));
    expect(draftOf(readParsedRaw(JSON.stringify(full)), text)).toEqual(draftOf(readParsedRaw(JSON.stringify(sparse)), text));
  });
});

describe("chỉ số trên bộ mẫu (so với trước khi có bước đối chiếu)", () => {
  const { before, after } = scoreIntent();
  it("không làm đúng thành sai, không hỏi thừa, không bỏ câu cần hỏi", () => {
    expect(after.broken).toEqual([]);
    expect(after.overAsk).toEqual([]);
    expect(after.underAsk).toEqual([]);
    expect(after.stillWrong).toEqual([]);
  });
  it("trước đây có lỗi thật trên cùng bộ mẫu (bộ mẫu có giá trị so sánh)", () => {
    expect(before.stillWrong.length).toBeGreaterThan(30);
    expect(before.underAsk.length).toBeGreaterThan(5);
    expect(after.fixed).toBe(before.stillWrong.length);
  });
});

describe("đoạn trích giữ trọn cụm", () => {
  it("“không ngồi cạnh nhau” không bị cắt thành “không ngồi cạnh”", () => {
    expect(readAdjacent("Tìm 2 vé, không ngồi cạnh nhau").ev!.text).toBe("không ngồi cạnh nhau");
  });
});
