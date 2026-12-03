// Quy tắc vé xe khách. Ca nghiệm thu: OK-01, XE-01, XE-02, CH-04 (đặc tả 4.1 và mục 8).
// Đơn cuối được đối chiếu với giấy ủy quyền VÀ danh mục phía máy chủ: nhà cung cấp có thể ghi bất cứ gì vào details,
// nên giờ chạy, tầng, vị trí và giá của giường luôn đọc lại từ services/bus/data.ts.
import { and, eq, inArray, sql } from "drizzle-orm";
import { seatBookings, type OrderRow } from "@/db/schema";
import type { LiveHooks, Rule, Violation } from "@/core/verify";
import { formatVnd } from "@/core/normalize";
import { consentWaives } from "@/core/seat-consent";
import {
  type Layout, type Seat, type Trip, layoutById, salesClosed, operatorById, operators, seatLabel, seatOf, showIdOf, tripById,
} from "./data";
import {
  type BusConditions, type Mismatch, departedMismatch, escalateHits, seatMismatches, tripMismatches, unknownEscalates,
} from "./search";

/** Phần details của đơn xe (do buildOrder dựng; bảng nhà cung cấp có thể sửa). */
export type BusOrderDetails = {
  tripId?: string;
  date?: string;          // YYYY-MM-DD, ngày khởi hành
  seats?: string[];       // mã giường thực tế trên đơn (CH-04: phải hiện khi duyệt)
  seatLabels?: string[];  // để hiển thị, quy tắc không tin trường này
  departAt?: string;
  operatorName?: string;
};

const REQUIRED = ["tripId", "date", "seats"] as const;

const details = (o: OrderRow) => (o.details ?? {}) as BusOrderDetails;
const block = (m: Mismatch): Violation => ({ ...m, level: "BLOCK" });

function cond(ctx: Parameters<Rule>[0]): BusConditions | null {
  const c = ctx.mandate.conditions;
  return c.service === "bus" ? c : null;
}

/** Bối cảnh đã đọc lại từ danh mục; null nếu đơn thiếu dữ liệu hoặc mã chuyến/giường không có thật (B0/B1 báo). */
function scope(ctx: Parameters<Rule>[0]): { c: BusConditions; trip: Trip; layout: Layout; seats: Seat[]; d: BusOrderDetails } | null {
  const c = cond(ctx);
  if (!c) return null;
  const d = details(ctx.order);
  if (!d.tripId || !d.date || !Array.isArray(d.seats) || d.seats.length === 0) return null;
  const trip = tripById(d.tripId);
  const layout = trip && layoutById(trip.layoutId);
  if (!trip || !layout) return null;
  const seats = d.seats.map((code) => seatOf(layout, code));
  if (seats.some((s) => !s)) return null;
  return { c, trip, layout, seats: seats as Seat[], d };
}

/** Một quy tắc từ phép so chuyến dùng chung với bước tìm, chọn theo mã. */
const tripRule = (code: string): Rule => (ctx) => {
  const s = scope(ctx);
  const m = s && tripMismatches(s.c, s.trip).find((x) => x.rule === code);
  return m ? block(m) : null;
};

/** Một quy tắc từ phép so giường dùng chung với bước tìm, chọn theo mã. */
const seatRule = (code: string): Rule => (ctx) => {
  const s = scope(ctx);
  const m = s && seatMismatches(s.c, s.layout, s.seats).find((x) => x.rule === code);
  // Người dùng đã đồng ý đổi đúng các giường đang có trên đơn (đúng phiên bản giấy ủy quyền): quy tắc vị trí này được miễn.
  if (m && consentWaives(ctx.mandate, ctx.order, code, showIdOf(s.trip.id, s.d.date!), s.d.seats!)) return null;
  return m ? block(m) : null;
};

export const busRules: Rule[] = [
  // B0: đơn thiếu dữ liệu để đối chiếu -> CẦN LÀM RÕ (đặc tả mục 6)
  (ctx) => {
    if (!cond(ctx)) return null;
    const d = details(ctx.order);
    const missing = REQUIRED.filter((k) => (k === "seats" ? !Array.isArray(d.seats) || d.seats.length === 0 : !d[k]));
    if (missing.length === 0) return null;
    return { rule: "B0", level: "CLARIFY", field: "details", expected: "đủ mã chuyến, ngày đi, mã giường",
      actual: `thiếu ${missing.join(", ")}`,
      reason: `Đơn cuối thiếu dữ liệu để đối chiếu vé (${missing.join(", ")}). Cần nhà xe gửi bổ sung.` };
  },
  // B1: mã chuyến và mã giường phải có trong danh mục
  (ctx) => {
    if (!cond(ctx)) return null;
    const d = details(ctx.order);
    if (!d.tripId || !Array.isArray(d.seats)) return null;
    const trip = tripById(d.tripId);
    if (!trip) return block({ rule: "B1", field: "tripId", expected: "chuyến có trong danh mục", actual: d.tripId,
      reason: "Mã chuyến trên đơn không có trong danh mục nhà xe." });
    const layout = layoutById(trip.layoutId)!;
    const unknown = d.seats.filter((code) => !seatOf(layout, code));
    if (unknown.length) return block({ rule: "B1", field: "seats", expected: "giường có trên sơ đồ chuyến", actual: unknown.join(", "),
      reason: `Giường ${unknown.join(", ")} không có trên sơ đồ chuyến ${trip.departAt}.` });
    if (new Set(d.seats).size !== d.seats.length) return block({ rule: "B1", field: "seats", expected: "mỗi giường một lần",
      actual: d.seats.join(", "), reason: "Một giường xuất hiện hai lần trên đơn." });
    return null;
  },
  // B2 tuyến, B4 giờ chạy, B5 nhà xe: dùng chung phép so với bước tìm
  tripRule("B2"),
  tripRule("B4"),
  tripRule("B5"),
  // B17: giờ đến muộn nhất người dùng dặn ("đến trước 8 giờ")
  tripRule("B17"),
  // B3: đúng ngày đi
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.d.date === s.c.date) return null;
    return block({ rule: "B3", field: "date", expected: s.c.date, actual: s.d.date!,
      reason: `Vé trên đơn đi ngày ${s.d.date}, giấy ủy quyền là ngày ${s.c.date}.` });
  },
  // B16: chuyến đã khởi hành hoặc đã ngừng bán (so với lúc kiểm tra; pay() chạy lại ngay trước khi trừ tiền)
  (ctx) => {
    const s = scope(ctx);
    if (!s || !salesClosed(s.d.date!, s.trip.departAt, ctx.now)) return null;
    return block(departedMismatch(s.d.date!, s.trip.departAt, ctx.now));
  },
  // B6: đúng số vé
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.seats.length === s.c.quantity) return null;
    return block({ rule: "B6", field: "quantity", expected: `${s.c.quantity} vé`, actual: `${s.seats.length} vé`,
      reason: `Đơn có ${s.seats.length} giường, giấy ủy quyền là ${s.c.quantity} vé.` });
  },
  // B7 đúng tầng (XE-01), B8 giường cạnh nhau theo danh mục cặp kề nhau (không theo mã liên tiếp)
  seatRule("B7"),
  seatRule("B8"),
  // B13 khu vực đầu/giữa/cuối xe, B14 cạnh cửa sổ/lối đi (đặc tả 4.1: "vị trí nếu người dùng có dặn")
  seatRule("B13"),
  seatRule("B14"),
  // B9: mỗi giường đúng một dòng vé, đúng giá danh mục; ngoài phí (C4 xử lý) không có món nào khác
  (ctx) => {
    const s = scope(ctx);
    if (!s) return null;
    const lines = ctx.order.lines.filter((l) => l.kind !== "fee");
    const tickets = lines.filter((l) => l.kind === "ticket");
    const expected = s.seats.map((x) => `${x.code} ${formatVnd(s.trip.priceVnd[x.deck])}`).join(", ");
    const actual = lines.map((l) => `${l.kind}:${l.code ?? l.label} ${formatVnd(l.amountVnd)}`).join(", ") || "không có";
    const ok = lines.length === tickets.length && tickets.length === s.seats.length
      && s.seats.every((x) => tickets.some((t) => t.code === x.code && t.amountVnd === s.trip.priceVnd[x.deck]))
      && new Set(tickets.map((t) => t.code)).size === tickets.length;
    return ok ? null : block({ rule: "B9", field: "lines", expected, actual,
      reason: "Dòng tiền trên đơn không khớp giường và giá vé trong danh mục của chuyến." });
  },
  // B10: tiền về đúng nhà xe chạy chuyến (C3 đã chặn người nhận ngoài danh bạ; ở đây là nhà xe khác)
  (ctx) => {
    const s = scope(ctx);
    if (!s) return null;
    const payee = operatorById(s.trip.operatorId)?.payeeId;
    const isBusPayee = operators.some((o) => o.payeeId === ctx.order.payeeId);
    if (ctx.order.payeeId === payee || !isBusPayee) return null;
    return block({ rule: "B10", field: "payee", expected: payee ?? "", actual: ctx.order.payeeId,
      reason: `Người nhận tiền không phải ${operatorById(s.trip.operatorId)?.name}, nhà xe chạy chuyến này.` });
  },
  // B11: chuyến chạm điều kiện "phải hỏi" của người dùng (XE-02: sau 21 giờ thì hỏi) -> CẦN LÀM RÕ
  (ctx) => {
    const s = scope(ctx);
    if (!s) return null;
    const hits = escalateHits(s.c, s.trip);
    if (hits.length === 0) return null;
    return { rule: "B11", level: "CLARIFY", field: "departAt", expected: `không sau ${hits[0]} (người dùng dặn phải hỏi)`,
      actual: s.trip.departAt, reason: `Chuyến chạy lúc ${s.trip.departAt}, sau ${hits[0]}. Bạn đã dặn phải hỏi trước khi chọn chuyến này.` };
  },
  // B12: điều kiện "phải hỏi" mà máy không tự kiểm được -> CẦN LÀM RÕ
  (ctx) => {
    const c = cond(ctx);
    const unknown = c ? unknownEscalates(c) : [];
    if (unknown.length === 0) return null;
    return { rule: "B12", level: "CLARIFY", field: "escalateIf", expected: "điều kiện máy kiểm được", actual: unknown.join("; "),
      reason: `Không tự kiểm được điều kiện "${unknown.join("; ")}". Hãy sửa yêu cầu hoặc xác nhận lại với người dùng.` };
  },
  // B15: yêu cầu vị trí máy không tự kiểm được (vd "gần nhà vệ sinh") -> CẦN LÀM RÕ, không bỏ qua âm thầm (đặc tả mục 3)
  (ctx) => {
    const c = cond(ctx);
    if (!c?.seatNote) return null;
    return { rule: "B15", level: "CLARIFY", field: "seatNote", expected: "yêu cầu vị trí máy kiểm được", actual: c.seatNote,
      reason: `Không tự kiểm được yêu cầu vị trí "${c.seatNote}". Hãy bỏ hoặc sửa yêu cầu này trên giấy ủy quyền rồi xác nhận lại.` };
  },
];

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction. */
export const live: LiveHooks = {
  // Giường còn trống: không nằm trong giường đã bán sẵn và chưa được đặt trong phiên.
  recheck: async (tx, order) => {
    const d = details(order);
    const trip = d.tripId ? tripById(d.tripId) : undefined;
    if (!trip || !d.date || !Array.isArray(d.seats) || d.seats.length === 0) return { ok: true, violations: [] }; // B0/B1 đã báo
    const showId = showIdOf(trip.id, d.date);
    // Khoá theo chuyến của phiên: hai đơn đặt trùng giường phải xếp hàng, đơn sau đọc thấy giường đơn trước vừa đặt.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${order.sessionId}:${showId}`}))`);
    const rows = await tx.select({ seatCode: seatBookings.seatCode }).from(seatBookings).where(and(
      eq(seatBookings.sessionId, order.sessionId), eq(seatBookings.showId, showId), inArray(seatBookings.seatCode, d.seats)));
    const taken = [...new Set([...d.seats.filter((x) => trip.sold.includes(x)), ...rows.map((r) => r.seatCode)])];
    if (taken.length === 0) return { ok: true, violations: [] };
    const layout = layoutById(trip.layoutId)!;
    return { ok: false, violations: [{ rule: "L1", level: "BLOCK", field: "seats", expected: "giường còn trống",
      actual: taken.map((x) => { const s = seatOf(layout, x); return s ? seatLabel(s) : x; }).join(", "),
      reason: `Giường ${taken.join(", ")} của chuyến ${trip.departAt} ngày ${d.date} đã có người đặt.` }] };
  },
  // Ghi giường đã đặt. UNIQUE(session_id, show_id, seat_code) chặn bán một giường hai lần.
  fulfil: async (tx, order, transactionId) => {
    const d = details(order);
    const showId = showIdOf(d.tripId!, d.date!);
    await tx.insert(seatBookings).values(d.seats!.map((seatCode) => ({ sessionId: order.sessionId, showId, seatCode, transactionId })));
  },
};
