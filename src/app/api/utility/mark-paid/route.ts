// Bảng nhà cung cấp: đánh dấu hóa đơn của đơn này đã được trả qua phiên thao tác khác (ca NU-02).
// Không sửa đơn và không tăng orders.version: lúc duyệt, ví đọc lại sổ công nợ và phải tự chặn.
import { z } from "zod";
import { db } from "@/db";
import { markBillPaidElsewhere } from "@/services/utility/api";
import { jsonError, readBody } from "@/core/http";
import { withSessionData } from "@/core/session-data";

const Body = z.object({ sessionId: z.uuid(), orderId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const r = await withSessionData(body.data.sessionId, () => db.transaction((tx) => markBillPaidElsewhere(tx, body.data.sessionId, body.data.orderId)));
  return "error" in r ? jsonError(r.error, 404) : Response.json({ ...r, status: "paid" });
}
