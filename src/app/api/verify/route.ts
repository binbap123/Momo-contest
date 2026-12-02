// Chạy bộ kiểm tra cho đơn cuối hiện tại (không trừ tiền). Cùng bộ quy tắc với pay().
// Kết quả CHẶN được ghi vào nhật ký chặn, mỗi phiên bản đơn một lần (core/block-log.ts).
// CẦN LÀM RÕ (thiếu thông tin, ví chỉ hỏi lại người dùng) không ghi.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates, orders } from "@/db/schema";
import { verify, decide } from "@/core/verify";
import { recheckLiveState } from "@/core/wallet";
import { logBlockOnce } from "@/core/block-log";
import { jsonError, readBody } from "@/core/http";
import { withSessionData } from "@/core/session-data";

const Body = z.object({ sessionId: z.uuid(), orderId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, orderId } = body.data;

  return withSessionData(sessionId, () => db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.sessionId, sessionId)));
    if (!order) return jsonError("Không tìm thấy đơn.", 404);
    const [mandate] = await tx.select().from(mandates).where(eq(mandates.id, order.mandateId));
    const result = verify({ mandate, order, now: new Date() });
    const live = await recheckLiveState(tx, mandate.conditions.service, order);
    const violations = [...result.violations, ...live.violations];
    const verdict = decide(violations);
    // Ví chặn phiên bản này: ghi nhật ký chặn một lần cho (đơn, phiên bản). CẦN LÀM RÕ và đơn đã trả thì không ghi.
    const logged = verdict === "BLOCK" && order.status === "open"
      ? await logBlockOnce(tx, { sessionId, orderId, orderVersion: order.version, verdict, violations })
      : false;
    // Client gửi lại orderVersion này khi bấm duyệt; lệch với database thì pay() trả ORDER_CHANGED.
    return Response.json({ orderId, orderVersion: order.version, verdict, violations, logged });
  }));
}
