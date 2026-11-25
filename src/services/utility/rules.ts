import type { LiveHooks, Rule } from "@/core/verify";

/** TODO (Bước 6): quy tắc điện/nước: đúng đơn vị thu và mã khách của địa điểm, đúng kỳ, số tiền BẰNG ĐÚNG công nợ, hóa đơn đã trả -> BLOCK, hai hóa đơn cùng khớp -> CLARIFY. Ca: OK-03, OK-04, DI-01, DI-02, NU-01, NU-02. */
export const utilityRules: Rule[] = [];

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction.
 * TODO (Bước 6): recheck (ghế còn trống / hóa đơn còn nợ / gói còn trong danh mục) và fulfil (seat_bookings / bill_payments / kích hoạt gói). */
export const live: LiveHooks = {
  recheck: async () => ({ ok: true, violations: [] }),
  fulfil: async () => {},
};
