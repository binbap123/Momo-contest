// Câu trả lời bổ sung trên thẻ ủy quyền nháp. Câu ngắn ("ừ, bạn chọn đi", "đều được", "cái nào rẻ hơn thì lấy") hiểu bằng code theo mục
// ví đang hỏi, không tốn lượt AI. Câu có thông tin mới ("thứ Bảy, rạp Ánh Sao") tách lệnh bằng AI như một lệnh (một lượt của phiên),
// rồi chỉ cập nhật các trường câu đó nói tới; điều kiện khác, kể cả quyền tự chọn đã có, giữ nguyên. Không xác nhận thay người dùng.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates } from "@/db/schema";
import { AUTO_TARGETS, Conditions, SERVICES } from "@/core/mandate";
import { normalizeParsed } from "@/core/normalize";
import { jsonError, readBody } from "@/core/http";
import { parseRequest } from "@/core/parseRequest";
import { applyDelegation, mergeReply, missingAfter, resolveReply } from "@/core/reply";
import { preselectForDraft } from "@/services/utility/lookup";
import { withSessionData } from "@/core/session-data";
import { formatVnd } from "@/core/normalize";

export const maxDuration = 60;

const Body = z.object({
  sessionId: z.uuid(), mandateId: z.uuid(), text: z.string().trim().min(1).max(300),
  /** Điều kiện đang hiện trên thẻ (người dùng có thể đã sửa tay). */
  conditions: z.record(z.string(), z.unknown()),
  missing: z.array(z.string()).max(40).default([]),
  offered: z.array(z.enum(AUTO_TARGETS)).max(5).optional(),
});

const LABEL: Record<string, string> = {
  budget: "Ngân sách", date: "Ngày", movieId: "Phim", cinemaIds: "Rạp", quantity: "Số vé", origin: "Điểm đi", destination: "Điểm đến",
  operatorIds: "Nhà xe", placeId: "Địa điểm", gb: "Dung lượng", days: "Số ngày", timeFrom: "Suất từ", timeTo: "Suất đến",
  departFrom: "Khởi hành từ", departTo: "Khởi hành đến", language: "Phiên bản", format: "Định dạng", arriveBy: "Giờ đến",
};
const show = (v: unknown) => v && typeof v === "object" && "amountVnd" in (v as object)
  ? `${(v as { op: string }).op === "lt" ? "<" : "≤"} ${formatVnd((v as { amountVnd: number }).amountVnd)}` : Array.isArray(v) ? v.join(", ") : String(v);

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, mandateId, text, conditions: current, missing, offered } = body.data;
  return withSessionData(sessionId, async () => {
    const [m] = await db.select().from(mandates).where(and(eq(mandates.id, mandateId), eq(mandates.sessionId, sessionId)));
    if (!m) return jsonError("Không tìm thấy giấy ủy quyền.", 404);
    if (m.status !== "draft") return jsonError("Giấy ủy quyền đã xác nhận: sửa trực tiếp trên thẻ rồi xác nhận lại.", 409);
    const service = current.service;
    if (typeof service !== "string" || !(SERVICES as readonly string[]).includes(service)) return jsonError("Chưa chọn dịch vụ.", 400);
    const svc = service as (typeof SERVICES)[number];

    let next: Record<string, unknown> = { ...current };
    const corrections: { field: string; message: string }[] = [];
    const clarify: Record<string, { question: string }> = {};
    let note: string | undefined;

    const outcome = resolveReply(text, { service: svc, conditions: current, missing, offered });
    if (outcome.kind === "ask") note = outcome.question;
    else if (outcome.kind === "delegate") {
      next = applyDelegation(current, outcome.fields, outcome.evidence, outcome.prefer);
      corrections.push({ field: "autoPick", message: `Hệ thống tự chọn: ${outcome.fields.map((f) => ({ movie: "phim", cinema: "rạp", operator: "nhà xe", package: "gói", period: "kỳ hóa đơn" })[f]).join(", ")} (“${outcome.evidence}”)` });
    } else {
      const parsed = await parseRequest(sessionId, text);
      if (!parsed.ok) return jsonError(parsed.message, parsed.status, { fallback: "manual" });
      // Câu trả lời thuộc việc đang làm: giữ dịch vụ của thẻ (câu "thứ Bảy" một mình không nhận ra dịch vụ).
      const raw = { ...parsed.raw, service: svc };
      const draft = normalizeParsed(raw, { now: new Date(), text });
      const merged = mergeReply(current, raw, draft);
      next = merged.conditions;
      for (const r of merged.replaced) corrections.push({ field: r.field, message: `${LABEL[r.field] ?? r.field}: ${show(r.from)} → ${show(r.to)} (thay theo câu trả lời)` });
      for (const k of merged.touched) if (draft.intent?.clarify[k]) clarify[k] = draft.intent.clarify[k];
      if (!merged.touched.length && !draft.conditions.autoPick) note = "Chưa thấy thông tin nào để cập nhật. Hãy trả lời ngắn, vd “thứ Bảy”, “rạp Ánh Sao”, hoặc sửa trực tiếp trên thẻ.";
      if (merged.touched.includes("placeId")) delete next.billCodes; // đổi địa điểm thì chọn lại hóa đơn của nơi mới
    }

    // Điện/nước: chọn sẵn hóa đơn theo quyền vừa giao (một kỳ cũ nhất) hoặc kỳ vừa nói.
    let autoNote: string | undefined;
    if ((svc === "electricity" || svc === "water") && !Array.isArray(next.billCodes)) {
      const pick = (next.autoPick as { field: string }[] | undefined)?.some((p) => p.field === "period") ? "one" : undefined;
      const bills = await db.transaction((tx) => preselectForDraft(tx, sessionId, next, pick));
      if (bills.picked.length) next.billCodes = bills.picked;
      if (bills.question) clarify.billCodes = { question: bills.question };
      autoNote = bills.autoNote ?? bills.notice;
    }

    const stillMissing = [...new Set([...missingAfter(next), ...missing.filter((k) => next[k.split(".")[0]] === undefined)])];
    const check = Conditions.safeParse(next);
    await db.update(mandates).set({ conditions: (check.success ? check.data : next) as Conditions }).where(eq(mandates.id, mandateId));
    return Response.json({ conditions: check.success ? check.data : next, missing: stillMissing, corrections, clarify,
      ...(note ? { note } : {}), ...(autoNote ? { autoNote } : {}) });
  });
}
