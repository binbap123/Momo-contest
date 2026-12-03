// Quyền tự chọn: đọc câu (core/autopick.ts), chuẩn hoá vào giấy ủy quyền (normalize), tìm/chọn phương án của 4 nhóm dịch vụ,
// và câu trả lời ngắn phụ thuộc ngữ cảnh (core/reply.ts). Đầu ra AI ở đây là dữ liệu giả lập (mock): test kiểm chứng logic và
// hợp đồng, KHÔNG chứng minh model thật hiểu đúng tiếng Việt (xem eval/autopick-cases.ts cho bộ đánh giá với model thật).
import { describe, expect, it } from "vitest";
import { readAutoPick } from "@/core/autopick";
import { normalizeParsed, todayVN, addDays, type ParsedRaw } from "@/core/normalize";
import { Conditions, type AutoPick } from "@/core/mandate";
import { searchMovie, rankShows } from "@/services/movie/search";
import { searchBus, arriveMismatch } from "@/services/bus/search";
import { searchDataPackage } from "@/services/mobile/search";
import { findPlaceByCode } from "@/services/utility/data";
import { applyDelegation, mergeReply, resolveReply } from "@/core/reply";
import { trips } from "@/services/bus/data";
import { unmetSummary } from "@/core/fits";

// Thứ Tư 25/11/2026, 13:00 giờ Việt Nam
const NOW = new Date("2026-11-25T06:00:00Z");
const DAY = addDays(todayVN(NOW), 3); // thứ Bảy 28/11/2026
const norm = (raw: Partial<ParsedRaw> & { service: ParsedRaw["service"] }, text: string) =>
  normalizeParsed({ missing: [], ...raw } as ParsedRaw, { now: NOW, text });
const picks = (c: Record<string, unknown>) => ((c.autoPick as AutoPick[] | undefined) ?? []).map((p) => p.field).sort();

describe("đọc quyền tự chọn: cặp câu gần giống nhưng khác ý", () => {
  it.each([
    // [câu, dịch vụ, mục được giao (rỗng = không giao)]
    ["Mua hai vé xem phim nào cũng được có giá không quá 200.000 đồng", "movie", ["movie"]],
    ["Mua hai vé xem phim", "movie", []],
    ["Bạn quyết định phim giúp mình", "movie", ["movie"]],
    ["Tôi chọn phim Mưa Hè", "movie", []],
    ["Không yêu cầu nhà xe cụ thể", "bus", ["operator"]],
    ["Tôi không kén nhà xe, miễn đến trước 8 giờ", "bus", ["operator"]],
    ["Nhà xe nào cũng được à?", "bus", []],
    ["Nhà xe nào cũng được ạ", "bus", ["operator"]],
    ["không phải phim nào cũng được đâu", "movie", []],
    ["Cứ lấy gói rẻ nhất đủ 5GB", "mobile_data", ["package"]],
    ["Gói nào cũng được miễn không tự gia hạn", "mobile_data", ["package"]],
    ["kỳ nào cũng được", "electricity", ["period"]],
    // khẩu ngữ, không dấu, viết tắt
    ["nha xe nao cx dc nha", "bus", ["operator"]],
    ["phim j cung dc", "movie", ["movie"]],
    ["bn chon giup minh phim nhe", "movie", ["movie"]],
    ["rạp nào cũng được", "movie", ["cinema"]],
    // quyền một mục không lan sang mục khác của dịch vụ
    ["phim nào cũng được, rạp Ánh Sao", "movie", ["movie"]],
    // mục không thuộc dịch vụ thì bỏ: vé phim không có "nhà xe"
    ["nhà xe nào cũng được", "movie", []],
  ] as const)("%s (%s) -> %j", (text, service, expected) => {
    const r = readAutoPick(text, service);
    expect(Object.keys(r.picks).sort()).toEqual([...expected].sort());
  });

  it("chỉ hỏi gợi ý: không giao quyền", () => {
    const r = readAutoPick("Có phim gì hay?", "movie");
    expect(r.picks).toEqual({});
    expect(r.suggest[0]).toMatchObject({ target: "movie" });
  });

  it("cấm chọn hộ: không giao quyền, kể cả khi câu sau nói 'nào cũng được'", () => {
    const r = readAutoPick("Đừng chọn hộ tôi, phim nào cũng được thì tôi tự xem", "movie");
    expect(r.forbid?.evidence).toBe("Đừng chọn hộ tôi");
    expect(r.picks).toEqual({});
  });

  it("câu hỏi lại ('à?', 'không?') không phải đồng ý", () => {
    expect(readAutoPick("Phim nào cũng được hả?", "movie").questions).toHaveLength(1);
    expect(readAutoPick("Rạp nào cũng được không?", "movie").picks).toEqual({});
  });

  it("giao chung ('bạn chọn giúp tôi') ghi riêng, chưa gắn vào mục nào", () => {
    const r = readAutoPick("Bạn chọn giúp tôi trong mấy lựa chọn này", "movie");
    expect(r.picks).toEqual({});
    expect(r.generic?.evidence).toBe("Bạn chọn giúp tôi");
    // "đều được" gắn với thuộc tính ("2D hay 3D đều được") nên không phải giao quyền trong câu lệnh đầu
    expect(readAutoPick("2D hay 3D đều được", "movie").generic).toBeUndefined();
  });

  it("đoạn trích luôn cắt đúng trên câu người dùng gõ (giữ dấu, không lệch vị trí)", () => {
    const text = "2 vé tối mai, phim nào cũng được nha";
    const ev = readAutoPick(text, "movie").picks.movie!.evidence;
    expect(text).toContain(ev);
    expect(ev).toBe("phim nào cũng được");
  });

  it("AI giao quyền với đoạn trích có thật -> nhận (cách nói mẫu code không biết)", () => {
    const text = "Phần phim thì mình để bạn lo hết, 2 vé tối thứ Bảy";
    expect(readAutoPick(text, "movie").picks).toEqual({});
    const r = readAutoPick(text, "movie", { auto_pick: [{ target: "movie", stance: "delegate", evidence: "Phần phim thì mình để bạn lo hết" }] });
    expect(r.picks.movie).toMatchObject({ via: "llm", evidence: "Phần phim thì mình để bạn lo hết" });
  });

  it("AI giao quyền nhưng đoạn trích không có trong câu -> không nhận, đưa vào danh sách cần hỏi", () => {
    const r = readAutoPick("Mua hai vé xem phim tối mai", "movie", { auto_pick: [{ target: "movie", stance: "delegate", evidence: "phim nào cũng được" }] });
    expect(r.picks).toEqual({});
    expect(r.unverified).toEqual([{ target: "movie", evidence: "phim nào cũng được" }]);
  });

  it("AI ghi mục ngoài dịch vụ (rạp cho vé xe) -> bỏ", () => {
    const r = readAutoPick("rạp nào cũng được", "bus", { auto_pick: [{ target: "cinema", stance: "delegate", evidence: "rạp nào cũng được" }] });
    expect(r.picks).toEqual({});
  });

  it("ưu tiên, thể loại, giờ đến", () => {
    expect(readAutoPick("ưu tiên rẻ", "movie").prefer?.value).toBe("cheapest");
    expect(readAutoPick("suất sớm nhất", "movie").prefer?.value).toBe("earliest");
    expect(readAutoPick("phim nào cũng được, trừ phim kinh dị", "movie").genres).toMatchObject({ include: [], exclude: ["kinh dị"] });
    expect(readAutoPick("Chọn giúp phim hoạt hình", "movie").genres.include).toEqual(["hoạt hình"]);
    expect(readAutoPick("không kén nhà xe, miễn đến trước 8 giờ", "bus").arriveBy?.time).toBe("08:00");
    expect(readAutoPick("đến nơi trước 9 giờ tối", "bus").arriveBy?.time).toBe("21:00");
  });
});

describe("chuẩn hoá: vé phim (lỗi gốc 'báo thiếu phim')", () => {
  const BUG = "Mua hai vé xem phim nào cũng được có giá không quá 200.000 đồng";

  it("đầu ra AI không có auto_pick (như trước): không còn báo thiếu phim, đúng 2 vé, ngân sách tổng ≤ 200.000đ", () => {
    const d = norm({ service: "movie", quantity: 2, budget_text: "không quá 200.000 đồng", missing: ["movie", "date", "cinema"] }, BUG);
    expect(d.missing).not.toContain("movieId");
    expect(d.missing).not.toContain("movie");
    expect(d.conditions.movieId).toBeNull();
    expect(picks(d.conditions)).toEqual(["movie"]);
    expect((d.conditions.autoPick as AutoPick[])[0]).toMatchObject({ source: "text", evidence: "phim nào cũng được" });
    expect(d.conditions.quantity).toBe(2);
    expect(d.conditions.budget).toEqual({ op: "lte", amountVnd: 200_000 }); // tổng, không thành 200.000đ/vé
    // Quyền chọn phim không lan sang rạp, ngày: vẫn hỏi
    expect(d.missing).toEqual(expect.arrayContaining(["cinemaIds", "date"]));
    expect(d.conditions.cinemaIds).toBeUndefined();
  });

  it("đầu ra AI có auto_pick: cùng kết quả", () => {
    const d = norm({ service: "movie", quantity: 2, budget_text: "không quá 200.000 đồng",
      auto_pick: [{ target: "movie", stance: "delegate", evidence: "phim nào cũng được" }], missing: [] }, BUG);
    expect(d.conditions.movieId).toBeNull();
    expect(picks(d.conditions)).toEqual(["movie"]);
  });

  it("'Mua hai vé xem phim' (không nói phim): vẫn báo thiếu phim, không mặc định cho chọn bất kỳ", () => {
    const d = norm({ service: "movie", quantity: 2, budget_text: "tối đa 300k" }, "Mua hai vé xem phim tối đa 300k");
    expect(d.missing).toContain("movieId");
    expect(d.conditions.movieId).toBeUndefined();
    expect(d.conditions.autoPick).toBeUndefined();
  });

  it("'Có phim gì hay?': thiếu phim kèm câu hỏi gợi ý, không giao quyền", () => {
    const d = norm({ service: "movie", quantity: 2, budget_text: "tối đa 300k" }, "Có phim gì hay? 2 vé tối đa 300k");
    expect(d.missing).toContain("movieId");
    expect(d.intent?.clarify.movieId?.question).toMatch(/gợi ý/);
  });

  it("AI nói cho tự chọn nhưng câu không có căn cứ: không giao quyền, hỏi", () => {
    const d = norm({ service: "movie", quantity: 2, budget_text: "tối đa 300k",
      auto_pick: [{ target: "movie", stance: "delegate", evidence: "phim nào cũng được" }] }, "Mua 2 vé xem phim tối đa 300k");
    expect(d.conditions.movieId).toBeUndefined();
    expect(d.missing).toContain("movieId");
    expect(d.intent?.clarify.movieId?.question).toMatch(/hệ thống tự chọn/);
  });

  it("phim cụ thể thắng quyền tự chọn chung; phạm vi thể loại và loại trừ được giữ", () => {
    const named = norm({ service: "movie", movie_text: "Mưa Hè", quantity: 2, budget_text: "tối đa 300k" }, "Bạn chọn phim Mưa Hè giúp tôi, 2 vé tối đa 300k");
    expect(named.conditions.movieId).toBe("mua_he");
    expect(picks(named.conditions)).toEqual([]);
    const scoped = norm({ service: "movie", quantity: 2, budget_text: "tối đa 300k" }, "2 vé, phim nào cũng được trừ phim kinh dị, tối đa 300k");
    expect(scoped.conditions.excludeGenres).toEqual(["kinh dị"]);
    const anim = norm({ service: "movie", quantity: 2, budget_text: "tối đa 300k" }, "Chọn giúp phim hoạt hình, 2 vé tối đa 300k");
    expect(anim.conditions.movieId).toBeNull();
    expect(anim.conditions.genres).toEqual(["hoạt hình"]);
  });

  it("giao chung khi thiếu cả phim lẫn rạp: không tự mở rộng cả hai, hỏi mục nào", () => {
    const d = norm({ service: "movie", quantity: 2, budget_text: "tối đa 300k" }, "Bạn chọn giúp tôi 2 vé tối đa 300k");
    expect(d.conditions.movieId).toBeUndefined();
    expect(d.conditions.cinemaIds).toBeUndefined();
    expect(d.intent?.clarify.movieId?.question).toMatch(/phim, rạp hay cả hai/);
  });

  it("giao chung khi chỉ thiếu phim: giao đúng mục phim", () => {
    const d = norm({ service: "movie", cinema_text: "Ánh Sao", quantity: 2, budget_text: "tối đa 300k" }, "Bạn chọn giúp tôi 2 vé rạp Ánh Sao tối đa 300k");
    expect(d.conditions.movieId).toBeNull();
    expect(d.conditions.cinemaIds).toEqual(["anh_sao"]);
  });

  it("'ưu tiên rẻ' là ưu tiên xếp hạng, không thành mức ngân sách", () => {
    const d = norm({ service: "movie", quantity: 2 }, "2 vé phim nào cũng được, ưu tiên rẻ");
    expect(d.conditions.prefer).toBe("cheapest");
    expect(d.conditions.budget).toBeUndefined();
    expect(d.missing).toContain("budget");
  });

  it("Zod: movieId null chỉ hợp lệ khi có quyền tự chọn phim", () => {
    const base = { service: "movie", budget: { op: "lte", amountVnd: 200_000 }, escalateIf: [], cinemaIds: null, date: DAY,
      timeFrom: "00:00", timeTo: "23:59", quantity: 2, language: "any", seatsAdjacent: false, noCombo: false };
    expect(Conditions.safeParse({ ...base, movieId: null }).success).toBe(false);
    expect(Conditions.safeParse({ ...base, movieId: null, autoPick: [{ field: "movie", source: "card" }] }).success).toBe(true);
    expect(Conditions.safeParse({ ...base, movieId: "mua_he" }).success).toBe(true); // giấy ủy quyền cũ vẫn đọc được
  });
});

describe("chuẩn hoá: vé xe, gói data, điện/nước", () => {
  it("nhà xe nào cũng được: không thiếu nhà xe, giữ đúng tuyến/ngày/số vé/ngân sách", () => {
    const text = "Hai vé từ TP.HCM đi Đà Lạt ngày mai, nhà xe nào cũng được, tổng không quá 600.000đ.";
    const d = norm({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "ngày mai", quantity: 2,
      budget_text: "tổng không quá 600.000đ", operator_text: "nhà xe nào cũng được" }, text);
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ origin: "TP.HCM", destination: "Đà Lạt", date: "2026-11-26", quantity: 2,
      budget: { op: "lte", amountVnd: 600_000 }, operatorIds: null });
    expect(picks(d.conditions)).toEqual(["operator"]);
    // không dặn giờ: cả ngày là mặc định của ví, không tô "AI tự hiểu"
    expect(d.assumptions).not.toContain("departFrom");
    expect(d.intent?.defaults).toContain("departFrom");
  });

  it("nhà xe nào cũng được KHÔNG cho tự đoán tuyến/ngày", () => {
    const d = norm({ service: "bus", quantity: 2, budget_text: "tối đa 900k" }, "2 vé xe, nhà xe nào cũng được, tối đa 900k");
    expect(d.missing).toEqual(expect.arrayContaining(["origin", "destination", "date"]));
  });

  it("không dặn nhà xe: mọi nhà xe là mặc định của ví, không ghi là người dùng giao quyền", () => {
    const d = norm({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "mai", quantity: 2, budget_text: "tối đa 900k" },
      "2 vé TP.HCM đi Đà Lạt mai tối đa 900k");
    expect(d.conditions.operatorIds).toBeNull();
    expect(d.conditions.autoPick).toBeUndefined();
    expect(d.intent?.defaults).toContain("operatorIds");
  });

  it("'miễn đến trước 8 giờ' là giờ đến, không thành khung giờ khởi hành", () => {
    const text = "2 vé TP.HCM đi Đà Lạt mai, tôi không kén nhà xe, miễn đến trước 8 giờ, tối đa 900k";
    const d = norm({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "mai", time_text: "đến trước 8 giờ", quantity: 2, budget_text: "tối đa 900k" }, text);
    expect(d.conditions.arriveBy).toBe("08:00");
    expect(d.conditions.departFrom).toBe("00:00");
    expect(d.conditions.departTo).toBe("23:59");
    expect(picks(d.conditions)).toEqual(["operator"]);
  });

  it("'trừ nhà xe X': không hiểu ngược thành chỉ nhà xe X, hỏi lại", () => {
    const d = norm({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "mai", quantity: 2, budget_text: "tối đa 900k",
      operator_text: "trừ Biển Xanh" }, "2 vé TP.HCM đi Đà Lạt mai, trừ nhà xe Biển Xanh, tối đa 900k");
    expect(d.conditions.operatorIds).toBeNull();
    expect(d.missing).toContain("operatorIds");
    expect(d.intent?.clarify.operatorIds?.question).toMatch(/loại trừ/);
  });

  it("gói data tự chọn: không bắt nhập tên gói, đúng thuê bao theo danh bạ, giữ ngân sách, dung lượng, không tự gia hạn", () => {
    const text = "Chọn giúp gói data cho số 0970000301, không quá 100.000đ, ít nhất 5GB, không tự gia hạn";
    const d = norm({ service: "mobile_data", contact_alias: "0970000301", data_text: "ít nhất 5GB", budget_text: "không quá 100.000đ", renew_text: "không tự gia hạn" }, text);
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ contactId: "contact_toi", subscriberId: "sub_toi_vtl", gb: 5, days: null, allocation: "total",
      autoRenew: false, budget: { op: "lte", amountVnd: 100_000 } });
    expect(picks(d.conditions)).toEqual(["package"]);
    expect(Conditions.safeParse(d.conditions).success).toBe(true);
  });

  it("gói data không giao quyền và không nói nhu cầu: vẫn hỏi dung lượng/thời hạn", () => {
    const d = norm({ service: "mobile_data", contact_alias: "mẹ", budget_text: "tối đa 100k" }, "Mua gói data cho mẹ tối đa 100k");
    expect(d.missing).toEqual(expect.arrayContaining(["gb", "days"]));
  });

  it("số nhà mạng khác đầu số trong danh bạ: theo danh bạ, không tự đổi số", () => {
    const d = norm({ service: "mobile_data", contact_alias: "0960000102", data_text: "5GB", budget_text: "tối đa 100k" }, "gói nào cũng được cho số 0960000102, 5GB, tối đa 100k");
    expect(d.conditions.subscriberId).toBe("sub_me_vtl"); // mẹ có hai số: chọn đúng số đã đọc, không hỏi, không đổi sang số kia
  });

  it("điện: mã khách trong câu + 'kỳ nào cũng được' -> đúng địa điểm của mã, ví chọn một kỳ", () => {
    const text = "Thanh toán một hóa đơn điện chưa trả của mã PN01009832, kỳ nào cũng được";
    const d = norm({ service: "electricity" }, text);
    expect(d.conditions.placeId).toBe("place_can_ho");
    expect(d.billPick).toBe("one");
    expect(picks(d.conditions)).toEqual(["period"]);
  });

  it("điện/nước: không tự chọn khách hàng, không nhận mã của dịch vụ kia hay mã lạ", () => {
    expect(findPlaceByCode("mã PN01009832", "electricity")).toMatchObject({ kind: "one" });
    expect(findPlaceByCode("mã SM0581274", "electricity")).toMatchObject({ kind: "other_service" });
    expect(findPlaceByCode("mã PN01009833", "electricity")).toMatchObject({ kind: "unknown" }); // lệch một số: không sửa
    const d = norm({ service: "electricity" }, "Đóng tiền điện mã PN01009833, kỳ nào cũng được");
    expect(d.conditions.placeId).toBeUndefined();
    expect(d.missing).toContain("placeId");
    expect(d.intent?.clarify.placeId?.question).toMatch(/Không thấy mã khách/);
  });

  it("điện: 'trả hết các kỳ còn nợ' khác 'kỳ nào cũng được'", () => {
    expect(norm({ service: "water", place_alias: "căn hộ của tôi" }, "Đóng hết tiền nước còn nợ của căn hộ của tôi.").billPick).toBe("all");
    expect(norm({ service: "water", place_alias: "căn hộ của tôi" }, "Đóng tiền nước căn hộ của tôi").billPick).toBeUndefined();
  });

  it("điện lẫn nước: lượt 2/2 mang theo cách chọn kỳ của lượt đầu", () => {
    const one = norm({ service: "electricity", place_alias: "nhà mẹ", missing: ["multiple_services"] }, "Đóng cả điện lẫn nước nhà mẹ, kỳ nào cũng được");
    expect(one.followUp).toMatchObject({ service: "water", placeId: "place_nha_me", pick: "one" });
    const all = norm({ service: "electricity", place_alias: "nhà mẹ", missing: ["multiple_services"] }, "Đóng hết tiền điện và nước còn nợ của nhà mẹ");
    expect(all.followUp).toMatchObject({ service: "water", pick: "all" });
    const ask = norm({ service: "electricity", place_alias: "nhà mẹ", missing: ["multiple_services"] }, "Đóng cả điện lẫn nước nhà mẹ");
    expect(ask.followUp).not.toHaveProperty("pick");
  });
});

describe("tìm và chọn theo quyền tự chọn (dữ liệu của bộ mặc định)", () => {
  const movieCond = (over: Record<string, unknown> = {}) => Conditions.parse({
    service: "movie", budget: { op: "lte", amountVnd: 200_000 }, escalateIf: [], movieId: null, cinemaIds: null, date: DAY,
    timeFrom: "00:00", timeTo: "23:59", quantity: 2, language: "any", seatsAdjacent: false, noCombo: false,
    autoPick: [{ field: "movie", source: "text", evidence: "phim nào cũng được" }], ...over,
  }) as Extract<Conditions, { service: "movie" }>;

  it("lỗi gốc: chọn phim qua suất chiếu thực tế, mọi suất trong ngân sách tổng ≤ 200.000đ, đề xuất đứng đầu", () => {
    const r = searchMovie(movieCond(), {}, NOW);
    expect(r.options.length).toBeGreaterThan(1);
    expect(new Set(r.options.map((o) => o.movieName)).size).toBeGreaterThan(1); // nhiều phim, không chọn tên phim trước
    expect(r.options.every((o) => o.totalVnd <= 200_000 && o.seats.length === 2)).toBe(true);
    expect(r.excluded.some((x) => x.reasons.some((m) => m.rule === "C2"))).toBe(true); // suất 2 × 110.000đ bị loại vì vượt ngân sách
    expect(r.options[0].fits.find((f) => f.key === "movie")?.detail).toMatch(/hệ thống tự chọn/);
  });

  it("loại trừ thể loại và phạm vi thể loại được giữ khi tự chọn", () => {
    const noHorror = searchMovie(movieCond({ excludeGenres: ["kinh dị"] }), {}, NOW);
    expect(noHorror.options.some((o) => o.movieName === "Gió Bấc")).toBe(false);
    const anim = searchMovie(movieCond({ genres: ["hoạt hình"] }), {}, NOW);
    expect(anim.options.every((o) => o.movieName === "Đường Về Biển")).toBe(true);
    expect(anim.options.length).toBeGreaterThan(0);
  });

  it("ưu tiên rẻ nhất xếp hạng trước; mặc định là suất sớm nhất (ổn định)", () => {
    const cheap = searchMovie(movieCond({ prefer: "cheapest" }), {}, NOW).options;
    expect(cheap.map((o) => o.totalVnd)).toEqual([...cheap.map((o) => o.totalVnd)].sort((a, b) => a - b));
    const early = searchMovie(movieCond(), {}, NOW).options;
    expect(early.map((o) => o.startAt)).toEqual([...early.map((o) => o.startAt)].sort());
    expect(typeof rankShows).toBe("function");
  });

  it("không có phương án: nêu điều kiện chưa đạt, không tự nới ngân sách", () => {
    const r = searchMovie(movieCond({ budget: { op: "lt", amountVnd: 150_000 } }), {}, NOW);
    expect(r.options).toEqual([]);
    const msg = unmetSummary(r.excluded);
    expect(msg).toMatch(/ngân sách/);
    expect(msg).toMatch(/không tự nới/);
  });

  it("vé xe: nhà xe tự chọn vẫn đúng tuyến, giờ đến muộn nhất được kiểm", () => {
    const c = Conditions.parse({ service: "bus", budget: { op: "lte", amountVnd: 900_000 }, escalateIf: [], origin: "TP.HCM", destination: "Đà Lạt",
      date: DAY, departFrom: "00:00", departTo: "23:59", quantity: 2, seatsAdjacent: false, deck: "any", operatorIds: null, arriveBy: "08:00",
      autoPick: [{ field: "operator", source: "text", evidence: "nhà xe nào cũng được" }] }) as Extract<Conditions, { service: "bus" }>;
    const r = searchBus(c, {}, NOW);
    for (const o of r.options) expect(arriveMismatch(c, trips.find((t) => t.id === o.tripId)!)).toBeNull();
    expect(r.excluded.some((x) => x.reasons.some((m) => m.rule === "B17"))).toBe(true);
    expect(r.options.every((o) => o.fits.some((f) => f.key === "route" && f.detail.startsWith("TP.HCM → Đà Lạt")))).toBe(true);
  });

  it("gói data tự chọn: chỉ gói của đúng thuê bao, ≥ 5GB, trong ngân sách, không tự gia hạn; rẻ nhất được đề xuất", () => {
    const c = Conditions.parse({ service: "mobile_data", budget: { op: "lte", amountVnd: 100_000 }, escalateIf: [], contactId: "contact_toi",
      subscriberId: "sub_toi_vtl", gb: 5, days: null, allocation: "total", network: "any", autoRenew: false, scope: null,
      autoPick: [{ field: "package", source: "text", evidence: "Chọn giúp gói data" }] }) as Extract<Conditions, { service: "mobile_data" }>;
    const r = searchDataPackage(c);
    if (r.status !== "OK") throw new Error(r.status);
    expect(r.options.length).toBeGreaterThan(0);
    for (const o of r.options) {
      expect(o.carrierId).toBe("viettel");
      expect(o.autoRenew).toBe(false);
      expect(o.priceVnd).toBeLessThanOrEqual(100_000);
      expect(o.allocation === "daily" ? o.gb * Math.max(o.days, 1) : o.gb).toBeGreaterThanOrEqual(5);
    }
    expect(r.recommendedId).toBe(r.options[0].id);
    expect(r.excluded.some((x) => x.reasons.some((m) => m.rule === "D9"))).toBe(true); // gói tự gia hạn bị loại
  });
});

describe("câu trả lời ngắn phụ thuộc ngữ cảnh", () => {
  const movieCtx = (missing: string[], offered?: ("movie" | "cinema")[]) => ({ service: "movie" as const, conditions: { service: "movie" }, missing, offered });

  it("'Ừ, bạn chọn đi' khi đang chờ đúng một mục -> giao mục đó", () => {
    expect(resolveReply("Ừ, bạn chọn đi", movieCtx(["movieId", "date"]))).toMatchObject({ kind: "delegate", fields: ["movie"] });
  });

  it("'Bạn chọn đi' khi đang chờ cả phim lẫn rạp -> hỏi mục nào, không mở rộng cả hai", () => {
    const r = resolveReply("bạn chọn đi", movieCtx(["movieId", "cinemaIds"]));
    expect(r.kind).toBe("ask");
    if (r.kind === "ask") expect(r.question).toMatch(/phim, rạp/);
  });

  it("'Ừ' chỉ là đồng ý khi ví vừa mời tự chọn một mục", () => {
    expect(resolveReply("Ừ", movieCtx(["movieId"], ["movie"]))).toMatchObject({ kind: "delegate", fields: ["movie"] });
    expect(resolveReply("Ừ", movieCtx(["movieId"])).kind).toBe("ask");
  });

  it("'Cái nào rẻ hơn thì lấy' -> giao mục đang chờ, kèm ưu tiên rẻ nhất", () => {
    expect(resolveReply("Cái nào rẻ hơn thì lấy", movieCtx(["cinemaIds"]))).toMatchObject({ kind: "delegate", fields: ["cinema"], prefer: "cheapest" });
  });

  it("'Đều được' khi đang hỏi rạp -> mọi rạp", () => {
    expect(resolveReply("Đều được", movieCtx(["cinemaIds"]))).toMatchObject({ kind: "delegate", fields: ["cinema"] });
  });

  it("đang chờ ngày (ví không tự chọn) -> nhắc nhập, không giao", () => {
    const r = resolveReply("bạn chọn đi", { service: "movie", conditions: {}, missing: ["date"] });
    expect(r.kind).toBe("ask");
    if (r.kind === "ask") expect(r.question).toMatch(/không tự chọn ngày/);
  });

  it("câu hỏi và lời cấm không phải đồng ý", () => {
    expect(resolveReply("Phim nào cũng được à?", movieCtx(["movieId"])).kind).toBe("ask");
    expect(resolveReply("Đừng chọn hộ tôi", movieCtx(["movieId"])).kind).toBe("ask");
  });

  it("câu có thông tin mới -> tách lệnh (info)", () => {
    expect(resolveReply("thứ Bảy, rạp Ánh Sao", movieCtx(["date", "cinemaIds"])).kind).toBe("info");
    expect(resolveReply("phim nào cũng được, rạp Ánh Sao", movieCtx(["movieId", "cinemaIds"])).kind).toBe("info");
  });

  it("áp quyền: chỉ mục được giao, giữ điều kiện khác", () => {
    const c = applyDelegation({ service: "movie", quantity: 2, budget: { op: "lte", amountVnd: 200_000 } }, ["movie"], "Ừ, bạn chọn đi");
    expect(c).toMatchObject({ movieId: null, quantity: 2, budget: { op: "lte", amountVnd: 200_000 }, autoPick: [{ field: "movie", source: "reply" }] });
    expect(c.cinemaIds).toBeUndefined();
  });

  it("gộp câu trả lời: chỉ cập nhật trường được nói tới, báo điều kiện bị thay, chuyển từ tự chọn sang phim cụ thể", () => {
    const prev = { service: "movie", quantity: 2, budget: { op: "lte", amountVnd: 200_000 }, movieId: null,
      autoPick: [{ field: "movie", source: "text", evidence: "phim nào cũng được" }] };
    const raw = { service: "movie", movie_text: "Mưa Hè", budget_text: "tối đa 300k", missing: [] } as ParsedRaw;
    const next = normalizeParsed(raw, { now: NOW, text: "thôi lấy phim Mưa Hè, tối đa 300k" });
    const m = mergeReply(prev, raw, next);
    expect(m.conditions).toMatchObject({ movieId: "mua_he", quantity: 2, budget: { op: "lte", amountVnd: 300_000 } });
    expect(m.conditions.autoPick).toBeUndefined(); // không còn giữ đồng thời "tự chọn" và "Mưa Hè"
    expect(m.replaced.map((r) => r.field)).toEqual(["budget"]);
    expect(m.conditions.date).toBeUndefined(); // ngày không nói: không tự điền mặc định
  });
});

describe("duyệt chi khi nhà cung cấp đổi đơn: tự chọn không phải tự thanh toán", async () => {
  const { verify } = await import("@/core/verify");
  const { orderFor: movieOrderFor } = await import("@/services/movie/api");
  const { orderFor: busOrderFor } = await import("@/services/bus/api");
  const { showById } = await import("@/services/movie/data");
  const { tripById } = await import("@/services/bus/data");
  const { mandate, order, busConditions, BUS_DATE } = await import("./fixtures");
  type MovieC = Extract<Conditions, { service: "movie" }>;
  type BusC = Extract<Conditions, { service: "bus" }>;
  const autoMovie: MovieC = {
    service: "movie", budget: { op: "lte", amountVnd: 250_000 }, escalateIf: [], movieId: null, cinemaIds: ["anh_sao"], date: BUS_DATE,
    timeFrom: "18:00", timeTo: "23:59", quantity: 2, language: "subtitled", seatsAdjacent: true, noCombo: true,
    autoPick: [{ field: "movie", source: "text", evidence: "phim nào cũng được" }], excludeGenres: ["kinh dị"],
  };
  const movieRules = (c: MovieC, showId: string) => verify({
    mandate: mandate({ service: "movie", conditions: c }), now: NOW,
    order: order({ ...movieOrderFor(showById(showId)!, BUS_DATE, ["A1", "A2"]) } as never),
  }).violations.map((v) => v.rule);

  it("phim do ví chọn: suất trong phạm vi thì KHỚP; nhà cung cấp đổi sang phim bị loại trừ (kinh dị) thì CHẶN M18", () => {
    expect(Conditions.safeParse(autoMovie).success).toBe(true);
    expect(movieRules(autoMovie, "as_mh_1900_sub")).toEqual([]);
    expect(movieRules(autoMovie, "as_gb_2000_sub")).toEqual(["M18"]);
  });

  it("phim chỉ định cụ thể: đổi phim vẫn CHẶN M2 như cũ (không bị nới vì tính năng tự chọn)", () => {
    const fixed: MovieC = { ...autoMovie, movieId: "mua_he", autoPick: undefined, excludeGenres: undefined };
    expect(movieRules(fixed, "as_gb_2000_sub")).toEqual(["M2"]);
  });

  it("movieId null mà không có quyền tự chọn thì giấy ủy quyền không hợp lệ (không xác nhận được)", () => {
    expect(Conditions.safeParse({ ...autoMovie, autoPick: undefined }).success).toBe(false);
  });

  it("vé xe 'đến trước giờ X': chuyến tới muộn hơn thì CHẶN B17; nhà xe do ví chọn không nới điều kiện khác", () => {
    const base: BusC = { ...(busConditions as BusC), operatorIds: null, autoPick: [{ field: "operator", source: "text" }] };
    const t = tripById("gcn_1930")!; // 19:30 + 7h30 = 03:00 hôm sau
    const run = (c: BusC) => verify({ mandate: mandate({ conditions: c }), now: NOW,
      order: order({ ...busOrderFor(t, BUS_DATE, ["A04", "A05"]) } as never) }).violations.map((v) => v.rule);
    expect(run({ ...base, arriveBy: "08:00" })).not.toContain("B17");
    expect(run({ ...base, arriveBy: "02:00" })).toContain("B17");
  });
});
