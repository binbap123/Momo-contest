// `pnpm db:setup`: dựng PostgreSQL trên máy bằng Docker và tạo bảng, để chạy app không cần Supabase.
// 1. Chưa có .env.local thì chép từ .env.example (đã trỏ sẵn tới Postgres của Docker).
// 2. docker compose up -d --wait (đợi Postgres sẵn sàng).
// 3. Áp migration vào database demo và database test.
// Chỉ làm việc với Postgres trên máy (localhost/127.0.0.1): DATABASE_URL trỏ chỗ khác (Supabase) thì không đụng tới.
import { copyFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { config } from "dotenv";

const ENV = ".env.local";

function run(cmd, env = process.env) {
  console.log(`\n> ${cmd}`);
  const r = spawnSync(cmd, { stdio: "inherit", shell: true, env });
  if (r.status !== 0) {
    console.error(`\nLệnh thất bại: ${cmd}`);
    process.exit(r.status ?? 1);
  }
}

const isLocal = (url) => {
  try {
    return ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

if (!existsSync(ENV)) {
  copyFileSync(".env.example", ENV);
  console.log(`Đã tạo ${ENV} từ .env.example (database trên máy, chưa có khóa Gemini).`);
}
const env = config({ path: ENV, processEnv: {}, quiet: true }).parsed ?? {};
const dbUrl = env.DATABASE_URL ?? "";
if (!isLocal(dbUrl)) {
  console.log(`DATABASE_URL trong ${ENV} không trỏ tới máy này (đang dùng Supabase?). Bỏ qua Docker.`);
  console.log("Muốn dùng Postgres trên máy: đổi DATABASE_URL theo .env.example rồi chạy lại. Áp migration lên Supabase: pnpm db:migrate");
  process.exit(0);
}

if (spawnSync("docker info", { shell: true, stdio: "ignore" }).status !== 0) {
  console.error("Không gọi được Docker. Cài Docker Desktop, mở nó lên rồi chạy lại `pnpm db:setup`.");
  process.exit(1);
}
run("docker compose up -d --wait");

// drizzle.config.ts đọc DIRECT_URL trước, DATABASE_URL sau; biến đặt ở đây thắng giá trị trong .env.local.
run("pnpm exec drizzle-kit migrate", { ...process.env, DIRECT_URL: dbUrl });
const testUrl = env.TEST_DATABASE_URL ?? "";
if (isLocal(testUrl)) run("pnpm exec drizzle-kit migrate", { ...process.env, DIRECT_URL: testUrl });

console.log("\nXong. Chạy app: pnpm dev  ->  http://localhost:3000");
if (!env.GEMINI_API_KEY) console.log("Chưa có GEMINI_API_KEY: 5 câu mẫu vẫn chạy; câu tự do sẽ chuyển sang nhập điều kiện bằng tay.");
