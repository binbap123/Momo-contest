// Nhập điều kiện bằng tay khi Gemini lỗi hoặc hết lượt (hướng dẫn bước 4): tạo giấy ủy quyền nháp rỗng cho dịch vụ đã chọn,
// người dùng điền từng trường trên thẻ rồi xác nhận như bình thường.
// Cũng dùng cho lượt thứ hai của lệnh "đóng cả điện lẫn nước" (đặc tả 4.3): prefill mang địa điểm và kỳ của lượt đầu,
// hóa đơn được chọn sẵn như khi tách lệnh, không gọi Gemini lần nữa.
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { Conditions, SERVICES } from "@/core/mandate";
import { jsonError, readBody } from "@/core/http";
import { placeById } from "@/services/utility/data";
import { preselectForDraft } from "@/services/utility/lookup";
import { withSessionData } from "@/core/session-data";

const Prefill = z.object({ placeId: z.string().optional(), period: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional() });
const Body = z.object({ sessionId: z.uuid(), service: z.enum(SERVICES), text: z.string().trim().max(500).default(""), prefill: Prefill.optional() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, service, text, prefill } = body.data;
  return withSessionData(sessionId, async () => {
  const conditions = { service, escalateIf: [] } as Record<string, unknown>;
  if (service === "mobile_data") Object.assign(conditions, { autoRenew: false, scope: null });
  if (service === "bus") conditions.operatorIds = null;
  const assumptions: string[] = [];
  let billNotice: { message: string; nothingToPay: boolean; suggest?: string } | undefined;
  try {
    if ((service === "electricity" || service === "water") && prefill) {
      if (prefill.placeId && placeById(prefill.placeId)) conditions.placeId = prefill.placeId;
      conditions.period = prefill.period ?? null;
      const bills = await db.transaction((tx) => preselectForDraft(tx, sessionId, conditions));
      if (bills.picked.length) { conditions.billCodes = bills.picked; assumptions.push("billCodes"); }
      if (bills.notice) billNotice = { message: bills.notice, nothingToPay: !!bills.nothingToPay, ...(bills.suggest ? { suggest: bills.suggest } : {}) };
    }
    const check = Conditions.safeParse(conditions);
    const missing = check.success ? [] : [...new Set(check.error.issues.map((i) => i.path.join(".")))];
    const [row] = await db.insert(mandates).values({ sessionId, service, rawText: text || "(nhập tay)",
      conditions: (check.success ? check.data : conditions) as Conditions, status: "draft" }).returning({ id: mandates.id });
    return Response.json({ mandateId: row.id, conditions: check.success ? check.data : conditions, missing, assumptions, choices: {}, rawText: text,
      ...(billNotice ? { billNotice } : {}) });
  } catch {
    return jsonError("Không tạo được giấy ủy quyền. Phiên có thể đã bị xoá, hãy tạo phiên mới.", 400);
  }
  });
}
