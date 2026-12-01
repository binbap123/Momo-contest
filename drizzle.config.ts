import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local" }); // drizzle-kit không tự đọc .env.local

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  // Supabase: DIRECT_URL (cổng 5432) vì pooler 6543 không chạy được migration. Postgres trên máy: dùng luôn DATABASE_URL.
  dbCredentials: { url: process.env.DIRECT_URL || process.env.DATABASE_URL || "" },
});
