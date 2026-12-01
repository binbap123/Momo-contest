import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

// Chỉ lấy TEST_DATABASE_URL từ .env.local để `pnpm test` chạy luôn test trên database test (tests/*.db.test.ts).
// Không nạp biến khác (DATABASE_URL demo, khóa Gemini) để test không đụng dữ liệu thật hay tốn lượt gọi.
const testDb = config({ path: ".env.local", processEnv: {}, quiet: true }).parsed?.TEST_DATABASE_URL;
if (testDb && !process.env.TEST_DATABASE_URL) process.env.TEST_DATABASE_URL = testDb;

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
