// Sửa nguyên câu rồi "Phân tích lại": câu hiện tại là một yêu cầu mới. Giấy ủy quyền cũ (nháp hoặc đã xác nhận) chuyển sang
// "replaced" ngay khi bắt đầu phân tích lại, nên xác nhận, kết quả tìm và đơn cũ không dùng để trả tiền được nữa (C1 chặn).
// Giấy đã dùng/hết hạn giữ nguyên; giao dịch và lịch sử không bị đụng tới.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { mandates } from "@/db/schema";

export const REPLACED = "replaced";

export async function retireMandate(sessionId: string, mandateId: string | undefined): Promise<void> {
  if (!mandateId) return;
  await db.update(mandates).set({ status: REPLACED })
    .where(and(eq(mandates.id, mandateId), eq(mandates.sessionId, sessionId), inArray(mandates.status, ["draft", "confirmed"])));
}
