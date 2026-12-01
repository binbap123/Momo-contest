// Bộ đánh giá phần A (đặc tả mục 8): AI tách lệnh tiếng Việt thành giấy ủy quyền đúng tới đâu.
// Mỗi câu chạy đúng đường của app: Gemini (generateJson) -> chuẩn hoá (normalizeParsed), rồi so với đáp án trong eval/cases.
//
// Chạy:  pnpm eval:parse                      (mọi dịch vụ có trong eval/cases, 1 lượt)
//        pnpm eval:parse -- --runs=3          (chạy 3 lượt, báo trung bình; Gemini mỗi lần có thể trả lời hơi khác)
//        pnpm eval:parse -- --service=bus     (một hoặc vài dịch vụ: --service=electricity,water)    --split=test (chỉ tập kiểm tra)
//        Chạy một phần thì báo cáo mang tên các dịch vụ (parse-<ngày>-<dịch vụ>.md) để không ghi đè báo cáo đủ bộ.
// Cần GEMINI_API_KEY và GEMINI_MODEL trong .env.local. Mỗi câu tốn 1 lượt gọi Gemini.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { generateJson, PARSE_SYSTEM_PROMPT, ParseSchema } from "@/core/llm";
import { normalizeParsed, type ParsedRaw } from "@/core/normalize";

/** "Hôm nay" cố định để đáp án ngày không đổi: thứ Tư 25/11/2026, 13:00 giờ Việt Nam. */
export const EVAL_NOW = new Date("2026-11-25T06:00:00Z");

type Expected = Record<string, unknown>;
export type Case = {
  id: string; split: "dev" | "test"; kind: "full" | "trap" | "missing" | "ambiguous";
  text: string; note?: string; expect?: Expected; expectMissing?: string[];
};
type CaseFile = { service: string; note?: string; cases: Case[] };

export type FieldResult = { field: string; ok: boolean; expected: unknown; actual: unknown };
export type CaseResult = {
  id: string; split: Case["split"]; kind: Case["kind"]; text: string;
  fields: FieldResult[];                 // các trường có đáp án
  askExpected: string[];                 // trường phải hỏi lại
  askedOk: boolean | null;               // null = câu không cần hỏi lại
  extraAsks: string[];                   // hỏi lại thừa ở câu đủ thông tin
  error?: string;
};

const topKey = (k: string) => k.split(".")[0].replace(/_text$/, "");

/** So một giá trị với đáp án. { "$contains": "x" } = chuỗi có chứa x; còn lại so khớp tuyệt đối (mảng, object). */
export function matches(expected: unknown, actual: unknown): boolean {
  if (expected && typeof expected === "object" && !Array.isArray(expected) && "$contains" in expected) {
    return typeof actual === "string" && actual.normalize("NFC").toLowerCase().includes(String((expected as { $contains: string }).$contains).toLowerCase());
  }
  return JSON.stringify(sortKeys(expected)) === JSON.stringify(sortKeys(actual));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v === undefined ? null : v;
}

/** Chấm một câu từ giấy ủy quyền đã chuẩn hoá (conditions + missing). Tách riêng để test được không cần Gemini. */
export function grade(c: Case, conditions: Record<string, unknown>, missing: string[]): Omit<CaseResult, "id" | "split" | "kind" | "text"> {
  const asked = new Set(missing.map(topKey));
  const fields = Object.entries(c.expect ?? {}).map(([field, expected]) => {
    const actual = conditions[field];
    return { field, ok: matches(expected, actual), expected, actual: actual === undefined ? "(không có)" : actual };
  });
  const askExpected = c.expectMissing ?? [];
  // Hỏi lại đúng: hỏi đủ mọi trường còn thiếu VÀ không tự điền giá trị cho trường đó (không đoán).
  const askedOk = askExpected.length === 0 ? null
    : askExpected.every((k) => asked.has(k) && (conditions[k] === undefined || k === "operatorIds"));
  const extraAsks = askExpected.length === 0 && (c.kind === "full" || c.kind === "trap") ? [...asked] : [];
  return { fields, askExpected, askedOk, extraAsks };
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/** Gọi Gemini; gặp giới hạn lượt gọi mỗi phút (429) thì chờ rồi thử lại, để câu không bị bỏ khỏi số liệu. */
async function parseWithRetry(text: string, tries = 4): Promise<ParsedRaw> {
  for (let i = 1; ; i++) {
    try {
      return await generateJson<ParsedRaw>(PARSE_SYSTEM_PROMPT, text, ParseSchema);
    } catch (e) {
      // Hết lượt mỗi phút (429), lỗi mạng hoặc máy chủ Gemini quá tải: chờ rồi thử lại để câu không bị bỏ khỏi số liệu.
      const transient = e instanceof Error && /429|hết lượt|kết nối|fetch failed|quá chậm|5\d\d|quá tải/.test(e.message);
      if (!transient || i >= tries) throw e;
      console.log(`  (${e instanceof Error ? e.message.slice(0, 60) : "lỗi"}; chờ 30 giây rồi thử lại lần ${i + 1})`);
      await sleep(30_000);
    }
  }
}

export async function runCase(c: Case): Promise<CaseResult> {
  const base = { id: c.id, split: c.split, kind: c.kind, text: c.text };
  try {
    const raw = await parseWithRetry(c.text);
    const draft = normalizeParsed(raw, { now: EVAL_NOW, text: c.text });
    return { ...base, ...grade(c, draft.conditions, draft.missing) };
  } catch (e) {
    return { ...base, fields: [], askExpected: c.expectMissing ?? [], askedOk: null, extraAsks: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------- Tổng hợp

export type Summary = {
  service: string; split: string; cases: number; errors: number;
  fieldsOk: number; fieldsTotal: number; asksOk: number; asksTotal: number; extraAskCases: number;
  wrongFields: Record<string, number>;
};

export function summarize(service: string, split: string, results: CaseResult[]): Summary {
  const s: Summary = { service, split, cases: results.length, errors: 0, fieldsOk: 0, fieldsTotal: 0, asksOk: 0, asksTotal: 0, extraAskCases: 0, wrongFields: {} };
  for (const r of results) {
    if (r.error) { s.errors++; continue; }
    for (const f of r.fields) {
      s.fieldsTotal++;
      if (f.ok) s.fieldsOk++; else s.wrongFields[f.field] = (s.wrongFields[f.field] ?? 0) + 1;
    }
    if (r.askedOk !== null) { s.asksTotal++; if (r.askedOk) s.asksOk++; }
    if (r.extraAsks.length) s.extraAskCases++;
  }
  return s;
}

const pct = (a: number, b: number) => (b === 0 ? "–" : `${((100 * a) / b).toFixed(1)}%`);

function report(all: { service: string; runs: CaseResult[][] }[], model: string, runs: number): string {
  const lines: string[] = [];
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  lines.push(`# Đánh giá AI tách lệnh (phần A)`, "",
    `- Chạy lúc: ${stamp} UTC · model: \`${model}\` · số lượt: ${runs} · "hôm nay" cố định: 25/11/2026 13:00 (giờ VN)`,
    `- Mỗi câu đi đúng đường của app: Gemini tách câu → chuẩn hoá → so với đáp án trong \`eval/cases\`.`,
    `- **Chỉ công bố số của tập \`test\`** (câu diễn đạt mới). Tập \`dev\` là câu đã dùng khi sửa lời dặn, chỉ để tham khảo.`, "",
    "| Dịch vụ | Tập | Số câu | Trích đúng trường | Hỏi lại đúng (câu thiếu/mơ hồ) | Câu đủ mà hỏi thừa | Lỗi gọi AI |",
    "|---|---|---:|---:|---:|---:|---:|");
  for (const { service, runs: rs } of all) {
    for (const split of ["test", "dev"]) {
      const per = rs.map((r) => summarize(service, split, r.filter((x) => x.split === split)));
      if (!per[0] || per[0].cases === 0) continue;
      const sum = (k: keyof Summary) => per.reduce((a, p) => a + (p[k] as number), 0);
      lines.push(`| ${service} | ${split} | ${per[0].cases} | ${pct(sum("fieldsOk"), sum("fieldsTotal"))} (${sum("fieldsOk")}/${sum("fieldsTotal")}) `
        + `| ${pct(sum("asksOk"), sum("asksTotal"))} (${sum("asksOk")}/${sum("asksTotal")}) | ${sum("extraAskCases")} | ${sum("errors")} |`);
    }
  }
  lines.push("", "Số trong ngoặc là cộng dồn mọi lượt chạy.", "", "## Câu sai (để phân tích lỗi)", "");
  for (const { service, runs: rs } of all) {
    rs.forEach((results, i) => {
      for (const r of results) {
        const wrong = r.fields.filter((f) => !f.ok);
        if (!r.error && !wrong.length && r.askedOk !== false && !r.extraAsks.length) continue;
        lines.push(`- **${r.id}** (${service}, ${r.split}, ${r.kind}${runs > 1 ? `, lượt ${i + 1}` : ""}): "${r.text}"`);
        if (r.error) lines.push(`  - lỗi gọi AI: ${r.error}`);
        for (const f of wrong) lines.push(`  - \`${f.field}\`: cần ${JSON.stringify(f.expected)}, ra ${JSON.stringify(f.actual)}`);
        if (r.askedOk === false) lines.push(`  - phải hỏi lại: ${r.askExpected.join(", ")}`);
        if (r.extraAsks.length) lines.push(`  - hỏi thừa: ${r.extraAsks.join(", ")}`);
      }
    });
  }
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------- Chạy

async function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const runs = Number(arg("runs") ?? 1);
  const onlyServices = arg("service")?.split(",");
  const onlySplit = arg("split");
  const delayMs = Number(arg("delay") ?? 5000); // gói miễn phí: 15 lượt/phút/model -> giãn 5 giây mỗi câu
  const dir = join(process.cwd(), "eval", "cases");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const all: { service: string; runs: CaseResult[][] }[] = [];

  for (const f of files) {
    const data = JSON.parse(readFileSync(join(dir, f), "utf-8")) as CaseFile;
    if (onlyServices && !onlyServices.includes(data.service)) continue;
    const cases = data.cases.filter((c) => !onlySplit || c.split === onlySplit);
    const perRun: CaseResult[][] = [];
    for (let i = 0; i < runs; i++) {
      const results: CaseResult[] = [];
      for (const c of cases) {
        const r = await runCase(c);
        const ok = r.error ? "LỖI" : `${r.fields.filter((x) => x.ok).length}/${r.fields.length} trường${r.askedOk === null ? "" : r.askedOk ? ", hỏi đúng" : ", HỎI SAI"}`;
        console.log(`[${data.service} lượt ${i + 1}] ${c.id} ${ok}`);
        results.push(r);
        await sleep(delayMs);
      }
      perRun.push(results);
    }
    all.push({ service: data.service, runs: perRun });
  }

  const md = report(all, process.env.GEMINI_MODEL ?? "?", runs);
  const out = join(process.cwd(), "eval", "results");
  mkdirSync(out, { recursive: true });
  const file = join(out, `parse-${new Date().toISOString().slice(0, 10)}${onlyServices ? `-${onlyServices.join("-")}` : ""}.md`);
  writeFileSync(file, md, "utf-8");
  console.log("\n" + md.split("\n## ")[0]);
  console.log(`Đã ghi báo cáo: ${file}`);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("eval/run-parse.ts")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
