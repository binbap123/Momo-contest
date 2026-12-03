// Giao diện chung để mỗi dịch vụ cắm vào route /api/search và /api/order.
// Mỗi dịch vụ export một ServiceApi trong services/<x>/api.ts và đăng ký trong services/registry.ts.
import type { Tx } from "@/db";
import type { MandateRow, OrderRow } from "@/db/schema";
import type { orders } from "@/db/schema";
import type { ConsentRequest } from "./seat-consent";

/** Phần đơn cuối do dịch vụ dựng; route tự điền sessionId, mandateId, version, status. */
export type NewOrder = Pick<typeof orders.$inferInsert, "payeeId" | "lines" | "totalVnd" | "details"> & Pick<typeof orders.$inferInsert, "seatConsent">;

/** Tùy chọn khi tạo đơn: sự đồng ý đổi ghế người dùng vừa bấm (chỉ vé xe, vé phim; core/seat-consent.ts). */
export type BuildOptions = { seatConsent?: ConsentRequest };

/** Một lựa chọn hiện cho người dùng (chuyến, suất, hóa đơn, gói). id dùng lại khi gọi buildOrder. */
export type SearchOption = { id: string; label: string; data: Record<string, unknown> };

/**
 * found: đúng một lựa chọn phù hợp (vẫn để người dùng xem rồi bấm tạo đơn).
 * choose: nhiều lựa chọn chưa phân biệt được, người dùng phải chọn.
 * none: không có kết quả. stop: có kết quả nhưng phải dừng (vd hóa đơn đã trả).
 */
export type SearchResult = {
  status: "found" | "choose" | "none" | "stop";
  message: string;
  options: SearchOption[];
};

export interface ServiceApi {
  /** Tìm/tra theo giấy ủy quyền đã xác nhận. Không gọi LLM ở đây. */
  search(tx: Tx, mandate: MandateRow): Promise<SearchResult>;
  /** Dựng đơn cuối từ lựa chọn người dùng bấm. Dữ liệu lấy lại từ máy chủ, không tin client. */
  buildOrder(tx: Tx, mandate: MandateRow, optionId: string, opts?: BuildOptions): Promise<NewOrder | { error: string }>;
  /** Tùy chọn: bảng nhà cung cấp sửa đơn theo kịch bản có sẵn của dịch vụ (vd đổi mã khách). */
  applyPreset?(tx: Tx, order: OrderRow, preset: string): Promise<Partial<NewOrder> | { error: string }>;
}
