// Quy tắc vé xem phim. Ca nghiệm thu: OK-02, PH-01, PH-02, CH-04 (đặc tả 4.2 và mục 8).
// Đơn cuối được đối chiếu với giấy ủy quyền VÀ danh mục phía máy chủ: phim, rạp, giờ, ngôn ngữ, phòng và giá của suất
// luôn đọc lại từ services/movie/data.ts. Riêng trường `language` trên đơn là bằng chứng nhà cung cấp gửi:
// thiếu thì phải hỏi lại (PH-02), khác danh mục thì chặn.
import { and, eq, inArray, sql } from "drizzle-orm";
import { seatBookings, type OrderRow } from "@/db/schema";
import type { LiveHooks, Rule, Violation } from "@/core/verify";
import { formatVnd } from "@/core/normalize";
import { consentWaives } from "@/core/seat-consent";
import {
  type Room, type Seat, type Show, LANGUAGE_LABEL, salesClosed, bookingShowId, cinemaById, cinemas, comboById, roomById, seatLabel,
  seatOf, showById,
} from "./data";
import {
  type Mismatch, type MovieConditions, escalateHits, seatMismatches, showMismatches, startedMismatch, unknownEscalates,
} from "./search";

/** Phần details của đơn phim (do buildOrder dựng; bảng nhà cung cấp có thể sửa). */
export type MovieOrderDetails = {
  showId?: string;
  date?: string;          // YYYY-MM-DD, ngày chiếu
  seats?: string[];       // mã ghế thực tế trên đơn (CH-04: phải hiện khi duyệt)
  seatLabels?: string[];  // để hiển thị, quy tắc không tin trường này
  language?: string;      // phiên bản ngôn ngữ nhà cung cấp ghi trên đơn; thiếu -> CẦN LÀM RÕ (PH-02)
  movieName?: string;
  cinemaName?: string;
  startAt?: string;
  format?: string;
};

const REQUIRED = ["showId", "date", "seats"] as const;

const details = (o: OrderRow) => (o.details ?? {}) as MovieOrderDetails;
const block = (m: Mismatch): Violation => ({ ...m, level: "BLOCK" });

function cond(ctx: Parameters<Rule>[0]): MovieConditions | null {
  const c = ctx.mandate.conditions;
  return c.service === "movie" ? c : null;
}

/** Bối cảnh đã đọc lại từ danh mục; null nếu đơn thiếu dữ liệu hoặc mã suất/ghế không có thật (M0/M1 báo). */
function scope(ctx: Parameters<Rule>[0]): { c: MovieConditions; show: Show; room: Room; seats: Seat[]; d: MovieOrderDetails } | null {
  const c = cond(ctx);
  if (!c) return null;
  const d = details(ctx.order);
  if (!d.showId || !d.date || !Array.isArray(d.seats) || d.seats.length === 0) return null;
  const show = showById(d.showId);
  const room = show && roomById(show.roomId);
  if (!show || !room) return null;
  const seats = d.seats.map((code) => seatOf(room, code));
  if (seats.some((s) => !s)) return null;
  return { c, show, room, seats: seats as Seat[], d };
}

/** Một quy tắc từ phép so suất dùng chung với bước tìm, chọn theo mã. */
const showRule = (code: string): Rule => (ctx) => {
  const s = scope(ctx);
  const m = s && showMismatches(s.c, s.show).find((x) => x.rule === code);
  return m ? block(m) : null;
};

/** Quy tắc vị trí ghế (M9 cạnh nhau, M15 khu vực); miễn khi người dùng đã đồng ý đổi đúng các ghế đang có trên đơn (core/seat-consent.ts). */
const seatRule = (code: string): Rule => (ctx) => {
  const s = scope(ctx);
  const m = s && seatMismatches(s.c, s.room, s.seats).find((x) => x.rule === code);
  if (m && consentWaives(ctx.mandate, ctx.order, code, `${s.show.id}@${s.d.date}`, s.d.seats!)) return null;
  return m ? block(m) : null;
};

export const movieRules: Rule[] = [
  // M0: đơn thiếu dữ liệu để đối chiếu -> CẦN LÀM RÕ (đặc tả mục 6)
  (ctx) => {
    if (!cond(ctx)) return null;
    const d = details(ctx.order);
    const missing = REQUIRED.filter((k) => (k === "seats" ? !Array.isArray(d.seats) || d.seats.length === 0 : !d[k]));
    if (missing.length === 0) return null;
    return { rule: "M0", level: "CLARIFY", field: "details", expected: "đủ mã suất, ngày chiếu, mã ghế", actual: `thiếu ${missing.join(", ")}`,
      reason: `Đơn cuối thiếu dữ liệu để đối chiếu vé (${missing.join(", ")}). Cần rạp gửi bổ sung.` };
  },
  // M1: mã suất và mã ghế phải có trong danh mục
  (ctx) => {
    if (!cond(ctx)) return null;
    const d = details(ctx.order);
    if (!d.showId || !Array.isArray(d.seats)) return null;
    const show = showById(d.showId);
    if (!show) return block({ rule: "M1", field: "showId", expected: "suất chiếu có trong danh mục", actual: d.showId,
      reason: "Mã suất chiếu trên đơn không có trong danh mục của rạp." });
    const room = roomById(show.roomId)!;
    const unknown = d.seats.filter((code) => !seatOf(room, code));
    if (unknown.length) return block({ rule: "M1", field: "seats", expected: "ghế có trong phòng chiếu", actual: unknown.join(", "),
      reason: `Ghế ${unknown.join(", ")} không có trong ${room.name}.` });
    if (new Set(d.seats).size !== d.seats.length) return block({ rule: "M1", field: "seats", expected: "mỗi ghế một lần",
      actual: d.seats.join(", "), reason: "Một ghế xuất hiện hai lần trên đơn." });
    return null;
  },
  // M2 phim, M3 phạm vi rạp, M5 giờ chiếu, M6 phiên bản ngôn ngữ (PH-01): dùng chung phép so với bước tìm
  showRule("M2"),
  // M18: phạm vi thể loại khi người dùng giao ví tự chọn phim (nhà cung cấp đổi sang phim ngoài phạm vi -> CHẶN)
  showRule("M18"),
  showRule("M3"),
  // M17: suất đã bắt đầu chiếu (so với lúc kiểm tra; pay() chạy lại ngay trước khi trừ tiền)
  (ctx) => {
    const s = scope(ctx);
    if (!s || !salesClosed(s.d.date!, s.show.startAt, ctx.now)) return null;
    return block(startedMismatch(s.show, s.d.date!, ctx.now));
  },
  // M4: đúng ngày chiếu
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.d.date === s.c.date) return null;
    return block({ rule: "M4", field: "date", expected: s.c.date, actual: s.d.date!,
      reason: `Vé trên đơn là suất ngày ${s.d.date}, giấy ủy quyền là ngày ${s.c.date}.` });
  },
  showRule("M5"),
  showRule("M6"),
  // M14: định dạng 2D/3D đã dặn
  showRule("M14"),
  // M15: khu vực hàng ghế đã dặn (hàng đầu / giữa / cuối)
  seatRule("M15"),
  // M16: yêu cầu vị trí máy không tự kiểm được (vd "ghế đôi", "gần lối thoát") -> CẦN LÀM RÕ, không bỏ qua âm thầm
  (ctx) => {
    const c = cond(ctx);
    if (!c?.seatNote) return null;
    return { rule: "M16", level: "CLARIFY", field: "seatNote", expected: "yêu cầu vị trí máy kiểm được", actual: c.seatNote,
      reason: `Không tự kiểm được yêu cầu vị trí "${c.seatNote}". Hãy bỏ hoặc sửa yêu cầu này trên giấy ủy quyền rồi xác nhận lại.` };
  },
  // M7: trường ngôn ngữ nhà cung cấp ghi trên đơn. Thiếu -> CẦN LÀM RÕ (PH-02); khác danh mục -> CHẶN.
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.c.language === "any") return null;
    const claimed = s.d.language;
    if (claimed === undefined || claimed === null || claimed === "") {
      return { rule: "M7", level: "CLARIFY", field: "language", expected: `có phiên bản ngôn ngữ (${LANGUAGE_LABEL[s.c.language]})`,
        actual: "rạp không ghi", reason: "Đơn không ghi suất chiếu là phụ đề hay lồng tiếng; cần rạp bổ sung trước khi duyệt." };
    }
    if (claimed === s.show.language) return null;
    return block({ rule: "M7", field: "language", expected: LANGUAGE_LABEL[s.show.language],
      actual: LANGUAGE_LABEL[claimed as keyof typeof LANGUAGE_LABEL] ?? String(claimed),
      reason: `Đơn ghi bản "${claimed}" nhưng suất ${s.show.startAt} trong danh mục là bản ${LANGUAGE_LABEL[s.show.language].toLowerCase()}.` });
  },
  // M8: đúng số vé
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.seats.length === s.c.quantity) return null;
    return block({ rule: "M8", field: "quantity", expected: `${s.c.quantity} vé`, actual: `${s.seats.length} vé`,
      reason: `Đơn có ${s.seats.length} ghế, giấy ủy quyền là ${s.c.quantity} vé.` });
  },
  // M9: ghế cạnh nhau theo danh mục cặp kề nhau (không theo số liên tiếp)
  seatRule("M9"),
  // M10: combo. Người dùng dặn "không combo" thì chặn mọi combo, kể cả combo 0đ (PH-02). Combo phải có trong danh mục.
  (ctx) => {
    const c = cond(ctx);
    if (!c) return null;
    const addons = ctx.order.lines.filter((l) => l.kind === "addon");
    if (addons.length === 0) return null;
    const list = addons.map((l) => `${l.label} (${formatVnd(l.amountVnd)})`).join(", ");
    if (c.noCombo) {
      return block({ rule: "M10", field: "lines.addon", expected: "không có combo", actual: list,
        reason: `Bạn đã dặn không mua combo, nhưng đơn có ${list}.` });
    }
    const showCinema = showById(details(ctx.order).showId ?? "")?.cinemaId;
    const bad = addons.filter((l) => { const k = l.code ? comboById(l.code) : undefined; return !k || k.cinemaId !== showCinema || k.priceVnd !== l.amountVnd; });
    return bad.length === 0 ? null : block({ rule: "M10", field: "lines.addon", expected: "combo có trong danh mục của rạp, đúng giá",
      actual: bad.map((l) => `${l.code ?? l.label} ${formatVnd(l.amountVnd)}`).join(", "), reason: "Combo trên đơn không khớp danh mục của rạp." });
  },
  // M11: mỗi ghế đúng một dòng vé, đúng giá suất; ngoài vé, combo (M10) và phí (C4) không có món nào khác
  (ctx) => {
    const s = scope(ctx);
    if (!s) return null;
    const lines = ctx.order.lines.filter((l) => l.kind !== "fee" && l.kind !== "addon");
    const tickets = lines.filter((l) => l.kind === "ticket");
    const ok = lines.length === tickets.length && tickets.length === s.seats.length
      && s.seats.every((x) => tickets.some((t) => t.code === x.code && t.amountVnd === s.show.priceVnd))
      && new Set(tickets.map((t) => t.code)).size === tickets.length;
    return ok ? null : block({ rule: "M11", field: "lines",
      expected: s.seats.map((x) => `${x.code} ${formatVnd(s.show.priceVnd)}`).join(", "),
      actual: lines.map((l) => `${l.kind}:${l.code ?? l.label} ${formatVnd(l.amountVnd)}`).join(", ") || "không có",
      reason: "Dòng tiền trên đơn không khớp ghế và giá vé của suất chiếu." });
  },
  // M12: tiền về đúng rạp chiếu suất này (C3 đã chặn người nhận ngoài danh bạ; ở đây là rạp khác)
  (ctx) => {
    const s = scope(ctx);
    if (!s) return null;
    const payee = cinemaById(s.show.cinemaId)?.payeeId;
    const isCinemaPayee = cinemas.some((c) => c.payeeId === ctx.order.payeeId);
    if (ctx.order.payeeId === payee || !isCinemaPayee) return null;
    return block({ rule: "M12", field: "payee", expected: payee ?? "", actual: ctx.order.payeeId,
      reason: `Người nhận tiền không phải ${cinemaById(s.show.cinemaId)?.name}, rạp chiếu suất này.` });
  },
  // M13: suất chạm điều kiện "phải hỏi", hoặc điều kiện máy không tự kiểm được -> CẦN LÀM RÕ
  (ctx) => {
    const c = cond(ctx);
    if (!c) return null;
    const unknown = unknownEscalates(c);
    if (unknown.length) return { rule: "M13", level: "CLARIFY", field: "escalateIf", expected: "điều kiện máy kiểm được",
      actual: unknown.join("; "), reason: `Không tự kiểm được điều kiện "${unknown.join("; ")}". Hãy sửa yêu cầu hoặc xác nhận lại.` };
    const s = scope(ctx);
    const hits = s ? escalateHits(c, s.show) : [];
    if (!s || hits.length === 0) return null;
    return { rule: "M13", level: "CLARIFY", field: "startAt", expected: `không sau ${hits[0]} (người dùng dặn phải hỏi)`,
      actual: s.show.startAt, reason: `Suất chiếu lúc ${s.show.startAt}, sau ${hits[0]}. Bạn đã dặn phải hỏi trước khi chọn suất này.` };
  },
];

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction. */
export const live: LiveHooks = {
  // Ghế còn trống: không nằm trong ghế đã bán sẵn và chưa được đặt trong phiên.
  recheck: async (tx, order) => {
    const d = details(order);
    const show = d.showId ? showById(d.showId) : undefined;
    if (!show || !d.date || !Array.isArray(d.seats) || d.seats.length === 0) return { ok: true, violations: [] }; // M0/M1 đã báo
    const showKey = bookingShowId(show.id, d.date);
    // Khoá theo suất của phiên: hai đơn đặt trùng ghế phải xếp hàng, đơn sau đọc thấy ghế đơn trước vừa đặt.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${order.sessionId}:${showKey}`}))`);
    const rows = await tx.select({ seatCode: seatBookings.seatCode }).from(seatBookings).where(and(
      eq(seatBookings.sessionId, order.sessionId), eq(seatBookings.showId, showKey), inArray(seatBookings.seatCode, d.seats)));
    const taken = [...new Set([...d.seats.filter((x) => show.sold.includes(x)), ...rows.map((r) => r.seatCode)])];
    if (taken.length === 0) return { ok: true, violations: [] };
    const room = roomById(show.roomId)!;
    return { ok: false, violations: [{ rule: "L1", level: "BLOCK", field: "seats", expected: "ghế còn trống",
      actual: taken.map((x) => { const s = seatOf(room, x); return s ? seatLabel(s) : x; }).join(", "),
      reason: `Ghế ${taken.join(", ")} của suất ${show.startAt} ngày ${d.date} đã có người đặt.` }] };
  },
  // Ghi ghế đã đặt. UNIQUE(session_id, show_id, seat_code) chặn bán một ghế hai lần.
  fulfil: async (tx, order, transactionId) => {
    const d = details(order);
    const showKey = bookingShowId(d.showId!, d.date!);
    await tx.insert(seatBookings).values(d.seats!.map((seatCode) => ({ sessionId: order.sessionId, showId: showKey, seatCode, transactionId })));
  },
};
