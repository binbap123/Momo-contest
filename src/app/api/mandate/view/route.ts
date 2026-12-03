// Đọc lại một giấy ủy quyền theo mã (mở lại liên kết hoặc tải lại trang giữa chừng). Chỉ đọc, chỉ trong đúng phiên.
// Bản nháp: tính lại các trường còn thiếu bằng cùng bộ kiểm tra Zod của route xác nhận; ô "AI tự hiểu" không lưu nên không có.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { Conditions } from "@/core/mandate";
import { jsonError, readBody } from "@/core/http";
import { splitReview } from "@/core/price-review";

const Body = z.object({ sessionId: z.uuid(), mandateId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const [m] = await db.select().from(mandates)
    .where(and(eq(mandates.id, body.data.mandateId), eq(mandates.sessionId, body.data.sessionId)));
  if (!m) return jsonError("Không tìm thấy giấy ủy quyền trong phiên này.", 404);
  // Bản nháp có trường giá chưa đọc trọn: trả lại câu hỏi và cách hiểu đề xuất đã lưu (core/price-review.ts).
  const { conditions, review } = splitReview(m.conditions as Record<string, unknown>);
  const check = Conditions.safeParse(conditions);
  const missing = m.status === "draft" && !check.success ? [...new Set(check.error.issues.map((i) => i.path.join(".")))] : [];
  return Response.json({
    mandateId: m.id, version: m.version, status: m.status, expiresAt: m.expiresAt, conditions,
    rawText: m.rawText, missing, ...(m.status === "draft" && review ? { clarify: review } : {}),
  });
}
