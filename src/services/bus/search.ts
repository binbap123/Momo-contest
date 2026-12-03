// Tìm chuyến và đề xuất giường theo giấy ủy quyền đã xác nhận. Hàm thuần: giường đã đặt trong phiên truyền vào từ api.ts.
// Dùng chung các phép so điều kiện với rules.ts để "tìm" và "kiểm tra đơn cuối" không lệch nhau.
import type { z } from "zod";
import { applyConsent, type ConsentRequest } from "@/core/seat-consent";
import type { SeatConsent } from "@/db/schema";
import { autoPicked, type BusCond } from "@/core/mandate";
import { formatVnd } from "@/core/normalize";
import { budgetFit, dateVN, escalateFits, timeFit, unitFit, type Fit } from "@/core/fits";
import { ticketPriceIssues } from "@/core/price";
import {
  type Deck, type Layout, type Seat, type Trip, DECK_LABEL, POSITION_LABEL, ZONE_LABEL, arrivalLabel, cityById, isAdjacentGroup,
  layoutById, operatorById, positionsOf, resolveCity, resolveOperator, SALES_CUTOFF_MIN, salesClosed, salesClosedReason, seatLabel, seatOf, tripLabel, trips, zoneOf,
} from "./data";

export type BusConditions = z.infer<typeof BusCond>;

/** Một điều kiện không đạt, cùng dạng với Violation (thiếu level). */
export type Mismatch = { rule: string; field: string; expected: string; actual: string; reason: string };

// ---------------------------------------------------------------- Điều kiện "phải hỏi" (escalateIf)

/** "after:21:00" -> "21:00"; điều kiện khác trả null (không tự đánh giá được). */
export function escalateAfter(item: string): string | null {
  const m = item.match(/^after:(\d{2}:\d{2})$/);
  return m ? m[1] : null;
}

/** Điều kiện "phải hỏi" mà chuyến này chạm: giờ chạy sau mốc đã dặn. */
export function escalateHits(c: BusConditions, trip: Trip): string[] {
  return c.escalateIf.map(escalateAfter).filter((t): t is string => t !== null && trip.departAt > t);
}

/** Điều kiện "phải hỏi" mà máy không hiểu: không tự kiểm được, phải hỏi lại người dùng. */
export function unknownEscalates(c: BusConditions): string[] {
  return c.escalateIf.filter((e) => escalateAfter(e) === null);
}

// ---------------------------------------------------------------- So điều kiện của chuyến

/** Nhà xe được phép; null = mọi nhà xe. Chấp nhận cả tên nhà xe (thẻ ủy quyền, câu lệnh) lẫn mã. */
export function allowedOperatorIds(c: BusConditions): string[] | null {
  if (!c.operatorIds || c.operatorIds.length === 0) return null;
  return c.operatorIds.map((x) => resolveOperator(x)?.id ?? x);
}

/** Tuyến, giờ chạy, nhà xe. Ngày không so ở đây vì chuyến chạy hằng ngày. */
export function tripMismatches(c: BusConditions, trip: Trip): Mismatch[] {
  const out: Mismatch[] = [];
  const o = resolveCity(c.origin);
  const d = resolveCity(c.destination);
  if (!o || !d || trip.origin !== o.id || trip.destination !== d.id) {
    out.push({ rule: "B2", field: "route", expected: `${c.origin} → ${c.destination}`,
      actual: `${cityById(trip.origin)?.name} → ${cityById(trip.destination)?.name}`,
      reason: "Chuyến trên đơn không chạy đúng tuyến trên giấy ủy quyền." });
  }
  if (trip.departAt < c.departFrom || trip.departAt > c.departTo) {
    out.push({ rule: "B4", field: "departAt", expected: `${c.departFrom}–${c.departTo}`, actual: trip.departAt,
      reason: `Giờ chạy ${trip.departAt} nằm ngoài khung ${c.departFrom}–${c.departTo} đã xác nhận.` });
  }
  const late = arriveMismatch(c, trip);
  if (late) out.push(late);
  const allowed = allowedOperatorIds(c);
  if (allowed && !allowed.includes(trip.operatorId)) {
    out.push({ rule: "B5", field: "operator", expected: allowed.map((id) => operatorById(id)?.name ?? id).join(", "),
      actual: operatorById(trip.operatorId)?.name ?? trip.operatorId, reason: "Nhà xe trên đơn không nằm trong danh sách đã cho phép." });
  }
  return out;
}

/** Phút tính từ 00:00 ngày khởi hành tới lúc đến nơi. */
export const arrivalMinutes = (trip: Pick<Trip, "departAt" | "durationMin">) => {
  const [h, m] = trip.departAt.split(":").map(Number);
  return h * 60 + m + trip.durationMin;
};

/**
 * B17 "đến trước HH:MM": giờ đến (theo đồng hồ) không muộn hơn HH:MM, trong ngày khởi hành hoặc sáng hôm sau.
 * Chuyến đêm 22:00 đến 05:00 hôm sau đạt "trước 8 giờ"; chuyến 08:00 đến 15:00 thì không (15:00 muộn hơn 8 giờ).
 */
export function arriveMismatch(c: Pick<BusConditions, "arriveBy">, trip: Trip): Mismatch | null {
  if (!c.arriveBy) return null;
  const [h, m] = c.arriveBy.split(":").map(Number);
  const arr = arrivalMinutes(trip);
  if (arr < 2880 && arr % 1440 <= h * 60 + m) return null;
  return { rule: "B17", field: "arriveBy", expected: `đến trước ${c.arriveBy}`, actual: `đến ${arrivalLabel(trip)}`,
    reason: `Chuyến ${trip.departAt} đến nơi lúc ${arrivalLabel(trip)}, muộn hơn mốc ${c.arriveBy} bạn dặn.` };
}

/** B16: chuyến đã khởi hành hoặc đã ngừng bán. */
export function departedMismatch(date: string, departAt: string, now: Date): Mismatch {
  return { rule: "B16", field: "departAt", expected: `còn bán vé (trước giờ chạy ${SALES_CUTOFF_MIN} phút)`,
    actual: `${departAt} ngày ${dateVN(date)}`, reason: salesClosedReason(date, departAt, now) };
}

/** Tầng và quan hệ cạnh nhau của các giường đã chọn. */
export function seatMismatches(c: BusConditions, layout: Layout, seats: Seat[]): Mismatch[] {
  const out: Mismatch[] = [];
  if (c.deck !== "any") {
    const wrong = seats.filter((s) => s.deck !== c.deck);
    if (wrong.length) {
      out.push({ rule: "B7", field: "seats.deck", expected: `${c.quantity} giường ${DECK_LABEL[c.deck]}`,
        actual: seats.map(seatLabel).join(", "),
        reason: `Giường ${wrong.map((s) => s.code).join(", ")} ở ${DECK_LABEL[wrong[0].deck]}, `
          + `giấy ủy quyền yêu cầu ${DECK_LABEL[c.deck]}.` });
    }
  }
  if (c.seatsAdjacent && seats.length >= 2 && !isAdjacentGroup(layout, seats.map((s) => s.code))) {
    out.push({ rule: "B8", field: "seats.adjacent", expected: "các giường cạnh nhau (cùng tầng, cùng hàng, cùng phía lối đi)",
      actual: seats.map(seatLabel).join(", "),
      reason: `Giường ${seats.map((s) => s.code).join(", ")} không nằm cạnh nhau trên sơ đồ chuyến này.` });
  }
  // B13: khu vực trên xe (đầu / giữa / cuối) áp cho mọi giường
  const zone = c.zone ?? "any";
  if (zone !== "any") {
    const wrong = seats.filter((s) => zoneOf(s) !== zone);
    if (wrong.length) {
      out.push({ rule: "B13", field: "seats.zone", expected: `mọi giường ở ${ZONE_LABEL[zone]}`,
        actual: seats.map((s) => `${s.code} (${ZONE_LABEL[zoneOf(s)]})`).join(", "),
        reason: `Giường ${wrong.map((s) => s.code).join(", ")} ở ${ZONE_LABEL[zoneOf(wrong[0])]}, giấy ủy quyền yêu cầu ${ZONE_LABEL[zone]}.` });
    }
  }
  // B14: cạnh cửa sổ / cạnh lối đi. Đặt nhiều giường thì ít nhất một giường đạt (hai giường cạnh nhau luôn gồm một
  // giường sát cửa sổ và một giường sát lối đi, nên bắt mọi giường thì không bao giờ có cặp nào thỏa).
  const position = c.position ?? "any";
  if (position !== "any" && !seats.some((s) => positionsOf(layout, s).includes(position))) {
    out.push({ rule: "B14", field: "seats.position", expected: `${seats.length > 1 ? "ít nhất một giường " : "giường "}${POSITION_LABEL[position]}`,
      actual: seats.map((s) => `${s.code} (${positionsOf(layout, s).map((p) => POSITION_LABEL[p]).join(", ") || "giữa"})`).join(", "),
      reason: `Không giường nào trên đơn ${POSITION_LABEL[position]} như giấy ủy quyền yêu cầu.` });
  }
  return out;
}

/** Nhóm giường có thỏa khu vực và vị trí đã dặn không (dùng khi chọn giường đề xuất). */
function fitsPrefs(c: BusConditions, layout: Layout, group: Seat[]): boolean {
  return seatMismatches({ ...c, deck: "any", seatsAdjacent: false }, layout, group).length === 0;
}

// ---------------------------------------------------------------- Chọn giường

/** Các nhóm `quantity` giường còn trống thỏa tầng và cạnh nhau, rẻ nhất trước, rồi theo thứ tự mã. */
export function seatGroups(c: BusConditions, trip: Trip, taken: Set<string>): Seat[][] {
  const layout = layoutById(trip.layoutId)!;
  const zone = c.zone ?? "any";
  const free = layout.seats.filter((s) => !taken.has(s.code) && (c.deck === "any" || s.deck === c.deck)
    && (zone === "any" || zoneOf(s) === zone));
  const groups: Seat[][] = [];
  const extra: Seat[][] = [];
  if (c.seatsAdjacent && c.quantity >= 2) {
    // Nhóm liền nhau chỉ có trong cùng tầng/hàng/phía lối đi: duyệt từng dãy rồi trượt cửa sổ.
    const lanes = new Map<string, Seat[]>();
    for (const s of free) {
      const key = `${s.deck}|${s.row}|${s.side}`;
      lanes.set(key, [...(lanes.get(key) ?? []), s]);
    }
    for (const lane of lanes.values()) {
      const sorted = lane.sort((a, b) => a.col - b.col);
      for (let i = 0; i + c.quantity <= sorted.length; i++) {
        const g = sorted.slice(i, i + c.quantity);
        if (isAdjacentGroup(layout, g.map((s) => s.code))) groups.push(g);
      }
    }
  } else if (free.length >= c.quantity) {
    // Không cần cạnh nhau: lấy giường rẻ nhất, theo thứ tự mã; giường đúng vị trí đã dặn (cửa sổ / lối đi) xếp trước.
    const position = c.position ?? "any";
    const fits = (s: Seat) => (position === "any" || positionsOf(layout, s).includes(position) ? 0 : 1);
    const order = (a: Seat, b: Seat) => fits(a) - fits(b) || trip.priceVnd[a.deck] - trip.priceVnd[b.deck] || a.code.localeCompare(b.code);
    groups.push(free.slice().sort(order).slice(0, c.quantity));
    // Hai tầng giá khác nhau: thêm các tổ hợp k giường tầng dưới + (n - k) tầng trên, để điều kiện giá "≥", "=", khoảng hoặc giá mỗi vé
    // tìm được nhóm đạt khi nhóm rẻ nhất không đạt. Nhóm rẻ nhất vẫn đứng đầu (kết quả cũ không đổi).
    const lower = free.filter((s) => s.deck === "lower").sort(order), upper = free.filter((s) => s.deck === "upper").sort(order);
    if (lower.length && upper.length && trip.priceVnd.lower !== trip.priceVnd.upper) {
      for (let k = 0; k <= c.quantity; k++) {
        if (k <= lower.length && c.quantity - k <= upper.length) extra.push([...lower.slice(0, k), ...upper.slice(0, c.quantity - k)]);
      }
    }
  }
  const cost = (g: Seat[]) => g.reduce((s, x) => s + trip.priceVnd[x.deck], 0);
  const sorted = (list: Seat[][]) => list.filter((g) => fitsPrefs(c, layout, g)).sort((a, b) => cost(a) - cost(b) || a[0].code.localeCompare(b[0].code));
  const primary = sorted(groups);
  const key = (g: Seat[]) => g.map((s) => s.code).sort().join("+");
  const seen = new Set(primary.map(key));
  return [...primary, ...sorted(extra).filter((g) => !seen.has(key(g)))];
}

/** Điều kiện giá (mỗi vé, tổng) mà nhóm giường không đạt; rỗng = đạt. Cùng phép so với C2/C6 ở đơn cuối. */
export function busPriceIssues(c: BusConditions, trip: Trip, seats: Seat[]): Mismatch[] {
  return ticketPriceIssues(c, seats.map((s) => ({ code: s.code, amountVnd: trip.priceVnd[s.deck] })));
}

// ---------------------------------------------------------------- Tìm

export type TripOption = {
  id: string;            // "<tripId>:<giường>+<giường>", dùng lại khi gọi buildOrder
  tripId: string;
  label: string;
  operatorName: string;
  departAt: string;
  arrival: string;
  seats: string[];
  seatLabels: string[];
  totalVnd: number;
  escalate: string[];    // mốc "phải hỏi" mà chuyến chạm (rỗng = không cần hỏi)
  /** Vì sao phù hợp: từng điều kiện đã dặn mà chuyến đạt (đặc tả 7.3). */
  fits: Fit[];
  /** Sơ đồ giường để người dùng đổi giường AI gợi ý; máy chủ kiểm lại lựa chọn khi tạo đơn (checkBusSeatChoice). */
  seatMap: BusSeatMap;
};

/** Dữ liệu sơ đồ giường gửi xuống giao diện: bố trí, giường đã bán, giá theo tầng và điều kiện cần đạt. */
export type BusSeatMap = {
  seats: Seat[];
  taken: string[];
  priceVnd: Record<Deck, number>;
  quantity: number;
  seatsAdjacent: boolean;
  deck: BusConditions["deck"];
  zone: NonNullable<BusConditions["zone"]> | "any";
  position: NonNullable<BusConditions["position"]> | "any";
  budget: BusConditions["budget"];
  unitPrice: BusConditions["unitPrice"];
};

export type BusSearch = {
  options: TripOption[];   // đạt đủ điều kiện, không cần hỏi
  escalated: TripOption[]; // đạt điều kiện nhưng chạm mốc "phải hỏi" (XE-02)
  excluded: { tripId: string; label: string; reasons: Mismatch[] }[];
};

/** Các điều kiện đã dặn mà chuyến và nhóm giường đạt, ghi giá trị thực tế (dùng cho "Vì sao phù hợp"). */
export function busFits(c: BusConditions, trip: Trip, seats: Seat[], total: number): Fit[] {
  const layout = layoutById(trip.layoutId)!;
  const zone = c.zone ?? "any", position = c.position ?? "any";
  const seatParts = [
    c.deck !== "any" ? DECK_LABEL[c.deck] : null,
    c.seatsAdjacent && seats.length > 1 ? "cạnh nhau" : null,
    zone !== "any" ? `ở ${ZONE_LABEL[zone]}` : null,
    position !== "any" ? `có giường ${POSITION_LABEL[position]} (${seats.filter((s) => positionsOf(layout, s).includes(position)).map((s) => s.code).join(", ")})` : null,
  ].filter(Boolean);
  const operatorIds = allowedOperatorIds(c);
  return [
    { key: "route", label: "Tuyến", detail: `${c.origin} → ${c.destination}, ngày ${dateVN(c.date)}` },
    timeFit("Giờ chạy", trip.departAt, c.departFrom, c.departTo),
    ...(c.arriveBy ? [{ key: "arrive", label: "Giờ đến", detail: `${arrivalLabel(trip)}, trước mốc ${c.arriveBy}` }] : []),
    ...(operatorIds ? [{ key: "operator", label: "Nhà xe", detail: `${operatorById(trip.operatorId)?.name ?? trip.operatorId}, đúng nhà xe đã dặn` }]
      : autoPicked(c, "operator") ? [{ key: "operator", label: "Nhà xe", detail: `${operatorById(trip.operatorId)?.name ?? trip.operatorId} (hệ thống tự chọn, bạn không yêu cầu nhà xe cụ thể)` }] : []),
    { key: "seats", label: "Giường", detail: `${seats.map((s) => s.code).join(", ")}${seatParts.length ? `: ${seatParts.join(", ")}` : ""}, còn trống` },
    ...(c.unitPrice ? [unitFit(seats.map((s) => trip.priceVnd[s.deck]), c.unitPrice)] : []),
    ...(c.budget ? [budgetFit(total, c.budget)] : []),
    ...escalateFits(c.escalateIf, trip.departAt),
  ];
}

export const optionIdOf = (tripId: string, seats: string[]) => `${tripId}:${seats.join("+")}`;

/** "<chuyến>:<giường>+<giường>" -> chuyến và giường (người dùng có thể đổi giường AI gợi ý trên sơ đồ). */
export function parseBusOptionId(id: string): { tripId: string; seats: string[] } | null {
  const m = id.match(/^([a-z0-9_]+):([A-Za-z0-9+]*)$/);
  if (!m) return null;
  return { tripId: m[1], seats: m[2] ? m[2].split("+").map((x) => x.toUpperCase()) : [] };
}

/**
 * Kiểm tra giường người dùng tự chọn trên sơ đồ: đủ số vé, giường có trên xe, còn trống, không trùng, đúng tầng (B7),
 * cạnh nhau nếu đã dặn (B8), đúng khu vực (B13), cửa sổ / lối đi (B14) và tổng trong ngân sách (C2).
 * Cùng bộ quy tắc với lúc AI chọn và lúc ví kiểm tra đơn cuối. Trả lỗi tiếng Việt hoặc danh sách giường.
 */
export function checkBusSeatChoice(c: BusConditions, trip: Trip, taken: Set<string>, codes: string[],
  consent?: { req?: ConsentRequest; scope: string; mandateVersion: number }): { error: string } | { seats: Seat[]; consent?: SeatConsent | null } {
  const layout = layoutById(trip.layoutId)!;
  if (codes.length !== c.quantity) return { error: `Giấy ủy quyền là ${c.quantity} vé, bạn đang chọn ${codes.length} giường.` };
  if (new Set(codes).size !== codes.length) return { error: "Một giường bị chọn hai lần." };
  const seats: Seat[] = [];
  for (const code of codes) {
    const s = seatOf(layout, code);
    if (!s) return { error: `Giường ${code} không có trên xe này.` };
    if (taken.has(s.code)) return { error: `Giường ${s.code} đã có người đặt. Hãy chọn giường khác.` };
    seats.push(s);
  }
  // Người dùng đã bấm "Có, đổi ghế" cho đúng các giường này: miễn đúng các quy tắc vị trí đã đồng ý (core/seat-consent.ts).
  const waive = applyConsent("bus", seatMismatches(c, layout, seats), codes, consent?.req, consent?.scope ?? "", consent?.mandateVersion ?? 0);
  if (waive.rest.length) return { error: waive.rest[0].reason };
  const price = busPriceIssues(c, trip, seats); // giá không miễn được: đồng ý đổi giường không phải nới ngân sách
  if (price.length) return { error: price[0].reason };
  return { seats, consent: waive.consent };
}

/**
 * Lọc danh mục chuyến theo giấy ủy quyền.
 * `booked`: giường đã đặt trong phiên theo từng chuyến (đọc từ seat_bookings ở api.ts).
 */
export function searchBus(c: BusConditions, booked: Record<string, string[]> = {}, now: Date = new Date()): BusSearch {
  const res: BusSearch = { options: [], escalated: [], excluded: [] };
  for (const trip of trips) {
    const label = tripLabel(trip);
    const reasons = tripMismatches(c, trip);
    // B16: chuyến đã khởi hành hoặc đã ngừng bán (chuyến lặp hằng ngày nên ngày hôm nay / đã qua phải so với giờ hiện tại)
    if (!reasons.some((r) => r.rule === "B2") && salesClosed(c.date, trip.departAt, now)) {
      reasons.push(departedMismatch(c.date, trip.departAt, now));
    }
    // Khác tuyến thì không liệt kê là "bị loại", chỉ là không liên quan.
    if (reasons.some((r) => r.rule === "B2")) continue;

    const taken = new Set([...trip.sold, ...(booked[trip.id] ?? [])]);
    const groups = seatGroups(c, trip, taken);
    // Nhóm đầu tiên đạt điều kiện giá; không nhóm nào đạt thì giữ nhóm đầu để nêu lý do.
    const best = groups.find((g) => busPriceIssues(c, trip, g).length === 0) ?? groups[0];
    if (!best) {
      const zone = c.zone ?? "any";
      const position = c.position ?? "any";
      reasons.push({ rule: "B6", field: "seats", expected: `${c.quantity} giường${c.deck !== "any" ? ` ${DECK_LABEL[c.deck]}` : ""}`
        + `${c.seatsAdjacent ? " cạnh nhau" : ""}${zone !== "any" ? ` ở ${ZONE_LABEL[zone]}` : ""}`
        + `${position !== "any" ? `, ${POSITION_LABEL[position]}` : ""} còn trống`, actual: "không còn",
        reason: `Chuyến ${trip.departAt} không còn đủ giường trống theo yêu cầu.` });
    }
    const total = best ? best.reduce((s, x) => s + trip.priceVnd[x.deck], 0) : 0;
    if (best) reasons.push(...busPriceIssues(c, trip, best).map((m) => ({ ...m, reason: `Chuyến ${trip.departAt}: ${m.reason}` })));
    if (reasons.length || !best) { res.excluded.push({ tripId: trip.id, label, reasons }); continue; }

    const seats = best.map((s) => s.code);
    const opt: TripOption = {
      id: optionIdOf(trip.id, seats), tripId: trip.id, label: `${label} · ${seats.join(", ")} · ${formatVnd(total)}`,
      operatorName: operatorById(trip.operatorId)?.name ?? trip.operatorId, departAt: trip.departAt,
      arrival: arrivalLabel(trip), seats, seatLabels: best.map(seatLabel), totalVnd: total, escalate: escalateHits(c, trip),
      fits: busFits(c, trip, best, total),
      seatMap: { seats: layoutById(trip.layoutId)!.seats, taken: [...taken], priceVnd: trip.priceVnd, quantity: c.quantity,
        seatsAdjacent: c.seatsAdjacent, deck: c.deck, zone: c.zone ?? "any", position: c.position ?? "any", budget: c.budget,
        unitPrice: c.unitPrice },
    };
    (opt.escalate.length ? res.escalated : res.options).push(opt);
  }
  res.options.sort(rankTrips(c.prefer));
  res.escalated.sort(rankTrips(c.prefer));
  return res;
}

/** Xếp hạng chuyến đạt điều kiện: theo ưu tiên người dùng dặn (rẻ nhất / muộn nhất), mặc định sớm nhất; hòa thì theo mã chuyến. */
export function rankTrips(prefer: BusConditions["prefer"]) {
  return (a: TripOption, b: TripOption) => (prefer === "cheapest" ? a.totalVnd - b.totalVnd : 0)
    || (prefer === "latest" ? b.departAt.localeCompare(a.departAt) : a.departAt.localeCompare(b.departAt))
    || a.totalVnd - b.totalVnd || a.tripId.localeCompare(b.tripId);
}

/** Có giao ví chọn nhà xe hay dặn ưu tiên: phương án đầu là đề xuất (người dùng vẫn xem, đổi được). */
export function recommendsTrip(c: BusConditions): boolean {
  return autoPicked(c, "operator") || !!c.prefer;
}
