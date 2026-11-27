// Đọc lại đơn cuối hiện tại (sau ORDER_CHANGED giao diện tải lại đơn để hiện trước/sau).
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { orders } from "@/db/schema";
import { jsonError, readBody } from "@/core/http";

const Body = z.object({ sessionId: z.uuid(), orderId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const [order] = await db.select().from(orders)
    .where(and(eq(orders.id, body.data.orderId), eq(orders.sessionId, body.data.sessionId)));
  return order ? Response.json(order) : jsonError("Không tìm thấy đơn.", 404);
}
