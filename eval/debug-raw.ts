// Công cụ gỡ lỗi: in JSON thô model trả cho vài câu (đã qua kiểm tra hợp đồng, trước bước chuẩn hoá).
// Chạy: pnpm tsx --env-file=.env.local eval/debug-raw.ts [--provider=gemini|groq] "câu 1" "câu 2"
// Mặc định chỉ Gemini; --provider=groq chỉ Groq. Không tự chuyển provider nên biết chắc ai đã trả lời.
import { PARSE_SYSTEM_PROMPT, parseWithAi } from "@/core/llm";

const provider = process.argv.find((a) => a.startsWith("--provider="))?.split("=")[1] === "groq" ? "groq" : "gemini";

async function main() {
  for (const text of process.argv.slice(2).filter((a) => !a.startsWith("--"))) {
    const { raw, model } = await parseWithAi(PARSE_SYSTEM_PROMPT, text, { only: [provider] });
    const shown = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null && !(Array.isArray(v) && v.length === 0)));
    console.log(`\n"${text}" (${provider} ${model})\n${JSON.stringify(shown, null, 1)}`);
    await new Promise((r) => setTimeout(r, 5000));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
