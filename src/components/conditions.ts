// Nhãn lựa chọn trên thẻ ủy quyền và bản tóm tắt điều kiện (thuần, không React: dùng chung cho thẻ, bước đã thu gọn và test).
import type { Catalog, Conditions, Service } from "./types";
import { LANGUAGE_LABEL, budgetLabel, dayLabel, escalateLabel } from "./format";

export type Opt = [id: string, label: string];

export const DECK_OPTS: Opt[] = [["any", "Tầng nào cũng được"], ["lower", "Tầng dưới"], ["upper", "Tầng trên"]];
export const BUS_ZONE_OPTS: Opt[] = [["any", "Chỗ nào cũng được"], ["front", "Đầu xe (hàng 1–2)"], ["middle", "Giữa xe (hàng 3–4)"], ["back", "Cuối xe (hàng 5–6)"]];
export const MOVIE_ZONE_OPTS: Opt[] = [["any", "Chỗ nào cũng được"], ["front", "Hàng đầu (A–B, gần màn hình)"], ["middle", "Hàng giữa (C–D)"], ["back", "Hàng cuối (E–F)"]];
export const POSITION_OPTS: Opt[] = [["any", "Sao cũng được"], ["window", "Cạnh cửa sổ"], ["aisle", "Cạnh lối đi"]];
export const LANGUAGE_OPTS: Opt[] = [["any", "Bản nào cũng được"], ["subtitled", "Phụ đề"], ["dubbed", "Lồng tiếng"]];
export const FORMAT_OPTS: Opt[] = [["any", "2D hay 3D đều được"], ["2D", "2D"], ["3D", "3D"]];
export const ALLOCATION_OPTS: Opt[] = [["daily", "Mỗi ngày"], ["total", "Tổng cả kỳ"]];
export const NETWORK_OPTS: Opt[] = [["any", "4G hoặc 5G"], ["4g", "Chỉ 4G"], ["5g", "Chỉ 5G"]];
/** Ưu tiên chỉ để xếp hạng các lựa chọn đã đạt điều kiện, không phải điều kiện (vd "ưu tiên rẻ" không phải ngân sách). */
export const PREFER_OPTS: Opt[] = [["any", "Không dặn (giờ sớm nhất)"], ["cheapest", "Rẻ nhất"], ["earliest", "Sớm nhất"], ["latest", "Muộn nhất"]];

/** Trường thuộc nhóm "Tùy chọn bổ sung" (thu gọn được) theo dịch vụ; còn lại là "Thông tin chính". */
export const OPTIONAL_KEYS: Record<Service, string[]> = {
  bus: ["deck", "seatsAdjacent", "zone", "position", "operatorIds", "arriveBy", "prefer", "seatNote", "escalateIf"],
  movie: ["format", "zone", "prefer", "seatNote", "seatsAdjacent", "noCombo"],
  electricity: ["budget"],
  water: ["budget"],
  mobile_data: ["network"],
};

const label = (opts: Opt[], id: unknown) => opts.find(([k]) => k === id)?.[1];
const names = (ids: unknown, list: { id: string; label: string }[]) =>
  Array.isArray(ids) ? ids.map((id) => list.find((x) => x.id === id)?.label ?? String(id)).join(", ") : "";

export type SummaryItem = { key: string; label: string; value: string };

type Lookup = Pick<Catalog, "places" | "subscribers" | "operators" | "movies" | "cinemas">;

/** Mục người dùng cho ví chọn thay (autoPick trên giấy ủy quyền). */
export const autoPicked = (c: Conditions, field: string) =>
  Array.isArray(c.autoPick) && (c.autoPick as { field?: string }[]).some((p) => p.field === field);

/** Điều kiện người dùng đã nêu (hoặc đã chọn), viết thành câu ngắn. Bỏ các giá trị mặc định "sao cũng được"
 * để bản tóm tắt chỉ còn điều thực sự ràng buộc đơn. Thứ tự: thông tin chính trước, tùy chọn sau. */
export function conditionSummary(c: Conditions, catalog: Lookup): SummaryItem[] {
  const out: SummaryItem[] = [];
  const add = (key: string, l: string, value: string | undefined | null | false) => { if (value) out.push({ key, label: l, value }); };
  const s = c.service;
  const budget = c.budget as { op?: "lte" | "lt"; amountVnd?: number } | undefined;
  const budgetText = budget?.amountVnd ? budgetLabel({ op: budget.op, amountVnd: budget.amountVnd }) : undefined;
  const timeRange = (from: unknown, to: unknown) =>
    typeof from === "string" && typeof to === "string" && !(from === "00:00" && to === "23:59") ? `${from}–${to}` : undefined;
  const escalate = (Array.isArray(c.escalateIf) ? (c.escalateIf as string[]) : []).map(escalateLabel).join(", ");

  switch (s) {
    case "bus":
      add("route", "Tuyến", c.origin && c.destination ? `${c.origin} → ${c.destination}` : undefined);
      add("date", "Ngày", typeof c.date === "string" ? dayLabel(c.date) : undefined);
      add("departFrom", "Giờ khởi hành", timeRange(c.departFrom, c.departTo));
      add("quantity", "Số vé", typeof c.quantity === "number" ? `${c.quantity} vé` : undefined);
      add("budget", "Ngân sách", budgetText);
      add("deck", "Tầng", c.deck !== "any" ? label(DECK_OPTS, c.deck) : undefined);
      add("seatsAdjacent", "Vị trí", c.seatsAdjacent === true && "Các giường cạnh nhau");
      add("zone", "Khu vực", c.zone ? label(BUS_ZONE_OPTS, c.zone) : undefined);
      add("position", "Cửa sổ / lối đi", c.position ? label(POSITION_OPTS, c.position) : undefined);
      add("operatorIds", "Nhà xe", Array.isArray(c.operatorIds) && c.operatorIds.length ? names(c.operatorIds, catalog.operators)
        : autoPicked(c, "operator") ? "Hệ thống tự chọn" : undefined);
      add("arriveBy", "Đến nơi", typeof c.arriveBy === "string" ? `trước ${c.arriveBy}` : undefined);
      add("prefer", "Ưu tiên", c.prefer ? label(PREFER_OPTS, c.prefer) : undefined);
      break;
    case "movie":
      add("movieId", "Phim", c.movieId === null && autoPicked(c, "movie") ? `Hệ thống tự chọn${genreScope(c)}`
        : catalog.movies.find((m) => m.id === c.movieId)?.label ?? (c.movieId as string | undefined));
      add("cinemaIds", "Rạp", c.cinemaIds === null ? (autoPicked(c, "cinema") ? "Hệ thống tự chọn (mọi rạp)" : "Mọi rạp trong danh mục") : names(c.cinemaIds, catalog.cinemas));
      add("date", "Ngày", typeof c.date === "string" ? dayLabel(c.date) : undefined);
      add("timeFrom", "Suất chiếu", timeRange(c.timeFrom, c.timeTo));
      add("quantity", "Số vé", typeof c.quantity === "number" ? `${c.quantity} vé` : undefined);
      add("budget", "Ngân sách", budgetText);
      add("language", "Phiên bản", c.language && c.language !== "any" ? LANGUAGE_LABEL[c.language as string] : undefined);
      add("format", "Định dạng", c.format ? String(c.format) : undefined);
      add("zone", "Khu vực ghế", c.zone ? label(MOVIE_ZONE_OPTS, c.zone) : undefined);
      add("seatsAdjacent", "Vị trí", c.seatsAdjacent === true && "Ghế cạnh nhau");
      add("noCombo", "Combo", c.noCombo === true && "Không mua combo");
      add("prefer", "Ưu tiên", c.prefer ? label(PREFER_OPTS, c.prefer) : undefined);
      break;
    case "electricity":
    case "water": {
      add("placeId", "Địa điểm", catalog.places.find((p) => p.id === c.placeId)?.label.split(" · ")[0] ?? (c.placeId as string | undefined));
      const codes = Array.isArray(c.billCodes) ? (c.billCodes as string[]) : [];
      add("billCodes", "Hóa đơn", codes.length ? `${codes.length} hóa đơn (${codes.join(", ")})` : undefined);
      add("period", "Kỳ đã nói", typeof c.period === "string" ? `${c.period.slice(5)}/${c.period.slice(0, 4)}`
        : autoPicked(c, "period") ? "Hệ thống chọn một kỳ" : undefined);
      add("budget", "Hạn mức tổng", budgetText);
      break;
    }
    case "mobile_data": {
      const sub = typeof c.subscriberId === "string" ? c.subscriberId : "";
      add("package", "Gói", autoPicked(c, "package") && "Hệ thống tự chọn theo yêu cầu bên dưới");
      add("subscriberId", "Số nhận", sub.startsWith("tel:") ? `Số nhập tay ${sub.slice(4)}` : catalog.subscribers.find((x) => x.id === sub)?.label);
      add("gb", "Dung lượng", typeof c.gb === "number" ? `${String(c.gb).replace(".", ",")} GB${c.allocation === "daily" ? " mỗi ngày" : c.allocation === "total" ? " cả kỳ" : ""}` : undefined);
      add("days", "Thời hạn", typeof c.days === "number" ? `${c.days} ngày` : undefined);
      add("budget", "Ngân sách", budgetText);
      add("network", "Mạng", c.network && c.network !== "any" ? label(NETWORK_OPTS, c.network) : undefined);
      add("autoRenew", "Gia hạn", c.autoRenew === false && "Mua một lần, không tự gia hạn");
      break;
    }
  }
  add("seatNote", "Yêu cầu khác", typeof c.seatNote === "string" ? c.seatNote : undefined);
  add("escalateIf", "Dặn phải hỏi", escalate);
  return out;
}

/** Phạm vi thể loại khi ví tự chọn phim: " (chỉ phim hoạt hình; trừ kinh dị)". */
function genreScope(c: Conditions): string {
  const inc = Array.isArray(c.genres) ? (c.genres as string[]) : [];
  const exc = Array.isArray(c.excludeGenres) ? (c.excludeGenres as string[]) : [];
  const parts = [inc.length ? `chỉ phim ${inc.join(", ")}` : "", exc.length ? `trừ ${exc.join(", ")}` : ""].filter(Boolean);
  return parts.length ? ` (${parts.join("; ")})` : "";
}
