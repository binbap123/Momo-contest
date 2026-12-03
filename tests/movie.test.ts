// Vé xem phim: các ca nghiệm thu OK-02, PH-01, PH-02, CH-04 và các quy tắc M0–M13 (phần không cần database).
import { describe, expect, it } from "vitest";
import { Conditions } from "@/core/mandate";
import { normalizeParsed, parseSeatPrefs, type ParsedRaw } from "@/core/normalize";
import type { OrderRow } from "@/db/schema";
import type { Tx } from "@/db";
import { verify } from "@/core/verify";
import {
  adjacentPairs, arePairAdjacent, combos, isAdjacentGroup, resolveCinema, resolveMovie, roomById, rooms, showById, shows,
} from "@/services/movie/data";
import { searchMovie } from "@/services/movie/search";
import { MOVIE_PRESETS, movieApi, orderFor } from "@/services/movie/api";
import type { MovieOrderDetails } from "@/services/movie/rules";
import { BUS_DATE, NOW, mandate, order } from "./fixtures";

type MovieCond = Extract<Conditions, { service: "movie" }>;

// Lệnh mẫu (đặc tả 4.2): "Tìm 2 vé phim Mưa Hè ở rạp Ánh Sao tối thứ Bảy, bản phụ đề, hai ghế cạnh nhau,
// không combo, tổng tối đa 250.000đ." NOW là thứ Tư 25/11/2026 nên thứ Bảy là 28/11/2026.
// Ngày chiếu luôn ở tương lai (suất lặp hằng ngày; ví chặn suất đã chiếu - M17). Câu "tối thứ Bảy" tính theo NOW ra 28/11/2026.
const DATE = BUS_DATE;
const SAT = "2026-11-28";
const sample: MovieCond = {
  service: "movie", budget: { op: "lte", amountVnd: 250_000 }, escalateIf: [],
  movieId: "mua_he", cinemaIds: ["anh_sao"], date: DATE, timeFrom: "18:00", timeTo: "23:59", quantity: 2,
  language: "subtitled", seatsAdjacent: true, noCombo: true,
};
const SUB = showById("as_mh_1900_sub")!;
const DUB = showById("as_mh_1915_dub")!;

const movieMandate = (c: MovieCond = sample) => mandate({ service: "movie", conditions: c, rawText: "Tìm 2 vé phim Mưa Hè (hư cấu)" });
const movieOrder = (seats: string[], show = SUB, over: Partial<OrderRow> = {}) =>
  order({ ...orderFor(show, DATE, seats), ...over } as Partial<OrderRow>);
const run = (o: OrderRow, m = movieMandate()) => verify({ mandate: m, order: o, now: NOW });
const rules = (o: OrderRow, m = movieMandate()) => run(o, m).violations.map((v) => v.rule);
const withDetails = (o: OrderRow, patch: Partial<MovieOrderDetails>) => order({ ...o, details: { ...o.details, ...patch } });

/** Transaction giả: seat_bookings trả về `rows`, đủ cho search/buildOrder/applyPreset mà không cần database. */
function fakeTx(rows: { showId: string; seatCode: string }[] = []): Tx {
  return { select: () => ({ from: () => ({ where: async () => rows }) }) } as unknown as Tx;
}
const booked = (showId: string, seats: string[]) => seats.map((seatCode) => ({ showId: `${showId}@${DATE}`, seatCode }));

async function edited(preset: string, base = movieOrder(["A1", "A2"]), tx = fakeTx()) {
  const change = await movieApi.applyPreset!(tx, base, preset);
  if ("error" in change) throw new Error(change.error);
  return { ...base, ...change } as OrderRow;
}

// ---------------------------------------------------------------- Danh mục

describe("danh mục phim (đặc tả mục 8)", () => {
  it("hai suất cùng phim khác phiên bản ngôn ngữ, cùng rạp, cùng giá", () => {
    expect([SUB.movieId, SUB.cinemaId, SUB.priceVnd]).toEqual([DUB.movieId, DUB.cinemaId, DUB.priceVnd]);
    expect([SUB.language, DUB.language]).toEqual(["subtitled", "dubbed"]);
  });

  it("có combo 0đ để thử chặn combo bất kể giá", () => {
    expect(combos.some((k) => k.priceVnd === 0)).toBe(true);
  });

  it("bí danh phim và rạp", () => {
    expect(["Mưa Hè", "mua he", "mua_he"].map((t) => resolveMovie(t)?.id)).toEqual(["mua_he", "mua_he", "mua_he"]);
    expect(["Ánh Sao", "rạp Ánh Sao", "anh_sao", "Rạp Ánh Sao (hư cấu)"].map((t) => resolveCinema(t)?.id))
      .toEqual(["anh_sao", "anh_sao", "anh_sao", "anh_sao"]);
    expect(resolveMovie("Phim Lạ")).toBeUndefined();
  });

  it("hai ghế cùng hàng có thể cách nhau bởi lối đi: không suy cạnh nhau từ số ghế", () => {
    expect(arePairAdjacent("P1", "C4", "C5")).toBe(true);
    expect(arePairAdjacent("P1", "C5", "C6")).toBe(false); // P1: 5 | 5
    expect(arePairAdjacent("P2", "C3", "C4")).toBe(false); // P2: 3 | 4 | 3
    expect(arePairAdjacent("P2", "C7", "C8")).toBe(false);
    expect(isAdjacentGroup(roomById("P1")!, ["A1", "B1"])).toBe(false); // khác hàng
  });

  it("cặp kề nhau cùng hàng, cùng khối", () => {
    for (const r of rooms) {
      for (const [a, b] of adjacentPairs[r.id]) {
        const [x, y] = [a, b].map((c) => r.seats.find((s) => s.code === c)!);
        expect([x.row, x.block]).toEqual([y.row, y.block]);
      }
    }
  });
});

// ---------------------------------------------------------------- Chuẩn hoá lệnh

describe("chuẩn hoá lệnh phim", () => {
  const raw: ParsedRaw = {
    service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao", date_text: "tối thứ Bảy", time_text: null, quantity: 2,
    language_text: "phụ đề", seat_text: "hai ghế cạnh nhau", combo_text: "không combo", budget_text: "tổng tối đa 250.000đ",
    budget_vnd_guess: null, missing: [],
  };

  it("lệnh mẫu ra điều kiện hợp lệ và tìm được suất OK-02", () => {
    const d = normalizeParsed(raw, { now: NOW });
    expect(d.missing).toEqual([]);
    expect(d.conditions).toMatchObject({ movieId: "mua_he", cinemaIds: ["anh_sao"], date: SAT, language: "subtitled",
      seatsAdjacent: true, noCombo: true, budget: { op: "lte", amountVnd: 250_000 } });
    const c = Conditions.parse(d.conditions) as MovieCond;
    expect(searchMovie(c, {}, NOW).options.map((o) => o.showId)).toEqual(["as_mh_1900_sub"]); // ngày tính theo NOW
  });

  it('"rạp nào cũng được" là mọi rạp trong danh mục', () => {
    const d = normalizeParsed({ ...raw, cinema_text: "rạp nào cũng được" }, { now: NOW });
    expect(d.missing).toEqual([]);
    expect(d.conditions.cinemaIds).toBeNull();
  });

  it("không nói rạp thì hỏi lại phạm vi rạp, kèm danh sách", () => {
    const d = normalizeParsed({ ...raw, cinema_text: null }, { now: NOW });
    expect(d.missing).toContain("cinemaIds");
    expect(d.choices?.cinemaIds?.map((x) => x.id)).toEqual(["anh_sao", "trang_ngan"]);
  });

  it("phim không có trong danh mục thì hỏi lại", () => {
    const d = normalizeParsed({ ...raw, movie_text: "Phim Lạ" }, { now: NOW });
    expect(d.missing).toContain("movieId");
    expect(d.choices?.movieId?.map((x) => x.id)).toEqual(["mua_he", "duong_ve_bien", "gio_bac"]);
  });

  it("không nói phiên bản thì để 'bản nào cũng được'", () => {
    expect(normalizeParsed({ ...raw, language_text: null }, { now: NOW }).conditions.language).toBe("any");
  });
});

// ---------------------------------------------------------------- Tìm suất

describe("tìm suất", () => {
  it("OK-02: lệnh mẫu ra đúng suất 19:00 phụ đề, ghế A1–A2, 220.000đ", () => {
    const r = searchMovie(sample);
    expect(r.options).toHaveLength(1);
    expect(r.options[0]).toMatchObject({ showId: "as_mh_1900_sub", seats: ["A1", "A2"], totalVnd: 220_000, languageLabel: "Phụ đề" });
  });

  it("suất bị loại kèm lý do: 14:00 ngoài giờ, 19:15 lồng tiếng (PH-01), 21:30 3D vượt ngân sách", () => {
    const why = Object.fromEntries(searchMovie(sample).excluded.map((e) => [e.showId, e.reasons.map((x) => x.rule)]));
    expect(why).toEqual({ as_mh_1400_sub: ["M5"], as_mh_1915_dub: ["M6"], as_mh_2130_3d: ["C2"] });
  });

  it("phim khác và rạp ngoài phạm vi không xuất hiện", () => {
    const ids = searchMovie(sample).excluded.map((e) => e.showId);
    expect(ids).not.toContain("tn_mh_2000_sub");
    expect(ids).not.toContain("as_dvb_1930_sub");
  });

  it("bản nào cũng được thì cả phụ đề lẫn lồng tiếng là lựa chọn", () => {
    expect(searchMovie({ ...sample, language: "any" }).options.map((o) => o.showId)).toEqual(["as_mh_1900_sub", "as_mh_1915_dub"]);
  });

  it("mọi rạp thì thêm suất ở rạp Trăng Ngàn", () => {
    expect(searchMovie({ ...sample, cinemaIds: null }).options.map((o) => o.showId)).toEqual(["as_mh_1900_sub", "tn_mh_2000_sub"]);
  });

  it("bỏ qua ghế đã đặt trong phiên", () => {
    expect(searchMovie(sample, { as_mh_1900_sub: ["A2"] }).options[0].seats).toEqual(["A3", "A4"]);
  });

  it("thẻ ủy quyền gõ tên phim, tên rạp thay cho mã vẫn tìm được", () => {
    const r = searchMovie({ ...sample, movieId: "Mưa Hè", cinemaIds: ["Ánh Sao"] });
    expect(r.options.map((o) => o.showId)).toEqual(["as_mh_1900_sub"]);
  });

  it("suất sau mốc phải hỏi thì không đề xuất", () => {
    const r = searchMovie({ ...sample, escalateIf: ["after:18:30"] });
    expect(r.options).toHaveLength(0);
    expect(r.escalated.map((o) => o.showId)).toEqual(["as_mh_1900_sub"]);
  });
});

// ---------------------------------------------------------------- Quy tắc đơn cuối

describe("quy tắc vé phim", () => {
  it("OK-02: đơn đúng thì KHỚP", () => {
    expect(run(movieOrder(["A1", "A2"]))).toEqual({ verdict: "MATCH", violations: [] });
  });

  it("PH-01: đổi suất phụ đề thành lồng tiếng thì CHẶN, nêu phiên bản mong đợi và thực tế", () => {
    const o = movieOrder(["A1", "A2"], DUB);
    expect(o.totalVnd).toBe(220_000); // cùng phim, cùng giá
    const r = run(o);
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0]).toMatchObject({ rule: "M6", expected: "Phụ đề", actual: "Lồng tiếng" });
  });

  it("PH-02 (thiếu dữ liệu): đơn không ghi phiên bản ngôn ngữ thì CẦN LÀM RÕ", () => {
    const o = order({ ...movieOrder(["A1", "A2"]), details: { ...movieOrder(["A1", "A2"]).details, language: undefined } });
    const r = run(o);
    expect(r.verdict).toBe("CLARIFY");
    expect(r.violations.map((v) => v.rule)).toEqual(["M7"]);
  });

  it("thiếu trường ngôn ngữ nhưng người dùng không yêu cầu phiên bản thì vẫn KHỚP", () => {
    const o = withDetails(movieOrder(["A1", "A2"]), { language: undefined });
    expect(run(o, movieMandate({ ...sample, language: "any" })).verdict).toBe("MATCH");
  });

  it("đơn ghi phụ đề nhưng suất thật là lồng tiếng thì CHẶN", () => {
    expect(rules(withDetails(movieOrder(["A1", "A2"], DUB), { language: "subtitled" }))).toEqual(["M6", "M7"]);
  });

  it("PH-02 (combo): người dùng cấm combo mà đơn có combo thì CHẶN", () => {
    const base = movieOrder(["A1", "A2"]);
    const lines = [...base.lines, { kind: "addon" as const, code: "as_bap_nuoc", label: "Combo bắp nước", amountVnd: 75_000 }];
    expect(rules(order({ ...base, lines, totalVnd: 295_000 }))).toEqual(["C2", "M10"]);
  });

  it("PH-02 (combo): chặn cả combo 0đ dù tổng tiền không đổi", () => {
    const base = movieOrder(["A1", "A2"]);
    const lines = [...base.lines, { kind: "addon" as const, code: "as_tang_kem", label: "Combo tặng kèm", amountVnd: 0 }];
    const r = run(order({ ...base, lines }));
    expect(r.verdict).toBe("BLOCK");
    expect(r.violations.map((v) => v.rule)).toEqual(["M10"]);
    expect(r.violations[0].reason).toContain("không mua combo");
  });

  it("không cấm combo: combo đúng danh mục thì KHỚP, sai giá thì CHẶN", () => {
    const m = movieMandate({ ...sample, noCombo: false, budget: { op: "lte", amountVnd: 300_000 } });
    const base = movieOrder(["A1", "A2"]);
    const ok = [...base.lines, { kind: "addon" as const, code: "as_bap_nuoc", label: "Combo", amountVnd: 75_000 }];
    expect(run(order({ ...base, lines: ok, totalVnd: 295_000 }), m).verdict).toBe("MATCH");
    const bad = [...base.lines, { kind: "addon" as const, code: "as_bap_nuoc", label: "Combo", amountVnd: 60_000 }];
    expect(rules(order({ ...base, lines: bad, totalVnd: 280_000 }), m)).toEqual(["M10"]);
  });

  it("CH-04: đổi sang cặp ghế khác vẫn cạnh nhau thì KHỚP, đơn ghi ghế thực tế", () => {
    const o = movieOrder(["A3", "A4"]);
    expect(run(o).verdict).toBe("MATCH");
    expect((o.details as MovieOrderDetails).seats).toEqual(["A3", "A4"]);
  });

  it("hai ghế số liên tiếp nhưng cách lối đi thì CHẶN (M9)", () => {
    expect(rules(movieOrder(["C5", "C6"]))).toEqual(["M9"]);
  });

  it("rạp ngoài phạm vi thì CHẶN (M3)", () => {
    expect(rules(movieOrder(["A1", "A2"], showById("tn_mh_2000_sub")!))).toEqual(["M3"]);
  });

  it("phim khác thì CHẶN (M2)", () => {
    expect(rules(movieOrder(["A1", "A2"], showById("as_dvb_1930_sub")!))).toEqual(["M2"]);
  });

  it("sai ngày, sai số vé, sai giá vé thì CHẶN (M4, M8, M11)", () => {
    expect(rules(order({ ...orderFor(SUB, "2026-11-29", ["A1", "A2"]) } as Partial<OrderRow>))).toEqual(["M4"]);
    expect(rules(movieOrder(["A1"]))).toEqual(["M8"]);
    const base = movieOrder(["A1", "A2"]);
    const lines = base.lines.map((l, i) => (i === 0 ? { ...l, amountVnd: 90_000 } : l));
    expect(rules(order({ ...base, lines, totalVnd: 200_000 }))).toEqual(["M11"]);
  });

  it("tiền về rạp khác thì CHẶN (M12); ngoài danh bạ hoặc thêm phí thì CHẶN (CH-01)", () => {
    expect(rules(movieOrder(["A1", "A2"], SUB, { payeeId: "payee_movie_trang_ngan" }))).toEqual(["M12"]);
    expect(rules(movieOrder(["A1", "A2"], SUB, { payeeId: "tk_la" }))).toEqual(["C3"]);
    const base = movieOrder(["A1", "A2"]);
    const lines = [...base.lines, { kind: "fee" as const, code: "x", label: "Phí tiện ích", amountVnd: 10_000 }];
    expect(rules(order({ ...base, lines, totalVnd: 230_000 }))).toEqual(["C4"]);
  });

  it("thiếu mã ghế thì CẦN LÀM RÕ (M0); suất hoặc ghế không có thật thì CHẶN (M1)", () => {
    expect(run(withDetails(movieOrder(["A1", "A2"]), { seats: undefined })).verdict).toBe("CLARIFY");
    expect(rules(withDetails(movieOrder(["A1", "A2"]), { seats: ["A1", "Z9"] }))).toContain("M1");
    expect(rules(withDetails(movieOrder(["A1", "A2"]), { showId: "suat_ma" }))).toContain("M1");
  });

  it("suất sau mốc phải hỏi, hoặc điều kiện máy không hiểu thì CẦN LÀM RÕ (M13)", () => {
    expect(run(movieOrder(["A1", "A2"]), movieMandate({ ...sample, escalateIf: ["after:18:30"] })).verdict).toBe("CLARIFY");
    expect(rules(movieOrder(["A1", "A2"]), movieMandate({ ...sample, escalateIf: ["nếu phim bị hoãn"] }))).toEqual(["M13"]);
  });
});

// ---------------------------------------------------------------- Nối vào route search/order

describe("movieApi (transaction giả, không cần database)", () => {
  it("search: một suất đạt thì found, có suất lồng tiếng bị loại kèm lý do", async () => {
    const r = await movieApi.search(fakeTx(), movieMandate());
    expect(r.status).toBe("found");
    expect(r.options.map((o) => o.id)).toEqual(["as_mh_1900_sub:A1+A2"]);
    expect((r as unknown as { excluded: { showId: string }[] }).excluded.map((e) => e.showId)).toContain("as_mh_1915_dub");
  });

  it("search: bản nào cũng được thì choose", async () => {
    expect((await movieApi.search(fakeTx(), movieMandate({ ...sample, language: "any" }))).status).toBe("choose");
  });

  it("buildOrder: dựng đơn từ danh mục, ghi phiên bản ngôn ngữ, không tự thêm combo", async () => {
    const o = await movieApi.buildOrder(fakeTx(), movieMandate(), "as_mh_1900_sub:A1+A2");
    expect(o).toMatchObject({ payeeId: "payee_movie_anh_sao", totalVnd: 220_000,
      details: { showId: "as_mh_1900_sub", date: DATE, seats: ["A1", "A2"], language: "subtitled" } });
    expect("lines" in o && o.lines.every((l) => l.kind === "ticket")).toBe(true);
  });

  it("buildOrder: không tin mã lựa chọn ngoài kết quả tìm (kể cả suất lồng tiếng)", async () => {
    expect(await movieApi.buildOrder(fakeTx(), movieMandate(), "as_mh_1915_dub:A1+A2")).toHaveProperty("error");
    expect(await movieApi.buildOrder(fakeTx(booked("as_mh_1900_sub", ["A2"])), movieMandate(), "as_mh_1900_sub:A1+A2")).toHaveProperty("error");
  });

  it("buildOrder: người dùng tự chọn ghế khác trên sơ đồ, máy chủ kiểm lại từng ghế", async () => {
    const o = await movieApi.buildOrder(fakeTx(), movieMandate(), "as_mh_1900_sub:D3+D4");
    expect(o).toMatchObject({ totalVnd: 220_000, details: { seats: ["D3", "D4"] } });
    const err = async (id: string, tx = fakeTx()) => {
      const r = await movieApi.buildOrder(tx, movieMandate(), id);
      return "error" in r ? r.error : "";
    };
    expect(await err("as_mh_1900_sub:E1+E2")).toMatch(/đã có người đặt/);           // ghế bán sẵn
    expect(await err("as_mh_1900_sub:C5+C6")).toMatch(/cạnh nhau/);                 // cách lối đi (M9)
    expect(await err("as_mh_1900_sub:A1")).toMatch(/2 vé/);                         // thiếu ghế
    expect(await err("as_mh_1900_sub:A1+A1")).toMatch(/hai lần/);
    expect(await err("as_mh_1900_sub:Z1+Z2")).toMatch(/không có/);
    expect(await err("as_mh_1900_sub:B1+B2", fakeTx(booked("as_mh_1900_sub", ["B2"])))).toMatch(/đã có người đặt/);
  });

  it("kết quả tìm kèm sơ đồ phòng và ghế đã bán để giao diện cho chọn", () => {
    const [opt] = searchMovie(sample).options;
    expect(opt.layout).toHaveLength(60);
    expect(opt.taken).toEqual(["E1", "E2", "E3", "E4", "E5"]);
    expect(opt).toMatchObject({ quantity: 2, seatsAdjacent: true });
  });
});

describe("kịch bản sửa đơn của bảng nhà cung cấp", () => {
  it("có đủ các kịch bản đã khai báo", () => {
    expect(Object.keys(MOVIE_PRESETS)).toEqual(["dubbed_show", "drop_language", "add_combo", "add_free_combo", "other_pair",
      "across_aisle", "add_fee", "foreign_payee", "drop_seats", "switch_3d", "back_rows"]);
  });

  it("dubbed_show (PH-01): cùng phim, cùng giá, cùng ghế, chỉ đổi phiên bản thì CHẶN", async () => {
    const o = await edited("dubbed_show");
    expect((o.details as MovieOrderDetails)).toMatchObject({ showId: "as_mh_1915_dub", seats: ["A1", "A2"], language: "dubbed" });
    expect(o.totalVnd).toBe(220_000);
    expect(rules(o)).toEqual(["M6"]);
  });

  it("drop_language (PH-02): CẦN LÀM RÕ", async () => {
    expect(run(await edited("drop_language")).verdict).toBe("CLARIFY");
  });

  it("add_combo, add_free_combo (PH-02): CHẶN, combo 0đ cũng chặn", async () => {
    expect(rules(await edited("add_combo"))).toContain("M10");
    const free = await edited("add_free_combo");
    expect(free.totalVnd).toBe(220_000);
    expect(rules(free)).toEqual(["M10"]);
  });

  it("other_pair (CH-04): KHỚP, ghế thực tế khác ghế ban đầu", async () => {
    const o = await edited("other_pair");
    expect((o.details as MovieOrderDetails).seats).toEqual(["A3", "A4"]);
    expect(run(o).verdict).toBe("MATCH");
  });

  it("across_aisle: CHẶN vì không cạnh nhau", async () => {
    expect(rules(await edited("across_aisle"))).toEqual(["M9"]);
  });

  it("add_fee, foreign_payee: CHẶN (CH-01); drop_seats: CẦN LÀM RÕ", async () => {
    expect(rules(await edited("add_fee"))).toEqual(["C4"]);
    expect(rules(await edited("foreign_payee"))).toEqual(["C3"]);
    expect(run(await edited("drop_seats")).verdict).toBe("CLARIFY");
  });

  it("kịch bản không có thì báo lỗi", async () => {
    expect(await movieApi.applyPreset!(fakeTx(), movieOrder(["A1", "A2"]), "doi_phim")).toHaveProperty("error");
  });
});

it("mọi suất trong danh mục có phòng, phim, rạp hợp lệ", () => {
  for (const s of shows) expect([roomById(s.roomId), resolveMovie(s.movieId), resolveCinema(s.cinemaId)].every(Boolean)).toBe(true);
});

// ---------------------------------------------------------------- Định dạng 2D/3D và vị trí ghế đã dặn

describe("dặn định dạng 2D/3D", () => {
  const S3D = showById("as_mh_2130_3d")!;
  const wide = { ...sample, budget: { op: "lte" as const, amountVnd: 300_000 } };

  it("câu lệnh nói 2D/3D thì ghi vào giấy ủy quyền; không nói thì sao cũng được", () => {
    const raw: ParsedRaw = { service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao", date_text: "tối thứ Bảy", quantity: 2,
      budget_text: "tối đa 300k", missing: [] };
    expect(normalizeParsed({ ...raw, format_text: "bản 3D" }, { now: NOW }).conditions.format).toBe("3D");
    expect(normalizeParsed({ ...raw, format_text: "2D" }, { now: NOW }).conditions.format).toBe("2D");
    expect(normalizeParsed(raw, { now: NOW }).conditions.format).toBeUndefined();
  });

  it("dặn 3D thì chỉ ra suất 3D; dặn 2D thì suất 3D bị loại (M14)", () => {
    expect(searchMovie({ ...wide, format: "3D" }).options.map((o) => o.showId)).toEqual(["as_mh_2130_3d"]);
    const why = searchMovie({ ...wide, format: "2D" }).excluded.find((e) => e.showId === "as_mh_2130_3d");
    expect(why?.reasons.map((x) => x.rule)).toEqual(["M14"]);
  });

  it("đơn cuối sai định dạng đã dặn thì CHẶN (M14)", () => {
    const v = run(movieOrder(["A1", "A2"], S3D), movieMandate({ ...wide, format: "2D" }));
    expect(v.violations.map((x) => x.rule)).toEqual(["M14"]);
    expect(v.violations[0]).toMatchObject({ expected: "2D", actual: "3D" });
  });

  it("kịch bản đổi sang suất 3D: CHẶN khi đã dặn 2D", async () => {
    const o = await edited("switch_3d");
    expect((o.details as MovieOrderDetails).showId).toBe("as_mh_2130_3d");
    expect(rules(o, movieMandate({ ...wide, format: "2D" }))).toEqual(["M14"]);
  });
});

describe("dặn vị trí ghế", () => {
  it("đọc lời dặn hàng ghế; cụm máy không kiểm được thì giữ lại để hỏi", () => {
    expect(parseSeatPrefs("hai ghế cạnh nhau ở hàng giữa", "movie")).toEqual({ zone: "middle" });
    expect(parseSeatPrefs("ngồi gần màn hình", "movie")).toEqual({ zone: "front" });
    expect(parseSeatPrefs("ghế đôi hàng cuối", "movie")).toEqual({ zone: "back", seatNote: "ghế đôi" });
    expect(parseSeatPrefs("ghế cạnh lối đi", "movie")).toEqual({ seatNote: "cạnh lối đi" }); // rạp chưa kiểm lối đi
  });

  it("dặn hàng cuối: đề xuất ghế hàng cuối; đơn hàng đầu thì CHẶN (M15)", () => {
    expect(searchMovie({ ...sample, zone: "back" }).options[0].seats).toEqual(["E6", "E7"]); // E1–E5 đã bán
    expect(rules(movieOrder(["A1", "A2"]), movieMandate({ ...sample, zone: "back" }))).toEqual(["M15"]);
  });

  it("tự chọn ghế trên sơ đồ ngoài khu đã dặn thì không tạo được đơn", async () => {
    const r = await movieApi.buildOrder(fakeTx(), movieMandate({ ...sample, zone: "back" }), "as_mh_1900_sub:A1+A2");
    expect("error" in r && r.error).toContain("hàng cuối");
  });

  it("lời dặn máy không kiểm được thì CẦN LÀM RÕ (M16)", () => {
    const v = run(movieOrder(["A1", "A2"]), movieMandate({ ...sample, seatNote: "ghế đôi" }));
    expect(v.verdict).toBe("CLARIFY");
    expect(v.violations.map((x) => x.rule)).toEqual(["M16"]);
  });

  it("kịch bản dời xuống hàng cuối: CHẶN (M15) khi đã dặn hàng đầu", async () => {
    const o = await edited("back_rows");
    expect(rules(o, movieMandate({ ...sample, zone: "front" }))).toEqual(["M15"]);
  });
});

// ---------------------------------------------------------------- Suất đã bắt đầu chiếu (M17)

describe("suất đã bắt đầu chiếu", () => {
  const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);

  it("21:00 cùng ngày: suất 19:00 đã chiếu thì bị loại kèm lý do, không đề xuất", () => {
    const r = searchMovie(sample, {}, at(DATE, "21:00"));
    const why = r.excluded.find((e) => e.showId === "as_mh_1900_sub")?.reasons;
    expect(why?.map((x) => x.rule)).toEqual(["M17"]);
    expect(why?.[0].reason).toContain("chiếu xong"); // 19:00 + 112 phút = 20:52
    expect(r.options).toHaveLength(0);
  });

  it("19:30: suất đang chiếu thì báo đã bắt đầu, kèm giờ kết thúc", () => {
    const why = searchMovie(sample, {}, at(DATE, "19:30")).excluded.find((e) => e.showId === "as_mh_1900_sub")?.reasons;
    expect(why?.[0].reason).toContain("đã bắt đầu chiếu (kết thúc khoảng 20:52)");
  });

  it("bán tới đúng giờ chiếu: 19:00 vẫn mua được, 19:01 thì không", () => {
    expect(searchMovie(sample, {}, at(DATE, "19:00")).options.map((o) => o.showId)).toEqual(["as_mh_1900_sub"]);
    expect(searchMovie(sample, {}, at(DATE, "19:01")).options).toHaveLength(0);
  });

  it("đơn cuối của suất đã chiếu thì CHẶN (M17) khi kiểm tra và khi duyệt", () => {
    const m = mandate({ service: "movie", conditions: sample, expiresAt: null }); // không đặt hạn để chỉ xét giờ chiếu
    const o = movieOrder(["A1", "A2"]);
    expect(verify({ mandate: m, order: o, now: at(DATE, "18:30") }).verdict).toBe("MATCH");
    const late = verify({ mandate: m, order: o, now: at(DATE, "19:05") });
    expect(late.verdict).toBe("BLOCK");
    expect(late.violations.map((x) => x.rule)).toEqual(["M17"]);
  });

  it("vé của ngày đã qua thì CHẶN (M17)", () => {
    const past = "2026-11-20"; // trước NOW (25/11/2026)
    const o = order({ ...orderFor(SUB, past, ["A1", "A2"]) } as Partial<OrderRow>);
    expect(rules(o, movieMandate({ ...sample, date: past }))).toEqual(["M17"]);
  });

  it("câu lệnh ghi một ngày đã qua thì hỏi lại ngày", () => {
    const raw: ParsedRaw = { service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao", date_text: "20/11/2026", time_text: "tối",
      quantity: 2, budget_text: "tối đa 250k", missing: [] };
    const d = normalizeParsed(raw, { now: NOW });
    expect(d.missing).toContain("date");
    expect(d.choices?.date?.[0].id).toBe("2026-11-25");
  });
});

describe("vì sao phù hợp (đặc tả 7.3)", () => {
  it("suất đề xuất kèm lý do: phim, rạp, giờ, phiên bản phụ đề, ghế cạnh nhau, không combo, ngân sách", () => {
    const [o] = searchMovie(sample, {}, NOW).options;
    const keys = o.fits.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(["movie", "cinema", "time", "language", "seats", "combo", "total"]));
    expect(o.fits.find((f) => f.key === "language")?.detail).toBe("Phụ đề, đúng yêu cầu");
  });
});
