// Người dùng tự đổi ghế / giường trái điều kiện vị trí đã dặn (tầng, cạnh nhau, khu vực, cửa sổ / lối đi) và bấm "Có, đổi ghế".
// Sự đồng ý chỉ miễn đúng các quy tắc vị trí đó cho đúng tập ghế đó, đúng chuyến/suất và ngày, đúng phiên bản giấy ủy quyền.
// Không miễn số vé, giá, tuyến, giờ, combo...; nhà cung cấp đổi sang ghế khác thì không còn được miễn (không dùng lại sự đồng ý cũ).
import type { MandateRow, OrderRow, SeatConsent } from "@/db/schema";

/** Quy tắc vị trí người dùng được tự đồng ý đổi: B7 tầng, B8 cạnh nhau, B13 khu vực, B14 cửa sổ/lối đi; M9 cạnh nhau, M15 khu vực. */
export const CONSENTABLE = { bus: ["B7", "B8", "B13", "B14"], movie: ["M9", "M15"] } as const;

export type ConsentRequest = { seats: string[]; rules: string[] };

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("+") === [...b].sort().join("+");

/**
 * Lọc các lỗi vị trí của lựa chọn: lỗi thuộc quy tắc người dùng đã đồng ý (cho đúng tập ghế) thì bỏ qua và ghi vào sự đồng ý;
 * mọi lỗi khác giữ nguyên. Trả về lỗi còn lại và sự đồng ý cần lưu trên đơn (null khi không miễn gì).
 */
export function applyConsent<M extends { rule: string }>(service: "bus" | "movie", mismatches: M[], seats: string[],
  consent: ConsentRequest | undefined, scope: string, mandateVersion: number): { rest: M[]; consent: SeatConsent | null } {
  if (!consent || !sameSet(consent.seats, seats)) return { rest: mismatches, consent: null };
  const allowed = new Set<string>(CONSENTABLE[service].filter((r) => consent.rules.includes(r)));
  const waived = mismatches.filter((m) => allowed.has(m.rule));
  const rest = mismatches.filter((m) => !allowed.has(m.rule));
  if (!waived.length) return { rest, consent: null };
  return { rest, consent: { scope, seats: [...seats].sort(), rules: [...new Set(waived.map((m) => m.rule))].sort(), mandateVersion,
    at: new Date().toISOString() } };
}

/** Quy tắc vị trí `rule` được miễn cho đơn này: đơn mang sự đồng ý đúng phạm vi, đúng tập ghế hiện trên đơn, đúng phiên bản giấy. */
export function consentWaives(mandate: MandateRow, order: OrderRow, rule: string, scope: string, seats: string[]): boolean {
  const c = order.seatConsent;
  return !!c && c.rules.includes(rule) && c.scope === scope && c.mandateVersion === mandate.version && sameSet(c.seats, seats);
}
