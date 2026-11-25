// Tiện ích chung cho API route: lỗi trả về bằng tiếng Việt.
import type { z } from "zod";

export function jsonError(message: string, status: number, extra: Record<string, unknown> = {}) {
  return Response.json({ error: message, ...extra }, { status });
}

export async function readBody<T>(req: Request, schema: z.ZodType<T>): Promise<{ data: T } | { error: Response }> {
  let body: unknown;
  try { body = await req.json(); } catch { return { error: jsonError("Dữ liệu gửi lên không phải JSON hợp lệ.", 400) }; }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return { error: jsonError("Dữ liệu gửi lên không hợp lệ.", 400, { issues: parsed.error.issues.map((i) => i.path.join(".")) }) };
  }
  return { data: parsed.data };
}
