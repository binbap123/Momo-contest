// Tìm suất và đề xuất ghế theo giấy ủy quyền đã xác nhận. Hàm thuần: ghế đã đặt trong phiên truyền vào từ api.ts.
// Dùng chung các phép so điều kiện với rules.ts để "tìm" và "kiểm tra đơn cuối" không lệch nhau.
import type { z } from "zod";
import { applyConsent, type ConsentRequest } from "@/core/seat-consent";
import type { SeatConsent } from "@/db/schema";
import type { MovieCond } from "@/core/mandate";
import { formatVnd } from "@/core/normalize";
import { budgetFit, dateVN, escalateFits, timeFit, unitFit, type Fit } from "@/core/fits";
import { ticketPriceIssues } from "@/core/price";
import {
  type Room, type Seat, type Show, LANGUAGE_LABEL, cinemaById, isAdjacentGroup, movieById, resolveCinema, resolveMovie,
  roomById, seatLabel, seatOf, showLabel, shows, genresOf,
  ZONE_LABEL, FORMAT_LABEL, zoneOf, salesClosed, salesClosedReason,
} from "./data";
import { deaccent } from "@/core/text";
import { autoPicked } from "@/core/mandate";

export type MovieConditions = z.infer<typeof MovieCond>;

/** Một điều kiện không đạt, cùng dạng với Violation (thiếu level). */
export type Mismatch = { rule: string; field: string; expected: string; actual: string; reason: string };

// ---------------------------------------------------------------- Điều kiện "phải hỏi" (escalateIf)

/** "after:21:00" -> "21:00"; điều kiện khác trả null (không tự đánh giá được). */
export function escalateAfter(item: string): string | null {
  const m = item.match(/^after:(\d{2}:\d{2})$/);
  return m ? m[1] : null;
}

/** Mốc "phải hỏi" mà suất này chạm: giờ chiếu sau mốc đã dặn. */
export function escalateHits(c: MovieConditions, show: Show): string[] {
  return c.escalateIf.map(escalateAfter).filter((t): t is string => t !== null && show.startAt > t);
}

/** Điều kiện "phải hỏi" mà máy không hiểu: không tự kiểm được, phải hỏi lại người dùng. */
export function unknownEscalates(c: MovieConditions): string[] {
  return c.escalateIf.filter((e) => escalateAfter(e) === null);
}

// ---------------------------------------------------------------- Phạm vi phim, rạp

/** Mã rạp được phép tìm; null = mọi rạp trong danh mục. Chấp nhận cả tên rạp (thẻ ủy quyền cho gõ tay). */
export function allowedCinemaIds(c: MovieConditions): string[] | null {
  if (!c.cinemaIds) return null;
  return c.cinemaIds.map((x) => resolveCinema(x)?.id ?? x);
}

/** Mã phim trên giấy ủy quyền; chấp nhận cả tên phim. null = hệ thống tự chọn phim (theo quyền tự chọn đã xác nhận). */
export function mandateMovieId(c: MovieConditions): string | null {
  if (c.movieId === null) return null;
  return resolveMovie(c.movieId)?.id ?? c.movieId;
}

/** Phạm vi thể loại khi tự chọn phim: phim phải thuộc một thể loại cho phép và không thuộc thể loại bị loại trừ. */
export function genreMismatch(c: Pick<MovieConditions, "genres" | "excludeGenres">, show: Show): Mismatch | null {
  const movie = movieById(show.movieId);
  const g = genresOf(movie);
  const name = movie?.name ?? show.movieId;
  const shown = (movie?.genres ?? []).join(", ") || "chưa ghi thể loại";
  const want = (c.genres ?? []).map((x) => deaccent(x).trim());
  if (want.length && !want.some((x) => g.includes(x))) {
    return { rule: "M18", field: "movie.genre", expected: `thể loại ${c.genres!.join(", ")}`, actual: `${name} (${shown})`,
      reason: `Phim ${name} (${shown}) không thuộc thể loại bạn cho phép: ${c.genres!.join(", ")}.` };
  }
  const hit = (c.excludeGenres ?? []).find((x) => g.includes(deaccent(x).trim()));
  if (hit) {
    return { rule: "M18", field: "movie.genre", expected: `không phải phim ${c.excludeGenres!.join(", ")}`, actual: `${name} (${shown})`,
      reason: `Phim ${name} là phim ${hit}, bạn đã loại trừ thể loại này.` };
  }
  return null;
}

// ---------------------------------------------------------------- So điều kiện của suất

/** Phim, rạp, giờ chiếu, ngôn ngữ. Ngày không so ở đây vì suất chiếu lặp hằng ngày. */
export function showMismatches(c: MovieConditions, show: Show): Mismatch[] {
  const out: Mismatch[] = [];
  const movieId = mandateMovieId(c);
  if (movieId !== null && show.movieId !== movieId) {
    out.push({ rule: "M2", field: "movie", expected: movieById(movieId)?.name ?? movieId, actual: movieById(show.movieId)?.name ?? show.movieId,
      reason: "Phim trên đơn không phải phim trên giấy ủy quyền." });
  }
  const g = genreMismatch(c, show);
  if (g) out.push(g);
  const allowed = allowedCinemaIds(c);
  if (allowed && !allowed.includes(show.cinemaId)) {
    out.push({ rule: "M3", field: "cinema", expected: allowed.map((id) => cinemaById(id)?.name ?? id).join(", "),
      actual: cinemaById(show.cinemaId)?.name ?? show.cinemaId, reason: "Rạp trên đơn nằm ngoài phạm vi rạp đã cho phép." });
  }
  if (show.startAt < c.timeFrom || show.startAt > c.timeTo) {
    out.push({ rule: "M5", field: "startAt", expected: `${c.timeFrom}–${c.timeTo}`, actual: show.startAt,
      reason: `Suất ${show.startAt} nằm ngoài khung ${c.timeFrom}–${c.timeTo} đã xác nhận.` });
  }
  if (c.language !== "any" && show.language !== c.language) {
    // PH-01: nêu tên phiên bản mong đợi và thực tế
    out.push({ rule: "M6", field: "language", expected: LANGUAGE_LABEL[c.language], actual: LANGUAGE_LABEL[show.language],
      reason: `Suất ${show.startAt} là bản ${LANGUAGE_LABEL[show.language].toLowerCase()}, giấy ủy quyền yêu cầu bản `
        + `${LANGUAGE_LABEL[c.language].toLowerCase()}.` });
  }
  const format = c.format ?? "any";
  if (format !== "any" && show.format !== format) {
    out.push({ rule: "M14", field: "format", expected: FORMAT_LABEL[format], actual: FORMAT_LABEL[show.format],
      reason: `Suất ${show.startAt} là bản ${show.format}, giấy ủy quyền yêu cầu bản ${format}.` });
  }
  return out;
}

/** Ghế cạnh nhau (cùng hàng, không qua lối đi). */
/** M17: suất đã bắt đầu chiếu hoặc đã ngừng bán. */
export function startedMismatch(show: Show, date: string, now: Date): Mismatch {
  return { rule: "M17", field: "startAt", expected: "suất chưa bắt đầu chiếu", actual: `${show.startAt} ngày ${dateVN(date)}`,
    reason: salesClosedReason(show, date, now) };
}

export function seatMismatches(c: Pick<MovieConditions, "seatsAdjacent" | "zone">, room: Room, seats: Seat[]): Mismatch[] {
  const out: Mismatch[] = [];
  if (c.seatsAdjacent && seats.length >= 2 && !isAdjacentGroup(room, seats.map((s) => s.code))) {
    out.push({ rule: "M9", field: "seats.adjacent", expected: "các ghế cạnh nhau (cùng hàng, không cách lối đi)",
      actual: seats.map(seatLabel).join(", "), reason: `Ghế ${seats.map((s) => s.code).join(", ")} không nằm cạnh nhau trong phòng chiếu.` });
  }
  // M15: khu vực trong phòng chiếu (hàng đầu / giữa / cuối) áp cho mọi ghế
  const zone = c.zone ?? "any";
  const wrong = zone === "any" ? [] : seats.filter((s) => zoneOf(s) !== zone);
  if (wrong.length) {
    out.push({ rule: "M15", field: "seats.zone", expected: `mọi ghế ở ${ZONE_LABEL[zone]}`,
      actual: seats.map((s) => `${s.code} (${ZONE_LABEL[zoneOf(s)]})`).join(", "),
      reason: `Ghế ${wrong.map((s) => s.code).join(", ")} ở ${ZONE_LABEL[zoneOf(wrong[0])]}, giấy ủy quyền yêu cầu ${ZONE_LABEL[zone]}.` });
  }
  return out;
}

// ---------------------------------------------------------------- Chọn ghế

/** Các nhóm `quantity` ghế còn trống, ưu tiên cạnh nhau nếu được yêu cầu; theo hàng rồi số ghế. */
export function seatGroups(c: Pick<MovieConditions, "quantity" | "seatsAdjacent" | "zone">, show: Show, taken: Set<string>): Seat[][] {
  const room = roomById(show.roomId)!;
  const zone = c.zone ?? "any";
  const free = room.seats.filter((s) => !taken.has(s.code) && (zone === "any" || zoneOf(s) === zone));
  const order = (a: Seat, b: Seat) => a.row.localeCompare(b.row) || a.number - b.number;
  if (!c.seatsAdjacent || c.quantity < 2) return free.length >= c.quantity ? [free.slice().sort(order).slice(0, c.quantity)] : [];
  const lanes = new Map<string, Seat[]>();
  for (const s of free) lanes.set(`${s.row}|${s.block}`, [...(lanes.get(`${s.row}|${s.block}`) ?? []), s]);
  const groups: Seat[][] = [];
  for (const lane of lanes.values()) {
    const sorted = lane.sort(order);
    for (let i = 0; i + c.quantity <= sorted.length; i++) {
      const g = sorted.slice(i, i + c.quantity);
      if (isAdjacentGroup(room, g.map((s) => s.code))) groups.push(g);
    }
  }
  return groups.sort((a, b) => order(a[0], b[0]));
}

// ---------------------------------------------------------------- Tìm

export type ShowOption = {
  id: string;            // "<showId>:<ghế>+<ghế>", dùng lại khi gọi buildOrder
  showId: string;
  label: string;
  movieName: string;
  cinemaName: string;
  roomName: string;
  startAt: string;
  language: string;      // "subtitled" | "dubbed"
  languageLabel: string; // "Phụ đề" | "Lồng tiếng"
  format: string;
  seats: string[];
  seatLabels: string[];
  priceVnd: number;      // giá một ghế
  totalVnd: number;
  escalate: string[];    // mốc "phải hỏi" mà suất chạm (rỗng = không cần hỏi)
  /** Vì sao phù hợp: từng điều kiện đã dặn mà suất đạt (đặc tả 7.3). */
  fits: Fit[];
  // Sơ đồ phòng để người dùng tự chọn ghế (AI chỉ gợi ý `seats`).
  quantity: number;
  seatsAdjacent: boolean;
  zone: "front" | "middle" | "back" | "any"; // khu vực hàng ghế đã dặn (giao diện hỏi lại khi người dùng tự chọn khác)
  budget: MovieConditions["budget"];
  unitPrice: MovieConditions["unitPrice"];
  layout: { code: string; row: string; number: number; block: number }[];
  taken: string[];       // ghế đã bán hoặc đã đặt trong phiên
};

export type MovieSearch = {
  options: ShowOption[];   // đạt đủ điều kiện, không cần hỏi; đã xếp theo ưu tiên (phần tử đầu là đề xuất)
  escalated: ShowOption[]; // đạt điều kiện nhưng chạm mốc "phải hỏi"
  excluded: { showId: string; label: string; reasons: Mismatch[] }[];
};

export const optionIdOf = (showId: string, seats: string[]) => `${showId}:${seats.join("+")}`;

/** "<showId>:A1+A2" -> { showId, seats }; mã sai dạng thì null. */
export function parseOptionId(id: string): { showId: string; seats: string[] } | null {
  const m = id.match(/^([a-z0-9_]+):([A-Za-z0-9+]*)$/);
  if (!m) return null;
  return { showId: m[1], seats: m[2] ? m[2].split("+").map((x) => x.toUpperCase()) : [] };
}

/**
 * Kiểm tra ghế người dùng tự chọn trên sơ đồ: đủ số vé, ghế có trong phòng, còn trống, không trùng,
 * cạnh nhau nếu đã dặn (M9) và tổng không vượt ngân sách (C2). Trả lỗi tiếng Việt hoặc danh sách ghế.
 */
export function checkSeatChoice(c: MovieConditions, show: Show, taken: Set<string>, codes: string[],
  consent?: { req?: ConsentRequest; scope: string; mandateVersion: number }): { error: string } | { seats: Seat[]; consent?: SeatConsent | null } {
  const room = roomById(show.roomId)!;
  if (codes.length !== c.quantity) return { error: `Giấy ủy quyền là ${c.quantity} vé, bạn đang chọn ${codes.length} ghế.` };
  if (new Set(codes).size !== codes.length) return { error: "Một ghế bị chọn hai lần." };
  const seats: Seat[] = [];
  for (const code of codes) {
    const s = seatOf(room, code);
    if (!s) return { error: `Ghế ${code} không có trong ${room.name}.` };
    if (taken.has(s.code)) return { error: `Ghế ${s.code} đã có người đặt. Hãy chọn ghế khác.` };
    seats.push(s);
  }
  // Người dùng đã bấm "Có, đổi ghế" cho đúng các ghế này: miễn đúng các quy tắc vị trí đã đồng ý (core/seat-consent.ts).
  const waive = applyConsent("movie", seatMismatches(c, room, seats), codes, consent?.req, consent?.scope ?? "", consent?.mandateVersion ?? 0);
  const bad = waive.rest;
  if (bad.length) return { error: `${bad[0].reason}${bad[0].rule === "M9" ? " Bạn đã dặn ghế phải cạnh nhau." : ""}` };
  const price = moviePriceIssues(c, show, seats); // giá không miễn được
  if (price.length) return { error: price[0].reason };
  return { seats, consent: waive.consent };
}

/** Điều kiện giá (mỗi vé, tổng) mà nhóm ghế không đạt; rỗng = đạt. Một suất một giá vé; cùng phép so với C2/C6 ở đơn cuối. */
export function moviePriceIssues(c: MovieConditions, show: Show, seats: Seat[]): Mismatch[] {
  return ticketPriceIssues(c, seats.map((s) => ({ code: s.code, amountVnd: show.priceVnd })));
}

/**
 * Lọc danh mục suất chiếu theo giấy ủy quyền.
 * `booked`: ghế đã đặt trong phiên theo từng suất (đọc từ seat_bookings ở api.ts).
 */
export function searchMovie(c: MovieConditions, booked: Record<string, string[]> = {}, now: Date = new Date()): MovieSearch {
  const res: MovieSearch = { options: [], escalated: [], excluded: [] };
  for (const show of shows) {
    const reasons = showMismatches(c, show);
    // Khác phim hoặc ngoài phạm vi rạp thì không liên quan, không liệt kê là "bị loại".
    if (reasons.some((r) => r.rule === "M2" || r.rule === "M3")) continue;
    // M17: suất đã bắt đầu chiếu (suất lặp hằng ngày nên ngày hôm nay / đã qua phải so với giờ hiện tại)
    if (salesClosed(c.date, show.startAt, now)) reasons.push(startedMismatch(show, c.date, now));
    const label = showLabel(show);

    const taken = new Set([...show.sold, ...(booked[show.id] ?? [])]);
    const [best] = seatGroups(c, show, taken);
    if (!best) {
      reasons.push({ rule: "M8", field: "seats", expected: `${c.quantity} ghế${c.seatsAdjacent ? " cạnh nhau" : ""} còn trống`,
        actual: "không còn", reason: `Suất ${show.startAt} không còn đủ ghế trống theo yêu cầu.` });
    }
    const total = best ? best.length * show.priceVnd : 0;
    if (best) reasons.push(...moviePriceIssues(c, show, best).map((m) => ({ ...m, reason: `Suất ${show.startAt}: ${m.reason}` })));
    if (reasons.length || !best) { res.excluded.push({ showId: show.id, label, reasons }); continue; }

    const seats = best.map((s) => s.code);
    const zone = c.zone ?? "any";
    const scope = [c.genres?.length ? `thể loại ${c.genres.join(", ")}` : "", c.excludeGenres?.length ? `không phải phim ${c.excludeGenres.join(", ")}` : ""]
      .filter(Boolean).join(", ");
    const fits: Fit[] = [
      { key: "movie", label: "Phim", detail: `${movieById(show.movieId)!.name}, ngày ${dateVN(c.date)}`
        + (c.movieId === null ? ` (hệ thống tự chọn${scope ? `, đúng phạm vi ${scope}` : ""})` : "") },
      { key: "cinema", label: "Rạp", detail: `${cinemaById(show.cinemaId)!.name}${c.cinemaIds === null ? " (bạn cho phép mọi rạp)" : ", đúng rạp đã chọn"}` },
      timeFit("Giờ chiếu", show.startAt, c.timeFrom, c.timeTo),
      ...(c.language !== "any" ? [{ key: "language", label: "Phiên bản", detail: `${LANGUAGE_LABEL[show.language]}, đúng yêu cầu` }] : []),
      ...(c.format ? [{ key: "format", label: "Định dạng", detail: `${show.format}, đúng yêu cầu` }] : []),
      { key: "seats", label: "Ghế", detail: `${seats.join(", ")}${c.seatsAdjacent && seats.length > 1 ? ": cạnh nhau" : ""}${zone !== "any" ? `, ${ZONE_LABEL[zone]}` : ""}, còn trống` },
      ...(c.noCombo ? [{ key: "combo", label: "Combo", detail: "Đơn không kèm combo, đúng lời dặn" }] : []),
      ...(c.unitPrice ? [unitFit([show.priceVnd], c.unitPrice)] : []),
      ...(c.budget ? [budgetFit(total, c.budget)] : []),
      ...escalateFits(c.escalateIf, show.startAt),
    ];
    const opt: ShowOption = {
      id: optionIdOf(show.id, seats), showId: show.id, label: `${label} · ghế ${seats.join(", ")} · ${formatVnd(total)}`,
      movieName: movieById(show.movieId)!.name, cinemaName: cinemaById(show.cinemaId)!.name,
      roomName: roomById(show.roomId)!.name, startAt: show.startAt, language: show.language,
      languageLabel: LANGUAGE_LABEL[show.language], format: show.format, seats, seatLabels: best.map(seatLabel),
      priceVnd: show.priceVnd, totalVnd: total, escalate: escalateHits(c, show), fits,
      quantity: c.quantity, seatsAdjacent: c.seatsAdjacent, zone: c.zone ?? "any", budget: c.budget, unitPrice: c.unitPrice,
      layout: roomById(show.roomId)!.seats.map(({ code, row, number, block }) => ({ code, row, number, block })),
      taken: [...taken].sort(),
    };
    (opt.escalate.length ? res.escalated : res.options).push(opt);
  }
  res.options.sort(rankShows(c.prefer));
  res.escalated.sort(rankShows(c.prefer));
  return res;
}

/** Xếp hạng suất đạt điều kiện: theo ưu tiên người dùng dặn (rẻ nhất / muộn nhất), mặc định sớm nhất; hòa thì theo mã suất (ổn định). */
export function rankShows(prefer: MovieConditions["prefer"]) {
  return (a: ShowOption, b: ShowOption) => (prefer === "cheapest" ? a.totalVnd - b.totalVnd : 0)
    || (prefer === "latest" ? b.startAt.localeCompare(a.startAt) : a.startAt.localeCompare(b.startAt))
    || a.totalVnd - b.totalVnd || a.showId.localeCompare(b.showId);
}

/** Có giao ví chọn thay (phim, rạp) hay dặn ưu tiên: khi đó phương án đầu là đề xuất, người dùng vẫn xem và đổi được. */
export function recommends(c: MovieConditions): boolean {
  return autoPicked(c, "movie") || autoPicked(c, "cinema") || !!c.prefer;
}
