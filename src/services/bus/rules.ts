import type { LiveHooks, Rule } from "@/core/verify";

/** TODO (Bước 6): quy tắc xe khách: đúng tuyến, giờ chạy trong khung, đúng số vé, ghế liền nhau, đúng tầng, escalateIf -> CLARIFY. Ca: OK-01, XE-01, XE-02, CH-04. */
export const busRules: Rule[] = [];

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction.
 * TODO (Bước 6): recheck (ghế còn trống / hóa đơn còn nợ / gói còn trong danh mục) và fulfil (seat_bookings / bill_payments / kích hoạt gói). */
export const live: LiveHooks = {
  recheck: async () => ({ ok: true, violations: [] }),
  fulfil: async () => {},
};
