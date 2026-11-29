"use client";
// Ví và lịch sử (đặc tả mục 7.5): số dư, biên nhận, nhật ký chặn.
import type { Catalog, SessionState } from "./types";
import { DETAIL_LABEL, SERVICE_ICON, SERVICE_LABEL, VERDICT_LABEL, dateTime, detailValue, vnd } from "./format";
import { Badge, VERDICT_TONE } from "./ui";

/** Chi tiết đáng in trên biên nhận theo dịch vụ. */
const RECEIPT_KEYS = ["departAt", "date", "seats", "operatorName", "billCode", "period", "billCodes", "periods", "customerCode", "packageId", "msisdnMasked", "quota"];

export function HistoryPanel({ state, catalog }: { state: SessionState | null; catalog: Catalog }) {
  if (!state) return <div className="h-40 animate-pulse rounded-2xl bg-white" />;
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <h2 className="border-b border-zinc-100 px-4 py-3 text-sm font-semibold">Biên nhận ({state.receipts.length})</h2>
        {state.receipts.length === 0 ? (
          <p className="px-4 py-4 text-sm text-zinc-500">Chưa có khoản chi nào. Ví chỉ ghi nợ khi bạn duyệt đơn KHỚP.</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {state.receipts.map((r) => (
              <li key={r.id} className="px-4 py-3 text-sm">
                <div className="flex items-start gap-2">
                  <span aria-hidden>{r.service ? SERVICE_ICON[r.service] : "•"}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{r.service ? SERVICE_LABEL[r.service] : "Khoản chi"}</div>
                    <div className="text-xs text-zinc-500">{r.payeeId ? catalog.payees[r.payeeId] ?? r.payeeId : ""}</div>
                    {momoOf(r.details) && <div className="mt-0.5"><Badge tone="brand">qua MoMo sandbox</Badge></div>}
                  </div>
                  <div className="text-right">
                    <div className="font-semibold tabular-nums text-brand-700">−{vnd(r.amountVnd)}</div>
                    <div className="text-xs text-zinc-500">{dateTime(r.createdAt)}</div>
                  </div>
                </div>
                <details className="mt-1.5 text-xs">
                  <summary className="cursor-pointer text-zinc-500">Chi tiết biên nhận</summary>
                  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                    <dt className="text-zinc-500">Mã biên nhận</dt><dd className="break-all font-mono">{r.id.slice(0, 8)}</dd>
                    <dt className="text-zinc-500">Phiên bản đơn</dt><dd>{r.orderVersion}</dd>
                    <dt className="text-zinc-500">Nguồn tiền</dt><dd>{momoOf(r.details) ? `MoMo sandbox · mã GD ${momoOf(r.details)!.transId}` : "Ví thử nghiệm"}</dd>
                    {RECEIPT_KEYS.filter((k) => r.details[k] !== undefined).map((k) => (
                      <div key={k} className="contents"><dt className="text-zinc-500">{DETAIL_LABEL[k]}</dt><dd>{detailValue(k, r.details[k])}</dd></div>
                    ))}
                    {r.lines.map((l, i) => (
                      <div key={i} className="contents"><dt className="text-zinc-500">Dòng {i + 1}</dt><dd>{l.label}: {vnd(l.amountVnd)}</dd></div>
                    ))}
                  </dl>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <h2 className="border-b border-zinc-100 px-4 py-3 text-sm font-semibold">Nhật ký chặn ({state.blocks.length})</h2>
        {state.blocks.length === 0 ? (
          <p className="px-4 py-4 text-sm text-zinc-500">Chưa có lần duyệt nào bị chặn.</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {state.blocks.map((b) => (
              <li key={b.id} className="px-4 py-3 text-sm">
                <div className="flex items-center gap-2">
                  <span aria-hidden>{b.service ? SERVICE_ICON[b.service] : "•"}</span>
                  <span className="font-medium">{b.service ? SERVICE_LABEL[b.service] : "Đơn"}</span>
                  <Badge tone={VERDICT_TONE[b.verdict]}>{VERDICT_LABEL[b.verdict]}</Badge>
                  <span className="ml-auto text-xs text-zinc-500">{dateTime(b.createdAt)}</span>
                </div>
                <ul className="mt-1 space-y-0.5 text-xs text-zinc-600">
                  {b.violations.map((v, i) => <li key={i}><span className="font-mono text-zinc-400">{v.rule}</span> {v.reason}</li>)}
                </ul>
                <div className="mt-0.5 text-xs text-zinc-400">Đơn phiên bản {b.orderVersion} · số dư giữ nguyên</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Biên nhận trả qua MoMo sandbox lưu mã giao dịch trong details.payment (xem core/wallet.ts). */
function momoOf(details: Record<string, unknown>): { transId: string } | null {
  const p = details.payment as { method?: string; transId?: string } | undefined;
  return p?.method === "momo" && p.transId ? { transId: p.transId } : null;
}
