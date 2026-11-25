// TODO (Bước 6): 6–8 gói của ít nhất 2 nhà mạng (gói ngày, gói toàn kỳ, cặp A/C cùng 89.000đ khác gia hạn), termsVersion, danh bạ thuê bao có một bí danh trùng hai số.

import type { VerifiedPayee } from "@/core/verify";

/** Danh bạ người nhận đã xác minh (hư cấu). TODO (Bước 6): bổ sung theo danh mục. */
export const verifiedPayees: VerifiedPayee[] = [
  { id: "payee_mobile_may", name: "Nhà mạng Mây (hư cấu)", services: ["mobile_data"] },
  { id: "payee_mobile_song_bac", name: "Nhà mạng Sóng Bạc (hư cấu)", services: ["mobile_data"] },
];

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];
