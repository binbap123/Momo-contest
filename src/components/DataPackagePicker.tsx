"use client";
// Màn chọn gói data kiểu "Nạp data" của ví: logo nhà mạng theo số nhận, khung AI đề xuất, tab trong nước / quốc tế,
// gói nhóm theo chu kỳ (giờ, 1 ngày, 3 ngày, tuần, tháng), chi tiết gói đang chọn, thanh tổng tiền + "Nạp ngay".
// Gói không khớp giấy ủy quyền vẫn hiện (mờ) để người dùng thấy AI loại vì sao, nhưng không chọn để nạp được.
import { useState } from "react";
import type { Mismatch, SearchResult } from "./types";
import { vnd } from "./format";
import { Button, Notice } from "./ui";
import { carrierInfo } from "@/services/mobile/carriers";

type Pkg = {
  id: string; code: string; name: string; priceVnd: number; gb: number; allocation: "daily" | "total";
  duration: string; quota: string; network: "4g" | "5g"; region: "domestic" | "international"; autoRenew: boolean;
  group: string; groupLabel: string; hot: boolean; scope: string | null; perk: string | null; note: string | null; termsVersion: string;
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
  const box = size === "sm" ? "h-9 w-14 text-[11px]" : "h-14 w-20 text-sm";
  if (!c) {
    return <span className={`flex shrink-0 items-center justify-center rounded-xl border-2 border-dashed border-zinc-300 text-zinc-400 ${box}`}>?</span>;
  }
  return (
    <span title={c.name} style={{ color: c.color, backgroundColor: c.bg, borderColor: c.color }}
      className={`flex shrink-0 items-center justify-center rounded-xl border-2 font-bold lowercase tracking-tight ${box}`}>
      {c.short}
    </span>
  );
}

export function DataPackagePicker({ result, selected, onSelect, onCreate, busy, ordered }: {
  result: SearchResult; selected: string | null; onSelect: (id: string) => void;
  onCreate: () => void; busy: boolean; ordered: boolean;
}) {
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
  const canPick = (result.status === "found" || result.status === "choose") && !ordered;

  const click = (it: Item) => {
    setFocus(it.pkg.id);
    if (it.eligible && canPick && selected !== it.pkg.id) onSelect(it.pkg.id);
  };

  const inTab = items.filter((i) => i.pkg.region === tab);
  const groups = GROUP_ORDER.map((g) => ({
    key: g,
    label: inTab.find((i) => i.pkg.group === g)?.pkg.groupLabel ?? g,
    items: inTab.filter((i) => i.pkg.group === g).sort((a, b) => a.pkg.priceVnd - b.pkg.priceVnd),
  })).filter((g) => g.items.length > 0);
  const suggested = items.filter((i) => i.eligible).slice(0, 4);
  const intlCount = items.filter((i) => i.pkg.region === "international").length;

  // Như màn ví: trong khung đề xuất ghi cả thời hạn; trong nhóm theo chu kỳ chỉ gói theo giờ mới ghi thời hạn.
  const card = (it: Item, inGroup = false) => (
    <PackageCard key={it.pkg.id} item={it} focused={focus === it.pkg.id} chosen={selected === it.pkg.id}
      recommended={result.recommendedId === it.pkg.id} onClick={() => click(it)}
      showDuration={!inGroup || it.pkg.group === "hour" || it.pkg.group === "long"} />
  );

  return (
    <div className="space-y-3">
      <Notice tone={result.status === "none" ? "zinc" : result.status === "choose" ? "blue" : "green"}>{result.message}</Notice>

      {sub && (
        <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3">
          <CarrierLogo carrierId={sub.carrierId} />
          <div className="min-w-0 flex-1 rounded-xl border border-zinc-200 px-3 py-1.5">
            <div className="text-xs text-zinc-500">Số nhận data</div>
            <div className="text-lg font-semibold tracking-wide text-zinc-900">{sub.msisdnMasked}</div>
          </div>
          <div className="hidden text-right text-xs text-zinc-500 sm:block">
            Nhà mạng <b className="text-zinc-700">{sub.carrierName}</b><br />nhận diện từ đầu số
          </div>
        </div>
      )}

      <div className="rounded-2xl bg-gradient-to-br from-pink-200 via-fuchsia-100 to-sky-200 p-[3px]">
        <div className="rounded-[14px] bg-white/95 p-3">
          <div className="mb-2 flex items-center gap-2 text-base font-bold text-brand-600">
            <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-400 to-sky-400 text-white">✦</span>
            AI tư vấn gói data phù hợp
          </div>
          {suggested.length ? (
            <div className="grid grid-cols-2 gap-2">{suggested.map((it) => card(it))}</div>
          ) : (
            <p className="text-sm text-zinc-600">Không gói nào của {sub?.carrierName ?? "nhà mạng này"} khớp đủ giấy ủy quyền. Xem lý do ở từng gói bên dưới.</p>
          )}
          {focused && suggested.some((s) => s.pkg.id === focused.pkg.id) && <Detail item={focused} />}
        </div>
      </div>

      <div className="flex overflow-hidden rounded-t-2xl border-b border-zinc-200 text-sm font-medium">
        {(["domestic", "international"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)}
            className={`flex-1 px-3 py-2.5 transition ${tab === t ? "bg-white text-brand-600 border-b-2 border-brand-600" : "bg-zinc-50 text-zinc-600 hover:text-zinc-900"}`}>
            {t === "domestic" ? "Data trong nước" : `Data quốc tế${intlCount ? ` (${intlCount})` : ""}`}
          </button>
        ))}
      </div>

      {groups.length === 0 && <p className="px-1 text-sm text-zinc-500">Nhà mạng này chưa có gói {tab === "domestic" ? "trong nước" : "quốc tế"} trong danh mục.</p>}
      {groups.map((g) => (
        <section key={g.key} className="rounded-2xl border border-zinc-200 bg-white p-3">
          <h3 className="mb-2 text-base font-semibold text-zinc-800">{g.label}</h3>
          <div className="grid grid-cols-2 gap-2">{g.items.map((it) => card(it, true))}</div>
          {focused && g.items.some((i) => i.pkg.id === focused.pkg.id) && !suggested.some((s) => s.pkg.id === focused.pkg.id) && <Detail item={focused} />}
        </section>
      ))}

      {canPick && (
        <div className="sticky bottom-0 z-10 -mx-1 flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
          <span className="text-sm text-zinc-600">Tổng tiền:</span>
          <span className="flex-1 text-xl font-bold text-zinc-900">{picked?.eligible ? vnd(picked.pkg.priceVnd) : "0đ"}</span>
          <Button busy={busy} disabled={!picked?.eligible} onClick={onCreate}>Nạp ngay</Button>
        </div>
      )}
      {canPick && <p className="px-1 text-xs text-zinc-500">Bấm “Nạp ngay” để nhà mạng gửi đơn cuối; ví đối chiếu đơn với giấy ủy quyền trước khi trừ tiền.</p>}
    </div>
  );
}

function PackageCard({ item, focused, chosen, recommended, onClick, showDuration }: {
  item: Item; focused: boolean; chosen: boolean; recommended: boolean; onClick: () => void; showDuration: boolean;
}) {
  const p = item.pkg;
  const border = chosen ? "border-brand-500 ring-1 ring-brand-500" : focused ? "border-zinc-400" : "border-zinc-200";
  const block = chosen ? "bg-brand-50" : item.eligible ? "bg-sky-50" : "bg-zinc-100";
  return (
    <button type="button" onClick={onClick} aria-pressed={chosen}
      className={`relative flex flex-col overflow-hidden rounded-xl border bg-white text-left transition hover:border-brand-500 ${border} ${item.eligible ? "" : "opacity-60"}`}>
      <div className="flex min-h-20 items-stretch">
        <div className={`relative flex w-[46%] flex-col items-center justify-center px-1 pb-2 pt-6 text-center ${block}`}>
          <span className="absolute left-0 top-0 max-w-full truncate rounded-br-lg bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700">{p.code}</span>
          <span className="text-sm font-bold text-zinc-800">{gbLabel(p)}</span>
          {p.gb === 0 && p.scope && <span className="text-xs font-medium text-zinc-700">{p.scope}</span>}
          {showDuration && <span className="text-xs text-zinc-600">{p.duration}</span>}
        </div>
        <div className="flex flex-1 items-center justify-center px-1 text-base font-semibold text-zinc-900">{vnd(p.priceVnd)}</div>
      </div>
      {(p.perk || p.network === "5g" || p.autoRenew || !item.eligible || recommended) && (
        <div className="flex flex-wrap items-center gap-1 border-t border-zinc-100 px-2 py-1 text-[11px]">
          {recommended && <span className="rounded bg-brand-100 px-1.5 font-medium text-brand-700">AI đề xuất</span>}
          {p.network === "5g" && <span className="rounded bg-violet-100 px-1.5 font-medium text-violet-700">5G</span>}
          {p.perk && <span className="rounded bg-orange-50 px-1.5 text-orange-700" title={p.perk}>{/truyền hình|MyTV|TV360/.test(p.perk) ? "Gói 📺" : "Có ưu đãi kèm"}</span>}
          {p.autoRenew && <span className="rounded bg-amber-100 px-1.5 text-amber-800">Tự gia hạn</span>}
          {!item.eligible && <span className="text-red-600">{[...new Set(item.reasons.filter((r) => !(p.autoRenew && r.rule === "D9")).map(shortReason))].slice(0, 2).join(" · ")}</span>}
        </div>
      )}
      {p.hot && <span className="absolute right-0 top-0 rounded-bl-lg rounded-tr-xl bg-orange-500 px-2 py-0.5 text-[11px] font-semibold text-white">Hot</span>}
    </button>
  );
}

function Detail({ item }: { item: Item }) {
  const p = item.pkg;
  return (
    <div className={`mt-2 rounded-xl border px-3 py-2.5 text-sm ${item.eligible ? "border-brand-100 bg-brand-50/60" : "border-red-100 bg-red-50/60"}`}>
      <div className="flex flex-wrap items-center gap-x-2 font-medium text-zinc-800">
        <span aria-hidden>📶</span> {p.name} <span className="text-zinc-400">({p.code})</span>
      </div>
      <div className="mt-1 text-zinc-700">{p.quota} · {p.network.toUpperCase()} · {p.autoRenew ? "Tự gia hạn" : "Mua một lần"}{p.perk ? ` · ${p.perk}` : ""}</div>
      {p.note && <div className="mt-1 border-t border-zinc-200/70 pt-1 text-zinc-600">{p.note}</div>}
      {!item.eligible && (
        <ul className="mt-1.5 space-y-0.5 border-t border-red-100 pt-1.5 text-xs text-red-700">
          <li className="font-medium">AI không chọn gói này vì không khớp giấy ủy quyền:</li>
          {item.reasons.map((r, i) => <li key={i}>• {r.reason} <span className="text-red-400">(cần {r.expected}, gói có {r.actual})</span></li>)}
          <li className="text-zinc-500">Muốn mua gói này, hãy sửa điều kiện trên thẻ ủy quyền rồi xác nhận lại.</li>
        </ul>
      )}
    </div>
  );
}
