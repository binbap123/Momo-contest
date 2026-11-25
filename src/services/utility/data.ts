import type { VerifiedPayee } from "@/core/verify";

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


/** Danh bạ người nhận đã xác minh (hư cấu). TODO (Bước 6): bổ sung theo danh mục. */
export const verifiedPayees: VerifiedPayee[] = [
  { id: "payee_elec_phuong_nam", name: "Điện lực Phương Nam (mô phỏng)", services: ["electricity"] },
  { id: "payee_water_song_xanh", name: "Cấp nước Sông Xanh (mô phỏng)", services: ["water"] },
];

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];
