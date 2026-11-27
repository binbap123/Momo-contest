// Nhập điều kiện bằng tay khi Gemini lỗi hoặc hết lượt (hướng dẫn bước 4): tạo giấy ủy quyền nháp rỗng cho dịch vụ đã chọn,
// người dùng điền từng trường trên thẻ rồi xác nhận như bình thường.
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { Conditions, SERVICES } from "@/core/mandate";
import { jsonError, readBody } from "@/core/http";

const Body = z.object({ sessionId: z.uuid(), service: z.enum(SERVICES), text: z.string().trim().max(500).default("") });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, service, text } = body.data;
  const conditions = { service, escalateIf: [] } as Record<string, unknown>;
  if (service === "mobile_data") Object.assign(conditions, { autoRenew: false, scope: null });
  if (service === "bus") conditions.operatorIds = null;
  const check = Conditions.safeParse(conditions);
  const missing = check.success ? [] : [...new Set(check.error.issues.map((i) => i.path.join(".")))];
  try {
    const [row] = await db.insert(mandates).values({ sessionId, service, rawText: text || "(nhập tay)",
      conditions: conditions as Conditions, status: "draft" }).returning({ id: mandates.id });
    return Response.json({ mandateId: row.id, conditions, missing, assumptions: [], choices: {}, rawText: text });
  } catch {
    return jsonError("Không tạo được giấy ủy quyền. Phiên có thể đã bị xoá, hãy tạo phiên mới.", 400);
  }
}
