// "Vì sao phù hợp" (đặc tả 7.3: nguồn và lý do phù hợp / bị loại): mỗi điều kiện đã dặn mà lựa chọn đạt, ghi giá trị thực tế
// so với điều kiện. Sinh cùng chỗ với các quy tắc loại lựa chọn (services/*/search.ts), giao diện chỉ hiển thị.
import { formatVnd } from "./normalize";

/** key: nhận diện mục (vd "seats" để giao diện thay bằng ghế người dùng tự chọn). */
export type Fit = { key: string; label: string; detail: string };

/** "2026-12-04" -> "04/12/2026" */
export const dateVN = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function budgetFit(total: number, b: { op: "lte" | "lt"; amountVnd: number }): Fit {
  return { key: "total", label: "Tổng tiền", detail: `${formatVnd(total)} ${b.op === "lte" ? "≤" : "<"} ngân sách ${formatVnd(b.amountVnd)}` };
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
