// Tìm vé / tra hóa đơn / chọn gói theo giấy ủy quyền đã xác nhận. Mỗi dịch vụ cắm vào qua services/registry.ts.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { serviceApis } from "@/services/registry";
import { jsonError, readBody } from "@/core/http";
import { withSessionData } from "@/core/session-data";

const Body = z.object({ sessionId: z.uuid(), mandateId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, mandateId } = body.data;

  return withSessionData(sessionId, () => db.transaction(async (tx) => {
    const [mandate] = await tx.select().from(mandates).where(and(eq(mandates.id, mandateId), eq(mandates.sessionId, sessionId)));
    if (!mandate) return jsonError("Không tìm thấy giấy ủy quyền.", 404);
    if (mandate.status !== "confirmed") return jsonError("Hãy xác nhận giấy ủy quyền trước khi tìm.", 409);
    const api = serviceApis[mandate.conditions.service];
    if (!api) return jsonError("Dịch vụ này chưa được hỗ trợ.", 501);
    return Response.json(await api.search(tx, mandate));
  }));
}
