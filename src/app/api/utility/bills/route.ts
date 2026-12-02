// Danh sách hóa đơn điện/nước còn nợ của một địa điểm, để người dùng tick chọn trên thẻ ủy quyền (như MoMo).
// Kèm các hóa đơn đã thanh toán: hết nợ thì thẻ báo rõ đã trả kỳ nào, thay vì chỉ báo thiếu hóa đơn.
import { z } from "zod";
import { db } from "@/db";
import { outstandingBills, paidBills } from "@/services/utility/lookup";
import { jsonError, readBody } from "@/core/http";
import { withSessionData } from "@/core/session-data";

const Body = z.object({ sessionId: z.uuid(), service: z.enum(["electricity", "water"]), placeId: z.string().min(1) });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, service, placeId } = body.data;
  const [bills, paid] = await withSessionData(sessionId, () => db.transaction(async (tx) =>
    [await outstandingBills(tx, sessionId, service, placeId), await paidBills(tx, sessionId, service, placeId)] as const));
  return bills ? Response.json({ bills, paid: paid ?? [] }) : jsonError("Địa điểm này chưa có trong danh bạ.", 404);
}
