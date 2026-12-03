// Dữ liệu hư cấu cho vé xem phim: phim, rạp, phòng chiếu có lối đi, suất chiếu hằng ngày, combo.
// Suất chiếu lặp mỗi ngày nên "ngày vé mẫu dịch chuyển theo ngày mở phiên" (đặc tả mục 8).
// Tên phim, rạp, giá và sơ đồ phòng đều tự đặt, không trùng dữ liệu thật.
import type { VerifiedPayee } from "@/core/verify";
import { deaccent, foldName, mentions } from "@/core/text";
import { scopedList } from "@/core/dataset-context";

// So tên không phân biệt dấu: "mua he", "anh sao" vẫn ra đúng phim, rạp.
const fold = (s: string) => foldName(s);

// ---------------------------------------------------------------- Phim

/** genres: thể loại viết thường ("tình cảm", "hoạt hình", "kinh dị"); dùng khi người dùng giao ví tự chọn phim trong một phạm vi. */
export type Movie = { id: string; name: string; aliases: string[]; durationMin: number; genres?: string[] };

/** Bí danh viết thường, bỏ dấu cách và dấu câu (xem fold). Bộ mặc định. */
export const DEFAULT_MOVIES: Movie[] = [
  { id: "mua_he", name: "Mưa Hè", aliases: ["muahe", "phimmưahè"], durationMin: 112, genres: ["tình cảm"] },
  { id: "duong_ve_bien", name: "Đường Về Biển", aliases: ["duongvebien", "đườngvề"], durationMin: 98, genres: ["hoạt hình", "gia đình"] },
  { id: "gio_bac", name: "Gió Bấc", aliases: ["giobac", "phimgióbấc"], durationMin: 125, genres: ["kinh dị"] },
];

/** Phim của bộ dữ liệu hiện hành. */
export const movies: Movie[] = scopedList((d) => d.movie.movies, DEFAULT_MOVIES, "movie.movies", (x) => x.id);

/** "Mưa Hè", "mua he", "mua_he" -> phim; không nhận ra thì undefined. */
export function resolveMovie(text: string | null | undefined): Movie | undefined {
  if (!text) return undefined;
  const f = fold(text);
  return movies.find((m) => fold(m.id) === f || fold(m.name) === f || m.aliases.some((a) => fold(a) === f));
}

// ---------------------------------------------------------------- Rạp

export type Cinema = { id: string; name: string; aliases: string[]; payeeId: string };

export const cinemas: Cinema[] = [
  { id: "anh_sao", name: "Rạp Ánh Sao (hư cấu)", aliases: ["ánhsao", "anhsao", "rạpánhsao"], payeeId: "payee_movie_anh_sao" },
  { id: "trang_ngan", name: "Rạp Trăng Ngàn (hư cấu)", aliases: ["trăngngàn", "trangngan", "rạptrăngngàn"], payeeId: "payee_movie_trang_ngan" },
];

/** "Ánh Sao", "rạp Ánh Sao", "anh_sao" -> rạp; không nhận ra thì undefined. */
export function resolveCinema(text: string | null | undefined): Cinema | undefined {
  if (!text) return undefined;
  const f = fold(text.replace(/\(hư cấu\)/g, ""));
  return cinemas.find((c) => fold(c.id) === f || fold(c.name.replace(/\(hư cấu\)/g, "")) === f || c.aliases.some((a) => fold(a) === f));
}

/** Rạp nói "mọi rạp", "rạp nào cũng được": tìm ở tất cả rạp trong danh mục (cinemaIds = null). */
export function meansAnyCinema(text: string | null | undefined): boolean {
  return !!text && /moi rap|tat ca (cac )?rap|rap nao cung|bat ky rap|rap nao gan/.test(deaccent(text));
}

/** Thể loại của phim (viết thường, bỏ dấu để so). */
export const genresOf = (m: Movie | undefined) => (m?.genres ?? []).map((g) => deaccent(g).trim()).filter(Boolean);

/** Mọi thể loại có trong bộ dữ liệu hiện hành (giữ dấu để hiển thị). */
export function knownGenres(): string[] {
  return [...new Map(movies.flatMap((m) => m.genres ?? []).map((g) => [deaccent(g).trim(), g.trim().toLowerCase()])).values()];
}

/** Phim được nhắc trong câu gốc (khi LLM bỏ sót hoặc tự thêm dấu sai, vd "mua he" -> "mùa hè"). */
export function findMovieInText(text: string | null | undefined): Movie | undefined {
  const hits = movies.filter((m) => mentions(text, [m.name, ...m.aliases]));
  return hits.length === 1 ? hits[0] : undefined;
}

/** Rạp được nhắc trong câu gốc (khi LLM bỏ sót cinema_text). Nhắc nhiều rạp thì không đoán. */
export function findCinemaInText(text: string | null | undefined): Cinema | undefined {
  const hits = cinemas.filter((c) => mentions(text, [c.name.replace(/\(hư cấu\)/g, "").replace(/^Rạp\s+/i, ""), ...c.aliases]));
  return hits.length === 1 ? hits[0] : undefined;
}

/** Danh bạ người nhận đã xác minh (hư cấu), suy ra từ danh sách rạp. */
export const verifiedPayees: VerifiedPayee[] = cinemas.map((c) => ({ id: c.payeeId, name: c.name, services: ["movie"] }));

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). Giá vé đã gồm mọi khoản. */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];

// ---------------------------------------------------------------- Combo

export type Combo = { id: string; cinemaId: string; name: string; priceVnd: number };

/** Combo bán kèm. Có một combo 0đ để thử "không combo thì chặn cả combo 0đ" (đặc tả 4.2). */
export const DEFAULT_COMBOS: Combo[] = [
  { id: "as_bap_nuoc", cinemaId: "anh_sao", name: "Combo bắp nước (1 bắp, 2 nước)", priceVnd: 75_000 },
  { id: "as_tang_kem", cinemaId: "anh_sao", name: "Combo tặng kèm (nước nhỏ)", priceVnd: 0 },
  { id: "tn_bap_nuoc", cinemaId: "trang_ngan", name: "Combo bắp nước (1 bắp, 1 nước)", priceVnd: 65_000 },
  { id: "tn_bap_lon", cinemaId: "trang_ngan", name: "Combo bắp lớn (1 bắp lớn, 2 nước)", priceVnd: 95_000 },
];

/** Combo của bộ dữ liệu hiện hành. */
export const combos: Combo[] = scopedList((d) => d.movie.combos, DEFAULT_COMBOS, "movie.combos", (x) => x.id);

export const comboById = (id: string) => combos.find((c) => c.id === id);

// ---------------------------------------------------------------- Phòng chiếu

/** block: khối ghế giữa hai lối đi trong cùng hàng (1, 2, 3...). */
export type Seat = { code: string; row: string; number: number; block: number };

export type Room = { id: string; name: string; seats: Seat[] };

/**
 * Dựng phòng: mỗi hàng chia thành các khối theo `blocks` (số ghế mỗi khối), lối đi nằm giữa hai khối.
 * Ghế đánh số liên tục cả hàng, nên hai số liên tiếp có thể ở hai bên lối đi (đặc tả 4.2: "Hai ghế cùng hàng
 * có thể cách nhau bởi lối đi").
 */
function buildRoom(id: string, name: string, rows: string, blocks: number[]): Room {
  const seats: Seat[] = [];
  for (const row of rows) {
    let n = 1;
    blocks.forEach((size, i) => {
      for (let k = 0; k < size; k++) seats.push({ code: `${row}${n}`, row, number: n++, block: i + 1 });
    });
  }
  return { id, name, seats };
}

/**
 * - "P1": 6 hàng A–F, mỗi hàng 5 | 5. C5–C6 là hai số liên tiếp nhưng cách lối đi.
 * - "P2": 6 hàng A–F, mỗi hàng 3 | 4 | 3. C3–C4 và C7–C8 cách lối đi.
 */
export const rooms: Room[] = [
  buildRoom("P1", "Phòng 1 (60 ghế, lối đi giữa)", "ABCDEF", [5, 5]),
  buildRoom("P2", "Phòng 2 (60 ghế, hai lối đi)", "ABCDEF", [3, 4, 3]),
];

export const roomById = (id: string) => rooms.find((r) => r.id === id);

export function seatOf(room: Room, code: string): Seat | undefined {
  return room.seats.find((s) => s.code === code.toUpperCase());
}

/** Danh mục cặp ghế kề nhau: cùng hàng, cùng khối (không qua lối đi), số liên tiếp. Tính sẵn một lần. */
function computePairs(room: Room): [string, string][] {
  const pairs: [string, string][] = [];
  for (const a of room.seats) {
    const b = room.seats.find((s) => s.row === a.row && s.block === a.block && s.number === a.number + 1);
    if (b) pairs.push([a.code, b.code]);
  }
  return pairs;
}

export const adjacentPairs: Record<string, [string, string][]> = Object.fromEntries(rooms.map((r) => [r.id, computePairs(r)]));

export function arePairAdjacent(roomId: string, a: string, b: string): boolean {
  return (adjacentPairs[roomId] ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/** Nhóm ghế liền nhau: mỗi ghế kề ghế tiếp theo trong danh mục cặp kề nhau (cùng hàng, không qua lối đi). */
export function isAdjacentGroup(room: Room, codes: string[]): boolean {
  if (codes.length < 2) return true;
  const seats = codes.map((c) => seatOf(room, c));
  if (seats.some((s) => !s)) return false;
  const sorted = (seats as Seat[]).slice().sort((x, y) => x.row.localeCompare(y.row) || x.number - y.number);
  return sorted.every((s, i) => i === 0 || arePairAdjacent(room.id, sorted[i - 1].code, s.code));
}

export type Zone = "front" | "middle" | "back";
export const ZONE_LABEL: Record<Zone | "any", string> = {
  front: "hàng đầu (gần màn hình)", middle: "hàng giữa", back: "hàng cuối", any: "chỗ nào cũng được",
};

/** Hàng A–B gần màn hình, C–D giữa, E–F cuối phòng. */
export function zoneOf(seat: Seat): Zone {
  return seat.row <= "B" ? "front" : seat.row <= "D" ? "middle" : "back";
}

export const FORMAT_LABEL: Record<"2D" | "3D" | "any", string> = { "2D": "2D", "3D": "3D", any: "định dạng nào cũng được" };

export function seatLabel(seat: Seat): string {
  return `${seat.code} (hàng ${seat.row}, khối ${seat.block})`;
}

// ---------------------------------------------------------------- Suất chiếu

export type Language = "subtitled" | "dubbed";

export const LANGUAGE_LABEL: Record<Language | "any", string> = { subtitled: "Phụ đề", dubbed: "Lồng tiếng", any: "Bản nào cũng được" };

export type Show = {
  id: string;
  movieId: string;
  cinemaId: string;
  roomId: string;
  startAt: string;     // "HH:MM" giờ Việt Nam, chiếu hằng ngày
  language: Language;
  format: "2D" | "3D";
  priceVnd: number;    // giá một ghế
  sold: string[];      // ghế đã bán sẵn trong dữ liệu mẫu (ngoài ghế đặt trong phiên)
};

/**
 * Với lệnh mẫu (Mưa Hè, rạp Ánh Sao, tối thứ Bảy, phụ đề, 2 ghế cạnh nhau, không combo, ≤ 250.000đ):
 * - as_mh_1900_sub: đạt, 2 × 110.000đ = 220.000đ (OK-02).
 * - as_mh_1915_dub: cùng phim, cùng rạp, cùng giá nhưng lồng tiếng (PH-01: bị loại khi tìm, bị chặn ở đơn cuối).
 * - as_mh_2130_3d: đúng ngôn ngữ nhưng 3D, 2 × 140.000đ vượt ngân sách.
 * - as_mh_1400_sub: ngoài khung giờ tối.
 * - tn_mh_2000_sub: rạp Trăng Ngàn, ngoài phạm vi rạp đã chọn.
 * - as_dvb_1930_sub: phim khác.
 */
export const DEFAULT_SHOWS: Show[] = [
  { id: "as_mh_1400_sub", movieId: "mua_he", cinemaId: "anh_sao", roomId: "P1", startAt: "14:00", language: "subtitled", format: "2D", priceVnd: 90_000, sold: [] },
  { id: "as_mh_1900_sub", movieId: "mua_he", cinemaId: "anh_sao", roomId: "P1", startAt: "19:00", language: "subtitled", format: "2D", priceVnd: 110_000, sold: ["E1", "E2", "E3", "E4", "E5"] },
  { id: "as_mh_1915_dub", movieId: "mua_he", cinemaId: "anh_sao", roomId: "P2", startAt: "19:15", language: "dubbed", format: "2D", priceVnd: 110_000, sold: [] },
  { id: "as_mh_2130_3d", movieId: "mua_he", cinemaId: "anh_sao", roomId: "P1", startAt: "21:30", language: "subtitled", format: "3D", priceVnd: 140_000, sold: [] },
  { id: "tn_mh_2000_sub", movieId: "mua_he", cinemaId: "trang_ngan", roomId: "P2", startAt: "20:00", language: "subtitled", format: "2D", priceVnd: 100_000, sold: [] },
  { id: "as_dvb_1930_sub", movieId: "duong_ve_bien", cinemaId: "anh_sao", roomId: "P2", startAt: "19:30", language: "subtitled", format: "2D", priceVnd: 100_000, sold: [] },
  // Phim thêm "Gió Bấc" (không đổi các ca Mưa Hè): phụ đề / lồng tiếng cùng giờ khác rạp, 3D đông khách gần kín hàng giữa.
  { id: "as_gb_2000_sub", movieId: "gio_bac", cinemaId: "anh_sao", roomId: "P2", startAt: "20:00", language: "subtitled", format: "2D", priceVnd: 95_000, sold: ["C1", "C2"] },
  { id: "tn_gb_2000_dub", movieId: "gio_bac", cinemaId: "trang_ngan", roomId: "P1", startAt: "20:00", language: "dubbed", format: "2D", priceVnd: 95_000, sold: [] },
  { id: "tn_gb_2215_3d", movieId: "gio_bac", cinemaId: "trang_ngan", roomId: "P1", startAt: "22:15", language: "subtitled", format: "3D", priceVnd: 150_000,
    sold: ["C", "D"].flatMap((r) => Array.from({ length: 10 }, (_, i) => `${r}${i + 1}`)) },
];

/** Suất chiếu của bộ dữ liệu hiện hành. */
export const shows: Show[] = scopedList((d) => d.movie.shows, DEFAULT_SHOWS, "movie.shows", (x) => x.id);

export const showById = (id: string) => shows.find((s) => s.id === id);
export const movieById = (id: string) => movies.find((m) => m.id === id);
export const cinemaById = (id: string) => cinemas.find((c) => c.id === id);

// ---------------------------------------------------------------- Giờ bán vé

/** Rạp bán vé tới đúng giờ chiếu (phút trước giờ chiếu; 0 = tới đúng giờ). Suất lặp hằng ngày nên phải chặn suất đã chiếu. */
export const SALES_CUTOFF_MIN = 0;

/** Thời điểm bắt đầu chiếu của một suất trong một ngày, theo giờ Việt Nam (UTC+7). */
export function showStartTime(date: string, startAt: string): Date {
  return new Date(`${date}T${startAt}:00+07:00`);
}

/** Đã qua giờ ngừng bán chưa (giờ chiếu trừ SALES_CUTOFF_MIN). */
export function salesClosed(date: string, startAt: string, now: Date): boolean {
  return now.getTime() > showStartTime(date, startAt).getTime() - SALES_CUTOFF_MIN * 60_000;
}

/** "Suất 19:00 ngày 28/11 đã bắt đầu chiếu (kết thúc khoảng 20:52)." */
export function salesClosedReason(show: Show, date: string, now: Date): string {
  const day = `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  const start = showStartTime(date, show.startAt);
  const end = new Date(start.getTime() + (movieById(show.movieId)?.durationMin ?? 0) * 60_000);
  const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }).format(end);
  return now.getTime() >= end.getTime()
    ? `Suất ${show.startAt} ngày ${day} đã chiếu xong.`
    : now.getTime() >= start.getTime()
      ? `Suất ${show.startAt} ngày ${day} đã bắt đầu chiếu (kết thúc khoảng ${hhmm}).`
      : `Suất ${show.startAt} ngày ${day} đã ngừng bán vé.`;
}

/** Mã dùng trong seat_bookings.show_id: một suất của một ngày. */
export const bookingShowId = (showId: string, date: string) => `${showId}@${date}`;

/** "Mưa Hè · Rạp Ánh Sao (hư cấu) · 19:00 · Phụ đề 2D" */
export function showLabel(show: Show): string {
  return `${movieById(show.movieId)?.name} · ${cinemaById(show.cinemaId)?.name} · ${show.startAt} · ${LANGUAGE_LABEL[show.language]} ${show.format}`;
}
