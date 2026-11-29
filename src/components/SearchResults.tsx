"use client";
// Kết quả AI (đặc tả mục 7.3): chuyến còn chỗ, hóa đơn tra được hoặc gói khớp yêu cầu, nguồn và lý do phù hợp/bị loại.
import type { ReactNode } from "react";
import type { SearchOption, SearchResult, Service } from "./types";
import { vnd } from "./format";
import { Badge, Button, Notice } from "./ui";
import { SeatPicker, seatProblem, type SeatPickData } from "./SeatPicker";
import { DataPackagePicker } from "./DataPackagePicker";

/** Vé phim: mã lựa chọn "<suất>:<ghế>+<ghế>"; người dùng đổi ghế thì mã đổi theo. */
const showOf = (id: string | null) => (id ? id.split(":")[0] : null);
const seatsOf = (id: string | null) => (id?.split(":")[1] ? id.split(":")[1].split("+") : []);

const STATUS_TONE = { found: "green", choose: "blue", none: "zinc", stop: "amber" } as const;

export function SearchResults({ service, result, selected, onSelect, onCreate, busy, ordered }: {
  service: Service; result: SearchResult; selected: string | null; onSelect: (id: string) => void;
  onCreate: () => void; busy: boolean; ordered: boolean;
}) {
  if (service === "mobile_data") {
    return <DataPackagePicker result={result} selected={selected} onSelect={onSelect} onCreate={onCreate} busy={busy} ordered={ordered} />;
  }
  const selectable = result.status === "found" || result.status === "choose";
  const isSelected = (o: SearchOption) => (service === "movie" ? showOf(selected) === String(o.data.showId) : selected === o.id);
  const selectedOpt = result.options.find(isSelected);
  const seatError = service === "movie" && selectedOpt && selectedOpt.data.layout
    ? seatProblem(selectedOpt.data as unknown as SeatPickData, seatsOf(selected)) : null;
  return (
    <div className="space-y-4">
      <Notice tone={STATUS_TONE[result.status]}>{result.message}</Notice>

      {result.options.length > 0 && (
        <ul className="space-y-2">
          {result.options.map((o) => (
            <OptionCard key={o.id} service={service} option={o} recommended={result.recommendedId === o.id}
              selectable={selectable && !ordered} selected={isSelected(o)}
              onSelect={() => { if (!isSelected(o)) onSelect(o.id); }}
              extra={service === "movie" && isSelected(o) && Array.isArray(o.data.layout) ? (
                <SeatPicker data={o.data as unknown as SeatPickData} picked={seatsOf(selected)} disabled={ordered || !selectable}
                  onChange={(seats) => onSelect(`${String(o.data.showId)}:${seats.join("+")}`)} />
              ) : null}
              pickedSeats={service === "movie" && isSelected(o) ? seatsOf(selected) : null} />
          ))}
        </ul>
      )}

      {result.escalated && result.escalated.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-amber-800">Phương án cần bạn quyết định (chạm điều kiện “phải hỏi”)</h3>
          <ul className="space-y-2">
            {result.escalated.map((o) => (
              <OptionCard key={o.id} service={service} option={o} selectable={false} selected={false} onSelect={() => {}}
                badge={<Badge tone="amber">Phải hỏi: {(o.data.escalate as string[] | undefined)?.map((e) => e.replace("after:", "sau ")).join(", ")}</Badge>} />
            ))}
          </ul>
          <p className="text-xs text-zinc-500">AI không tự nới điều kiện. Muốn chọn {service === "movie" ? "suất" : "chuyến"} này, hãy sửa giờ “dặn phải hỏi” trên thẻ ủy quyền và xác nhận lại.</p>
        </div>
      )}

      {result.excluded && result.excluded.length > 0 && (
        <details className="group rounded-xl border border-zinc-200 bg-zinc-50/60">
          <summary className="cursor-pointer select-none px-3.5 py-2.5 text-sm font-medium text-zinc-700">
            {result.excluded.length} lựa chọn bị loại và lý do
          </summary>
          <ul className="space-y-2 px-3.5 pb-3">
            {result.excluded.map((e) => (
              <li key={e.id ?? e.tripId ?? e.showId ?? e.label}className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm">
                <div className="font-medium text-zinc-800">{e.label}</div>
                <ul className="mt-1 space-y-0.5 text-xs text-zinc-600">
                  {e.reasons.map((r, i) => (
                    <li key={i}><Badge>{r.rule}</Badge> {r.reason} <span className="text-zinc-400">(cần {r.expected}, thực tế {r.actual})</span></li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      )}

      {selectable && !ordered && (
        <div className="flex items-center justify-end gap-3 border-t border-zinc-100 pt-4">
          <span className="text-xs text-zinc-500">{seatError ?? "Nhà cung cấp sẽ gửi đơn cuối cho lựa chọn này để ví đối chiếu."}</span>
          <Button busy={busy} disabled={!selected || !!seatError} onClick={onCreate}>Tạo đơn cuối</Button>
        </div>
      )}
    </div>
  );
}

function OptionCard({ service, option, selectable, selected, onSelect, recommended, badge, extra, pickedSeats }: {
  service: Service; option: SearchOption; selectable: boolean; selected: boolean; onSelect: () => void; recommended?: boolean; badge?: ReactNode;
  extra?: ReactNode; pickedSeats?: string[] | null;
}) {
  const d = option.data;
  // Vé phim: hiện ghế người dùng đang chọn thay cho ghế AI gợi ý.
  const shown = pickedSeats
    ? { ...option, data: { ...d, seats: pickedSeats, seatLabels: null, totalVnd: pickedSeats.length * Number(d.priceVnd) } }
    : option;
  const body = renderOption(service, shown);
  const cls = selected ? "border-brand-500 ring-2 ring-brand-100 bg-brand-50/40" : "border-zinc-200 bg-white";
  const inner = (
    <div className="flex items-start gap-3">
      {selectable && (
        <span className={`mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-brand-600" : "border-zinc-300"}`}>
          {selected && <span className="size-2 rounded-full bg-brand-600" />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {body.title}
          {recommended && <Badge tone="brand">Đề xuất: rẻ nhất đủ yêu cầu</Badge>}
          {d.status === "paid" && <Badge tone="amber">Đã thanh toán</Badge>}
          {d.withinBudget === false && <Badge tone="red">Vượt ngân sách</Badge>}
          {badge}
        </div>
        <div className="mt-1 text-xs text-zinc-600">{body.sub}</div>
      </div>
      <div className="shrink-0 text-right font-semibold">{body.price}</div>
    </div>
  );
  return (
    <li>
      {selectable
        ? <button type="button" onClick={onSelect} className={`w-full rounded-xl border px-3.5 py-3 text-left transition hover:border-brand-500 ${cls}`}>{inner}</button>
        : <div className={`rounded-xl border px-3.5 py-3 ${cls}`}>{inner}</div>}
      {extra}
    </li>
  );
}

function renderOption(service: Service, o: SearchOption): { title: ReactNode; sub: ReactNode; price: ReactNode } {
  const d = o.data as Record<string, unknown>;
  const s = (k: string) => (d[k] === undefined || d[k] === null ? "" : String(d[k]));
  switch (service) {
    case "bus":
      return {
        title: <span className="font-medium">{s("departAt")} · {s("operatorName")}</span>,
        sub: <>Đến {s("arrival")} · Giường {(d.seats as string[]).join(", ")} ({(d.seatLabels as string[]).join("; ")})</>,
        price: vnd(Number(d.totalVnd)),
      };
    case "movie":
      return {
        title: (
          <span className="flex flex-wrap items-center gap-2 font-medium">
            {s("startAt")} · {s("movieName")}
            {/* Phiên bản ngôn ngữ in đậm: đây là điều PH-01 kiểm tra */}
            <Badge tone={d.language === "dubbed" ? "amber" : "blue"}>{s("languageLabel")} {s("format")}</Badge>
          </span>
        ),
        sub: <>{s("cinemaName")} · {s("roomName")} · Ghế {(d.seats as string[]).join(", ") || "chưa chọn"}{Array.isArray(d.seatLabels) ? ` (${(d.seatLabels as string[]).join("; ")})` : ""} · {vnd(Number(d.priceVnd))}/ghế</>,
        price: vnd(Number(d.totalVnd)),
      };
    case "electricity":
    case "water": {
        const bills = (Array.isArray(d.bills) ? d.bills : []) as { billCode: string; period: string; amountVnd: number; dueDate: string; status: string }[];
        return {
          title: <span className="font-medium">{s("placeName")} · {bills.length} hóa đơn</span>,
          sub: (
            <>
              {s("providerName")} · Mã khách {s("customerCode")} · {s("address")}
              <ul className="mt-1.5 divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">
                {bills.map((b) => (
                  <li key={b.billCode} className="flex items-center gap-2 px-2.5 py-1.5">
                    <span className="font-medium text-zinc-800">Kỳ {b.period.split("-").reverse().join("/")}</span>
                    <span className="text-zinc-500">hạn {b.dueDate.split("-").reverse().join("/")}</span>
                    <span className="font-mono text-zinc-400">{b.billCode}</span>
                    {b.status === "paid" && <Badge tone="amber">Đã thanh toán</Badge>}
                    <span className="ml-auto font-semibold tabular-nums text-zinc-800">{vnd(b.amountVnd)}</span>
                  </li>
                ))}
              </ul>
            </>
          ),
          price: vnd(Number(d.totalVnd)),
        };
      }
    case "mobile_data":
      return {
        title: <span className="font-medium">{s("name")} <span className="text-zinc-400">({s("id")})</span></span>,
        sub: <>{s("carrierName")} · {s("quota")} · {s("network").toUpperCase()} · {d.autoRenew ? "Tự gia hạn" : "Mua một lần"} · điều khoản {s("termsVersion")}</>,
        price: vnd(Number(d.priceVnd)),
      };
    default:
      return { title: <span className="font-medium">{o.label}</span>, sub: null, price: null };
  }
}
