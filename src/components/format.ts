// Định dạng hiển thị phía trình duyệt (không import core/normalize để bundle client khỏi kéo danh mục dịch vụ).
import type { Service, Verdict } from "./types";
import { PriceCond, priceLabel } from "@/core/price";

export const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(n)}đ`;

export const SERVICE_LABEL: Record<Service, string> = {
  bus: "Vé xe khách", movie: "Vé xem phim", electricity: "Tiền điện", water: "Tiền nước", mobile_data: "Gói data 4G/5G",
};

export const SERVICE_ICON: Record<Service, string> = { bus: "🚌", movie: "🎬", electricity: "⚡", water: "💧", mobile_data: "📶" };

/** Điều kiện giá (core/price.ts) thành chữ: "≤ 900.000đ", "= 150.000đ", "≥ 100.000đ và < 150.000đ". Chưa đủ (vd "tầm 150k"
 * chưa chọn cách so, khoảng thiếu một đầu) thì trả undefined để tóm tắt không hiện như đã chốt. */
export function budgetLabel(b: unknown): string | undefined {
  const r = PriceCond.safeParse(b);
  return r.success ? priceLabel(r.data) : undefined;
}

export const VERDICT_LABEL: Record<Verdict, string> = { MATCH: "KHỚP", CLARIFY: "CẦN LÀM RÕ", BLOCK: "CHẶN" };

export function dateTime(iso: string): string {
  return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit",
    day: "2-digit", month: "2-digit" }).format(new Date(iso));
}

/** "2026-11-27" -> "Thứ Sáu, 27/11/2026" */
export function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  const wd = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"][d.getUTCDay()];
  return `${wd}, ${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

/** "after:21:00" -> "Sau 21:00 thì hỏi tôi" */
export function escalateLabel(item: string): string {
  const m = item.match(/^after:(\d{2}:\d{2})$/);
  return m ? `Sau ${m[1]} thì hỏi tôi` : item;
}

/** Phiên bản ngôn ngữ của suất chiếu (vé phim). */
export const LANGUAGE_LABEL: Record<string, string> = { subtitled: "Phụ đề", dubbed: "Lồng tiếng", any: "Bản nào cũng được" };

/** Nhãn tiếng Việt cho các khóa trong details của đơn cuối. */
export const DETAIL_LABEL: Record<string, string> = {
  tripId: "Mã chuyến", date: "Ngày", departAt: "Giờ chạy", operatorName: "Nhà xe", seats: "Mã ghế/giường", seatLabels: "Vị trí ghế/giường",
  showId: "Suất chiếu", movieName: "Phim", cinemaName: "Rạp", startAt: "Giờ chiếu", language: "Phiên bản", format: "Định dạng",
  service: "Dịch vụ", providerId: "Đơn vị thu", customerCode: "Mã khách hàng", billCode: "Mã hóa đơn", period: "Kỳ hóa đơn", billCodes: "Mã hóa đơn", periods: "Kỳ hóa đơn",
  contactId: "Liên hệ", subscriberId: "Thuê bao", msisdnMasked: "Số nhận data", carrierId: "Nhà mạng", packageId: "Mã gói",
  termsVersion: "Phiên bản điều khoản", quota: "Dung lượng", days: "Thời hạn (ngày)", autoRenew: "Tự gia hạn",
};

export function detailValue(key: string, v: unknown): string {
  if (v === undefined || v === null || v === "") return "— (thiếu)";
  if (key === "autoRenew") return v ? "Có" : "Không, mua một lần";
  if (key === "language" && typeof v === "string") return LANGUAGE_LABEL[v] ?? v;
  if (key === "service" && typeof v === "string" && v in SERVICE_LABEL) return SERVICE_LABEL[v as Service];
  if (key === "period" && typeof v === "string" && /^\d{4}-\d{2}$/.test(v)) return `${v.slice(5)}/${v.slice(0, 4)}`;
  if (key === "periods" && Array.isArray(v)) return v.map((x) => detailValue("period", x)).join(", ");
  if (key === "date" && typeof v === "string") return dayLabel(v);
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Tên trường trên thẻ ủy quyền (khớp khóa conditions và đường dẫn Zod trong `missing`). */
export const FIELD_LABEL: Record<string, string> = {
  service: "Dịch vụ", budget: "Điều kiện giá", "budget.amountVnd": "Điều kiện giá", "budget.op": "Cách so giá",
  "budget.min": "Giá thấp nhất", "budget.max": "Khoảng giá", unitPrice: "Giá mỗi vé", "unitPrice.max": "Khoảng giá mỗi vé",
  pendingPrice: "Giá áp cho mỗi vé hay tổng tiền",
  origin: "Điểm đi", destination: "Điểm đến", date: "Ngày", departFrom: "Khởi hành từ", departTo: "Khởi hành đến",
  quantity: "Số vé", seatsAdjacent: "Ghế cạnh nhau", deck: "Tầng", operatorIds: "Nhà xe",
  zone: "Khu vực ghế", position: "Cửa sổ / lối đi", seatNote: "Yêu cầu vị trí khác", format: "Định dạng",
  movieId: "Phim", cinemaIds: "Rạp", timeFrom: "Suất từ", timeTo: "Suất đến", language: "Ngôn ngữ", noCombo: "Không combo",
  placeId: "Địa điểm", period: "Kỳ hóa đơn", billCodes: "Hóa đơn cần trả",
  contactId: "Người nhận data", subscriberId: "Số thuê bao", days: "Số ngày", allocation: "Cách tính dung lượng", gb: "Dung lượng (GB)",
  network: "Loại mạng", autoRenew: "Gia hạn", scope: "Phạm vi", escalateIf: "Dặn phải hỏi",
  arriveBy: "Đến nơi trước", prefer: "Ưu tiên khi có nhiều lựa chọn", genres: "Thể loại", excludeGenres: "Trừ thể loại", autoPick: "Hệ thống tự chọn",
};
