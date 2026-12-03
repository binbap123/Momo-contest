"use client";
// Ô giao việc tự giữ chữ đang gõ: gõ phím chỉ render lại ô này, không render lại cả bốn bước bên dưới
// (đo trước khi tách: p90 ~200 ms mỗi phím ở CPU chậm 4 lần khi bước 4 đang mở). WalletApp đọc / đặt chữ qua ref
// (trang Công cụ điền câu của ca thử vào đây). Màn giao dịch không hiện câu mẫu; ca thử nằm ở trang Công cụ.
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Button } from "./ui";

export const MAX_TEXT = 500;

export type ComposerHandle = { get: () => string; set: (text: string) => void; focus: () => void };

/** again: đã có giấy ủy quyền từ câu trước; sửa nguyên câu rồi bấm "Phân tích lại" để thay hẳn bằng yêu cầu mới. */
export function TaskComposer({ ref, busy, ready, again = false, onSubmit, onChange }: {
  ref: Ref<ComposerHandle>; busy: boolean; ready: boolean; again?: boolean; onSubmit: () => void;
  /** Người dùng vừa gõ (không gọi khi WalletApp đặt chữ): lưu ngay, gõ tới đâu giữ tới đó. */
  onChange?: () => void;
}) {
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({
    get: () => input.current?.value ?? text,
    set: (t: string) => setText(t),
    focus: () => input.current?.focus({ preventScroll: true }),
  }), [text]);

  return (
    <>
      <div>
        <label htmlFor="task-text" className="mb-1.5 block text-sm font-medium text-ink-2">Yêu cầu của bạn</label>
        <textarea id="task-text" ref={input} value={text} onChange={(e) => { setText(e.target.value); onChange?.(); }} rows={3} maxLength={MAX_TEXT}
          aria-describedby="task-count"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(); } }}
          placeholder="Nhập yêu cầu"
          className="field resize-none text-base leading-relaxed" />
      </div>

      <div className="flex items-center justify-between gap-3">
        <span id="task-count" className="money text-xs text-ink-3" aria-label={`${text.length} trên ${MAX_TEXT} ký tự`}>{text.length}/{MAX_TEXT}</span>
        <Button type="submit" size="lg" icon="send" busy={busy} disabled={!ready || !text.trim()}>{again ? "Phân tích lại" : "Giao việc"}</Button>
      </div>
    </>
  );
}
