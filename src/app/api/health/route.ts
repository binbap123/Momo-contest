// Giữ Supabase gói Free không bị tạm dừng: Vercel Cron gọi mỗi ngày (vercel.json).
import { sql } from "drizzle-orm";
import { db } from "@/db";

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Không có quyền truy cập.", { status: 401 });
  }
  await db.execute(sql`select 1`);
  return Response.json({ ok: true, at: new Date().toISOString() });
}
