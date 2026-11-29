// Tách lệnh tiếng Việt -> giấy ủy quyền nháp.
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { Conditions } from "@/core/mandate";
import { normalizeParsed, type ParsedRaw } from "@/core/normalize";
import { generateJson, LlmUnavailableError, ParseSchema, PARSE_SYSTEM_PROMPT, takeLlmQuota } from "@/core/llm";
import { jsonError, readBody } from "@/core/http";
import { cachedParse } from "@/core/samples";
import { outstandingBills, preselect } from "@/services/utility/lookup";

const Body = z.object({ sessionId: z.uuid(), text: z.string().trim().min(1).max(500) });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, text } = body.data;

  // Câu mẫu dùng đầu ra lưu sẵn, không tốn lượt gọi (hướng dẫn bước 4, tiết kiệm quota).
  let raw: ParsedRaw | null = cachedParse(text);
  if (!raw) {
    if (!takeLlmQuota(sessionId)) {
      return jsonError("Phiên này đã dùng hết lượt tách lệnh bằng AI. Bạn có thể nhập điều kiện bằng tay.", 429, { fallback: "manual" });
    }
    try {
      raw = await generateJson<ParsedRaw>(PARSE_SYSTEM_PROMPT, text, ParseSchema);
    } catch (e) {
      if (e instanceof LlmUnavailableError) return jsonError(e.message, 503, { fallback: "manual" });
      throw e;
    }
  }

  // Câu gốc dùng làm dự phòng khi LLM bỏ mất từ so sánh ngân sách ("dưới" / "tối đa").
  const draft = normalizeParsed(raw, { now: new Date(), text });
  // Điện/nước: tra công nợ của địa điểm và chọn sẵn hóa đơn (kỳ người dùng nói, hoặc mọi hóa đơn còn nợ).
  // Tô vàng để người dùng kiểm tra lại trên thẻ trước khi xác nhận.
  const dc = draft.conditions;
  if ((dc.service === "electricity" || dc.service === "water") && typeof dc.placeId === "string") {
    const list = await db.transaction((tx) => outstandingBills(tx, sessionId, dc.service as "electricity" | "water", dc.placeId as string));
    const picked = list ? preselect(list, dc.period as string | null) : [];
    if (picked.length) { dc.billCodes = picked; draft.assumptions.push("billCodes"); }
  }
  const check = Conditions.safeParse(draft.conditions);
  const missing = [...new Set([...draft.missing, ...(check.success ? [] : check.error.issues.map((i) => i.path.join(".")))])];

  // Sửa so với code mẫu: mẫu chưa có đoạn lưu mandate và biến mandateId; lưu bản nháp ở đây.
  // conditions có thể chưa đủ trường khi còn missing; route confirm kiểm tra lại bằng Zod trước khi xác nhận.
  const [row] = await db.insert(mandates).values({
    sessionId, service: draft.service ?? "unknown", rawText: text,
    conditions: (check.success ? check.data : draft.conditions) as Conditions, status: "draft",
  }).returning({ id: mandates.id });

  return Response.json({ mandateId: row.id, conditions: check.success ? check.data : draft.conditions,
    missing, assumptions: draft.assumptions, choices: draft.choices ?? {}, rawText: text });
}
