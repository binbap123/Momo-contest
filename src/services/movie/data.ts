// TODO (Bước 6): phim, rạp, ít nhất 2 suất cùng phim khác ngôn ngữ, phòng có lối đi giữa hàng, combo.

import type { VerifiedPayee } from "@/core/verify";

/** Danh bạ người nhận đã xác minh (hư cấu). TODO (Bước 6): bổ sung theo danh mục. */
export const verifiedPayees: VerifiedPayee[] = [
  { id: "payee_movie_anh_sao", name: "Rạp Ánh Sao (hư cấu)", services: ["movie"] },
  { id: "payee_movie_trang_ngan", name: "Rạp Trăng Ngàn (hư cấu)", services: ["movie"] },
];

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];
