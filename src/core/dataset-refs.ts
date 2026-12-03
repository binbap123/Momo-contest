// Danh mục cố định của hệ thống cho trang Thiết kế dữ liệu (chỉ chọn, không sửa): nhà xe, sơ đồ giường, rạp, phòng chiếu,
// đơn vị thu, nhà mạng. Gắn với người nhận đã xác minh và luật kiểm tra nên không nằm trong bộ dữ liệu sửa được.
import type { DatasetRefs } from "./dataset-schema";
import { layouts, operators } from "@/services/bus/data";
import { cinemas, rooms } from "@/services/movie/data";
import { providers } from "@/services/utility/data";
import { carriers } from "@/services/mobile/data";

export function datasetRefs(): DatasetRefs {
  return {
    operators: operators.map((o) => ({ id: o.id, name: o.name })),
    layouts: layouts.map((l) => ({ id: l.id, name: l.name, seats: l.seats.map((s) => s.code) })),
    cinemas: cinemas.map((c) => ({ id: c.id, name: c.name })),
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, seats: r.seats.map((s) => s.code) })),
    providers: providers.map((p) => ({ id: p.id, name: p.name, service: p.service })),
    carriers: carriers.map((c) => ({ id: c.id, name: c.name })),
  };
}
