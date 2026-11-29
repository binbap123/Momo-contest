// Tab ví hỏi định kỳ trạng thái giao dịch MoMo. Thành công thì ghi biên nhận ngay (không phải chờ IPN, chạy được cả trên máy).
import { z } from "zod";
import { jsonError, readBody } from "@/core/http";
import { settleMomo } from "@/core/momo-pay";

const Body = z.object({ sessionId: z.uuid(), momoOrderId: z.string().min(1).max(100) });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const r = await settleMomo(body.data.momoOrderId, undefined, body.data.sessionId);
  if (r.status === "NOT_FOUND") return jsonError("Không tìm thấy giao dịch MoMo của phiên này.", 404);
  return Response.json(r);
}
