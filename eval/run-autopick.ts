// Đánh giá ngữ nghĩa "tự chọn phương án" với model thật: mỗi câu trong eval/autopick-cases.ts đi đúng đường của app
// (AI tách câu -> kiểm tra hợp đồng -> normalizeParsed, gồm đối chiếu bằng chứng với câu gốc) rồi so quyền tự chọn, vài trường
// và câu phải hỏi lại với đáp án.
//
// Chạy:  pnpm eval:autopick                    (Gemini, 1 lượt)
//        pnpm eval:autopick -- --provider=groq (chỉ Groq)    --runs=3    --delay=5000
// Cần GEMINI_API_KEY/GEMINI_MODEL (hoặc GROQ_API_KEY/GROQ_MODEL) trong .env.local. Mỗi câu tốn ít nhất một lượt gọi.
// Báo cáo ghi ra eval/results/autopick-<ngày>[-groq].md.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LlmUnavailableError, PARSE_SYSTEM_PROMPT, parseWithAi } from "@/core/llm";
import type { Provider } from "@/core/aiParse";
import { normalizeParsed, type Draft } from "@/core/normalize";
import { matches } from "./run-parse";
import { AUTOPICK_CASES, type AutopickCase } from "./autopick-cases";

/** "Hôm nay" cố định như phần A: thứ Tư 25/11/2026, 13:00 giờ Việt Nam. */
const EVAL_NOW = new Date("2026-11-25T06:00:00Z");

export type AutopickResult = {
  id: string; kind: AutopickCase["kind"]; text: string;
  picksOk: boolean; picks: string[];
  fields: { field: string; ok: boolean; expected: unknown; actual: unknown }[];
  missingOk: boolean | null; billPickOk: boolean | null;
  answeredBy?: string; error?: string;
};

/** Chấm một câu từ bản nháp đã chuẩn hoá. Tách riêng để test được không cần model. */
export function gradeAutopick(c: AutopickCase, d: Pick<Draft, "conditions" | "missing" | "billPick">) {
  const picks = ((d.conditions.autoPick as { field: string }[] | undefined) ?? []).map((p) => p.field).sort();
  const picksOk = JSON.stringify(picks) === JSON.stringify([...c.picks].sort());
  const fields = Object.entries(c.expect ?? {}).map(([field, expected]) => {
    const actual = d.conditions[field];
    return { field, ok: expected === undefined ? actual === undefined : matches(expected, actual), expected: expected ?? "(trống)", actual: actual ?? "(trống)" };
  });
  const asked = new Set(d.missing.map((k) => k.split(".")[0]));
  const missingOk = c.expectMissing ? c.expectMissing.every((k) => asked.has(k) && d.conditions[k] === undefined) : null;
  const billPickOk = c.billPick === undefined ? null : (d.billPick ?? null) === c.billPick;
  return { picksOk, picks, fields, missingOk, billPickOk };
}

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

async function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const runs = Number(arg("runs") ?? 1);
  const delayMs = Number(arg("delay") ?? 5000);
  const p = arg("provider") ?? "gemini";
  if (p !== "gemini" && p !== "groq") throw new Error(`--provider chỉ nhận gemini hoặc groq (nhận "${p}")`);
  const all: AutopickResult[][] = [];
  for (let i = 0; i < runs; i++) {
    const results: AutopickResult[] = [];
    for (const c of AUTOPICK_CASES) {
      const base = { id: c.id, kind: c.kind, text: c.text };
      try {
        const { raw, by } = await parseOnce(c.text, p);
        const d = normalizeParsed({ ...raw, service: raw.service ?? c.service }, { now: EVAL_NOW, text: c.text });
        results.push({ ...base, ...gradeAutopick(c, d), answeredBy: by });
      } catch (e) {
        results.push({ ...base, picksOk: false, picks: [], fields: [], missingOk: null, billPickOk: null, error: e instanceof Error ? e.message : String(e) });
      }
      const r = results[results.length - 1];
      console.log(`[lượt ${i + 1}] ${c.id} ${r.error ? "LỖI" : r.picksOk ? "quyền đúng" : `QUYỀN SAI (${r.picks.join(",") || "không"})`}`);
      await sleep(delayMs);
    }
    all.push(results);
  }
  const flat = all.flat();
  const n = (f: (r: AutopickResult) => boolean | null) => flat.filter((r) => f(r) === true).length;
  const of = (f: (r: AutopickResult) => boolean | null) => flat.filter((r) => f(r) !== null && !r.error).length;
  const lines = [
    "# Đánh giá tự chọn phương án (model thật)", "",
    `- Provider: ${p} · số lượt: ${runs} · "hôm nay" cố định 25/11/2026 13:00 (giờ VN) · ${AUTOPICK_CASES.length} câu`, "",
    "| Chỉ số | Kết quả |", "|---|---:|",
    `| Quyền tự chọn đúng (không thừa, không thiếu) | ${n((r) => !r.error && r.picksOk)}/${of(() => true)} |`,
    `| Trường kiểm tra đúng | ${flat.reduce((a, r) => a + r.fields.filter((f) => f.ok).length, 0)}/${flat.reduce((a, r) => a + r.fields.length, 0)} |`,
    `| Hỏi lại đúng | ${n((r) => r.missingOk)}/${of((r) => r.missingOk)} |`,
    `| Cách chọn kỳ đúng (điện/nước) | ${n((r) => r.billPickOk)}/${of((r) => r.billPickOk)} |`,
    `| Lỗi gọi AI | ${flat.filter((r) => r.error).length} |`, "", "## Câu sai", "",
  ];
  for (const r of flat) {
    const wrong = r.fields.filter((f) => !f.ok);
    if (!r.error && r.picksOk && !wrong.length && r.missingOk !== false && r.billPickOk !== false) continue;
    lines.push(`- **${r.id}** (${r.kind}): "${r.text}"`);
    if (r.error) lines.push(`  - lỗi gọi AI: ${r.error}`);
    if (!r.error && !r.picksOk) lines.push(`  - quyền tự chọn: ra [${r.picks.join(", ")}]`);
    for (const f of wrong) lines.push(`  - \`${f.field}\`: cần ${JSON.stringify(f.expected)}, ra ${JSON.stringify(f.actual)}`);
    if (r.missingOk === false) lines.push("  - chưa hỏi lại đúng trường");
    if (r.billPickOk === false) lines.push("  - sai cách chọn kỳ");
  }
  const dir = join(process.cwd(), "eval", "results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `autopick-${new Date().toISOString().slice(0, 10)}${p === "groq" ? "-groq" : ""}.md`);
  writeFileSync(file, lines.join("\n") + "\n");
  console.log(`Đã ghi ${file}`);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("eval/run-autopick.ts")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
