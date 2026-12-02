// Đọc lại một giấy ủy quyền theo mã (mở lại liên kết hoặc tải lại trang giữa chừng). Chỉ đọc, chỉ trong đúng phiên.
// Bản nháp: tính lại các trường còn thiếu bằng cùng bộ kiểm tra Zod của route xác nhận; ô "AI tự hiểu" không lưu nên không có.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { Conditions } from "@/core/mandate";
import { jsonError, readBody } from "@/core/http";

const Body = z.object({ sessionId: z.uuid(), mandateId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const [m] = await db.select().from(mandates)
    .where(and(eq(mandates.id, body.data.mandateId), eq(mandates.sessionId, body.data.sessionId)));
  if (!m) return jsonError("Không tìm thấy giấy ủy quyền trong phiên này.", 404);
  const check = Conditions.safeParse(m.conditions);
  const missing = m.status === "draft" && !check.success ? [...new Set(check.error.issues.map((i) => i.path.join(".")))] : [];
  return Response.json({
    mandateId: m.id, version: m.version, status: m.status, expiresAt: m.expiresAt, conditions: m.conditions,
    rawText: m.rawText, missing,
  });
}
