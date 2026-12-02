// Trạng thái bốn bước của luồng (Giao việc → Xác nhận ủy quyền → Chọn kết quả → Duyệt thanh toán), suy ra từ dữ liệu
// đang có. Thuần, không React: chỉ phục vụ trình bày, không quyết định nghiệp vụ (máy chủ vẫn kiểm tra mọi bước).

export type StepId = 1 | 2 | 3 | 4;
/** todo: chưa tới; active: đang thao tác; done: xong; stale: kết quả theo điều kiện cũ. */
export type StepState = "todo" | "active" | "done" | "stale";

export const STEP_TITLES: Record<StepId, string> = { 1: "Giao việc", 2: "Xác nhận ủy quyền", 3: "Chọn kết quả", 4: "Duyệt thanh toán" };
/** Nhãn ngắn cho thanh bước trên màn hẹp (nhãn dài xuống dòng không đều ở 375 px). */
export const STEP_SHORT: Record<StepId, string> = { 1: "Giao việc", 2: "Xác nhận", 3: "Chọn", 4: "Duyệt" };

export type FlowInput = {
  hasDraft: boolean;
  confirmed: boolean;   // đã có giấy ủy quyền được máy chủ xác nhận
  dirty: boolean;       // người dùng sửa điều kiện sau khi xác nhận, chưa xác nhận lại
  hasResults: boolean;  // đã mở bước kết quả (đang tìm hoặc có kết quả)
  hasOrder: boolean;
  paid: boolean;
};

export type FlowView = { current: StepId; states: Record<StepId, StepState>; note: Partial<Record<StepId, string>> };

export function flowView(f: FlowInput): FlowView {
  const states: Record<StepId, StepState> = { 1: "active", 2: "todo", 3: "todo", 4: "todo" };
  const note: FlowView["note"] = {};
  if (!f.hasDraft) return { current: 1, states, note };
  states[1] = "done";
  if (!f.confirmed || f.dirty) {
    states[2] = "active";
    note[2] = f.dirty ? "Đã sửa, cần xác nhận lại" : "Chưa xác nhận";
    // Kết quả và đơn cũ theo điều kiện trước khi sửa: đánh dấu cũ, không coi là đã khớp điều kiện mới.
    if (f.dirty && f.hasResults) { states[3] = "stale"; note[3] = "Theo điều kiện cũ"; }
    if (f.dirty && f.hasOrder) { states[4] = "stale"; note[4] = "Theo điều kiện cũ"; }
    return { current: 2, states, note };
  }
  states[2] = "done";
  if (!f.hasOrder) { states[3] = "active"; return { current: 3, states, note }; }
  states[3] = "done";
  states[4] = f.paid ? "done" : "active";
  if (f.paid) note[4] = "Đã thanh toán";
  return { current: 4, states, note };
}

/** Hạn hiệu lực của giấy ủy quyền đã xác nhận: còn bao nhiêu phút, sắp hết (dưới 10 phút) hay đã hết. */
export type Validity = { expired: boolean; minutesLeft: number; soon: boolean };

export function validity(expiresAt: string | Date, now: Date | number): Validity {
  const ms = new Date(expiresAt).getTime() - new Date(now).getTime();
  const minutesLeft = Math.max(0, Math.ceil(ms / 60_000));
  return { expired: ms <= 0, minutesLeft, soon: ms > 0 && minutesLeft <= 10 };
}

/** "còn 42 phút", "còn 1 giờ 5 phút", "còn dưới 1 phút" */
export function remainingLabel(v: Validity): string {
  if (v.expired) return "đã hết hạn";
  if (v.minutesLeft <= 1) return "còn dưới 1 phút";
  const h = Math.floor(v.minutesLeft / 60), m = v.minutesLeft % 60;
  return `còn ${h ? `${h} giờ${m ? ` ${m} phút` : ""}` : `${m} phút`}`;
}

/** Chỉ mở lại được bước đã tới (không nhảy qua bước xác nhận bắt buộc). */
export const reachable = (s: StepState) => s !== "todo";
