// Bảng tra dịch vụ -> ServiceApi. Dịch vụ chưa có thì route trả 501. Mỗi PR dịch vụ chỉ thêm một dòng ở đây.
import type { Service } from "@/core/mandate";
import type { ServiceApi } from "@/core/service-api";
import { utilityApi } from "@/services/utility/api";

export const serviceApis: Partial<Record<Service, ServiceApi>> = {
  electricity: utilityApi,
  water: utilityApi,
};
