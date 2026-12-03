"use client";
// "Ca nghiệm thu" trong Công cụ thử nghiệm: thu gọn mặc định sau một nút (bàn phím dùng được: aria-expanded, aria-controls).
// Mỗi ca một mục: câu cần gửi, các bước, kết quả ví phải ra. Mở danh sách chỉ đổi giao diện, không đụng đơn đang thử.
// Mã ca (OK-01, XE-01…) là mã nội bộ để test đối chiếu, không hiện ra.
import { useId, useState } from "react";
import type { Catalog, Service } from "./types";
import { SERVICE_LABEL } from "./format";
import { Badge, Button, type Tone } from "./ui";
import { Icon, ServiceIcon } from "./icons";
import { OUTCOME_LABEL, SCENARIOS, type Outcome, type Scenario } from "./scenarios";

const GROUPS: { title: string; services: Service[] }[] = [
  { title: "Vé xe", services: ["bus"] },
  { title: "Vé phim", services: ["movie"] },
  { title: "Tiền điện, tiền nước", services: ["electricity", "water"] },
  { title: "Gói data", services: ["mobile_data"] },
];
const OUTCOME_TONE: Record<Outcome, Tone> = { MATCH: "green", CLARIFY: "amber", BLOCK: "red", ASK: "blue", EXCLUDED: "zinc" };

export function ScenarioGuide({ catalog, onFill }: { catalog: Catalog; onFill: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const presetLabel = (s: Scenario) => (s.preset ? catalog.presets[s.service]?.[s.preset] ?? s.preset : null);
  return (
    <section className="rounded-card border border-stroke bg-surface" aria-labelledby={`${listId}-t`}>
      <h3 id={`${listId}-t`} className="m-0">
        <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)}
          className="flex w-full items-center gap-2 rounded-card px-4 py-3.5 text-left font-semibold text-ink hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand-600">
          <Icon name="chevronRight" className={`size-4 shrink-0 text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />
          <span className="flex-1">Ca nghiệm thu</span>
          <span className="text-sm font-normal text-ink-3">{SCENARIOS.length} ca</span>
        </button>
      </h3>
      <div id={listId} hidden={!open} className="space-y-3 px-4 pb-4">
        <p className="text-sm text-ink-2">Mỗi dịch vụ có ca KHỚP, CẦN LÀM RÕ và CHẶN. “Điền câu” chỉ điền vào ô giao việc, không gửi.</p>
        {GROUPS.map((g) => (
          <div key={g.title} className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              {g.services.map((s) => <ServiceIcon key={s} service={s} size="sm" />)}{g.title}
            </div>
            {SCENARIOS.filter((s) => g.services.includes(s.service)).map((s) => (
              <details key={s.id} className="group rounded-ctl-lg border border-stroke bg-surface-2">
                <summary className="flex cursor-pointer list-none items-start gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
                  <Icon name="chevronRight" className="mt-0.5 size-4 shrink-0 text-ink-3 transition-transform group-open:rotate-90" />
                  <span className="min-w-0 flex-1 text-ink">{s.title}</span>
                  <Badge tone={OUTCOME_TONE[s.outcome]}>{OUTCOME_LABEL[s.outcome]}</Badge>
                  {s.needsAi && <Badge tone="amber">Cần AI</Badge>}
                </summary>
                <div className="space-y-2 px-3 pb-3 text-sm">
                  <p className="rounded-ctl bg-surface px-2.5 py-1.5 text-ink-2">“{s.text}”</p>
                  <Button size="sm" variant="secondary" icon="edit" onClick={() => onFill(s.text)}>Điền câu</Button>
                  <ol className="list-decimal space-y-0.5 pl-5 text-ink-2">
                    <li>Giao việc{s.service !== "bus" && s.service !== "movie" ? ` (${SERVICE_LABEL[s.service].toLowerCase()})` : ""}</li>
                    {s.steps.map((x, i) => <li key={i}>{x}</li>)}
                  </ol>
                  {presetLabel(s) && <p className="text-ink-2"><span className="text-ink-3">Kịch bản:</span> <b className="text-ink">{presetLabel(s)}</b></p>}
                  <p className="flex gap-1.5 text-success"><Icon name="shield" className="mt-0.5 size-4 shrink-0" /><span><span className="font-semibold">Mong đợi:</span> {s.expect}</span></p>
                </div>
              </details>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
