// Danh sách hóa đơn điện/nước còn nợ của một địa điểm, để người dùng tick chọn trên thẻ ủy quyền (như MoMo).
import { z } from "zod";
import { db } from "@/db";
import { outstandingBills } from "@/services/utility/lookup";
import { jsonError, readBody } from "@/core/http";

const Body = z.object({ sessionId: z.uuid(), service: z.enum(["electricity", "water"]), placeId: z.string().min(1) });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, service, placeId } = body.data;
  const bills = await db.transaction((tx) => outstandingBills(tx, sessionId, service, placeId));
  return bills ? Response.json({ bills }) : jsonError("Địa điểm này chưa có trong danh bạ.", 404);
}
