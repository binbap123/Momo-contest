// "Quay lại từ đầu": kết thúc lượt đang làm (core/session-flow.ts abandonFlow). Giữ số dư, biên nhận, nhật ký chặn, bộ dữ liệu.
// Còn giao dịch MoMo chưa có kết quả thì tra MoMo trước; vẫn chờ thì từ chối (409) để tiền MoMo về còn đối chiếu được.
import { z } from "zod";
import { jsonError, readBody } from "@/core/http";
import { abandonFlow } from "@/core/session-flow";
import { settlePending } from "@/core/momo-pay";

const Body = z.object({ sessionId: z.uuid(), epoch: z.number().int().min(0), mandateId: z.uuid().optional() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, epoch, mandateId } = body.data;
  const pending = await settlePending(sessionId);
  if (pending.length) {
    return jsonError("Đang chờ MoMo trả kết quả cho đơn này. Chờ có kết quả (hoặc bấm Kiểm tra MoMo) rồi mới bắt đầu lại được.", 409,
      { code: "MOMO_PENDING" });
  }
  const r = await abandonFlow(sessionId, epoch, mandateId);
  if (!r.ok) return jsonError("Giao dịch đã được bắt đầu lại hoặc phiên đã đặt lại ở tab khác.", 409, { code: "STALE_EPOCH", ...r });
  return Response.json(r);
}
