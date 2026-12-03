// Người dùng xác nhận (và có thể sửa) điều kiện trên thẻ ủy quyền.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates, orders } from "@/db/schema";
import { Conditions, sameConditions } from "@/core/mandate";
import { jsonError, readBody } from "@/core/http";
import { REPLACED } from "@/core/replace";
import { reviewGaps, reviewMessage } from "@/core/price-review";
import { CANCELLED, setActive } from "@/core/session-flow";

/** Thời gian hiệu lực của giấy ủy quyền sau khi xác nhận (đặc tả không quy định con số). 60 phút: đủ cho một lượt
 * tìm, chọn, xem đơn và duyệt, kể cả khi quay video demo; hết hạn thì C1 chặn và người dùng xác nhận lại. */
export const MANDATE_TTL_MINUTES = 60;

const Body = z.object({ sessionId: z.uuid(), mandateId: z.uuid(), conditions: Conditions });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, mandateId, conditions } = body.data;

  const [m] = await db.select().from(mandates).where(and(eq(mandates.id, mandateId), eq(mandates.sessionId, sessionId)));
  if (!m) return jsonError("Không tìm thấy giấy ủy quyền.", 404);
  if (m.status === "used" || m.status === "expired") return jsonError("Giấy ủy quyền đã dùng hoặc đã hết hạn, hãy tạo lệnh mới.", 409);
  if (m.status === REPLACED) return jsonError("Yêu cầu này đã được phân tích lại thành giấy ủy quyền mới.", 409);
  if (m.status === CANCELLED) return jsonError("Lượt giao dịch này đã bị bỏ (Quay lại từ đầu). Hãy giao việc mới.", 409);
  // Điều kiện giá đã nói mà ví chưa đọc trọn (bản nháp lưu ở dạng chưa đủ): phải được chốt bằng một điều kiện hợp lệ, không bỏ trống được.
  if (m.status === "draft") {
    const gaps = reviewGaps(m.conditions as Record<string, unknown>, conditions as Record<string, unknown>);
    if (gaps.length) return jsonError(reviewMessage(gaps), 400, { issues: gaps.map((k) => `conditions.${k}`), review: true });
  }

  // Sửa điều kiện sau khi đã xác nhận -> tăng phiên bản (đặc tả mục 3, bước 3). So không phụ thuộc thứ tự khóa:
  // xác nhận lại đúng điều kiện cũ (gia hạn khi hết hạn) giữ nguyên phiên bản.
  const changed = sameConditions(m.conditions, conditions) === false;
  const version = m.status === "confirmed" && changed ? m.version + 1 : m.version;
  const expiresAt = new Date(Date.now() + MANDATE_TTL_MINUTES * 60_000);

  const [row] = await db.transaction(async (tx) => {
    const r = await tx.update(mandates)
      .set({ conditions, service: conditions.service, status: "confirmed", version, expiresAt })
      .where(eq(mandates.id, mandateId)).returning();
    // Điều kiện đổi (phiên bản mới): đơn chưa trả theo điều kiện cũ hết hiệu lực, phải chọn và tạo đơn lại.
    if (version !== m.version) {
      await tx.update(orders).set({ status: CANCELLED }).where(and(eq(orders.mandateId, mandateId), eq(orders.status, "open")));
    }
    await setActive(tx, sessionId, { mandateId, orderId: null });
    return r;
  });
  return Response.json({ mandateId: row.id, version: row.version, status: row.status, expiresAt: row.expiresAt, conditions: row.conditions });
}
