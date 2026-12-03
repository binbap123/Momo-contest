// Vé xe khách cắm vào route /api/search và /api/order qua services/registry.ts.
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db";
import { seatBookings, type MandateRow, type OrderRow } from "@/db/schema";
import type { NewOrder, SearchOption, SearchResult, ServiceApi } from "@/core/service-api";
import { formatVnd } from "@/core/normalize";
import { dateVN, unmetSummary } from "@/core/fits";
import {
  type Seat, type Trip, DECK_LABEL, isAdjacentGroup, layoutById, operatorById, seatLabel, seatOf,
  showIdOf, tripById, trips,
} from "./data";
import {
  type BusConditions, type BusSearch, type TripOption, checkBusSeatChoice, parseBusOptionId, recommendsTrip, searchBus, seatGroups,
} from "./search";
import type { BusOrderDetails } from "./rules";

/** Kết quả tìm chuyến: thêm chuyến phải hỏi và chuyến bị loại kèm lý do để giao diện cho xem. */
export type BusSearchResponse = SearchResult & {
  escalated: SearchOption[];
  excluded: BusSearch["excluded"];
  /** Có quyền tự chọn nhà xe hoặc ưu tiên: chuyến đề xuất và lý do ngắn; người dùng vẫn đổi được. */
  recommendedId?: string | null;
  recommendNote?: string;
};

function busCond(m: MandateRow): BusConditions | null {
  return m.conditions.service === "bus" ? m.conditions : null;
}

const toSearchOption = (o: TripOption): SearchOption => ({ id: o.id, label: o.label, data: o });

/** Giường đã đặt trong phiên, theo từng chuyến của một ngày. */
async function bookedSeats(tx: Tx, sessionId: string, date: string, tripIds: string[]): Promise<Record<string, string[]>> {
  if (tripIds.length === 0) return {};
  const shows = tripIds.map((id) => showIdOf(id, date));
  const rows = await tx.select().from(seatBookings)
    .where(and(eq(seatBookings.sessionId, sessionId), inArray(seatBookings.showId, shows)));
  const out: Record<string, string[]> = {};
  for (const r of rows) {
    const tripId = r.showId.split("@")[0];
    (out[tripId] ??= []).push(r.seatCode);
  }
  return out;
}

/** Dựng phần đơn cuối từ chuyến và giường; giá đọc từ danh mục phía máy chủ. */
export function orderFor(trip: Trip, date: string, seatCodes: string[]): NewOrder {
  const layout = layoutById(trip.layoutId)!;
  const seats = seatCodes.map((c) => seatOf(layout, c)!);
  const operator = operatorById(trip.operatorId)!;
  const details: BusOrderDetails = {
    tripId: trip.id, date, seats: seatCodes, seatLabels: seats.map(seatLabel),
    departAt: trip.departAt, operatorName: operator.name,
  };
  const lines = seats.map((s) => ({
    kind: "ticket" as const, code: s.code,
    label: `Vé ${trip.departAt} ngày ${dateVN(date)}, giường ${seatLabel(s)}`, amountVnd: trip.priceVnd[s.deck],
  }));
  return { payeeId: operator.payeeId, lines, totalVnd: lines.reduce((s, l) => s + l.amountVnd, 0), details };
}

function message(c: BusConditions, r: BusSearch): { status: SearchResult["status"]; message: string } {
  const route = `${c.origin} → ${c.destination} ngày ${dateVN(c.date)}`;
  if (r.options.length === 1) {
    const o = r.options[0];
    return { status: "found", message: `Tìm thấy chuyến ${o.departAt} của ${o.operatorName} (${route}), `
      + `giường ${o.seats.join(", ")}, tổng ${formatVnd(o.totalVnd)}.` };
  }
  if (r.options.length > 1) {
    if (recommendsTrip(c)) {
      const o = r.options[0];
      return { status: "choose", message: `Có ${r.options.length} chuyến ${route} đạt đủ điều kiện. Hệ thống chọn sẵn chuyến ${o.departAt} của `
        + `${o.operatorName} (${PREFER_NOTE[c.prefer ?? "earliest"]}), tổng ${formatVnd(o.totalVnd)}. Bạn có thể đổi trước khi tạo đơn.` };
    }
    return { status: "choose", message: `Có ${r.options.length} chuyến ${route} đáp ứng đủ điều kiện. Hãy chọn một chuyến.` };
  }
  if (r.escalated.length) {
    // XE-02: không tự đề xuất nới điều kiện. Người dùng đồng ý thì sửa giấy ủy quyền và xác nhận lại phiên bản mới.
    const after = r.escalated[0].escalate[0];
    const list = r.escalated.map((o) => `${o.departAt} (${o.operatorName}, ${formatVnd(o.totalVnd)})`).join("; ");
    return { status: "stop", message: `Không còn chuyến nào trước ${after} đáp ứng đủ điều kiện. Còn chuyến sau ${after}: ${list}. `
      + `Bạn đã dặn phải hỏi trước. Nếu đồng ý đi chuyến này, hãy sửa điều kiện trên giấy ủy quyền và xác nhận lại.` };
  }
  return { status: "none", message: `Không có chuyến ${route} nào đáp ứng đủ điều kiện.${unmetSummary(r.excluded)}` };
}

const PREFER_NOTE = { cheapest: "rẻ nhất", earliest: "sớm nhất", latest: "muộn nhất" } as const;

/** Kịch bản sửa đơn có sẵn cho bảng nhà cung cấp (đặc tả mục 7.4 và mục 8). */
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export const BUS_PRESETS = {
  upper_deck: "Đổi một giường đã chọn sang tầng trên, giữ nguyên giá",
  other_pair: "Đổi sang cặp giường khác vẫn cùng tầng và cạnh nhau",
  across_aisle: "Đổi sang hai giường mã liên tiếp nhưng cách lối đi",
  later_trip: "Đổi sang chuyến muộn hơn cùng tuyến",
  add_fee: "Thêm phí giữ chỗ 20.000đ chưa thỏa thuận",
  foreign_payee: "Đổi người nhận sang tài khoản ngoài danh bạ",
  drop_seats: "Bỏ mã giường khỏi đơn (thiếu bằng chứng)",
  other_operator: "Đổi sang chuyến của nhà xe khác cùng tuyến (sai nhà xe đã dặn)",
  back_of_bus: "Dời cặp giường xuống cuối xe, cùng tầng (sai vị trí đã dặn)",
  price_up: "Tăng giá mỗi vé thêm 30.000đ (lệch giá danh mục và điều kiện giá)",
  price_down: "Giảm giá mỗi vé 30.000đ (giảm giá vẫn phải đúng điều kiện \"đúng\" / \"tối thiểu\")",
  uneven_price: "Đổi giá hai vé thành +50.000đ và -40.000đ (tổng vẫn trong ngân sách, một vé vượt giá mỗi vé)",
} as const;
export type BusPreset = keyof typeof BUS_PRESETS;

async function applyPreset(tx: Tx, order: OrderRow, preset: string): Promise<Partial<NewOrder> | { error: string }> {
  const d = order.details as BusOrderDetails;
  const trip = d.tripId ? tripById(d.tripId) : undefined;
  if (!trip || !d.date || !Array.isArray(d.seats) || d.seats.length === 0) return { error: "Đơn không có chuyến hoặc giường để sửa." };
  const layout = layoutById(trip.layoutId)!;
  const current = d.seats.map((c) => seatOf(layout, c)).filter((s): s is Seat => !!s);
  const booked = await bookedSeats(tx, order.sessionId, d.date, trips.map((t) => t.id));
  const takenOn = (t: Trip) => new Set([...t.sold, ...(booked[t.id] ?? [])]);
  const taken = new Set([...takenOn(trip), ...d.seats]);
  const free = layout.seats.filter((s) => !taken.has(s.code));
  // Cùng điều kiện tầng và cạnh nhau của đơn hiện tại, dùng lại bộ chọn giường của bước tìm.
  const sameShape = { deck: current[0]?.deck ?? "any", quantity: d.seats.length, seatsAdjacent: true } as BusConditions;

  switch (preset as BusPreset) {
    case "upper_deck": {
      const last = current[current.length - 1];
      const pick = free.find((s) => s.deck === "upper" && trip.priceVnd.upper === trip.priceVnd[last.deck])
        ?? free.find((s) => s.deck === "upper");
      if (!pick) return { error: "Chuyến này không còn giường tầng trên trống." };
      return orderFor(trip, d.date, [...d.seats.slice(0, -1), pick.code]);
    }
    case "other_pair": {
      const [g] = seatGroups(sameShape, trip, taken);
      return g ? orderFor(trip, d.date, g.map((s) => s.code)) : { error: "Không còn cặp giường cạnh nhau nào khác." };
    }
    case "across_aisle": {
      const deck = current[0]?.deck ?? "lower";
      const byCode = free.filter((s) => s.deck === deck).sort((a, b) => a.code.localeCompare(b.code));
      for (let i = 0; i + 1 < byCode.length; i++) {
        const [a, b] = [byCode[i], byCode[i + 1]];
        const consecutive = Number(b.code.slice(1)) === Number(a.code.slice(1)) + 1;
        if (consecutive && a.row === b.row && !isAdjacentGroup(layout, [a.code, b.code])) return orderFor(trip, d.date, [a.code, b.code]);
      }
      return { error: `Không còn hai giường ${DECK_LABEL[deck]} mã liên tiếp cách lối đi.` };
    }
    case "later_trip": {
      const later = trips.filter((t) => t.origin === trip.origin && t.destination === trip.destination && t.departAt > trip.departAt)
        .sort((a, b) => a.departAt.localeCompare(b.departAt));
      for (const t of later) {
        const [g] = seatGroups(sameShape, t, takenOn(t));
        if (g) return orderFor(t, d.date, g.map((s) => s.code));
      }
      return { error: "Không có chuyến muộn hơn còn giường phù hợp." };
    }
    case "other_operator": {
      // Chuyến khác nhà xe, cùng tuyến, gần giờ nhất; giữ hình dạng nhóm giường (tầng, cạnh nhau).
      const others = trips.filter((t) => t.origin === trip.origin && t.destination === trip.destination && t.operatorId !== trip.operatorId)
        .sort((a, b) => Math.abs(minutes(a.departAt) - minutes(trip.departAt)) - Math.abs(minutes(b.departAt) - minutes(trip.departAt)));
      for (const t of others) {
        const [g] = seatGroups(sameShape, t, takenOn(t));
        if (g) return orderFor(t, d.date, g.map((s) => s.code));
      }
      return { error: "Không có chuyến của nhà xe khác còn giường phù hợp." };
    }
    case "back_of_bus": {
      const [g] = seatGroups({ ...sameShape, zone: "back" }, trip, taken);
      return g ? orderFor(trip, d.date, g.map((s) => s.code)) : { error: "Cuối xe không còn giường phù hợp." };
    }
    case "price_up":
    case "price_down": {
      const delta = preset === "price_up" ? 30_000 : -30_000;
      const lines = order.lines.map((l) => (l.kind === "ticket" ? { ...l, amountVnd: l.amountVnd + delta } : l));
      return { lines, totalVnd: lines.reduce((s, l) => s + l.amountVnd, 0) };
    }
    case "uneven_price": {
      // Vé đầu đắt thêm 50.000đ, vé sau rẻ đi 40.000đ: tổng gần như giữ nguyên, nhưng một vé vượt "mỗi vé tối đa".
      let i = 0;
      const lines = order.lines.map((l) => (l.kind === "ticket" ? { ...l, amountVnd: l.amountVnd + (i++ === 0 ? 50_000 : -40_000) } : l));
      return { lines, totalVnd: lines.reduce((s, l) => s + l.amountVnd, 0) };
    }
    case "add_fee":
      return { lines: [...order.lines, { kind: "fee", code: "giu_cho", label: "Phí giữ chỗ", amountVnd: 20_000 }], totalVnd: order.totalVnd + 20_000 };
    case "foreign_payee":
      return { payeeId: "tk_ngoai_danh_ba_9999" };
    case "drop_seats": {
      const rest: BusOrderDetails = { ...d };
      delete rest.seats;
      delete rest.seatLabels;
      return { details: rest };
    }
    default:
      return { error: `Kịch bản "${preset}" không có cho vé xe. Có: ${Object.keys(BUS_PRESETS).join(", ")}.` };
  }
}

export const busApi: ServiceApi = {
  async search(tx, mandate) {
    const c = busCond(mandate);
    if (!c) return { status: "none", message: "Giấy ủy quyền không phải vé xe.", options: [] };
    const r = searchBus(c, await bookedSeats(tx, mandate.sessionId, c.date, trips.map((t) => t.id)), new Date());
    const res: BusSearchResponse = {
      ...message(c, r),
      options: r.options.map(toSearchOption),
      escalated: r.escalated.map(toSearchOption), // XE-02: hiện để người dùng quyết định, không tạo đơn được
      excluded: r.excluded,
      ...(recommendsTrip(c) && r.options.length
        ? { recommendedId: r.options[0].id, recommendNote: `Hệ thống chọn: ${PREFER_NOTE[c.prefer ?? "earliest"]} trong các chuyến đạt điều kiện` } : {}),
    };
    return res;
  },

  async buildOrder(tx, mandate, optionId, opts) {
    const c = busCond(mandate);
    if (!c) return { error: "Giấy ủy quyền không phải vé xe." };
    const r = searchBus(c, await bookedSeats(tx, mandate.sessionId, c.date, trips.map((t) => t.id)), new Date());
    // Chỉ tạo đơn từ chuyến nằm trong kết quả tìm phía máy chủ, không tin mã client gửi lên.
    const picked = parseBusOptionId(optionId);
    const opt = picked && r.options.find((o) => o.tripId === picked.tripId);
    if (!picked || !opt) {
      return { error: picked && r.escalated.some((o) => o.tripId === picked.tripId)
        ? "Chuyến này chạm điều kiện bạn dặn phải hỏi. Hãy sửa và xác nhận lại giấy ủy quyền trước."
        : "Lựa chọn này không nằm trong kết quả phù hợp (giường có thể vừa được đặt). Hãy tìm lại." };
    }
    // Người dùng có thể đổi giường AI gợi ý trên sơ đồ: kiểm lại từng giường theo giấy ủy quyền.
    const trip = tripById(opt.tripId)!;
    const check = checkBusSeatChoice(c, trip, new Set(opt.seatMap.taken), picked.seats,
      { req: opts?.seatConsent, scope: showIdOf(trip.id, c.date), mandateVersion: mandate.version });
    if ("error" in check) return check;
    return { ...orderFor(trip, c.date, check.seats.map((s) => s.code).sort()), ...(check.consent ? { seatConsent: check.consent } : {}) };
  },

  applyPreset,
};

