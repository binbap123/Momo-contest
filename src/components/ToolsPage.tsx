"use client";
// Trang Công cụ thử nghiệm (/thu-nghiem): mô phỏng nhà cung cấp trên đơn đang làm của phiên, ca nghiệm thu, đặt lại toàn bộ phiên,
// thiết kế dữ liệu, phiên mới. Đơn đang thử đọc từ máy chủ (/api/session/flow), không từ trạng thái React của tab khác:
// tab Công cụ mở riêng vẫn thấy đúng đơn; không có đơn thì "Chưa có đơn" (không đoán đơn gần nhất). Đọc lại khi tab khác báo đổi,
// khi quay lại tab này và sau mỗi lần sửa. Không gọi AI, không tạo phiên.
import { useCallback, useEffect, useRef, useState } from "react";
import { useWallet } from "./WalletApp";
import { SupplierPanel } from "./OrderPanel";
import { ScenarioGuide } from "./ScenarioGuide";
import { SERVICE_LABEL, vnd } from "./format";
import { api } from "./api";
import { TAB_ID, emitFlow, onFlow } from "./flowStore";
import type { FlowSnapshot, Service } from "./types";
import { Button, ButtonLink, ConfirmDialog, Notice, Spinner } from "./ui";
import { ServiceIcon } from "./icons";

export function ToolsPage() {
  const w = useWallet();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const sessionId = w.sessionId;

  const [flow, setFlow] = useState<FlowSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [askReset, setAskReset] = useState(false);
  const load = useCallback(async () => {
    if (!sessionId) return;
    const r = await api<FlowSnapshot>("/api/session/flow", { sessionId });
    if ("error" in r) { setLoadError(r.error); return; }
    setLoadError(null);
    setFlow(r);
  }, [sessionId]);
  useEffect(() => {
    if (!sessionId) return;
    let alive = true;
    const run = () => { if (alive) void load(); };
    run();
    const off = onFlow((m) => { if (m.sessionId === sessionId) run(); });
    const vis = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("focus", vis);
    return () => { alive = false; off(); document.removeEventListener("visibilitychange", vis); window.removeEventListener("focus", vis); };
  }, [sessionId, load]);

  const order = flow?.order ?? null;
  const service = flow?.mandate?.conditions.service as Service | undefined;

  async function confirmReset() {
    const ok = await w.resetSession();
    setAskReset(false);
    if (ok) void load();
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 ref={heading} tabIndex={-1} className="flex-1 text-xl font-bold text-ink outline-none">Công cụ thử nghiệm</h1>
        <ButtonLink href={w.returnHref} icon="chevronLeft">Quay lại giao dịch</ButtonLink>
      </div>

      {/* A. Thử nhanh các tình huống */}
      <section aria-labelledby="t-quick" className="space-y-4">
        <h2 id="t-quick" className="text-lg font-semibold text-ink">Thử nhanh các tình huống</h2>

        <div className="space-y-3 rounded-card border border-stroke bg-surface p-4" aria-live="polite">
          <h3 className="font-semibold text-ink">Nhà cung cấp sửa đơn</h3>
          {loadError && <Notice tone="red" action={<Button size="sm" variant="secondary" icon="refresh" onClick={() => void load()}>Thử lại</Button>}>{loadError}</Notice>}
          {!flow && !loadError ? (
            <div role="status" className="text-sm text-ink-2"><Spinner label="Đang đọc đơn đang làm của phiên…" /></div>
          ) : order && service && sessionId ? (
            <>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2" aria-label="Đơn đang thử">
                <span className="flex items-center gap-1.5 font-medium text-ink"><ServiceIcon service={service} size="sm" />{SERVICE_LABEL[service]}</span>
                <span>Đơn <span className="font-mono">{order.id.slice(0, 8)}</span></span>
                <span>Phiên bản trên máy chủ: {order.version}</span>
                <span className="money">{vnd(order.totalVnd)}</span>
                {flow?.paid && <span className="font-medium text-success">Đã thanh toán</span>}
              </p>
              <SupplierPanel key={order.id} sessionId={sessionId} orderId={order.id} service={service} catalog={w.catalog}
                locked={!!flow?.paid} baseVersion={order.version} onReload={() => void load()}
                onSent={(version, after) => {
                  if (after) setFlow((f) => (f ? { ...f, order: { ...f.order!, ...after } } : f));
                  w.onSupplierSent(version);
                  emitFlow({ type: "order", sessionId, orderId: order.id, version, tabId: TAB_ID, by: "supplier" });
                }}
                returnHref={w.returnHref} view={w.supplierViewOf(order.id)} onView={(v) => w.onSupplierView(order.id, v)} />
            </>
          ) : flow ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-sm text-ink-2">Chưa có đơn.</p>
              <ButtonLink href={w.returnHref} size="sm">Quay lại giao dịch</ButtonLink>
            </div>
          ) : null}
        </div>

        <ScenarioGuide catalog={w.catalog} onFill={w.fillSample} />
      </section>

      {/* B. Đặt lại toàn bộ phiên */}
      <section aria-labelledby="t-reset" className="space-y-3">
        <h2 id="t-reset" className="text-lg font-semibold text-ink">Đặt lại toàn bộ phiên</h2>
        <p className="text-sm text-ink-2">Số dư về {vnd(5_000_000)}; xoá đơn, biên nhận, nhật ký chặn và giao dịch đang làm của phiên này; ghế,
          hóa đơn và gói data về theo bộ dữ liệu phiên đang dùng ({w.datasetVersionId ? "tùy chỉnh" : "mặc định"}).</p>
        <Button variant="secondary" icon="reset" busy={w.resetting} disabled={!w.sessionId} onClick={() => setAskReset(true)}>Đặt lại toàn bộ phiên</Button>
        {flow?.momoPending && <p className="text-sm text-warning">Còn giao dịch MoMo chưa có kết quả: máy chủ sẽ tra MoMo trước khi đặt lại.</p>}
        {w.resetError && <Notice tone="red" live="assertive">{w.resetError}</Notice>}
        {w.toolsMsg && <Notice tone="green" live="polite">{w.toolsMsg}</Notice>}
        <ConfirmDialog open={askReset} title="Đặt lại toàn bộ phiên?" danger busy={w.resetting}
          confirmLabel="Đặt lại toàn bộ phiên" cancelLabel="Hủy" onCancel={() => setAskReset(false)} onConfirm={() => void confirmReset()}>
          <p>Tiền trong ví thử nghiệm về <b className="text-ink">{vnd(5_000_000)}</b>. Mọi đơn, biên nhận, nhật ký chặn và giao dịch đang làm của
            phiên này bị xoá.</p>
          <p>Ghế, hóa đơn và gói data về theo bộ dữ liệu của phiên. Các phiên khác không bị ảnh hưởng.</p>
        </ConfirmDialog>
      </section>

      {/* C. Thiết kế dữ liệu */}
      <section aria-labelledby="t-design" className="space-y-3">
        <h2 id="t-design" className="text-lg font-semibold text-ink">Thiết kế dữ liệu</h2>
        <p className="text-sm text-ink-2">Phiên đang dùng: <b className="text-ink">{w.datasetVersionId ? `bộ tùy chỉnh ${w.datasetVersionId.slice(0, 8)}` : "bộ mặc định"}</b></p>
        <ButtonLink href="/thu-nghiem/du-lieu" icon="edit">Thiết kế dữ liệu</ButtonLink>
      </section>

      {/* Phụ: phiên */}
      <section aria-labelledby="t-session" className="space-y-3 border-t border-stroke pt-6">
        <h2 id="t-session" className="text-base font-semibold text-ink">Phiên</h2>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-ink-2">Mã phiên <span className="font-mono text-ink">{w.sessionId ? w.sessionId.slice(0, 8) : "…"}</span></span>
          <Button size="sm" variant="secondary" icon="add" disabled={w.momoPending} onClick={w.newSession}>Phiên mới (dữ liệu mặc định)</Button>
        </div>
      </section>
    </div>
  );
}
