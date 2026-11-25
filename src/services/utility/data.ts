// TODO (Bước 6 — Khoa): 2 địa điểm hư cấu ("nhà mẹ", "căn hộ của tôi"), mỗi nơi có mã khách điện và nước,
// đơn vị thu hư cấu, 2 kỳ công nợ, 1 hóa đơn đã trả, 2 hóa đơn cùng số tiền.

export type SeedBill = {
  providerId: string;
  customerCode: string;
  billCode: string;
  period: string; // "2026-10"
  amountVnd: number;
  status: "unpaid" | "paid";
};

/** Công nợ nạp vào bảng bills khi tạo phiên. TODO (Bước 6): điền dữ liệu hư cấu. */
export function initialBills(): SeedBill[] {
  return [];
}
