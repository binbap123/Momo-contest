// Vé xem phim cắm vào route /api/search và /api/order qua services/registry.ts.
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db";
import { seatBookings, type MandateRow, type OrderRow } from "@/db/schema";
import type { NewOrder, SearchOption, SearchResult, ServiceApi } from "@/core/service-api";
import { formatVnd } from "@/core/normalize";
import { dateVN, unmetSummary } from "@/core/fits";
import {
  type Show, LANGUAGE_LABEL, bookingShowId, cinemaById, combos, isAdjacentGroup, movieById, roomById, seatLabel, seatOf,
  showById, shows,
} from "./data";
import {
  type MovieConditions, type MovieSearch, type ShowOption, checkSeatChoice, parseOptionId, recommends, searchMovie, seatGroups,
} from "./search";
import type { MovieOrderDetails } from "./rules";

/** Kết quả tìm suất: thêm suất phải hỏi và suất bị loại kèm lý do (vd bản lồng tiếng ở PH-01) để giao diện cho xem. */
export type MovieSearchResponse = SearchResult & {
  escalated: SearchOption[];
  excluded: MovieSearch["excluded"];
  /** Có quyền tự chọn hoặc ưu tiên: suất đề xuất (đứng đầu sau khi xếp hạng) và lý do ngắn. Người dùng vẫn đổi được. */
  recommendedId?: string | null;
  recommendNote?: string;
};

const PREFER_NOTE = { cheapest: "rẻ nhất", earliest: "sớm nhất", latest: "muộn nhất" } as const;
/** Lý do đề xuất: tiêu chí người dùng dặn, không có thì tiêu chí mặc định ổn định của ví (suất sớm nhất). */
export const recommendNote = (c: MovieConditions) => `Hệ thống chọn: ${PREFER_NOTE[c.prefer ?? "earliest"]} trong các suất đạt điều kiện`;

function movieCond(m: MandateRow): MovieConditions | null {
  return m.conditions.service === "movie" ? m.conditions : null;
}

const toSearchOption = (o: ShowOption): SearchOption => ({ id: o.id, label: o.label, data: o });

/** Ghế đã đặt trong phiên, theo từng suất của một ngày. */
async function bookedSeats(tx: Tx, sessionId: string, date: string, showIds: string[]): Promise<Record<string, string[]>> {
  if (showIds.length === 0) return {};
  const keys = showIds.map((id) => bookingShowId(id, date));
  const rows = await tx.select().from(seatBookings)
    .where(and(eq(seatBookings.sessionId, sessionId), inArray(seatBookings.showId, keys)));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.showId.split("@")[0]] ??= []).push(r.seatCode);
  return out;
}

/** Dựng phần đơn cuối từ suất và ghế; giá đọc từ danh mục phía máy chủ. Không bao giờ tự thêm combo. */
export function orderFor(show: Show, date: string, seatCodes: string[]): NewOrder {
  const room = roomById(show.roomId)!;
  const seats = seatCodes.map((c) => seatOf(room, c)!);
  const cinema = cinemaById(show.cinemaId)!;
  const movie = movieById(show.movieId)!;
  const details: MovieOrderDetails = {
    showId: show.id, date, seats: seatCodes, seatLabels: seats.map(seatLabel), language: show.language,
    movieName: movie.name, cinemaName: cinema.name, startAt: show.startAt, format: show.format,
  };
  const lines = seats.map((s) => ({
    kind: "ticket" as const, code: s.code,
    label: `${movie.name} ${show.startAt} ngày ${dateVN(date)} (${LANGUAGE_LABEL[show.language]} ${show.format}), ghế ${seatLabel(s)}`,
    amountVnd: show.priceVnd,
  }));
  return { payeeId: cinema.payeeId, lines, totalVnd: lines.reduce((s, l) => s + l.amountVnd, 0), details };
}

function message(c: MovieConditions, r: MovieSearch): { status: SearchResult["status"]; message: string } {
  if (r.options.length === 1) {
    const o = r.options[0];
    return { status: "found", message: `Tìm thấy suất ${o.startAt} ${o.movieName} (${o.languageLabel} ${o.format}) tại ${o.cinemaName}, `
      + `ghế ${o.seats.join(", ")}, tổng ${formatVnd(o.totalVnd)}.` };
  }
  if (r.options.length > 1) {
    if (recommends(c)) {
      const o = r.options[0];
      return { status: "choose", message: `Có ${r.options.length} suất đạt đủ điều kiện ngày ${dateVN(c.date)}. Hệ thống chọn sẵn `
        + `${o.movieName} ${o.startAt} tại ${o.cinemaName} (${PREFER_NOTE[c.prefer ?? "earliest"]}), tổng ${formatVnd(o.totalVnd)}. Bạn có thể đổi trước khi tạo đơn.` };
    }
    return { status: "choose", message: `Có ${r.options.length} suất đáp ứng đủ điều kiện ngày ${dateVN(c.date)}. Hãy chọn một suất.` };
  }
  if (r.escalated.length) {
    const after = r.escalated[0].escalate[0];
    const list = r.escalated.map((o) => `${o.startAt} (${o.cinemaName}, ${formatVnd(o.totalVnd)})`).join("; ");
    return { status: "stop", message: `Không còn suất nào trước ${after} đáp ứng đủ điều kiện. Còn suất sau ${after}: ${list}. `
      + "Bạn đã dặn phải hỏi trước. Nếu đồng ý, hãy sửa điều kiện trên giấy ủy quyền và xác nhận lại." };
  }
  return { status: "none", message: `Không có suất nào ngày ${dateVN(c.date)} đáp ứng đủ điều kiện.${unmetSummary(r.excluded)}` };
}

/** Kịch bản sửa đơn có sẵn cho bảng nhà cung cấp (đặc tả mục 7.4 và mục 8). */
export const MOVIE_PRESETS = {
  dubbed_show: "Đổi sang suất cùng phim, cùng rạp, cùng giá nhưng bản lồng tiếng (PH-01)",
  drop_language: "Bỏ trường phiên bản ngôn ngữ khỏi đơn (PH-02, thiếu dữ liệu)",
  add_combo: "Thêm combo bắp nước khi người dùng đã dặn không combo (PH-02)",
  add_free_combo: "Thêm combo tặng kèm 0đ khi người dùng đã dặn không combo (PH-02)",
  other_pair: "Đổi sang cặp ghế khác vẫn cạnh nhau (CH-04)",
  across_aisle: "Đổi sang hai ghế số liên tiếp nhưng cách lối đi",
  add_fee: "Thêm phí tiện ích 10.000đ chưa thỏa thuận (CH-01)",
  foreign_payee: "Đổi người nhận sang tài khoản ngoài danh bạ (CH-01)",
  drop_seats: "Bỏ mã ghế khỏi đơn (thiếu bằng chứng)",
  switch_3d: "Đổi sang suất 3D cùng phim, cùng rạp, cùng phiên bản ngôn ngữ (sai định dạng đã dặn)",
  back_rows: "Dời cặp ghế xuống hàng cuối phòng chiếu (sai vị trí đã dặn)",
} as const;
export type MoviePreset = keyof typeof MOVIE_PRESETS;

async function applyPreset(tx: Tx, order: OrderRow, preset: string): Promise<Partial<NewOrder> | { error: string }> {
  const d = order.details as MovieOrderDetails;
  const show = d.showId ? showById(d.showId) : undefined;
  if (!show || !d.date || !Array.isArray(d.seats) || d.seats.length === 0) return { error: "Đơn không có suất hoặc ghế để sửa." };
  const room = roomById(show.roomId)!;
  const booked = await bookedSeats(tx, order.sessionId, d.date, shows.map((s) => s.id));
  const takenOn = (s: Show) => new Set([...s.sold, ...(booked[s.id] ?? [])]);
  const taken = new Set([...takenOn(show), ...d.seats]);
  const combo = (free: boolean) => combos.find((k) => k.cinemaId === show.cinemaId && (free ? k.priceVnd === 0 : k.priceVnd > 0));
  const addCombo = (free: boolean): Partial<NewOrder> | { error: string } => {
    const k = combo(free);
    if (!k) return { error: "Rạp này không có combo phù hợp." };
    return { lines: [...order.lines, { kind: "addon", code: k.id, label: k.name, amountVnd: k.priceVnd }], totalVnd: order.totalVnd + k.priceVnd };
  };

  switch (preset as MoviePreset) {
    case "dubbed_show": {
      const other = shows.find((s) => s.movieId === show.movieId && s.cinemaId === show.cinemaId && s.language !== show.language
        && s.priceVnd === show.priceVnd);
      if (!other) return { error: "Không có suất cùng phim, cùng rạp, cùng giá ở phiên bản ngôn ngữ khác." };
      const otherRoom = roomById(other.roomId)!;
      const takenOther = takenOn(other);
      // Giữ nguyên mã ghế nếu phòng kia có và còn trống, để giám khảo thấy "chỉ đổi phiên bản".
      const keep = d.seats.every((c) => seatOf(otherRoom, c) && !takenOther.has(c)) && isAdjacentGroup(otherRoom, d.seats);
      const seats = keep ? d.seats : seatGroups({ quantity: d.seats.length, seatsAdjacent: true }, other, takenOther)[0]?.map((s) => s.code);
      return seats ? orderFor(other, d.date, seats) : { error: "Suất kia không còn ghế phù hợp." };
    }
    case "drop_language": {
      const rest: MovieOrderDetails = { ...d };
      delete rest.language;
      return { details: rest };
    }
    case "add_combo":
      return addCombo(false);
    case "add_free_combo":
      return addCombo(true);
    case "other_pair": {
      const [g] = seatGroups({ quantity: d.seats.length, seatsAdjacent: true }, show, taken);
      return g ? orderFor(show, d.date, g.map((s) => s.code)) : { error: "Không còn cặp ghế cạnh nhau nào khác." };
    }
    case "across_aisle": {
      const free = room.seats.filter((s) => !taken.has(s.code));
      for (const a of free) {
        const b = free.find((s) => s.row === a.row && s.number === a.number + 1);
        if (b && !isAdjacentGroup(room, [a.code, b.code])) return orderFor(show, d.date, [a.code, b.code]);
      }
      return { error: "Không còn hai ghế số liên tiếp cách lối đi." };
    }
    case "switch_3d": {
      const other = shows.find((s) => s.movieId === show.movieId && s.cinemaId === show.cinemaId && s.language === show.language
        && s.format !== show.format);
      if (!other) return { error: "Không có suất khác định dạng cùng phim, cùng rạp, cùng phiên bản ngôn ngữ." };
      const [g] = seatGroups({ quantity: d.seats.length, seatsAdjacent: true }, other, takenOn(other));
      return g ? orderFor(other, d.date, g.map((s) => s.code)) : { error: "Suất kia không còn ghế phù hợp." };
    }
    case "back_rows": {
      const [g] = seatGroups({ quantity: d.seats.length, seatsAdjacent: true, zone: "back" }, show, taken);
      return g ? orderFor(show, d.date, g.map((s) => s.code)) : { error: "Hàng cuối không còn ghế phù hợp." };
    }
    case "add_fee":
      return { lines: [...order.lines, { kind: "fee", code: "tien_ich", label: "Phí tiện ích", amountVnd: 10_000 }], totalVnd: order.totalVnd + 10_000 };
    case "foreign_payee":
      return { payeeId: "tk_ngoai_danh_ba_9999" };
    case "drop_seats": {
      const rest: MovieOrderDetails = { ...d };
      delete rest.seats;
      delete rest.seatLabels;
      return { details: rest };
    }
    default:
      return { error: `Kịch bản "${preset}" không có cho vé phim. Có: ${Object.keys(MOVIE_PRESETS).join(", ")}.` };
  }
}

export const movieApi: ServiceApi = {
  async search(tx, mandate) {
    const c = movieCond(mandate);
    if (!c) return { status: "none", message: "Giấy ủy quyền không phải vé phim.", options: [] };
    const r = searchMovie(c, await bookedSeats(tx, mandate.sessionId, c.date, shows.map((s) => s.id)), new Date());
    const res: MovieSearchResponse = {
      ...message(c, r),
      options: r.options.map(toSearchOption),
      escalated: r.escalated.map(toSearchOption),
      excluded: r.excluded, // vd suất lồng tiếng bị loại kèm lý do M6 (PH-01)
      ...(recommends(c) && r.options.length ? { recommendedId: r.options[0].id, recommendNote: recommendNote(c) } : {}),
    };
    return res;
  },

  async buildOrder(tx, mandate, optionId, opts) {
    const c = movieCond(mandate);
    if (!c) return { error: "Giấy ủy quyền không phải vé phim." };
    const booked = await bookedSeats(tx, mandate.sessionId, c.date, shows.map((s) => s.id));
    const r = searchMovie(c, booked, new Date());
    // Chỉ tạo đơn từ suất nằm trong kết quả tìm phía máy chủ, không tin mã client gửi lên.
    const picked = parseOptionId(optionId);
    const opt = picked && r.options.find((o) => o.showId === picked.showId);
    if (!picked || !opt) {
      return { error: picked && r.escalated.some((o) => o.showId === picked.showId)
        ? "Suất này chạm điều kiện bạn dặn phải hỏi. Hãy sửa và xác nhận lại giấy ủy quyền trước."
        : "Lựa chọn này không nằm trong kết quả phù hợp (ghế có thể vừa được đặt). Hãy tìm lại." };
    }
    const show = showById(opt.showId)!;
    // Người dùng có thể đổi ghế AI gợi ý trên sơ đồ: kiểm lại từng ghế theo giấy ủy quyền.
    const check = checkSeatChoice(c, show, new Set([...show.sold, ...(booked[show.id] ?? [])]), picked.seats,
      { req: opts?.seatConsent, scope: `${show.id}@${c.date}`, mandateVersion: mandate.version });
    if ("error" in check) return check;
    return { ...orderFor(show, c.date, check.seats.map((s) => s.code)), ...(check.consent ? { seatConsent: check.consent } : {}) };
  },

  applyPreset,
};
