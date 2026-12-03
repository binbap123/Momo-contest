// "Vì sao phù hợp" (đặc tả 7.3: nguồn và lý do phù hợp / bị loại): mỗi điều kiện đã dặn mà lựa chọn đạt, ghi giá trị thực tế
// so với điều kiện. Sinh cùng chỗ với các quy tắc loại lựa chọn (services/*/search.ts), giao diện chỉ hiển thị.
import { formatVnd } from "./normalize";
import { OP_SYMBOL, priceLabel, type PriceCond } from "./price";

/** key: nhận diện mục (vd "seats" để giao diện thay bằng ghế người dùng tự chọn). */
export type Fit = { key: string; label: string; detail: string };

/** "2026-12-04" -> "04/12/2026" */
export const dateVN = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** label: "Tổng tiền" (xe, phim), "Giá gói" (data), "Hạn mức" (điện/nước). Chỉ gọi khi số tiền đã đạt điều kiện (priceOk). */
export function budgetFit(total: number, b: PriceCond, label = "Tổng tiền"): Fit {
  return { key: "total", label, detail: satisfied(total, b) };
}

/** "840.000đ ≤ ngân sách 900.000đ", "900.000đ = 900.000đ", "120.000đ trong khoảng ≥ 100.000đ và ≤ 150.000đ". */
function satisfied(amount: number, c: PriceCond): string {
  if (c.op === "range") return `${formatVnd(amount)} trong khoảng ${priceLabel(c)}`;
  return `${formatVnd(amount)} ${OP_SYMBOL[c.op]} ${c.op === "lt" || c.op === "lte" ? "ngân sách " : ""}${formatVnd(c.amountVnd)}`;
}

/** Giá từng vé đều đạt điều kiện mỗi vé. */
export function unitFit(prices: number[], u: PriceCond): Fit {
  const list = [...new Set(prices)].map(formatVnd).join(", ");
  return { key: "unit", label: "Mỗi vé", detail: u.op === "range" ? `${list} trong khoảng ${priceLabel(u)}` : `${list}, mỗi vé ${priceLabel(u)}` };
}

/** Giờ trong khung đã dặn; khung cả ngày thì ghi "không giới hạn giờ". */
export function timeFit(label: string, at: string, from: string, to: string): Fit {
  const all = from === "00:00" && to === "23:59";
  return { key: "time", label, detail: all ? `${at} (không giới hạn khung giờ)` : `${at}, trong khung ${from}–${to}` };
}

/** Mốc "phải hỏi" (after:HH:MM) mà lựa chọn chưa chạm. */
export function escalateFits(escalateIf: string[], at: string): Fit[] {
  return escalateIf.map((e) => e.match(/^after:(\d{2}:\d{2})$/)?.[1]).filter((t): t is string => !!t)
    .map((t) => ({ key: "escalate", label: "Dặn phải hỏi", detail: `${at} trước mốc ${t}, không cần hỏi lại` }));
}

/** Nhãn ngắn của điều kiện bị loại (theo trường của Mismatch), để tóm tắt "điều kiện chưa đáp ứng". */
const UNMET_LABEL: Record<string, string> = {
  total: "ngân sách / điều kiện tổng tiền", unit: "giá mỗi vé", "package.price": "giá gói", departAt: "giờ khởi hành", startAt: "giờ chiếu", arriveBy: "giờ đến",
  seats: "ghế còn trống", "seats.deck": "tầng", "seats.adjacent": "ghế cạnh nhau", "seats.zone": "khu vực ghế", "seats.position": "cửa sổ / lối đi",
  language: "phiên bản ngôn ngữ", format: "định dạng", "movie.genre": "thể loại phim", operator: "nhà xe",
  "package.quota": "dung lượng", "package.days": "thời hạn", "package.network": "loại mạng", "package.scope": "phạm vi",
  "package.region": "vùng dùng", "package.autoRenew": "không tự gia hạn", "package.carrier": "nhà mạng", "package.eligibleTypes": "loại thuê bao",
};

/**
 * Không có phương án nào: nêu ngắn các điều kiện làm loại nhiều phương án nhất, và nói rõ ví không tự nới điều kiện
 * (không tăng ngân sách, đổi ngày, bỏ loại trừ...). Người dùng tự quyết định sửa điều kiện nào trên giấy ủy quyền.
 */
export function unmetSummary(excluded: { reasons: { field: string }[] }[]): string {
  const count = new Map<string, number>();
  for (const x of excluded) {
    for (const l of new Set(x.reasons.map((r) => UNMET_LABEL[r.field] ?? null).filter((v): v is string => !!v))) count.set(l, (count.get(l) ?? 0) + 1);
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l, n]) => `${l} (${n})`);
  return (top.length ? ` Điều kiện chưa đáp ứng: ${top.join(", ")}.` : "")
    + " Ví không tự nới điều kiện; nếu muốn, hãy sửa điều kiện trên giấy ủy quyền rồi xác nhận lại.";
}
