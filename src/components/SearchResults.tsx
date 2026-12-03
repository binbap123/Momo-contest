"use client";
// Kết quả AI (đặc tả mục 7.3): chuyến còn chỗ, hóa đơn tra được hoặc gói khớp yêu cầu, nguồn và lý do phù hợp/bị loại.
import { useState, type ReactNode } from "react";
import type { SearchOption, SearchResult, SeatConsentUi, Service } from "./types";
import { vnd } from "./format";
import { Badge, Button, ConfirmDialog, FitList, Notice, type FitItem } from "./ui";
import { Icon } from "./icons";
import { SeatPicker, seatIssues, seatProblem, type SeatPickData } from "./SeatPicker";
import { BusSeatPicker, busSeatIssues, busSeatProblem, busSeatTotal, type BusSeatMapData, type SeatIssue } from "./BusSeatPicker";
import { DataPackagePicker } from "./DataPackagePicker";

/** Vé phim / vé xe: mã lựa chọn "<suất|chuyến>:<ghế>+<ghế>"; người dùng đổi ghế, giường thì mã đổi theo. */
const showOf = (id: string | null) => (id ? id.split(":")[0] : null);
const seatsOf = (id: string | null) => (id?.split(":")[1] ? id.split(":")[1].split("+") : []);

const STATUS = {
  found: { tone: "green", title: "Đã tìm thấy" }, choose: { tone: "blue", title: "Cần bạn chọn" },
  none: { tone: "zinc", title: "Không có lựa chọn phù hợp" }, stop: { tone: "amber", title: "Ví dừng lại" },
} as const;

const sortedSeats = (id: string) => seatsOf(id).slice().sort().join("+");
const sameChoice = (a: string, b: string) => showOf(a) === showOf(b) && sortedSeats(a) === sortedSeats(b);

export function SearchResults({ service, result, selected, onSelect, onCreate, busy, ordered, locked, recreate = false, consent = null }: {
  service: Service; result: SearchResult; selected: string | null;
  /** agreed: người dùng vừa bấm "Có, đổi ghế" cho đúng lựa chọn này. */
  onSelect: (id: string, agreed?: SeatConsentUi) => void;
  onCreate: () => void; busy: boolean; ordered: boolean;
  /** Lý do tạm khóa chọn/tạo đơn (vd giấy ủy quyền vừa bị sửa, chưa xác nhận lại). */
  locked?: string | null;
  /** Đã có đơn cuối (quay lại bước 3 để chọn lại): nút tạo đơn thành "Tạo lại đơn cuối". */
  recreate?: boolean;
  /** Sự đồng ý đổi ghế đang có (chỉ áp khi đúng lựa chọn đang chọn). */
  consent?: SeatConsentUi | null;
}) {
  // Chọn đủ ghế mà trái điều kiện vị trí đã dặn: hỏi lại; lựa chọn cũ vẫn giữ tới khi bấm "Có, đổi ghế".
  const [ask, setAsk] = useState<{ id: string; seats: string[]; issues: SeatIssue[] } | null>(null);
  if (service === "mobile_data") {
    return <DataPackagePicker result={result} selected={selected} onSelect={onSelect} onCreate={onCreate} busy={busy} ordered={ordered} locked={locked} />;
  }
  const selectable = result.status === "found" || result.status === "choose";
  const isSelected = (o: SearchOption) => (service === "movie" ? showOf(selected) === String(o.data.showId)
    : service === "bus" ? showOf(selected) === String(o.data.tripId) : selected === o.id);
  const selectedOpt = result.options.find(isSelected);
  const busMap = (o: SearchOption) => (service === "bus" && o.data.seatMap ? (o.data.seatMap as BusSeatMapData) : null);
  const agreed = consent && selected && sameChoice(consent.optionId, selected) ? consent : null;
  const skip = agreed?.rules ?? [];
  const seatError = service === "movie" && selectedOpt && selectedOpt.data.layout
    ? seatProblem(selectedOpt.data as unknown as SeatPickData, seatsOf(selected), skip)
    : selectedOpt && busMap(selectedOpt) ? busSeatProblem(busMap(selectedOpt)!, seatsOf(selected), skip) : null;

  /** Người dùng bấm ghế: chưa đủ số ghế thì chọn luôn; đủ thì xét cả bộ, trái điều kiện vị trí (và giá vẫn đạt) thì hỏi lại. */
  function pickSeats(id: string, seats: string[], issues: SeatIssue[], quantity: number) {
    if (seats.length !== quantity) { onSelect(id); return; }
    const soft = issues.filter((i) => i.consentable);
    if (!soft.length || issues.some((i) => !i.consentable)) { onSelect(id); return; } // giá sai: đồng ý cũng không tạo đơn được
    if (consent && sameChoice(consent.optionId, id) && soft.every((i) => consent.rules.includes(i.rule))) { onSelect(id, consent); return; }
    setAsk({ id, seats, issues: soft });
  }
  const st = STATUS[result.status];
  const canPick = selectable && !ordered && !locked;
  return (
    <div className="space-y-4">
      {/* Có lựa chọn đạt: thẻ bên dưới đã ghi đủ giờ, nơi, chỗ, giá nên thông báo chỉ nói trạng thái; các trạng thái khác giữ câu của máy chủ. */}
      {result.status === "found" && result.options.length > 0
        ? <p role="status" className="sr-only">{`${st.title}: ${result.options.length} lựa chọn đạt đủ điều kiện, đã chọn sẵn.`}</p>
        : <Notice tone={st.tone} title={st.title} live="polite">{result.message}</Notice>}
      {locked && <Notice tone="amber" icon="edit" title="Kết quả theo điều kiện cũ">{locked}</Notice>}

      {result.options.length > 0 && (
        <ul role={selectable ? "radiogroup" : undefined} aria-label="Các lựa chọn phù hợp" className="space-y-2.5">
          {result.options.map((o) => (
            <OptionCard key={o.id} service={service} option={o} recommended={result.recommendedId === o.id}
              recommendNote={result.recommendNote}
              selectable={selectable} disabled={!canPick} selected={isSelected(o)}
              onSelect={() => { if (!isSelected(o)) onSelect(o.id); }}
              extra={service === "movie" && isSelected(o) && Array.isArray(o.data.layout) ? (
                <SeatPicker data={o.data as unknown as SeatPickData} picked={seatsOf(selected)} disabled={!canPick} consented={skip}
                  onChange={(seats) => pickSeats(`${String(o.data.showId)}:${seats.join("+")}`, seats,
                    seatIssues(o.data as unknown as SeatPickData, seats), Number(o.data.quantity))} />
              ) : isSelected(o) && busMap(o) ? (
                <BusSeatPicker data={busMap(o)!} picked={seatsOf(selected)} disabled={!canPick} consented={skip}
                  onChange={(seats) => pickSeats(`${String(o.data.tripId)}:${[...seats].sort().join("+")}`, [...seats].sort(),
                    busSeatIssues(busMap(o)!, seats), busMap(o)!.quantity)} />
              ) : null}
              pickedSeats={(service === "movie" || busMap(o)) && isSelected(o) ? seatsOf(selected) : null}
              seatError={isSelected(o) ? seatError : null} agreed={isSelected(o) ? agreed : null} />
          ))}
        </ul>
      )}

      {result.escalated && result.escalated.length > 0 && (
        <section className="space-y-2.5" aria-label="Phương án cần bạn quyết định">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-warning"><Icon name="question" className="size-[18px]" />Cần bạn quyết định</h3>
          <ul className="space-y-2.5">
            {result.escalated.map((o) => (
              <OptionCard key={o.id} service={service} option={o} selectable={false} selected={false} onSelect={() => {}}
                badge={<Badge tone="amber" icon="question">Phải hỏi: {(o.data.escalate as string[] | undefined)?.map((e) => e.replace("after:", "sau ")).join(", ")}</Badge>} />
            ))}
          </ul>
          <p className="text-sm text-ink-3">AI không tự nới điều kiện. Muốn chọn {service === "movie" ? "suất" : "chuyến"} này, hãy sửa giờ “dặn phải hỏi” trên giấy ủy quyền và xác nhận lại.</p>
        </section>
      )}

      {result.excluded && result.excluded.length > 0 && (
        <details className="group rounded-ctl-lg bg-surface-2">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-3 text-sm font-medium text-ink-2 [&::-webkit-details-marker]:hidden">
            <Icon name="chevronRight" className="size-4 transition-transform group-open:rotate-90" />
            {result.excluded.length} lựa chọn bị loại và lý do
          </summary>
          <ul className="space-y-2 px-3.5 pb-3.5">
            {result.excluded.map((e) => (
              <li key={e.id ?? e.tripId ?? e.showId ?? e.label} className="rounded-ctl border border-stroke bg-surface px-3.5 py-2.5 text-sm">
                <div className="font-medium text-ink">{e.label}</div>
                <ul className="mt-1.5 space-y-1.5">
                  {e.reasons.map((r, i) => (
                    <li key={i} className="flex gap-2">
                      <Icon name="block" className="mt-0.5 size-4 text-danger" />
                      <div className="min-w-0">
                        <div className="text-ink">{r.reason}</div>
                        <div className="text-ink-3">Cần {r.expected} · thực tế {r.actual} · <span className="font-mono text-xs">{r.rule}</span></div>
                      </div>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      )}

      {selectable && !ordered && (
        <div className="flex flex-col gap-3 border-t border-stroke pt-4 sm:flex-row sm:items-center sm:justify-end">
          {(locked || seatError) ? (
            <p className="text-sm text-warning sm:mr-auto" role="status">{locked ? "Xác nhận lại giấy ủy quyền để tìm theo điều kiện mới." : seatError}</p>
          ) : <span className="hidden sm:mr-auto sm:block" />}
          <Button size="lg" className="shrink-0 whitespace-nowrap" busy={busy} disabled={!selected || !!seatError || !!locked} onClick={onCreate} iconEnd="arrowRight">{recreate ? "Tạo lại đơn cuối" : "Tạo đơn cuối"}</Button>
        </div>
      )}

      <ConfirmDialog open={ask !== null} title={service === "bus" ? "Đổi giường khác lời dặn?" : "Đổi ghế khác lời dặn?"}
        confirmLabel="Có, đổi ghế" cancelLabel="Không, giữ ghế cũ" onCancel={() => setAsk(null)}
        onConfirm={() => {
          if (!ask) return;
          onSelect(ask.id, { optionId: ask.id, seats: ask.seats, rules: ask.issues.map((i) => i.rule), note: ask.issues.map((i) => i.text).join(" ") });
          setAsk(null);
        }}>
        {ask?.issues.map((i) => <p key={i.rule}>{i.text}</p>)}
        <p className="font-medium text-ink">Bạn có chắc muốn đổi không?</p>
        <p className="text-ink-3">Chỉ áp cho {ask?.seats.join(", ")}. Số vé, giá, giờ và các điều kiện khác vẫn kiểm như cũ.</p>
        {(ask?.seats.length ?? 0) > 1 && <p className="text-ink-3">Muốn chọn cả cặp mới: bấm Không, bấm vào {service === "bus" ? "giường" : "ghế"} đang chọn để bỏ, rồi chọn lại.</p>}
      </ConfirmDialog>
    </div>
  );
}

function OptionCard({ service, option, selectable, disabled, selected, onSelect, recommended, recommendNote, badge, extra, pickedSeats, seatError, agreed }: {
  service: Service; option: SearchOption; selectable: boolean; disabled?: boolean; selected: boolean; onSelect: () => void;
  recommended?: boolean; recommendNote?: string; badge?: ReactNode; extra?: ReactNode; pickedSeats?: string[] | null; seatError?: string | null;
  agreed?: SeatConsentUi | null;
}) {
  const d = option.data;
  // Vé phim / vé xe: hiện ghế, giường người dùng đang chọn thay cho gợi ý của AI.
  const pickedTotal = pickedSeats && (service === "bus" && d.seatMap
    ? busSeatTotal(d.seatMap as BusSeatMapData, pickedSeats) : pickedSeats ? pickedSeats.length * Number(d.priceVnd) : 0);
  const shown = pickedSeats
    ? { ...option, data: { ...d, seats: pickedSeats, seatLabels: null, totalVnd: pickedTotal } }
    : option;
  const body = renderOption(service, shown);
  const cls = selected ? "border-brand-500 bg-brand-50/50 shadow-e4" : "border-stroke bg-surface";
  const inner = (
    <div className="flex items-start gap-3">
      {selectable && (
        <span aria-hidden className={`mt-1 flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-brand-600" : "border-stroke-strong"}`}>
          {selected && <span className="size-2.5 rounded-full bg-brand-600" />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        {body.title}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {d.status === "paid" && <Badge tone="amber" icon="check">Đã thanh toán</Badge>}
          {d.withinBudget === false && <Badge tone="red" icon="warning">Không đạt điều kiện tổng tiền</Badge>}
          {badge}
          {/* Đề xuất của AI là nhãn phụ, không lấn át giá */}
          {recommended && <Badge tone="brand" icon="sparkle">{recommendNote ?? "AI đề xuất: rẻ nhất đủ yêu cầu"}</Badge>}
        </div>
        {body.sub && <div className="mt-2 text-sm text-ink-2">{body.sub}</div>}
      </div>
      <div className="shrink-0 text-right">
        <div className={`money text-lg font-bold ${selected ? "text-brand-700" : "text-ink"}`}>{body.price}</div>
        {body.priceNote && <div className="text-xs text-ink-3">{body.priceNote}</div>}
      </div>
    </div>
  );
  return (
    <li>
      {selectable
        ? (
          <button type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={onSelect}
            className={`w-full rounded-ctl-lg border px-4 py-3.5 text-left transition-[border-color,box-shadow,background-color] hover:border-brand-500 disabled:cursor-default disabled:hover:border-stroke ${cls} ${disabled && !selected ? "opacity-80" : ""}`}>
            {inner}
          </button>
        )
        : <div className={`rounded-ctl-lg border px-4 py-3.5 ${cls}`}>{inner}</div>}
      {selected && <WhyFits data={d} pickedSeats={pickedSeats ?? null} seatError={seatError ?? null} agreed={agreed ?? null} />}
      {selected && agreed && (
        <div className="mt-2.5"><Notice tone="blue" icon="edit" title="Bạn đã đồng ý đổi chỗ">{agreed.note} Chỉ áp cho {agreed.seats.join(", ")}.</Notice></div>
      )}
      {extra}
    </li>
  );
}

/** Lý do phù hợp của lựa chọn đang chọn. Ghế / giường người dùng tự đổi thì cập nhật dòng đó (máy chủ kiểm lại khi tạo đơn). */
function WhyFits({ data, pickedSeats, seatError, agreed }: { data: Record<string, unknown>; pickedSeats: string[] | null; seatError: string | null;
  agreed: SeatConsentUi | null }) {
  const fits = Array.isArray(data.fits) ? (data.fits as FitItem[]) : [];
  if (!fits.length) return null;
  const suggested = Array.isArray(data.seats) ? (data.seats as string[]) : [];
  const changed = pickedSeats !== null && pickedSeats.join("+") !== suggested.join("+");
  const shown = fits.map((f) => {
    if (f.key === "seats" && changed) {
      return seatError ? { ...f, detail: seatError, problem: true }
        : agreed ? { ...f, detail: `${pickedSeats!.join(", ")} (bạn tự chọn, đã đồng ý khác lời dặn về vị trí)` }
        : { ...f, detail: `${pickedSeats!.join(", ")} (bạn tự chọn), đạt các điều kiện đã dặn` };
    }
    if (f.key === "total" && changed && !seatError) return { ...f, detail: "Trong ngân sách với ghế bạn chọn" };
    return f;
  });
  return <FitList fits={shown} />;
}

function renderOption(service: Service, o: SearchOption): { title: ReactNode; sub: ReactNode; price: ReactNode; priceNote?: ReactNode } {
  const d = o.data as Record<string, unknown>;
  const s = (k: string) => (d[k] === undefined || d[k] === null ? "" : String(d[k]));
  switch (service) {
    case "bus": {
      const seats = (d.seats as string[]) ?? [];
      return {
        title: (
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="money text-xl font-bold text-ink">{s("departAt")}</span>
              <Icon name="arrowRight" className="size-4 self-center text-ink-3" />
              <span className="money text-base font-medium text-ink-2">{s("arrival")}</span>
            </div>
            <div className="mt-0.5 font-medium text-ink">{s("operatorName")}</div>
          </div>
        ),
        sub: (
          <span className="flex items-start gap-1.5">
            <Icon name="ticket" className="mt-0.5 size-4 text-ink-3" />
            <span>Giường <b className="text-ink">{seats.join(", ")}</b>{Array.isArray(d.seatLabels) ? <> · {(d.seatLabels as string[]).join("; ")}</> : null}</span>
          </span>
        ),
        price: vnd(Number(d.totalVnd)),
        priceNote: `${seats.length} vé`,
      };
    }
    case "movie": {
      const seats = (d.seats as string[]) ?? [];
      return {
        title: (
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="money text-xl font-bold text-ink">{s("startAt")}</span>
              <span className="text-base font-semibold text-ink">{s("movieName")}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {/* Phiên bản ngôn ngữ in rõ: đây là điều PH-01 kiểm tra */}
              <Badge tone={d.language === "dubbed" ? "amber" : "blue"}>{s("languageLabel")}</Badge>
              {s("format") && <Badge>{s("format")}</Badge>}
            </div>
          </div>
        ),
        sub: (
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5"><Icon name="location" className="size-4 text-ink-3" />{s("cinemaName")} · {s("roomName")}</div>
            <div className="flex items-center gap-1.5"><Icon name="ticket" className="size-4 text-ink-3" />
              Ghế <b className="text-ink">{seats.join(", ") || "chưa chọn"}</b>{Array.isArray(d.seatLabels) ? ` (${(d.seatLabels as string[]).join("; ")})` : ""}
            </div>
          </div>
        ),
        price: vnd(Number(d.totalVnd)),
        priceNote: `${vnd(Number(d.priceVnd))}/ghế`,
      };
    }
    case "electricity":
    case "water": {
      const bills = (Array.isArray(d.bills) ? d.bills : []) as { billCode: string; period: string; amountVnd: number; dueDate: string; status: string }[];
      return {
        title: (
          <div>
            <div className="text-base font-semibold text-ink">{s("placeName")}</div>
            <div className="text-sm text-ink-2">{s("providerName")} · Mã khách {s("customerCode")}</div>
          </div>
        ),
        sub: (
          <>
            <div className="flex items-center gap-1.5 text-ink-3"><Icon name="location" className="size-4" />{s("address")}</div>
            <ul className="mt-2 divide-y divide-stroke rounded-ctl border border-stroke bg-surface">
              {bills.map((b) => (
                <li key={b.billCode} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="font-semibold text-ink">Kỳ {b.period.split("-").reverse().join("/")}</span>
                  <span className="text-ink-3">Hạn {b.dueDate.split("-").reverse().join("/")}</span>
                  <span className="font-mono text-xs text-ink-3">{b.billCode}</span>
                  {b.status === "paid" ? <Badge tone="amber" icon="check">Đã thanh toán</Badge> : <Badge tone="zinc">Chưa trả</Badge>}
                  <span className="money ml-auto font-semibold text-ink">{vnd(b.amountVnd)}</span>
                </li>
              ))}
            </ul>
          </>
        ),
        price: vnd(Number(d.totalVnd)),
        priceNote: `${bills.length} hóa đơn`,
      };
    }
    case "mobile_data":
      return {
        title: <span className="font-semibold text-ink">{s("name")} <span className="font-normal text-ink-3">({s("id")})</span></span>,
        sub: <>{s("carrierName")} · {s("quota")} · {s("network").toUpperCase()} · {d.autoRenew ? "Tự gia hạn" : "Mua một lần"} · điều khoản {s("termsVersion")}</>,
        price: vnd(Number(d.priceVnd)),
      };
    default:
      return { title: <span className="font-medium">{o.label}</span>, sub: null, price: null };
  }
}
