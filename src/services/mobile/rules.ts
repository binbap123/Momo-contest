import type { LiveHooks, Rule } from "@/core/verify";

/** TODO (Bước 6): quy tắc data: đúng thuê bao và nhà mạng, đúng mã gói và termsVersion, đủ dung lượng và thời hạn, tự gia hạn -> BLOCK, thiếu trường gia hạn -> CLARIFY. Ca: DATA-01 đến DATA-06. */
export const dataRules: Rule[] = [];

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction.
 * TODO (Bước 6): recheck (ghế còn trống / hóa đơn còn nợ / gói còn trong danh mục) và fulfil (seat_bookings / bill_payments / kích hoạt gói). */
export const live: LiveHooks = {
  recheck: async () => ({ ok: true, violations: [] }),
  fulfil: async () => {},
};
