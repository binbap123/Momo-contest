// Duyệt chi, ghi nợ. Trả nguyên status của pay() để giao diện xử lý:
// ORDER_CHANGED -> tải lại đơn, hiện trước/sau; ALREADY_PAID -> hiện biên nhận cũ; BLOCKED -> hiện vi phạm.
import { z } from "zod";
import { pay } from "@/core/wallet";
import { readBody } from "@/core/http";

const Body = z.object({ sessionId: z.uuid(), orderId: z.uuid(), orderVersion: z.number().int().min(1) });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, orderId, orderVersion } = body.data;
  return Response.json(await pay(sessionId, orderId, orderVersion));
}
