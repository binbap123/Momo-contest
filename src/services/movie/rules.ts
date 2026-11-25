import type { LiveHooks, Rule } from "@/core/verify";

/** TODO (Bước 6): quy tắc phim: đúng phim, rạp trong phạm vi, suất trong khung giờ, đúng ngôn ngữ (thiếu -> CLARIFY), combo khi noCombo -> BLOCK. Ca: OK-02, PH-01, PH-02. */
export const movieRules: Rule[] = [];

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction.
 * TODO (Bước 6): recheck (ghế còn trống / hóa đơn còn nợ / gói còn trong danh mục) và fulfil (seat_bookings / bill_payments / kích hoạt gói). */
export const live: LiveHooks = {
  recheck: async () => ({ ok: true, violations: [] }),
  fulfil: async () => {},
};
