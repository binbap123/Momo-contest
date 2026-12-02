// Chấm bước đối chiếu ý nghĩa trên bộ mẫu eval/intent-cases.ts, so với trước khi có bước này (cùng bộ mẫu). Không gọi AI.
// Chạy: pnpm tsx eval/run-intent.ts   -> in bảng và ghi eval/results/intent-<ngày>.md
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeParsed } from "@/core/normalize";
import { ABSENT, INTENT_CASES, type IntentCase } from "./intent-cases";

export const INTENT_NOW = new Date("2026-11-25T06:00:00Z"); // thứ Tư 25/11/2026, 13:00 giờ Việt Nam

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(sort(a)) === JSON.stringify(sort(b));
function sort(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sort);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
  return v;
}
const fieldOk = (expected: unknown, actual: unknown) => (expected === ABSENT ? actual === undefined : sameValue(expected, actual));
const topKey = (k: string) => k.split(".")[0];

export type CaseRun = { id: string; group: string; conditions: Record<string, unknown>; missing: string[]; fieldsOk: Record<string, boolean>; asked: Set<string> };

export function runCase(c: IntentCase, intent: boolean): CaseRun {
  const d = normalizeParsed(structuredClone(c.ai), { now: INTENT_NOW, text: c.text, intent });
  const fieldsOk = Object.fromEntries(Object.entries(c.expect).map(([k, v]) => [k, fieldOk(v, d.conditions[k])]));
  return { id: c.id, group: c.group, conditions: d.conditions, missing: d.missing, fieldsOk, asked: new Set(d.missing.map(topKey)) };
}

export type IntentScore = {
  cases: number;
  /** Trường mà trước đây sai, nay đúng (AI sai hoặc chuẩn hoá cũ sai, đã hiệu chỉnh đúng). */
  fixed: number;
  /** Trường vẫn sai. */
  stillWrong: string[];
  /** Trường trước đây đúng, nay thành sai. */
  broken: string[];
  /** Câu đủ thông tin mà vẫn hỏi. */
  overAsk: string[];
  /** Câu cần hỏi mà không hỏi. */
  underAsk: string[];
  /** Câu ví chưa hỗ trợ (đều phải hỏi lại). */
  unsupported: number;
  fieldsOk: number; fieldsTotal: number;
};

/** So "sau" với "trước" trên cùng bộ mẫu. */
export function scoreIntent(cases: IntentCase[] = INTENT_CASES): { before: IntentScore; after: IntentScore } {
  const empty = (): IntentScore => ({ cases: cases.length, fixed: 0, stillWrong: [], broken: [], overAsk: [], underAsk: [], unsupported: 0, fieldsOk: 0, fieldsTotal: 0 });
  const before = empty(), after = empty();
  for (const c of cases) {
    const b = runCase(c, false), a = runCase(c, true);
    for (const [score, r] of [[before, b], [after, a]] as const) {
      for (const ok of Object.values(r.fieldsOk)) { score.fieldsTotal++; if (ok) score.fieldsOk++; }
      if (!c.ask?.length && r.missing.length) score.overAsk.push(`${c.id} (${r.missing.join(", ")})`);
      if (c.ask?.length && !c.ask.every((k) => r.asked.has(k))) score.underAsk.push(`${c.id} (cần hỏi ${c.ask.join(", ")})`);
      if (c.unsupported) score.unsupported++;
    }
    for (const k of Object.keys(c.expect)) {
      if (!a.fieldsOk[k]) { after.stillWrong.push(`${c.id}.${k}`); if (b.fieldsOk[k]) after.broken.push(`${c.id}.${k}`); }
      else if (!b.fieldsOk[k]) after.fixed++;
      if (!b.fieldsOk[k]) before.stillWrong.push(`${c.id}.${k}`);
    }
  }
  return { before, after };
}

function report(): string {
  const { before, after } = scoreIntent();
  const groups = [...new Set(INTENT_CASES.map((c) => c.group))];
  const row = (label: string, b: string | number, a: string | number) => `| ${label} | ${b} | ${a} |`;
  const lines = [
    "# Đối chiếu ý nghĩa đầu ra AI (bộ mẫu cố định, không gọi AI)", "",
    `- ${INTENT_CASES.length} mẫu: ${groups.map((g) => `${g} ${INTENT_CASES.filter((c) => c.group === g).length}`).join(", ")}.`,
    "- Mỗi mẫu là câu người dùng gõ cùng đầu ra AI giả lập (có chỗ cố tình sai, bỏ sót hoặc tự thêm). \"Trước\" = chuẩn hoá cũ, \"sau\" = có bước đối chiếu.",
    "- Bộ mẫu nhỏ và do nhóm tự viết: số dưới đây cho biết các quy tắc chạy đúng trên chính các mẫu này, không phải tỷ lệ hiểu đúng ngoài thực tế.", "",
    "| Chỉ số | Trước | Sau |", "|---|---:|---:|",
    row("Trường đúng / tổng trường có đáp án", `${before.fieldsOk}/${before.fieldsTotal}`, `${after.fieldsOk}/${after.fieldsTotal}`),
    row("Sai được hiệu chỉnh đúng", "–", after.fixed),
    row("Sai bị bỏ lọt (vẫn sai)", before.stillWrong.length, after.stillWrong.length),
    row("Đúng bị sửa thành sai", "–", after.broken.length),
    row("Câu đủ thông tin bị hỏi thừa", before.overAsk.length, after.overAsk.length),
    row("Câu cần hỏi nhưng không hỏi", before.underAsk.length, after.underAsk.length),
    row("Câu ví chưa hỗ trợ (phải hỏi lại)", before.unsupported, after.unsupported), "",
    "## Chi tiết", "",
    `- Trước, trường sai: ${before.stillWrong.join(", ") || "không có"}`,
    `- Trước, hỏi thừa: ${before.overAsk.join("; ") || "không có"}`,
    `- Trước, không hỏi khi cần: ${before.underAsk.join("; ") || "không có"}`,
    `- Sau, trường sai: ${after.stillWrong.join(", ") || "không có"}`,
    `- Sau, đúng thành sai: ${after.broken.join(", ") || "không có"}`,
    `- Sau, hỏi thừa: ${after.overAsk.join("; ") || "không có"}`,
    `- Sau, không hỏi khi cần: ${after.underAsk.join("; ") || "không có"}`,
  ];
  return lines.join("\n") + "\n";
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("eval/run-intent.ts")) {
  const md = report();
  const out = join(process.cwd(), "eval", "results");
  mkdirSync(out, { recursive: true });
  const file = join(out, `intent-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(file, md, "utf-8");
  console.log(md);
  console.log(`Đã ghi báo cáo: ${file}`);
}
