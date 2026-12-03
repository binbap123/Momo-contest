// Lưu giao dịch đang làm phía trình duyệt và đồng bộ giữa các tab cùng phiên.
// - localStorage (ghi đồng bộ mỗi lần gõ / đổi): đóng tab ngay sau khi gõ vẫn còn chữ; máy chủ nhận bản lưu sau vài trăm ms.
// - Kênh BroadcastChannel + sự kiện trong cùng tab: tab khác biết giao dịch vừa bị bỏ / phiên vừa đặt lại / đơn vừa đổi.
// Không thay thế máy chủ: khi mở lại, bản trên máy chủ là chuẩn; bản cục bộ chỉ dùng khi cùng epoch và mới hơn (chưa kịp gửi).
import type { FlowUi } from "./types";

/** Mã tab: phân biệt bản lưu của tab này với tab khác (không lưu lại giữa các lần tải trang). */
export const TAB_ID = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `t${Math.random().toString(36).slice(2)}`;

const KEY = (sessionId: string) => `vi-uy-quyen:flow:${sessionId}`;

/** epoch: epoch máy chủ khi ghi; pending: chưa được máy chủ nhận; at: thời điểm ghi (ms). */
export type LocalFlow = { epoch: number; ui: FlowUi; at: number; pending: boolean };

export function readLocal(sessionId: string): LocalFlow | null {
  try {
    const raw = localStorage.getItem(KEY(sessionId));
    const v = raw ? (JSON.parse(raw) as LocalFlow) : null;
    return v && typeof v.epoch === "number" && v.ui && typeof v.ui === "object" ? v : null;
  } catch { return null; }
}
export function writeLocal(sessionId: string, v: LocalFlow) {
  try { localStorage.setItem(KEY(sessionId), JSON.stringify(v)); } catch { /* chế độ riêng tư / đầy bộ nhớ: còn bản trên máy chủ */ }
}
export function clearLocal(sessionId: string) {
  try { localStorage.removeItem(KEY(sessionId)); } catch { /* bỏ qua */ }
}

/** Tin giữa các tab. epoch: giao dịch bị bỏ / phiên đặt lại; saved: tab khác vừa lưu; order: đơn đang làm đổi (tạo, nhà cung cấp sửa, trả). */
export type FlowMsg =
  | { type: "epoch"; sessionId: string; epoch: number; tabId: string; reason: "abandon" | "reset" }
  | { type: "saved"; sessionId: string; revision: number; tabId: string }
  | { type: "order"; sessionId: string; orderId: string | null; version?: number; tabId: string; by?: "supplier" | "wallet" };

const EVENT = "vi-uy-quyen:flow";
let channel: BroadcastChannel | null = null;
function ch(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  return (channel ??= new BroadcastChannel("vi-uy-quyen"));
}

export function emitFlow(msg: FlowMsg) {
  ch()?.postMessage(msg);
  window.dispatchEvent(new CustomEvent<FlowMsg>(EVENT, { detail: msg })); // cùng tab (vd trang Công cụ trong cùng layout)
}

export function onFlow(cb: (m: FlowMsg) => void): () => void {
  const c = ch();
  const fromChannel = (e: MessageEvent<FlowMsg>) => cb(e.data);
  const fromTab = (e: Event) => cb((e as CustomEvent<FlowMsg>).detail);
  c?.addEventListener("message", fromChannel);
  window.addEventListener(EVENT, fromTab);
  return () => { c?.removeEventListener("message", fromChannel); window.removeEventListener(EVENT, fromTab); };
}
