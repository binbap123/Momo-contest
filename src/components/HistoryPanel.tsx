"use client";
// Ví và lịch sử (đặc tả mục 7.5): biên nhận và nhật ký chặn, mỗi mục tóm tắt ngắn và mở được đầy đủ chi tiết.
import { useId, useState, type KeyboardEvent } from "react";
import type { Catalog, SessionState } from "./types";
import { DETAIL_LABEL, SERVICE_LABEL, VERDICT_LABEL, dateTime, detailValue, vnd } from "./format";
import { Badge, VERDICT_ICON, VERDICT_TONE } from "./ui";
import { Icon, ServiceIcon } from "./icons";

/** Chi tiết đáng in trên biên nhận theo dịch vụ. */
const RECEIPT_KEYS = ["departAt", "date", "seats", "operatorName", "billCode", "period", "billCodes", "periods", "customerCode", "packageId", "msisdnMasked", "quota"];

type Tab = "receipts" | "blocks";

export function HistoryPanel({ state, catalog }: { state: SessionState | null; catalog: Catalog }) {
  const uid = useId();
  const [tab, setTab] = useState<Tab>("receipts");
  if (!state) return <div role="status" className="h-40 animate-pulse rounded-card bg-surface"><span className="sr-only">Đang tải lịch sử…</span></div>;
  const tabs: [Tab, string, number][] = [["receipts", "Biên nhận", state.receipts.length], ["blocks", "Nhật ký chặn", state.blocks.length]];
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next: Tab = tab === "receipts" ? "blocks" : "receipts";
    setTab(next);
    document.getElementById(`${uid}-${next}`)?.focus();
  };
  return (
    <section className="overflow-hidden rounded-card border border-stroke bg-surface shadow-e2" aria-label="Lịch sử">
      <div role="tablist" aria-label="Lịch sử" className="flex border-b border-stroke px-2">
        {tabs.map(([t, label, n]) => (
          <button key={t} id={`${uid}-${t}`} type="button" role="tab" aria-selected={tab === t} aria-controls={`${uid}-${t}-panel`}
            tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)} onKeyDown={onKey}
            className={`-mb-px flex flex-1 items-center justify-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition-colors ${tab === t ? "border-brand-600 text-brand-700" : "border-transparent text-ink-3 hover:text-ink"}`}>
            {label}
            <span className={`min-w-6 rounded-full px-1.5 text-xs ${tab === t ? "bg-brand-50 text-brand-700" : "bg-surface-3 text-ink-2"}`}>{n}</span>
          </button>
        ))}
      </div>

      <div id={`${uid}-receipts-panel`} role="tabpanel" aria-labelledby={`${uid}-receipts`} hidden={tab !== "receipts"}>
        {state.receipts.length === 0 ? (
          <p className="px-4 py-5 text-sm text-ink-3">Chưa có khoản chi nào. Ví chỉ ghi nợ khi bạn duyệt đơn KHỚP.</p>
        ) : (
          <ul className="divide-y divide-stroke">
            {state.receipts.map((r) => {
              const momo = momoOf(r.details);
              return (
                <li key={r.id} className="px-4 py-3 text-sm">
                  <div className="flex items-start gap-3">
                    {r.service ? <ServiceIcon service={r.service} /> : <span className="size-9 rounded-ctl-lg bg-surface-3" aria-hidden />}
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-ink">{r.service ? SERVICE_LABEL[r.service] : "Khoản chi"}</div>
                      <div className="truncate text-ink-3">{r.payeeId ? catalog.payees[r.payeeId] ?? r.payeeId : ""}</div>
                      {r.activation && (
                        <div className="mt-0.5 flex items-center gap-1 text-ink-2"><Icon name="clock" className="size-3.5 text-ink-3" />Gói dùng đến {dateTime(r.activation.expiresAt)}</div>
                      )}
                      <div className="mt-1">
                        {momo ? <Badge tone="brand" icon="phone">MoMo sandbox</Badge> : <Badge icon="wallet">Ví thử nghiệm</Badge>}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="money font-semibold text-ink">−{vnd(r.amountVnd)}</div>
                      <div className="text-xs text-ink-3">{dateTime(r.createdAt)}</div>
                    </div>
                  </div>
                  <details className="group mt-2">
                    <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded text-sm font-medium text-brand-700 [&::-webkit-details-marker]:hidden">
                      <Icon name="chevronRight" className="size-4 transition-transform group-open:rotate-90" />Chi tiết biên nhận
                    </summary>
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-ctl bg-surface-2 px-3 py-2.5 text-sm">
                      <dt className="text-ink-3">Mã biên nhận</dt><dd className="break-all font-mono text-ink">{r.id.slice(0, 8)}</dd>
                      <dt className="text-ink-3">Phiên bản đơn</dt><dd className="text-ink">{r.orderVersion}</dd>
                      <dt className="text-ink-3">Nguồn tiền</dt><dd className="text-ink">{momo ? `MoMo sandbox · mã GD ${momo.transId}` : "Ví thử nghiệm"}</dd>
                      {r.activation && (
                        <>
                          <dt className="text-ink-3">Kích hoạt lúc</dt><dd className="text-ink">{dateTime(r.activation.activatedAt)}</dd>
                          <dt className="text-ink-3">Hết hiệu lực</dt><dd className="font-medium text-ink">{dateTime(r.activation.expiresAt)}</dd>
                        </>
                      )}
                      {RECEIPT_KEYS.filter((k) => r.details[k] !== undefined).map((k) => (
                        <div key={k} className="contents"><dt className="text-ink-3">{DETAIL_LABEL[k]}</dt><dd className="break-words text-ink">{detailValue(k, r.details[k])}</dd></div>
                      ))}
                      {r.lines.map((l, i) => (
                        <div key={i} className="contents"><dt className="text-ink-3">Dòng {i + 1}</dt><dd className="text-ink">{l.label}: <span className="money">{vnd(l.amountVnd)}</span></dd></div>
                      ))}
                    </dl>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div id={`${uid}-blocks-panel`} role="tabpanel" aria-labelledby={`${uid}-blocks`} hidden={tab !== "blocks"}>
        {state.blocks.length === 0 ? (
          <p className="px-4 py-5 text-sm text-ink-3">Chưa có lần duyệt nào bị chặn.</p>
        ) : (
          <ul className="divide-y divide-stroke">
            {state.blocks.map((b) => (
              <li key={b.id} className="px-4 py-3 text-sm">
                <div className="flex items-start gap-3">
                  {b.service ? <ServiceIcon service={b.service} /> : <span className="size-9 rounded-ctl-lg bg-surface-3" aria-hidden />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">{b.service ? SERVICE_LABEL[b.service] : "Đơn"}</span>
                      <Badge tone={VERDICT_TONE[b.verdict]} icon={VERDICT_ICON[b.verdict]}>{VERDICT_LABEL[b.verdict]}</Badge>
                    </div>
                    {b.violations[0] && <div className="mt-0.5 text-ink-2">{b.violations[0].reason}</div>}
                    <div className="mt-0.5 text-xs text-ink-3">Đơn phiên bản {b.orderVersion} · số dư giữ nguyên · {dateTime(b.createdAt)}</div>
                  </div>
                </div>
                <details className="group mt-2">
                  <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded text-sm font-medium text-brand-700 [&::-webkit-details-marker]:hidden">
                    <Icon name="chevronRight" className="size-4 transition-transform group-open:rotate-90" />
                    {b.violations.length} lý do chặn
                  </summary>
                  <ul className="mt-2 space-y-1.5 rounded-ctl bg-surface-2 px-3 py-2.5">
                    {b.violations.map((v, i) => (
                      <li key={i}>
                        <div className="text-ink">{v.reason}</div>
                        <div className="text-xs text-ink-3">Cần {v.expected} · thực tế {v.actual} · <span className="font-mono">{v.rule}</span></div>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Biên nhận trả qua MoMo sandbox lưu mã giao dịch trong details.payment (xem core/wallet.ts). */
function momoOf(details: Record<string, unknown>): { transId: string } | null {
  const p = details.payment as { method?: string; transId?: string } | undefined;
  return p?.method === "momo" && p.transId ? { transId: p.transId } : null;
}
