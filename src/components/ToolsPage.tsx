"use client";
// Trang Công cụ thử nghiệm (/thu-nghiem): thử nhanh tình huống (mô phỏng nhà cung cấp trên đơn đang thử, câu của các ca nghiệm thu),
// đặt lại dữ liệu mẫu, thiết kế dữ liệu (chưa làm), phiên mới. Đọc trạng thái ví qua useWallet: không tạo phiên, không gọi AI,
// không sửa đơn phía ví. Nhà cung cấp sửa bản đơn trên máy chủ; ví tự phát hiện khi Kiểm tra lại hoặc duyệt.
import { useEffect, useRef } from "react";
import { useWallet } from "./WalletApp";
import { SupplierPanel } from "./OrderPanel";
import { ScenarioGuide } from "./ScenarioGuide";
import { SERVICE_LABEL, vnd } from "./format";
import { Button, ButtonLink, Notice } from "./ui";
import { ServiceIcon } from "./icons";

export function ToolsPage() {
  const w = useWallet();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 ref={heading} tabIndex={-1} className="flex-1 text-xl font-bold text-ink outline-none">Công cụ thử nghiệm</h1>
        <ButtonLink href={w.returnHref} icon="chevronLeft">Quay lại giao dịch</ButtonLink>
      </div>

      {/* A. Thử nhanh các tình huống */}
      <section aria-labelledby="t-quick" className="space-y-4">
        <h2 id="t-quick" className="text-lg font-semibold text-ink">Thử nhanh các tình huống</h2>

        <div className="space-y-3 rounded-card border border-stroke bg-surface p-4">
          <h3 className="font-semibold text-ink">Nhà cung cấp sửa đơn</h3>
          {w.order && w.service && w.sessionId ? (
            <>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2" aria-label="Đơn đang thử">
                <span className="flex items-center gap-1.5 font-medium text-ink"><ServiceIcon service={w.service} size="sm" />{SERVICE_LABEL[w.service]}</span>
                <span>Đơn <span className="font-mono">{w.order.id.slice(0, 8)}</span></span>
                <span>Phiên bản ví đang xem: {w.order.version}</span>
                <span className="money">{vnd(w.order.totalVnd)}</span>
              </p>
              <SupplierPanel key={w.order.id} sessionId={w.sessionId} orderId={w.order.id} service={w.service} catalog={w.catalog}
                locked={w.paid} onSent={w.onSupplierSent} returnHref={w.returnHref} view={w.supplierView} onView={w.onSupplierView} />
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-sm text-ink-2">Chưa có đơn.</p>
              <ButtonLink href={w.returnHref} size="sm">Quay lại giao dịch</ButtonLink>
            </div>
          )}
        </div>

        <ScenarioGuide catalog={w.catalog} onFill={w.fillSample} />
      </section>

      {/* B. Đặt lại dữ liệu mẫu */}
      <section aria-labelledby="t-reset" className="space-y-3">
        <h2 id="t-reset" className="text-lg font-semibold text-ink">Đặt lại dữ liệu mẫu</h2>
        <p className="text-sm text-ink-2">Theo bộ dữ liệu phiên đang dùng ({w.datasetVersionId ? "tùy chỉnh" : "mặc định"}): số dư {vnd(5_000_000)}, công nợ và ghế về ban đầu; xóa biên nhận, nhật ký chặn, đơn của phiên.</p>
        <Button variant="secondary" icon="reset" busy={w.resetting} disabled={!w.sessionId || w.momoPending} onClick={() => void w.resetSession()}>Đặt lại dữ liệu mẫu</Button>
        {w.momoPending && <p className="text-sm text-warning">Đang chờ MoMo. Đặt lại sau khi giao dịch xong.</p>}
        {w.toolsMsg && <Notice tone="green" live="polite">{w.toolsMsg}</Notice>}
      </section>

      {/* C. Thiết kế dữ liệu: chưa triển khai */}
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
