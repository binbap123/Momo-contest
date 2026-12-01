// Công cụ gỡ lỗi: in JSON thô Gemini trả cho vài câu (trước bước chuẩn hoá).
// Chạy: pnpm tsx --env-file=.env.local eval/debug-raw.ts "câu 1" "câu 2"
import { generateJson, PARSE_SYSTEM_PROMPT, ParseSchema } from "@/core/llm";

async function main() {
  for (const text of process.argv.slice(2)) {
    const raw = await generateJson<Record<string, unknown>>(PARSE_SYSTEM_PROMPT, text, ParseSchema);
    const shown = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null && !(Array.isArray(v) && v.length === 0)));
    console.log(`\n"${text}"\n${JSON.stringify(shown, null, 1)}`);
    await new Promise((r) => setTimeout(r, 5000));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
