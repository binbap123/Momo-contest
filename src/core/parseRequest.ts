// Lấy đầu ra tách lệnh cho một câu người dùng gửi: câu mẫu dùng kết quả lưu sẵn (không gọi AI, không tốn lượt);
// câu khác tốn đúng một lượt của phiên rồi đi qua chuỗi Gemini -> Groq. Hết lượt thì không gọi provider nào.
import type { ParsedRaw } from "./normalize";
import { cachedParse } from "./samples";
import { LlmUnavailableError, parseWithAi, type Provider } from "./aiParse";
import { PARSE_SYSTEM_PROMPT, takeLlmQuota } from "./llm";

export type ParseSource = "cache" | Provider;
export type ParseOutcome =
  | { ok: true; raw: ParsedRaw; source: ParseSource }
  | { ok: false; status: 429 | 503; message: string };

export type ParseRequestDeps = {
  takeQuota?: (sessionId: string) => boolean;
  parse?: (text: string) => Promise<{ raw: ParsedRaw; provider: Provider }>;
};

export const QUOTA_MESSAGE = "Phiên này đã dùng hết lượt tách lệnh bằng AI. Bạn có thể nhập điều kiện bằng tay.";

export async function parseRequest(sessionId: string, text: string, deps: ParseRequestDeps = {}): Promise<ParseOutcome> {
  const cached = cachedParse(text);
  if (cached) return { ok: true, raw: cached, source: "cache" };
  if (!(deps.takeQuota ?? takeLlmQuota)(sessionId)) return { ok: false, status: 429, message: QUOTA_MESSAGE };
  try {
    const r = await (deps.parse ?? ((t: string) => parseWithAi(PARSE_SYSTEM_PROMPT, t)))(text);
    return { ok: true, raw: r.raw, source: r.provider };
  } catch (e) {
    if (e instanceof LlmUnavailableError) return { ok: false, status: 503, message: e.message };
    throw e;
  }
}
