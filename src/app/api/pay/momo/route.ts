// Duyệt chi qua MoMo sandbox: kiểm tra đơn như /api/pay rồi tạo giao dịch trên cổng MoMo, trả payUrl để mở trang MoMo.
// Đơn không KHỚP trả nguyên status như /api/pay (BLOCKED, ORDER_CHANGED...). MoMo lỗi -> MOMO_UNAVAILABLE, giao diện mời trả bằng ví.
import { z } from "zod";
import { readBody } from "@/core/http";
import { startMomo } from "@/core/momo-pay";

const Body = z.object({ sessionId: z.uuid(), orderId: z.uuid(), orderVersion: z.number().int().min(1) });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, orderId, orderVersion } = body.data;
  return Response.json(await startMomo(sessionId, orderId, orderVersion, appOrigin(req)));
}

function appOrigin(req: Request): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? "https";
  return host ? `${proto.split(",")[0]}://${host.split(",")[0]}` : new URL(req.url).origin;
}
