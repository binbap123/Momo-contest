// Bảng tra dịch vụ -> ServiceApi. Dịch vụ chưa có thì route trả 501. Mỗi PR dịch vụ chỉ thêm một dòng ở đây.
import type { Service } from "@/core/mandate";
import type { ServiceApi } from "@/core/service-api";
import { busApi } from "@/services/bus/api";
import { mobileApi } from "@/services/mobile/api";
import { movieApi } from "@/services/movie/api";
import { utilityApi } from "@/services/utility/api";

export const serviceApis: Partial<Record<Service, ServiceApi>> = {
  bus: busApi,
  movie: movieApi,
  electricity: utilityApi,
  water: utilityApi,
  mobile_data: mobileApi,
};
