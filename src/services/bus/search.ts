import type { z } from "zod";
import type { BusCond } from "@/core/mandate";

/** TODO (Bước 6): lọc danh mục theo điều kiện đã xác nhận; nhiều kết quả ngang nhau thì trả danh sách để người dùng chọn. */
export async function searchBus(conditions: z.infer<typeof BusCond>): Promise<never> {
  void conditions;
  throw new Error("Dịch vụ này chưa được hỗ trợ.");
}
