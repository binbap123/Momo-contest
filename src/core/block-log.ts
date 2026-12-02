// Nhật ký chặn khi ví đánh giá một phiên bản đơn là CHẶN (CẦN LÀM RÕ không ghi) (đặc tả mục 7.5: "biên nhận và nhật ký chặn").
// pay() đã tự ghi khi chặn lúc trừ tiền. Nhưng khi nhà cung cấp đổi đơn, pay() dừng ở ORDER_CHANGED và giao diện
// chỉ kiểm tra lại phiên bản mới qua /api/verify rồi khoá nút duyệt, nên trước đây các lần tráo đơn không vào nhật ký.
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { blockLog } from "@/db/schema";
import type { Verdict, Violation } from "./verify";

/**
 * Ghi một dòng nhật ký cho (đơn, phiên bản) nếu chưa có. Bấm "Kiểm tra lại" nhiều lần không ghi trùng.
 * Khoá theo đơn để hai lần kiểm tra đồng thời không cùng chèn. Trả true nếu vừa ghi.
 */
export async function logBlockOnce(tx: Tx, entry: {
  sessionId: string; orderId: string; orderVersion: number; verdict: Exclude<Verdict, "MATCH">; violations: Violation[];
}): Promise<boolean> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`block_log:${entry.orderId}`}))`);
  const [existing] = await tx.select({ id: blockLog.id }).from(blockLog)
    .where(and(eq(blockLog.orderId, entry.orderId), eq(blockLog.orderVersion, entry.orderVersion))).limit(1);
  if (existing) return false;
  await tx.insert(blockLog).values(entry);
  return true;
}
