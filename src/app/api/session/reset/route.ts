// Tạo phiên thử nghiệm mới hoặc đặt lại dữ liệu mẫu của phiên hiện có.
import { z } from "zod";
import { createSession, resetSession } from "@/db/seed";
import { readBody } from "@/core/http";

const Body = z.object({ sessionId: z.uuid().optional() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  if (body.data.sessionId) {
    await resetSession(body.data.sessionId);
    return Response.json({ sessionId: body.data.sessionId, reset: true });
  }
  return Response.json({ sessionId: await createSession(), reset: false });
}
