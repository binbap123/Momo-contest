// Giao dịch đang làm của phiên (core/session-flow.ts): tab mới mở "/" hay "/thu-nghiem" đọc ở đây, không cần mã trên URL.
// Trả bản nháp giao diện đã lưu, giấy ủy quyền và đơn đọc lại từ database, giao dịch MoMo đang chờ. Chỉ đọc, chỉ trong đúng phiên.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { wallets } from "@/db/schema";
import { jsonError, readBody } from "@/core/http";
import { flowSnapshot } from "@/core/session-flow";

const Body = z.object({ sessionId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId } = body.data;
  const [w] = await db.select({ id: wallets.sessionId }).from(wallets).where(eq(wallets.sessionId, sessionId));
  if (!w) return jsonError("Không tìm thấy phiên thử nghiệm.", 404, { code: "NO_SESSION" });
  return Response.json(await flowSnapshot(sessionId));
}
