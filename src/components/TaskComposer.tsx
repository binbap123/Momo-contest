"use client";
// Ô giao việc tự giữ chữ đang gõ: gõ phím chỉ render lại ô này, không render lại cả bốn bước bên dưới
// (đo trước khi tách: p90 ~200 ms mỗi phím ở CPU chậm 4 lần khi bước 4 đang mở). WalletApp đọc / đặt chữ qua ref.
import { useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Catalog } from "./types";
import { Button } from "./ui";
import { ServiceIcon, servicesOfIcon } from "./icons";

export const MAX_TEXT = 500;

export type ComposerHandle = { get: () => string; set: (text: string) => void; focus: () => void };

export function TaskComposer({ ref, samples, busy, ready, onSubmit }: {
  ref: Ref<ComposerHandle>; samples: Catalog["samples"]; busy: boolean; ready: boolean; onSubmit: () => void;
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
        <textarea id="task-text" ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={MAX_TEXT}
          aria-describedby="task-hint"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(); } }}
          placeholder="Ví dụ: Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026, tối đa 600.000đ."
          className="field resize-none text-base leading-relaxed" />
        <div id="task-hint" className="mt-1 flex justify-between gap-3 text-xs text-ink-3">
          <span>Ctrl + Enter để gửi nhanh</span>
          <span className="money">{text.length}/{MAX_TEXT}</span>
        </div>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-2">Hoặc bắt đầu từ câu mẫu</legend>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {samples.map((s) => {
            const on = text === s.text;
            return (
              <button key={s.label} type="button" title={s.text} aria-pressed={on}
                onClick={() => { setText(s.text); input.current?.focus(); }}
                className={`flex flex-col items-start gap-2 rounded-ctl-lg border p-3 text-left transition-[border-color,background-color,box-shadow] hover:border-brand-500 hover:shadow-e4 ${on ? "border-brand-600 bg-brand-50/60" : "border-stroke bg-surface"}`}>
                <span className="flex gap-1">{servicesOfIcon(s.icon, s.service).map((x) => <ServiceIcon key={x} service={x} />)}</span>
                <span className="text-sm font-semibold text-ink">{s.label}</span>
                <span className="hidden text-xs text-ink-3 sm:line-clamp-2">{s.text}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button type="submit" size="lg" icon="send" busy={busy} disabled={!ready || !text.trim()}>Giao việc</Button>
      </div>
    </>
  );
}
