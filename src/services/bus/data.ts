// TODO (Bước 6): danh mục chuyến (ít nhất 2 chuyến cùng tuyến), sơ đồ giường 2 tầng với deck/row/side, cặp ghế kề nhau tính sẵn. Ngày tính tương đối theo ngày mở phiên.

import type { VerifiedPayee } from "@/core/verify";

/** Danh bạ người nhận đã xác minh (hư cấu). TODO (Bước 6): bổ sung theo danh mục. */
export const verifiedPayees: VerifiedPayee[] = [
  { id: "payee_bus_gio_cao_nguyen", name: "Nhà xe Gió Cao Nguyên (hư cấu)", services: ["bus"] },
  { id: "payee_bus_bien_xanh", name: "Nhà xe Biển Xanh Lam (hư cấu)", services: ["bus"] },
];

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];
