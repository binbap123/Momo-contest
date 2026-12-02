// Tách lệnh bằng AI với nhà cung cấp dự phòng, chỉ chạy ở server:
//   Gemini (GEMINI_MODEL) -> Gemini model dự phòng -> Groq (GROQ_MODEL) -> báo lỗi để giao diện mở nhập tay.
// Gọi lần lượt, không song song; mỗi lần có hạn giờ riêng và cả chuỗi có hạn chót chung.
// Mọi kết quả, từ provider nào, đều qua readParsedRaw (Zod) rồi normalizeParsed như cũ. Model chỉ đọc câu, không quyết định giá hay thanh toán.
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { ParsedRaw } from "./normalize";
import { InvalidOutputError, ParseSchema, parseJsonSchema, readParsedRaw } from "./parseSchema";

export type Provider = "gemini" | "groq";
/** quota 429 · auth khóa sai/không có quyền · model_not_found 404 · config yêu cầu bị từ chối (400...) · server 5xx
 *  · timeout · network · invalid_output JSON hỏng hoặc sai hợp đồng · deadline hết giờ chung, chưa kịp gọi. */
export type FailKind = "quota" | "auth" | "model_not_found" | "config" | "server" | "timeout" | "network" | "invalid_output" | "deadline";
export type AttemptLog = { provider: Provider; model: string; key?: number; ms: number; ok: boolean; kind?: FailKind; status?: number };

export class LlmUnavailableError extends Error {
  attempts: AttemptLog[];
  constructor(message = "Không gọi được AI tách lệnh. Bạn có thể nhập điều kiện bằng tay.", options?: ErrorOptions & { attempts?: AttemptLog[] }) {
    super(message, options);
    this.name = "LlmUnavailableError";
    this.attempts = options?.attempts ?? [];
  }
}

/** Lỗi HTTP của provider (Groq gọi bằng fetch; Gemini SDK ném ApiError có `status`). */
export class ProviderHttpError extends Error {
  constructor(public status: number, message: string, public retryAfterMs?: number) {
    super(message);
    this.name = "ProviderHttpError";
  }
}

// ---------------------------------------------------------------- Cấu hình

export const DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite";
/** Hạn chót cho cả chuỗi. Route khai maxDuration = 60 giây nên mặc định 30 giây còn dư cho bước tra database sau đó. */
export const DEFAULT_DEADLINE_MS = 30_000;
const MAX_DEADLINE_MS = 50_000;
export const GEMINI_TIMEOUT_MS = 20_000; // như trước: Gemini suy nghĩ mức LOW thường xong trong vài giây
export const GROQ_TIMEOUT_MS = 10_000;
/** Còn ít hơn chừng này thì không bắt đầu lần gọi mới (gọi cũng không kịp trả lời). */
const MIN_ATTEMPT_MS = 1_500;
/** Groq báo 429 kèm retry-after ngắn hơn chừng này thì chờ rồi thử lại đúng một lần (nếu còn giờ). */
const MAX_RETRY_AFTER_MS = 3_000;

export type LlmConfig = {
  gemini: { keys: string[]; models: string[] } | null;
  groq: { key: string; model: string } | null;
  deadlineMs: number;
};

export function readLlmConfig(env: Record<string, string | undefined> = process.env): LlmConfig {
  const keys = [env.GEMINI_API_KEY, env.GEMINI_API_KEY_BACKUP].map((k) => k?.trim()).filter(Boolean) as string[];
  const model = env.GEMINI_MODEL?.trim();
  const fallback = (env.GEMINI_MODEL_FALLBACK ?? DEFAULT_FALLBACK_MODEL).trim();
  const groqKey = env.GROQ_API_KEY?.trim();
  const groqModel = env.GROQ_MODEL?.trim();
  const d = Number(env.LLM_DEADLINE_MS);
  return {
    gemini: keys.length && model ? { keys: [...new Set(keys)], models: fallback && fallback !== model ? [model, fallback] : [model] } : null,
    // Không tự chọn model Groq: người vận hành đặt GROQ_MODEL theo model có trên tài khoản của mình.
    groq: groqKey && groqModel ? { key: groqKey, model: groqModel } : null,
    deadlineMs: Number.isFinite(d) && d > 0 ? Math.min(Math.max(d, 5_000), MAX_DEADLINE_MS) : DEFAULT_DEADLINE_MS,
  };
}

// ---------------------------------------------------------------- Gọi từng provider

export type CallArgs = { model: string; apiKey: string; system: string; prompt: string; signal: AbortSignal; timeoutMs: number };
export type CallFn = (a: CallArgs) => Promise<string>;

export const callGemini: CallFn = async ({ model, apiKey, system, prompt, signal, timeoutMs }) => {
  // Không để SDK tự thử lại (mặc định nhiều lần, chờ lâu): chuỗi dự phòng ở đây tự quyết định bước tiếp theo.
  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } } });
  const res = await ai.models.generateContent({
    model, contents: prompt,
    // Tách lệnh là việc đơn giản: suy nghĩ ở mức LOW (gemini-3.8-flash không nhận MINIMAL), nếu không model mất hơn 25 giây và bị 504.
    config: { systemInstruction: system, temperature: 0, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: "application/json", responseSchema: ParseSchema, abortSignal: signal },
  });
  return res.text ?? "";
};

export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
/** Theo tài liệu Groq (console.groq.com/docs/structured-outputs, đọc 02/12/2026). Model khác dùng JSON Object mode. */
export const GROQ_STRICT_MODELS = new Set(["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b", "meta-models/muse-spark-open"]);
export const GROQ_BEST_EFFORT_MODELS = new Set([...GROQ_STRICT_MODELS, "openai/gpt-oss-safeguard-20b"]);
export type GroqMode = "strict" | "best_effort" | "json_object";
export const groqMode = (model: string): GroqMode =>
  GROQ_STRICT_MODELS.has(model) ? "strict" : GROQ_BEST_EFFORT_MODELS.has(model) ? "best_effort" : "json_object";

/** Thân yêu cầu gửi Groq (tách riêng để test kiểm tra được mà không gọi mạng). */
export function groqBody(model: string, system: string, prompt: string): Record<string, unknown> {
  const mode = groqMode(model);
  const schema = parseJsonSchema({ strict: mode === "strict" });
  const response_format = mode === "json_object" ? { type: "json_object" }
    : { type: "json_schema", json_schema: { name: "parsed_command", strict: mode === "strict", schema } };
  // JSON Object mode không ép theo schema: đưa schema vào lời dặn (tài liệu yêu cầu nói rõ JSON trong prompt), Zod kiểm tra sau.
  const sys = mode === "json_object"
    ? `${system}\n\nChỉ trả về MỘT object JSON đúng JSON Schema sau; trường không có trong câu thì để null, không thêm trường khác:\n${JSON.stringify(schema)}`
    : system;
  // gpt-oss: suy nghĩ ít, không trả phần suy nghĩ (tham số theo console.groq.com/docs/reasoning).
  // Qwen 3.8: tắt suy nghĩ. Model khác: không gửi tham số suy nghĩ (có thể bị từ chối).
  const reasoning = model.startsWith("openai/gpt-oss-") ? { reasoning_effort: "low", include_reasoning: false }
    : model === "qwen/qwen3.8-27b" ? { reasoning_effort: "none" } : {};
  return { model, temperature: 0, max_completion_tokens: 2048, response_format, ...reasoning,
    messages: [{ role: "system", content: sys }, { role: "user", content: prompt }] };
}

export function parseRetryAfter(v: string | null | undefined, nowMs = Date.now()): number | undefined {
  if (!v) return undefined;
  const s = Number(v);
  if (Number.isFinite(s) && s >= 0) return s * 1000;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : Math.max(0, t - nowMs);
}

export const callGroq: CallFn = async ({ model, apiKey, system, prompt, signal }) => {
  const res = await fetch(GROQ_URL, {
    method: "POST", signal,
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify(groqBody(model, system, prompt)),
  });
  const data = (await res.json().catch(() => null)) as
    | { error?: { message?: string; code?: string }; choices?: { message?: { content?: string | null }; finish_reason?: string }[] } | null;
  if (!res.ok) {
    throw new ProviderHttpError(res.status, data?.error?.code ?? data?.error?.message ?? `HTTP ${res.status}`, parseRetryAfter(res.headers.get("retry-after")));
  }
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === "length") throw new InvalidOutputError("Groq dừng giữa chừng (hết max_completion_tokens)");
  if (typeof choice?.message?.content !== "string") throw new InvalidOutputError("Groq không trả nội dung");
  return choice.message.content;
};

// ---------------------------------------------------------------- Phân loại lỗi

const statusOf = (e: unknown): number | undefined => {
  const s = typeof e === "object" && e !== null && "status" in e ? Number((e as { status: unknown }).status) : NaN;
  return Number.isFinite(s) ? s : undefined;
};

export function classify(e: unknown, provider: Provider): { kind: FailKind; status?: number; retryAfterMs?: number } {
  if (e instanceof InvalidOutputError || e instanceof SyntaxError) return { kind: "invalid_output" };
  const status = statusOf(e);
  const msg = e instanceof Error ? e.message : String(e);
  const retryAfterMs = e instanceof ProviderHttpError ? e.retryAfterMs : undefined;
  if (status !== undefined) {
    if (status === 429) return { kind: "quota", status, retryAfterMs };
    if (status === 401 || status === 403) return { kind: "auth", status };
    if (status === 404) return { kind: "model_not_found", status };
    if (status === 400 && provider === "gemini" && /api[_ ]?key/i.test(msg)) return { kind: "auth", status };
    // Groq best-effort: "Generated JSON does not match the expected schema" (400, mã json_validate_failed); 422: model trả sai.
    if (provider === "groq" && (status === 422 || (status === 400 && /json_validate_failed|does not match the expected schema/i.test(msg)))) {
      return { kind: "invalid_output", status };
    }
    if (status >= 500 || status === 498) return { kind: "server", status };
    if (status >= 400) return { kind: "config", status };
  }
  if (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError" || /abort|timed? ?out/i.test(msg))) return { kind: "timeout" };
  return { kind: "network" };
}

// ---------------------------------------------------------------- Chuỗi dự phòng

export type ParseDeps = {
  config?: LlmConfig;
  gemini?: CallFn;
  groq?: CallFn;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
};
export type ParseResult = { raw: ParsedRaw; provider: Provider; model: string; attempts: AttemptLog[] };

/** Không ghi khóa, câu người dùng hay nội dung model trả về; chỉ ghi provider, model, thời gian, loại lỗi. */
function logLine(a: AttemptLog, n: number): string {
  return `[llm] ${a.provider} model=${a.model}${a.key ? ` key=#${a.key}` : ""} attempt=${n} `
    + (a.ok ? `ok ${a.ms}ms` : `fail kind=${a.kind}${a.status ? ` status=${a.status}` : ""} ${a.ms}ms`);
}

/**
 * Tách câu tiếng Việt thành ParsedRaw. only: giới hạn provider (bộ đánh giá chạy riêng Gemini hoặc Groq, không âm thầm chuyển).
 * Chính sách: 429, 5xx, quá giờ, lỗi mạng, JSON hỏng/sai hợp đồng -> sang model hoặc provider kế tiếp (không thử lại cùng cấu hình);
 * khóa Gemini sai -> thử khóa dự phòng cho cùng model (không đổi khóa vì 429: hai khóa cùng project chung hạn mức);
 * model không có (404) hay yêu cầu bị từ chối -> bỏ model đó. Hết giờ chung thì dừng, không gọi tiếp.
 */
export async function parseWithAi(system: string, text: string, opts: { only?: Provider[] } = {}, deps: ParseDeps = {}): Promise<ParseResult> {
  const cfg = deps.config ?? readLlmConfig();
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = deps.log ?? ((l: string) => console.info(l));
  const allowed = (p: Provider) => !opts.only || opts.only.includes(p);
  const gemini = allowed("gemini") ? cfg.gemini : null;
  const groq = allowed("groq") ? cfg.groq : null;
  if (!gemini && !groq) throw new LlmUnavailableError(notConfiguredMessage(opts.only));

  const deadline = now() + cfg.deadlineMs;
  const attempts: AttemptLog[] = [];
  let lastErr: unknown;

  /** Một lần gọi. Trả kết quả, hoặc null kèm lỗi đã phân loại (đã ghi log). */
  async function attempt(provider: Provider, model: string, apiKey: string, key: number | undefined, timeoutMs: number) {
    const reserve = provider === "gemini" && groq ? GROQ_TIMEOUT_MS : 0; // chừa giờ cho Groq khi Gemini chậm
    const budget = Math.min(timeoutMs, deadline - now() - reserve);
    const t0 = now();
    if (budget < MIN_ATTEMPT_MS) {
      const a: AttemptLog = { provider, model, key, ms: 0, ok: false, kind: "deadline" };
      attempts.push(a); log(logLine(a, attempts.length));
      return { ok: false as const, kind: "deadline" as FailKind };
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), budget);
    try {
      const out = await (provider === "gemini" ? deps.gemini ?? callGemini : deps.groq ?? callGroq)(
        { model, apiKey, system, prompt: text, signal: ctl.signal, timeoutMs: budget });
      const raw = readParsedRaw(out);
      const a: AttemptLog = { provider, model, key, ms: now() - t0, ok: true };
      attempts.push(a); log(logLine(a, attempts.length));
      return { ok: true as const, raw };
    } catch (e) {
      lastErr = e;
      const c = ctl.signal.aborted ? { kind: "timeout" as FailKind } : classify(e, provider);
      const a: AttemptLog = { provider, model, key, ms: now() - t0, ok: false, kind: c.kind, ...(c.status ? { status: c.status } : {}) };
      attempts.push(a); log(logLine(a, attempts.length));
      return { ok: false as const, ...c };
    } finally {
      clearTimeout(timer);
    }
  }

  if (gemini) {
    const deadKeys = new Set<number>();
    for (const model of gemini.models) {
      for (const [i, apiKey] of gemini.keys.entries()) {
        if (deadKeys.has(i)) continue;
        const r = await attempt("gemini", model, apiKey, gemini.keys.length > 1 ? i + 1 : undefined, GEMINI_TIMEOUT_MS);
        if (r.ok) return { raw: r.raw, provider: "gemini", model, attempts };
        if (r.kind === "auth") { deadKeys.add(i); continue; } // khóa này hỏng: thử khóa kia cho cùng model
        break; // lỗi khác không phụ thuộc khóa: sang model dự phòng
      }
      if (deadKeys.size === gemini.keys.length || now() >= deadline) break;
    }
  }

  if (groq) {
    let r = await attempt("groq", groq.model, groq.key, undefined, GROQ_TIMEOUT_MS);
    // Tôn trọng retry-after: chỉ thử lại một lần khi thời gian chờ ngắn và vẫn còn đủ giờ.
    if (!r.ok && r.kind === "quota" && r.retryAfterMs !== undefined && r.retryAfterMs <= MAX_RETRY_AFTER_MS
        && deadline - now() - r.retryAfterMs >= MIN_ATTEMPT_MS) {
      await sleep(r.retryAfterMs);
      r = await attempt("groq", groq.model, groq.key, undefined, GROQ_TIMEOUT_MS);
    }
    if (r.ok) return { raw: r.raw, provider: "groq", model: groq.model, attempts };
  }

  throw new LlmUnavailableError(failureMessage(attempts, lastErr), { cause: lastErr, attempts });
}

// ---------------------------------------------------------------- Thông báo cho người dùng

const TAIL = " Bạn có thể nhập điều kiện bằng tay.";

function notConfiguredMessage(only?: Provider[]): string {
  if (only?.length === 1 && only[0] === "groq") return "Chưa cấu hình GROQ_API_KEY hoặc GROQ_MODEL." + TAIL;
  if (only?.length === 1 && only[0] === "gemini") return "Chưa cấu hình GEMINI_API_KEY hoặc GEMINI_MODEL." + TAIL;
  return "Chưa cấu hình AI tách lệnh (GEMINI_API_KEY và GEMINI_MODEL, hoặc GROQ_API_KEY và GROQ_MODEL)." + TAIL;
}

/** Nói rõ lý do Gemini lỗi để người chạy demo biết cần sửa gì (key, model hay hết lượt). Dùng khi chỉ Gemini được thử. */
export function describeLlmError(e: unknown, model: string): string {
  const status = statusOf(e) ?? NaN;
  if (status === 429) return "Gemini báo hết lượt gọi (429). Thử lại sau ít phút hoặc đổi API key." + TAIL;
  if (status === 404) return `Gemini không tìm thấy model "${model}" (404). Kiểm tra biến GEMINI_MODEL.` + TAIL;
  if (status === 400 || status === 401 || status === 403) return `Gemini từ chối API key hoặc yêu cầu (${status}). Kiểm tra GEMINI_API_KEY.` + TAIL;
  if (status >= 500) return `Máy chủ Gemini đang lỗi (${status}). Thử lại sau.` + TAIL;
  if (e instanceof Error && (e.name === "AbortError" || /abort|timed? ?out/i.test(e.message))) return "Gemini trả lời quá chậm." + TAIL;
  if (e instanceof SyntaxError || e instanceof InvalidOutputError) return "Gemini trả về dữ liệu không đọc được." + TAIL;
  return "Không gọi được Gemini (lỗi kết nối)." + TAIL;
}

const REASON: Record<FailKind, (s?: number) => string> = {
  quota: () => "hết lượt gọi (429)",
  auth: (s) => `từ chối API key (${s})`,
  model_not_found: () => "không tìm thấy model (404)",
  config: (s) => `từ chối yêu cầu (${s})`,
  server: (s) => `máy chủ đang lỗi (${s})`,
  timeout: () => "trả lời quá chậm",
  network: () => "lỗi kết nối",
  invalid_output: () => "trả dữ liệu không hợp lệ",
  deadline: () => "chưa kịp thử vì hết thời gian chờ",
};

/** Chỉ Gemini được thử: giữ thông báo cũ. Có Groq: nêu lý do của từng nhà cung cấp, để không hiểu nhầm là chỉ thử Gemini. */
export function failureMessage(attempts: AttemptLog[], lastErr: unknown): string {
  const providers = [...new Set(attempts.map((a) => a.provider))];
  // Lỗi thật của lần gọi cuối (bỏ qua lượt "chưa kịp thử" phía sau, vd model dự phòng không còn giờ sau khi model chính quá chậm).
  const lastOf = (p: Provider) => {
    const mine = attempts.filter((a) => a.provider === p);
    return [...mine].reverse().find((a) => a.kind !== "deadline") ?? mine[mine.length - 1];
  };
  if (providers.length === 1 && providers[0] === "gemini") {
    const last = lastOf("gemini")!;
    return last.kind === "deadline" ? "Gemini trả lời quá chậm." + TAIL : describeLlmError(lastErr, last.model);
  }
  const parts = providers.map((p) => {
    const a = lastOf(p)!;
    return `${p === "gemini" ? "Gemini" : "Groq"} ${REASON[a.kind ?? "network"](a.status)}`;
  });
  return `Chưa tách được lệnh bằng AI: ${parts.join("; ")}.` + TAIL;
}
