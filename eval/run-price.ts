// Đánh giá điều kiện giá với model thật: mỗi câu trong eval/price-cases.ts đi đúng đường của app (AI tách câu -> kiểm tra hợp đồng
// -> normalizeParsed, gồm đối chiếu với câu gốc ở core/intent.ts). Chấm hai lần cho mỗi câu:
//   - "AI một mình": bản nháp chỉ từ đầu ra AI (bỏ bước đối chiếu), để biết model đọc cách so / phạm vi tới đâu;
//   - "Sau đối chiếu": đúng như giấy ủy quyền app tạo ra.
// So hai cột ra: câu AI sai mà code sửa đúng, và câu AI đúng mà code làm sai (hồi quy của bộ đọc câu).
//
// Chạy:  pnpm eval:price                    (Gemini, 1 lượt)
//        pnpm eval:price -- --provider=groq (chỉ Groq)    --runs=3    --delay=5000    --service=bus
// Cần GEMINI_API_KEY/GEMINI_MODEL (hoặc GROQ_API_KEY/GROQ_MODEL) trong .env.local. Mỗi câu tốn ít nhất một lượt gọi.
// Báo cáo ghi ra eval/results/price-<ngày>[-groq].md. Chưa chạy lần nào (chưa có số liệu).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LlmUnavailableError, PARSE_SYSTEM_PROMPT, parseWithAi } from "@/core/llm";
import type { Provider } from "@/core/aiParse";
import { normalizeParsed, type Draft } from "@/core/normalize";
import { priceLabel, PriceCond } from "@/core/price";
import { PRICE_CASES, PRICE_FIELDS, type PriceCase, type PriceExpect } from "./price-cases";

/** "Hôm nay" cố định như các bộ đánh giá khác: thứ Tư 25/11/2026, 13:00 giờ Việt Nam. */
const EVAL_NOW = new Date("2026-11-25T06:00:00Z");

/** So sánh không phụ thuộc thứ tự khóa. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined).sort();
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Nhãn đọc được: "= 900.000đ", "khoảng 850.000đ (chưa có cách so)", "(trống)". */
export function show(v: unknown): string {
  if (v === undefined || v === null) return "(trống)";
  const ok = PriceCond.safeParse(v);
  if (ok.success) return priceLabel(ok.data);
  const x = v as { amountVnd?: number };
  return typeof x.amountVnd === "number" ? `${x.amountVnd.toLocaleString("vi-VN")}đ (chưa có cách so)` : JSON.stringify(v);
}

export type PriceGrade = {
  fields: { field: string; ok: boolean; expected: string; actual: string }[];
  askOk: boolean; asked: string[];
  ok: boolean;
};

/** Chấm một bản nháp. Tách riêng để test được không cần model. */
export function gradePrice(c: PriceCase, d: Pick<Draft, "conditions" | "missing">): PriceGrade {
  const fields = PRICE_FIELDS.map((field) => {
    const want: PriceExpect = c.expect[field] ?? null;
    const actual = d.conditions[field];
    const ok = want === null ? actual === undefined || actual === null : same(want, actual);
    return { field, ok, expected: show(want), actual: show(actual) };
  });
  const asked = [...new Set(d.missing.map((k) => k.split(".")[0]).filter((k) => (PRICE_FIELDS as readonly string[]).includes(k)))].sort();
  const askOk = same(asked, [...(c.ask ?? [])].sort());
  return { fields, askOk, asked, ok: askOk && fields.every((f) => f.ok) };
}

export type PriceResult = {
  id: string; kind: PriceCase["kind"]; text: string; service: PriceCase["service"];
  ai?: PriceGrade; final?: PriceGrade; answeredBy?: string; error?: string;
};

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

async function parseOnce(text: string, provider: Provider, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await parseWithAi(PARSE_SYSTEM_PROMPT, text, { only: [provider] });
      return { raw: r.raw, by: `${r.provider}/${r.model}` };
    } catch (e) {
      const transient = e instanceof LlmUnavailableError && e.attempts.some((a) => ["quota", "network", "timeout", "server", "deadline"].includes(a.kind ?? ""));
      if (!transient || i >= tries) throw e;
      await sleep(30_000);
    }
  }
}

/** Gộp kết quả thành báo cáo Markdown (tách riêng để test được). */
export function priceReport(flat: PriceResult[], meta: { provider: string; runs: number; cases: number }): string {
  const done = flat.filter((r) => !r.error && r.ai && r.final);
  const count = (f: (r: PriceResult) => boolean) => done.filter(f).length;
  const fieldTotal = (k: "ai" | "final") => done.reduce((a, r) => a + r[k]!.fields.filter((f) => f.ok).length, 0);
  const kinds = [...new Set(PRICE_CASES.map((c) => c.kind))];
  const lines = [
    "# Đánh giá điều kiện giá (model thật)", "",
    `- Provider: ${meta.provider} · số lượt: ${meta.runs} · "hôm nay" cố định 25/11/2026 13:00 (giờ VN) · ${meta.cases} câu`, "",
    "| Chỉ số | AI một mình | Sau đối chiếu câu gốc |", "|---|---:|---:|",
    `| Câu đúng hoàn toàn (ba trường giá + hỏi lại) | ${count((r) => r.ai!.ok)}/${done.length} | ${count((r) => r.final!.ok)}/${done.length} |`,
    `| Trường giá đúng | ${fieldTotal("ai")}/${done.length * PRICE_FIELDS.length} | ${fieldTotal("final")}/${done.length * PRICE_FIELDS.length} |`,
    `| Hỏi lại đúng (không thiếu, không thừa) | ${count((r) => r.ai!.askOk)}/${done.length} | ${count((r) => r.final!.askOk)}/${done.length} |`, "",
    `- AI sai, đối chiếu sửa đúng: ${count((r) => !r.ai!.ok && r.final!.ok)}`,
    `- AI đúng, đối chiếu làm sai (hồi quy): ${count((r) => r.ai!.ok && !r.final!.ok)}`,
    `- Lỗi gọi AI: ${flat.filter((r) => r.error).length}`, "",
    "## Theo loại câu (sau đối chiếu)", "", "| Loại | Đúng |", "|---|---:|",
    ...kinds.map((k) => `| ${k} | ${count((r) => r.kind === k && r.final!.ok)}/${done.filter((r) => r.kind === k).length} |`), "",
    "## Câu sai (sau đối chiếu)", "",
  ];
  for (const r of flat) {
    if (r.final?.ok) continue;
    lines.push(`- **${r.id}** (${r.kind}): "${r.text}"`);
    if (r.error) { lines.push(`  - lỗi gọi AI: ${r.error}`); continue; }
    for (const f of r.final!.fields.filter((x) => !x.ok)) lines.push(`  - \`${f.field}\`: cần ${f.expected}, ra ${f.actual} (AI một mình: ${r.ai!.fields.find((x) => x.field === f.field)!.actual})`);
    if (!r.final!.askOk) lines.push(`  - hỏi lại: ra [${r.final!.asked.join(", ")}]`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const runs = Number(arg("runs") ?? 1);
  const delayMs = Number(arg("delay") ?? 5000);
  const only = arg("service")?.split(",");
  const p = arg("provider") ?? "gemini";
  if (p !== "gemini" && p !== "groq") throw new Error(`--provider chỉ nhận gemini hoặc groq (nhận "${p}")`);
  const cases = only ? PRICE_CASES.filter((c) => only.includes(c.service)) : PRICE_CASES;
  const flat: PriceResult[] = [];
  for (let i = 0; i < runs; i++) {
    for (const c of cases) {
      const base = { id: c.id, kind: c.kind, text: c.text, service: c.service };
      try {
        const { raw, by } = await parseOnce(c.text, p);
        const input = { ...raw, service: raw.service ?? c.service };
        const ai = gradePrice(c, normalizeParsed(input, { now: EVAL_NOW, text: c.text, intent: false }));
        const final = gradePrice(c, normalizeParsed(input, { now: EVAL_NOW, text: c.text }));
        flat.push({ ...base, ai, final, answeredBy: by });
        console.log(`[lượt ${i + 1}] ${c.id} AI ${ai.ok ? "đúng" : "SAI"} · sau đối chiếu ${final.ok ? "đúng" : "SAI"}`);
      } catch (e) {
        flat.push({ ...base, error: e instanceof Error ? e.message : String(e) });
        console.log(`[lượt ${i + 1}] ${c.id} LỖI`);
      }
      await sleep(delayMs);
    }
  }
  const dir = join(process.cwd(), "eval", "results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `price-${new Date().toISOString().slice(0, 10)}${only ? `-${only.join("-")}` : ""}${p === "groq" ? "-groq" : ""}.md`);
  writeFileSync(file, priceReport(flat, { provider: p, runs, cases: cases.length }));
  console.log(`Đã ghi ${file}`);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("eval/run-price.ts")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
