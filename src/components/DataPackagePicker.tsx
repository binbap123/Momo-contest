"use client";
// Màn chọn gói data kiểu "Nạp data" của ví: logo nhà mạng theo số nhận, khung AI đề xuất, tab trong nước / quốc tế,
// gói nhóm theo chu kỳ (giờ, 1 ngày, 3 ngày, tuần, tháng), chi tiết gói đang xem, thanh tổng tiền + "Tiếp tục".
// Gói không khớp giấy ủy quyền vẫn hiện để người dùng thấy AI loại vì sao, nhưng xem gói đó không chọn gói đó.
// Mỗi gói chỉ hiện một lần: gói đã nằm trong khung đề xuất thì không lặp lại trong nhóm theo chu kỳ.
import { useId, useState, type KeyboardEvent } from "react";
import type { Mismatch, SearchResult } from "./types";
import { vnd } from "./format";
import { Badge, Button, FitList, Notice, type FitItem } from "./ui";
import { Icon } from "./icons";
import { carrierInfo } from "@/services/mobile/carriers";

type Pkg = {
  id: string; code: string; name: string; priceVnd: number; gb: number; allocation: "daily" | "total";
  duration: string; quota: string; network: "4g" | "5g"; region: "domestic" | "international"; autoRenew: boolean;
  group: string; groupLabel: string; hot: boolean; scope: string | null; perk: string | null; note: string | null; termsVersion: string;
  fits?: FitItem[];
};
type Item = { pkg: Pkg; eligible: boolean; reasons: Mismatch[] };

/** Nhãn ngắn trên thẻ gói bị loại; lý do đầy đủ hiện ở khung chi tiết. */
const SHORT: Record<string, string> = {
  D4: "Số này không đăng ký được", D5: "Thiếu dung lượng", D6: "Hạn quá ngắn", D7: "Sai loại mạng",
  D8: "Không dùng chung được", D9: "Tự gia hạn", C2: "Vượt ngân sách",
};
const shortReason = (r: Mismatch) => (r.field === "package.region" ? "Chỉ dùng ở nước ngoài" : SHORT[r.rule] ?? r.rule);

const GROUP_ORDER = ["hour", "day1", "day3", "week", "long", "month"];
const gbLabel = (p: Pkg) => p.gb === 0 ? "Không giới hạn"
  : `${p.gb < 1 ? `${Math.round(p.gb * 1000)}MB` : `${String(p.gb).replace(".", ",")}GB`}${p.allocation === "daily" ? "/ngày" : ""}`;

export function CarrierLogo({ carrierId, size = "md" }: { carrierId: string | undefined; size?: "sm" | "md" }) {
  const c = carrierId ? carrierInfo(carrierId) : undefined;
  const box = size === "sm" ? "h-10 w-14 text-xs" : "h-14 w-20 text-sm";
  if (!c) {
    return <span aria-label="Chưa rõ nhà mạng" role="img" className={`flex shrink-0 items-center justify-center rounded-ctl-lg border-2 border-dashed border-stroke-strong text-ink-3 ${box}`}>?</span>;
  }
  return (
    <span role="img" aria-label={`Nhà mạng ${c.name}`} title={c.name} style={{ color: c.color, backgroundColor: c.bg, borderColor: c.color }}
      className={`flex shrink-0 items-center justify-center rounded-ctl-lg border-2 font-bold lowercase tracking-tight ${box}`}>
      {c.short}
    </span>
  );
}

export function DataPackagePicker({ result, selected, onSelect, onCreate, busy, ordered, locked }: {
  result: SearchResult; selected: string | null; onSelect: (id: string) => void;
  onCreate: () => void; busy: boolean; ordered: boolean; locked?: string | null;
}) {
  const uid = useId();
  const items: Item[] = [
    ...result.options.map((o) => ({ pkg: o.data as unknown as Pkg, eligible: true, reasons: [] })),
    ...(result.excluded ?? []).filter((e) => e.data).map((e) => ({ pkg: e.data as unknown as Pkg, eligible: false, reasons: e.reasons })),
  ];
  const byId = new Map(items.map((i) => [i.pkg.id, i]));
  const [focus, setFocus] = useState<string | null>(selected ?? result.recommendedId ?? null);
  const focused = focus ? byId.get(focus) : undefined;
  const [tab, setTab] = useState<"domestic" | "international">(focused?.pkg.region ?? "domestic");
  const sub = result.subscriber;
  const picked = selected ? byId.get(selected) : undefined;
  const selectable = (result.status === "found" || result.status === "choose") && !ordered;
  const canPick = selectable && !locked;

  const click = (it: Item) => {
    setFocus(it.pkg.id);
    if (it.eligible && canPick && selected !== it.pkg.id) onSelect(it.pkg.id);
  };

  const suggested = items.filter((i) => i.eligible).slice(0, 4);
  const suggestedIds = new Set(suggested.map((i) => i.pkg.id));
  const inTab = items.filter((i) => i.pkg.region === tab && !suggestedIds.has(i.pkg.id));
  const groups = GROUP_ORDER.map((g) => ({
    key: g,
    label: items.find((i) => i.pkg.group === g)?.pkg.groupLabel ?? g,
    items: inTab.filter((i) => i.pkg.group === g).sort((a, b) => a.pkg.priceVnd - b.pkg.priceVnd),
  })).filter((g) => g.items.length > 0);
  const intlCount = items.filter((i) => i.pkg.region === "international").length;
  const tabs = ["domestic", "international"] as const;

  // Như màn ví: trong khung đề xuất ghi cả thời hạn; trong nhóm theo chu kỳ chỉ gói theo giờ mới ghi thời hạn.
  const card = (it: Item, inGroup = false) => (
    <PackageCard key={it.pkg.id} item={it} focused={focus === it.pkg.id} chosen={selected === it.pkg.id}
      recommended={result.recommendedId === it.pkg.id} onClick={() => click(it)}
      showDuration={!inGroup || it.pkg.group === "hour" || it.pkg.group === "long"} />
  );
  const detailIn = (list: Item[]) => focused && list.some((i) => i.pkg.id === focused.pkg.id)
    ? <Detail item={focused} chosen={selected === focused.pkg.id} canPick={canPick} /> : null;

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const nextTab = tab === "domestic" ? "international" : "domestic";
    setTab(nextTab);
    document.getElementById(`${uid}-tab-${nextTab}`)?.focus();
  };

  return (
    <div className="space-y-4">
      <Notice tone={result.status === "none" ? "zinc" : result.status === "choose" ? "blue" : "green"} live="polite">{result.message}</Notice>
      {locked && <Notice tone="amber" icon="edit" title="Kết quả theo điều kiện cũ">{locked}</Notice>}

      {sub && (
        <div className="flex items-center gap-3 rounded-ctl-lg bg-surface-2 p-3">
          <CarrierLogo carrierId={sub.carrierId} />
          <div className="min-w-0 flex-1">
            <div className="text-sm text-ink-3">Số nhận data</div>
            <div className="money text-lg font-semibold tracking-wide text-ink">{sub.msisdnMasked}</div>
          </div>
          <div className="text-right text-sm text-ink-3">
            Nhà mạng <b className="text-ink">{sub.carrierName}</b><br /><span className="text-xs">nhận diện từ đầu số</span>
          </div>
        </div>
      )}

      <section aria-label="AI đề xuất" className="rounded-ctl-lg border border-brand-200 bg-surface p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Icon name="sparkle" className="size-4" /></span>
          <h3 className="flex-1 text-base font-semibold text-ink">AI đề xuất gói phù hợp</h3>
          {suggested.length > 0 && <span className="text-xs text-ink-3">Gói ở đây không lặp lại bên dưới</span>}
        </div>
        {suggested.length ? (
          <div className="grid grid-cols-2 gap-2.5">{suggested.map((it) => card(it))}</div>
        ) : (
          <p className="text-sm text-ink-2">Không gói nào của {sub?.carrierName ?? "nhà mạng này"} khớp đủ giấy ủy quyền. Xem lý do ở từng gói bên dưới.</p>
        )}
        {detailIn(suggested)}
      </section>

      <div>
        <div role="tablist" aria-label="Phạm vi dùng data" className="flex border-b border-stroke text-sm font-medium">
          {tabs.map((t) => (
            <button key={t} id={`${uid}-tab-${t}`} type="button" role="tab" aria-selected={tab === t} aria-controls={`${uid}-panel`}
              tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)} onKeyDown={onTabKey}
              className={`-mb-px flex-1 border-b-2 px-3 py-2.5 transition-colors ${tab === t ? "border-brand-600 text-brand-700" : "border-transparent text-ink-3 hover:text-ink"}`}>
              {t === "domestic" ? "Data trong nước" : `Data quốc tế${intlCount ? ` (${intlCount})` : ""}`}
            </button>
          ))}
        </div>
        <div id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${tab}`} className="space-y-3 pt-3">
          {groups.length === 0 && <p className="px-1 text-sm text-ink-3">Không còn gói {tab === "domestic" ? "trong nước" : "quốc tế"} nào khác trong danh mục.</p>}
          {groups.map((g) => (
            <section key={g.key} aria-label={g.label} className="rounded-ctl-lg bg-surface-2 p-3.5">
              <h3 className="mb-2.5 text-sm font-semibold text-ink">{g.label} <span className="font-normal text-ink-3">· {g.items.length} gói</span></h3>
              <div className="grid grid-cols-2 gap-2.5">{g.items.map((it) => card(it, true))}</div>
              {detailIn(g.items)}
            </section>
          ))}
        </div>
      </div>

      {selectable && (
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-ctl-lg border border-stroke bg-surface/95 px-4 py-3 shadow-e16 backdrop-blur supports-[backdrop-filter]:bg-surface/85">
          <div className="min-w-0 flex-1">
            <div className="text-sm text-ink-3">{picked?.eligible ? <>Gói đã chọn: <b className="text-ink">{picked.pkg.code}</b></> : "Chưa chọn gói hợp lệ"}</div>
            <div className={`money text-xl font-bold ${picked?.eligible ? "text-brand-700" : "text-ink"}`}>{picked?.eligible ? vnd(picked.pkg.priceVnd) : "0đ"}</div>
          </div>
          <Button size="lg" busy={busy} disabled={!picked?.eligible || !!locked} onClick={onCreate} iconEnd="arrowRight">Tiếp tục</Button>
        </div>
      )}
      {selectable && <p className="px-1 text-sm text-ink-3">Bấm “Tiếp tục” để nhà mạng gửi đơn cuối. Ví đối chiếu đơn với giấy ủy quyền; chưa trừ tiền ở bước này.</p>}
    </div>
  );
}

function PackageCard({ item, focused, chosen, recommended, onClick, showDuration }: {
  item: Item; focused: boolean; chosen: boolean; recommended: boolean; onClick: () => void; showDuration: boolean;
}) {
  const p = item.pkg;
  const border = chosen ? "border-brand-600 ring-2 ring-brand-200" : focused ? "border-ink-3 ring-2 ring-stroke" : "border-stroke";
  const block = chosen ? "bg-brand-50" : item.eligible ? "bg-info-bg" : "bg-surface-3";
  const reasons = [...new Set(item.reasons.filter((r) => !(p.autoRenew && r.rule === "D9")).map(shortReason))].slice(0, 2).join(" · ");
  const allReasons = [...new Set(item.reasons.map(shortReason))].join(", ");
  return (
    <button type="button" onClick={onClick} aria-pressed={chosen} data-pkg={p.id}
      aria-label={`${p.code}, ${gbLabel(p)}, ${p.duration}, ${vnd(p.priceVnd)}${chosen ? ", đã chọn" : ""}${item.eligible ? "" : `, không chọn được: ${allReasons}`}`}
      className={`relative flex flex-col overflow-hidden rounded-ctl-lg border bg-surface text-left transition-[border-color,box-shadow] hover:border-brand-500 ${border}`}>
      <div className="flex min-h-20 items-stretch">
        <div className={`relative flex w-[46%] flex-col items-center justify-center px-1 pb-2 pt-6 text-center ${block}`}>
          <span className="absolute left-0 top-0 max-w-full truncate rounded-br-lg bg-surface px-2 py-0.5 text-xs font-medium text-ink-2">{p.code}</span>
          <span className={`text-sm font-bold ${item.eligible ? "text-ink" : "text-ink-2"}`}>{gbLabel(p)}</span>
          {p.gb === 0 && p.scope && <span className="text-xs font-medium text-ink-2">{p.scope}</span>}
          {showDuration && <span className="text-xs text-ink-3">{p.duration}</span>}
        </div>
        <div className={`money flex flex-1 items-center justify-center px-1 text-base font-semibold ${item.eligible ? "text-ink" : "text-ink-2"}`}>{vnd(p.priceVnd)}</div>
      </div>
      {(p.perk || p.network === "5g" || p.autoRenew || !item.eligible || recommended || chosen || focused) && (
        <div className="flex flex-wrap items-center gap-1 border-t border-stroke px-2 py-1.5 text-xs">
          {chosen && <span className="inline-flex items-center gap-0.5 rounded bg-brand-600 px-1.5 font-semibold text-white"><Icon name="check" className="size-3" />Đã chọn</span>}
          {focused && !chosen && <span className="rounded bg-surface-3 px-1.5 font-medium text-ink-2">Đang xem</span>}
          {recommended && <span className="rounded bg-brand-50 px-1.5 font-medium text-brand-700">AI đề xuất</span>}
          {p.network === "5g" && <span className="rounded bg-violet-50 px-1.5 font-medium text-violet-800">5G</span>}
          {p.perk && <span className="rounded bg-orange-50 px-1.5 text-orange-800">{/truyền hình|MyTV|TV360/.test(p.perk) ? "Kèm truyền hình" : "Có ưu đãi kèm"}</span>}
          {p.autoRenew && <span className="rounded bg-warning-bg px-1.5 text-warning">Tự gia hạn</span>}
          {!item.eligible && <span className="inline-flex items-center gap-0.5 font-medium text-danger"><Icon name="block" className="size-3" />{reasons}</span>}
        </div>
      )}
      {p.hot && <span className="absolute right-0 top-0 rounded-bl-lg bg-orange-600 px-2 py-0.5 text-xs font-semibold text-white">Hot</span>}
    </button>
  );
}

function Detail({ item, chosen, canPick }: { item: Item; chosen: boolean; canPick: boolean }) {
  const p = item.pkg;
  return (
    <div role="region" aria-label={`Chi tiết gói ${p.code}`}
      className={`mt-3 rounded-ctl-lg border px-3.5 py-3 text-sm animate-fade-in ${item.eligible ? "border-brand-200 bg-brand-50/50" : "border-danger-stroke bg-danger-bg/60"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="mobile_data" className="size-4 text-ink-3" />
        <span className="font-semibold text-ink">{p.name}</span>
        <span className="text-ink-3">({p.code})</span>
        <span className="flex-1" />
        {item.eligible
          ? (chosen ? <Badge tone="brand" icon="check">Đã chọn gói này</Badge> : canPick ? <Badge>Đang xem</Badge> : null)
          : <Badge tone="red" icon="block">Không chọn được</Badge>}
      </div>
      <div className="mt-1.5 text-ink-2">{p.quota} · {p.network.toUpperCase()} · {p.autoRenew ? "Tự gia hạn" : "Mua một lần"}{p.perk ? ` · ${p.perk}` : ""}</div>
      {p.note && <div className="mt-1.5 border-t border-stroke pt-1.5 text-ink-2">{p.note}</div>}
      {item.eligible && p.fits && <FitList fits={p.fits} />}
      {!item.eligible && (
        <ul className="mt-2 space-y-1 border-t border-danger-stroke pt-2 text-danger">
          <li className="font-semibold">AI không chọn gói này vì không khớp giấy ủy quyền:</li>
          {item.reasons.map((r, i) => <li key={i}>• {r.reason} <span className="text-ink-2">(cần {r.expected}, gói có {r.actual})</span></li>)}
          <li className="text-ink-3">Muốn mua gói này, hãy sửa điều kiện trên giấy ủy quyền rồi xác nhận lại.</li>
        </ul>
      )}
    </div>
  );
}
