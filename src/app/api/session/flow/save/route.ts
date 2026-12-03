// Tab lưu tự động bản nháp giao diện của giao dịch đang làm (câu đang gõ, sửa chưa xác nhận, lựa chọn, ghế, lượt điện + nước).
// epoch là epoch tab đã đọc: giao dịch đã bị bỏ hoặc phiên đã đặt lại sau đó thì 409 kèm epoch mới, tab tải lại bản trên máy chủ.
// Nhận cả navigator.sendBeacon lúc đóng tab (thân là JSON, content-type có thể là text/plain).
import { z } from "zod";
import { jsonError, readBody } from "@/core/http";
import { saveUi } from "@/core/session-flow";

const Body = z.object({
  sessionId: z.uuid(), epoch: z.number().int().min(0), tabId: z.string().min(1).max(64),
  ui: z.record(z.string(), z.unknown()).refine((u) => JSON.stringify(u).length <= 200_000, "Bản nháp quá lớn"),
});

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, epoch, ui, tabId } = body.data;
  const r = await saveUi(sessionId, epoch, ui, tabId);
  if (!r) return jsonError("Không tìm thấy phiên thử nghiệm.", 404, { code: "NO_SESSION" });
  if (!r.ok) return jsonError("Giao dịch này đã được bắt đầu lại hoặc phiên đã đặt lại ở nơi khác.", 409, { code: "STALE_EPOCH", ...r });
  return Response.json(r);
}
