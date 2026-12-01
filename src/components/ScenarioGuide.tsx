"use client";
// Bảng "Thử nhanh các tình huống" trong Công cụ thử nghiệm: mỗi ca nghiệm thu một mục, nút điền câu vào ô giao việc.
import type { Catalog, Service } from "./types";
import { SERVICE_LABEL } from "./format";
import { Badge, Button } from "./ui";
import { Icon, ServiceIcon } from "./icons";
import { SCENARIOS, type Scenario } from "./scenarios";

const GROUPS: { title: string; services: Service[] }[] = [
  { title: "Vé xe", services: ["bus"] },
  { title: "Vé phim", services: ["movie"] },
  { title: "Tiền điện, tiền nước", services: ["electricity", "water"] },
  { title: "Gói data", services: ["mobile_data"] },
];

export function ScenarioGuide({ catalog, onFill }: { catalog: Catalog; onFill: (text: string) => void }) {
  const presetLabel = (s: Scenario) => (s.preset ? catalog.presets[s.service]?.[s.preset] ?? s.preset : null);
  return (
    <section className="space-y-3 rounded-card border border-stroke bg-surface p-4" aria-label="Thử nhanh các tình huống">
      <div>
        <h3 className="flex items-center gap-2 font-semibold text-ink"><Icon name="checkCircle" className="size-[18px] text-ink-3" />Thử nhanh các tình huống</h3>
        <p className="mt-1 text-sm text-ink-2">
          Các ca nghiệm thu trong đặc tả. Bấm <b>Điền câu</b> rồi <b>Giao việc</b> và làm theo các bước. Câu mẫu dùng kết quả tách lệnh lưu sẵn,
          không cần khóa Gemini. Nên <b>đặt lại dữ liệu mẫu</b> trước khi thử ca trả tiền.
        </p>
      </div>
      {GROUPS.map((g) => (
        <div key={g.title} className="space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            {g.services.map((s) => <ServiceIcon key={s} service={s} size="sm" />)}{g.title}
          </div>
          {SCENARIOS.filter((s) => g.services.includes(s.service)).map((s) => (
            <details key={s.id} className="group rounded-ctl-lg border border-stroke bg-surface-2">
              <summary className="flex cursor-pointer list-none items-start gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
                <Icon name="chevronRight" className="mt-0.5 size-4 shrink-0 text-ink-3 transition-transform group-open:rotate-90" />
                <span className="font-mono text-xs font-semibold text-brand-700">{s.id}</span>
                <span className="min-w-0 flex-1 text-ink">{s.title}</span>
                {s.needsAi && <Badge tone="amber">Cần AI</Badge>}
              </summary>
              <div className="space-y-2 px-3 pb-3 text-sm">
                <p className="rounded-ctl bg-surface px-2.5 py-1.5 text-ink-2">“{s.text}”</p>
                <Button size="sm" variant="secondary" icon="edit" onClick={() => onFill(s.text)}>Điền câu</Button>
                <ol className="list-decimal space-y-0.5 pl-5 text-ink-2">
                  <li>Giao việc{s.service !== "bus" && s.service !== "movie" ? ` (${SERVICE_LABEL[s.service].toLowerCase()})` : ""}</li>
                  {s.steps.map((x, i) => <li key={i}>{x}</li>)}
                </ol>
                {presetLabel(s) && <p className="text-ink-2"><span className="text-ink-3">Kịch bản cần bấm:</span> <b className="text-ink">{presetLabel(s)}</b></p>}
                <p className="flex gap-1.5 text-success"><Icon name="shield" className="mt-0.5 size-4 shrink-0" /><span><span className="font-semibold">Mong đợi:</span> {s.expect}</span></p>
              </div>
            </details>
          ))}
        </div>
      ))}
    </section>
  );
}
