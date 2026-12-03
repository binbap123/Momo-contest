// Tách lệnh tiếng Việt -> giấy ủy quyền nháp.
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { Conditions } from "@/core/mandate";
import { normalizeParsed } from "@/core/normalize";
import { jsonError, readBody } from "@/core/http";
import { parseRequest } from "@/core/parseRequest";
import { preselectForDraft } from "@/services/utility/lookup";
import { withSessionData } from "@/core/session-data";
import { retireMandate } from "@/core/replace";
import { PRICE_REVIEW_KEY, reviewOf } from "@/core/price-review";
import { setActive } from "@/core/session-flow";

// Chuỗi AI (Gemini rồi Groq) có hạn chót 30 giây (LLM_DEADLINE_MS); chừa thêm cho bước tra database và lưu bản nháp.
export const maxDuration = 60;

// replaces: giấy ủy quyền đang hiện trên màn hình khi người dùng bấm "Phân tích lại"; bị thay ngay, kể cả khi phân tích lỗi.
const Body = z.object({ sessionId: z.uuid(), text: z.string().trim().min(1).max(500), replaces: z.uuid().optional() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, text, replaces } = body.data;
  return withSessionData(sessionId, async () => {
  await retireMandate(sessionId, replaces);

  // Câu mẫu dùng đầu ra lưu sẵn, không tốn lượt gọi (hướng dẫn bước 4, tiết kiệm quota).
  // Câu khác tốn một lượt của phiên rồi qua chuỗi Gemini -> Groq; không được thì giao diện mở nhập tay.
  const parsed = await parseRequest(sessionId, text);
  if (!parsed.ok) return jsonError(parsed.message, parsed.status, { fallback: "manual" });
  const raw = parsed.raw;

  // Câu gốc dùng làm dự phòng khi LLM bỏ mất từ so sánh ngân sách ("dưới" / "tối đa").
  const draft = normalizeParsed(raw, { now: new Date(), text });
  // Điện/nước: tra công nợ của địa điểm và chọn sẵn hóa đơn (kỳ người dùng nói, hoặc mọi hóa đơn còn nợ).
  // Tô vàng để người dùng kiểm tra lại trên thẻ trước khi xác nhận.
  const dc = draft.conditions;
  const bills = await db.transaction((tx) => preselectForDraft(tx, sessionId, dc, draft.billPick));
  if (bills.picked.length) { dc.billCodes = bills.picked; draft.assumptions.push("billCodes"); }
  if (bills.question && draft.intent) draft.intent.clarify.billCodes ??= { question: bills.question };
  const check = Conditions.safeParse(draft.conditions);
  const missing = [...new Set([...draft.missing, ...(check.success ? [] : check.error.issues.map((i) => i.path.join(".")))])];

  // Sửa so với code mẫu: mẫu chưa có đoạn lưu mandate và biến mandateId; lưu bản nháp ở đây.
  // conditions có thể chưa đủ trường khi còn missing; route confirm kiểm tra lại bằng Zod trước khi xác nhận.
  // Trường giá đã nói mà ví chưa đọc trọn: lưu câu hỏi và cách hiểu đề xuất cùng bản nháp; route xác nhận đòi trường đó phải được chốt
  // (core/price-review.ts), route đọc lại trả lại để thẻ hiện đúng như lúc vừa phân tích.
  const review = check.success ? null : reviewOf(draft.conditions, draft.intent?.clarify);
  const [row] = await db.insert(mandates).values({
    sessionId, service: draft.service ?? "unknown", rawText: text,
    conditions: (check.success ? check.data : { ...draft.conditions, ...(review ? { [PRICE_REVIEW_KEY]: review } : {}) }) as Conditions, status: "draft",
  }).returning({ id: mandates.id });
  await setActive(db, sessionId, { mandateId: row.id, orderId: null }); // giao dịch đang làm của phiên (tab khác đọc được)

  return Response.json({ mandateId: row.id, conditions: check.success ? check.data : draft.conditions,
    missing, assumptions: draft.assumptions, choices: draft.choices ?? {}, rawText: text,
    ...(draft.followUp ? { followUp: draft.followUp } : {}),
    // Đối chiếu với câu gốc (core/intent.ts): trường thêm, chỉ có khi có nội dung, không nằm trong conditions.
    ...(draft.intent && Object.keys(draft.intent.clarify).length ? { clarify: draft.intent.clarify } : {}),
    ...(draft.intent?.corrections.length ? { corrections: draft.intent.corrections } : {}),
    ...(draft.intent?.defaults.length ? { defaults: draft.intent.defaults } : {}),
    ...(draft.billPick ? { billPick: draft.billPick } : {}),
    ...(bills.autoNote ? { autoNote: bills.autoNote } : {}),
    ...(bills.notice ? { billNotice: { message: bills.notice, nothingToPay: !!bills.nothingToPay, ...(bills.suggest ? { suggest: bills.suggest } : {}) } } : {}) });
  });
}
