// Tạo phiên thử nghiệm mới, hoặc đặt lại toàn bộ một phiên có sẵn (số dư, đơn, biên nhận, nhật ký chặn, ghế, công nợ, gói đã kích hoạt
// về theo bộ dữ liệu của phiên; giao dịch đang làm bị xoá, epoch tăng). Không đụng phiên khác.
// Còn giao dịch MoMo chưa có kết quả thì tra MoMo trước (kể cả khi tab gọi vừa mở, không biết có giao dịch chờ); vẫn chờ thì 409.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { wallets } from "@/db/schema";
import { createSession, resetSession } from "@/db/seed";
import { jsonError, readBody } from "@/core/http";
import { settlePending } from "@/core/momo-pay";

const Body = z.object({ sessionId: z.uuid().optional() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId } = body.data;
  if (sessionId) {
    const [w] = await db.select({ id: wallets.sessionId }).from(wallets).where(eq(wallets.sessionId, sessionId));
    if (!w) return jsonError("Không tìm thấy phiên thử nghiệm.", 404, { code: "NO_SESSION" });
    const pending = await settlePending(sessionId);
    if (pending.length) {
      return jsonError("Còn giao dịch MoMo chưa có kết quả. Chờ MoMo trả kết quả rồi đặt lại phiên.", 409, { code: "MOMO_PENDING" });
    }
    const epoch = await resetSession(sessionId);
    return Response.json({ sessionId, reset: true, epoch });
  }
  return Response.json({ sessionId: await createSession(), reset: false });
}
