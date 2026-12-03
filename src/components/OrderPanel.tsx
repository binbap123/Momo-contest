"use client";
// Đơn cuối, kiểm tra trước duyệt, duyệt chi (đặc tả mục 7.4, 7.5) và bảng nhà cung cấp mô phỏng để giám khảo sửa đơn.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Catalog, MomoStartResponse, MomoStatusResponse, Order, PayResponse, PendingMomo, Receipt, Service, Verdict, VerifyResponse, Violation } from "./types";

/** Biên nhận trả qua MoMo: mã giao dịch MoMo ghi trong details.payment của đơn. */
function receiptMomo(r: Receipt): { transId: string; momoOrderId: string } | null {
  const p = r.details?.payment as { method?: string; transId?: string; momoOrderId?: string } | undefined;
  return p?.method === "momo" && p.momoOrderId ? { transId: String(p.transId ?? ""), momoOrderId: p.momoOrderId } : null;
}
import { DETAIL_LABEL, SERVICE_LABEL, detailValue, vnd } from "./format";
import { api } from "./api";
import { Badge, Button, ButtonLink, Notice, SectionTitle, Spinner, VerdictBanner, ViolationList } from "./ui";
import { Icon, ServiceIcon } from "./icons";

type Compare = { before: Order; after: Order; note: string };

/** Như core/verify decide(): CHẶN thắng CẦN LÀM RÕ (dùng khi máy chủ cũ chưa trả verdict). */
const decide = (vs: Violation[]): Verdict => vs.some((v) => v.level === "BLOCK") ? "BLOCK" : vs.some((v) => v.level === "CLARIFY") ? "CLARIFY" : "MATCH";
/** Kết quả gần nhất của bảng nhà cung cấp (trước/sau, thông báo). Giữ ở WalletApp để không mất khi rời trang Công cụ. */
export type SupplierView = { compare: Compare | null; msg: { tone: "red" | "green" | "blue"; text: string; reload?: boolean } | null };

export function OrderPanel({ sessionId, initial, service, catalog, onWalletChange, mandateDirty = false, mandateExpired = false,
  supplierSent = null, onSupplierSeen, onMomoWait, initialMomo = null, receipt = null, selectionChanged = false }: {
  sessionId: string; initial: Order; service: Service; catalog: Catalog; onWalletChange: () => void;
  /** Người dùng đang sửa giấy ủy quyền (chưa xác nhận lại): kết quả kiểm tra hiện tại theo điều kiện cũ, chưa cho duyệt. */
  mandateDirty?: boolean;
  /** Giấy ủy quyền đã hết hạn: ví sẽ chặn (C1) nên chưa cho duyệt, mời xác nhận lại ở bước 2. */
  mandateExpired?: boolean;
  /** Phiên bản đơn nhà cung cấp mô phỏng vừa gửi (bảng nằm trong Công cụ thử nghiệm); ví chưa được báo. */
  supplierSent?: number | null;
  onSupplierSeen?: () => void;
  /** Báo nơi gọi khi bắt đầu / thôi chờ MoMo (để không đổi phiên lúc đang chờ). */
  onMomoWait?: (waiting: boolean) => void;
  /** Giao dịch MoMo đã tạo cho đơn này mà chưa có kết quả (mở lại trang / trình duyệt): tra tiếp đúng giao dịch đó. */
  initialMomo?: PendingMomo | null;
  /** Biên nhận đã có của đơn (mở lại sau khi đã trả, kể cả MoMo báo về lúc tab đóng). */
  receipt?: Receipt | null;
  /** Đã quay lại bước 3 và chọn khác đơn này: phải tạo lại đơn cuối trước khi duyệt. */
  selectionChanged?: boolean;
}) {
  const [order, setOrder] = useState<Order>(initial);          // bản ví đang nhìn thấy
  const [check, setCheck] = useState<VerifyResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [pay, setPay] = useState<PayResponse | null>(() => receipt ? { status: "ALREADY_PAID", transaction: receipt,
    ...(receiptMomo(receipt) ? { momo: receiptMomo(receipt)! } : {}) } : null);
  const [walletCompare, setWalletCompare] = useState<Compare | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Thanh toán MoMo sandbox: đang chờ trên trang MoMo (tab riêng), hoặc thông báo MoMo không dùng được / thất bại.
  const [momoWait, setMomoWait] = useState<{ momoOrderId: string; payUrl: string; message: string } | null>(() => initialMomo
    ? { momoOrderId: initialMomo.momoOrderId, payUrl: initialMomo.payUrl, message: "Giao dịch MoMo tạo trước đó vẫn đang chờ kết quả. Ví đang tra tiếp đúng giao dịch này." }
    : null);
  // Đóng màn chờ không phải hủy: giao dịch vẫn còn, có thể tra lại; chưa có kết quả thì chưa cho trả bằng cách khác.
  const [momoParked, setMomoParked] = useState<{ momoOrderId: string; payUrl: string } | null>(null);
  const [momoNote, setMomoNote] = useState<{ tone: "amber" | "red"; text: string } | null>(null);
  const momoTab = useRef<Window | null>(null);
  const paid = pay?.status === "PAID" || pay?.status === "ALREADY_PAID";

  const verify = useCallback(async (o: Order) => {
    setChecking(true);
    const r = await api<VerifyResponse>("/api/verify", { sessionId, orderId: o.id });
    setChecking(false);
    if ("error" in r) { setError(r.error); return; }
    setCheck(r);
    setError(null);
    if (r.logged) onWalletChange(); // vừa ghi nhật ký chặn: làm mới cột ví để thấy ngay
  }, [sessionId, onWalletChange]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current || receipt) return; // đã trả: hiện biên nhận, không kiểm tra lại
    started.current = true;
    void verify(initial);
  }, [initial, verify, receipt]);

  /** Đọc lại đơn trên máy chủ; đơn đã đổi thì hiện trước/sau rồi kiểm tra phiên bản mới. */
  async function reload(note: string) {
    const fresh = await api<Order>("/api/order/view", { sessionId, orderId: order.id });
    if ("error" in fresh) { setError(fresh.error); return; }
    onSupplierSeen?.();
    if (fresh.version !== order.version) setWalletCompare({ before: order, after: fresh, note });
    setOrder(fresh);
    setPay(null);
    await verify(fresh);
  }

  async function approve() {
    if (!check) return;
    setPaying(true);
    setMomoNote(null);
    const r = await api<PayResponse>("/api/pay", { sessionId, orderId: order.id, orderVersion: check.orderVersion });
    setPaying(false);
    if ("error" in r) { setError(r.error); return; }
    await settle(r, check.orderVersion);
  }

  /** Nhận kết quả duyệt chi (ví hoặc MoMo): hiện kết quả, cập nhật số dư/biên nhận, đơn đổi thì tải lại. */
  /**
   * Nhận kết quả duyệt chi (ví hoặc MoMo). Máy chủ đã kiểm tra lại đơn mới nhất: kết quả kiểm tra hiện ở một chỗ
   * (khối Kết quả kiểm tra), thay kết quả cũ, đúng phiên bản máy chủ đã kiểm tra.
   */
  async function settle(r: PayResponse, checkedVersion: number) {
    setPay(r);
    onWalletChange();
    if (r.status === "ORDER_CHANGED") {
      if (r.order && r.check) {
        // Đơn mới nhất và kết quả của chính phiên bản đó: hiện ngay, không cần Kiểm tra lại. KHỚP thì phải duyệt lại.
        onSupplierSeen?.();
        setWalletCompare({ before: order, after: r.order, note: r.check.verdict === "MATCH"
          ? `Phiên bản ${checkedVersion} → ${r.currentVersion}. Đơn mới khớp giấy ủy quyền: xem lại rồi duyệt lại.`
          : `Phiên bản ${checkedVersion} → ${r.currentVersion}. Chưa trừ tiền.` });
        setOrder(r.order);
        setCheck({ orderId: r.order.id, orderVersion: r.check.orderVersion, verdict: r.check.verdict, violations: r.check.violations });
        setError(null);
      } else {
        await reload(`Phiên bản ${checkedVersion} → ${r.currentVersion}. Xem lại rồi duyệt lại.`);
        setPay(r);
      }
    }
    if (r.status === "BLOCKED") {
      const violations = [...r.result.violations, ...r.live.violations];
      setCheck({ orderId: order.id, orderVersion: r.orderVersion ?? checkedVersion, verdict: r.verdict ?? decide(violations), violations });
    }
  }

  async function approveMomo() {
    if (!check) return;
    // Mở tab ngay trong lúc bấm để trình duyệt không chặn cửa sổ bật lên; có payUrl thì chuyển tab sang trang MoMo.
    const tab = window.open("", "_blank");
    if (tab) tab.document.title = "Đang mở MoMo…";
    momoTab.current = tab;
    setMomoNote(null);
    setPaying(true);
    const r = await api<MomoStartResponse>("/api/pay/momo", { sessionId, orderId: order.id, orderVersion: check.orderVersion });
    setPaying(false);
    if ("error" in r || r.status !== "REDIRECT") tab?.close();
    if ("error" in r) { setError(r.error); return; }
    if (r.status === "MOMO_UNAVAILABLE") { setMomoNote({ tone: "amber", text: r.message }); return; }
    if (r.status !== "REDIRECT") { await settle(r, check.orderVersion); return; }
    if (tab) tab.location.href = r.payUrl;
    setMomoParked(null);
    setMomoWait({ momoOrderId: r.momoOrderId, payUrl: r.payUrl,
      message: `${r.resumed ? "Giao dịch MoMo tạo trước đó vẫn đang chờ, mở lại đúng giao dịch đó. " : ""}${tab ? "Đã mở MoMo ở tab mới." : "Trình duyệt chặn tab mới. Bấm “Mở lại trang MoMo”."}` });
  }

  /** Tra lại giao dịch MoMo đang chờ (sau khi đóng màn chờ). */
  async function recheckMomo() {
    if (!momoParked) return;
    setPaying(true);
    const r = await api<MomoStatusResponse>("/api/pay/momo/status", { sessionId, momoOrderId: momoParked.momoOrderId });
    setPaying(false);
    if ("error" in r) { setError(r.error); return; }
    if (r.status === "PENDING") { setMomoNote({ tone: "amber", text: "MoMo chưa có kết quả. Giao dịch vẫn đang chờ, chưa hủy." }); return; }
    setMomoParked(null);
    if (r.status === "FAILED") setMomoNote({ tone: "red", text: `MoMo: giao dịch không thành công. ${r.message} Chưa ghi nợ.` });
    else { setMomoNote(null); await settle(r, checkedVersionRef.current); }
  }

  useEffect(() => {
    onMomoWait?.(momoWait !== null || momoParked !== null);
    return () => onMomoWait?.(false);
  }, [momoWait, momoParked, onMomoWait]);

  // Hỏi trạng thái MoMo mỗi 3 giây trong lúc chờ (tối đa 15 phút).
  const momoOrderId = momoWait?.momoOrderId;
  const checkedVersion = check?.orderVersion ?? order.version;
  const checkedVersionRef = useRef(checkedVersion);
  useEffect(() => { checkedVersionRef.current = checkedVersion; }, [checkedVersion]);
  const settleRef = useRef(settle);
  useEffect(() => { settleRef.current = settle; });
  useEffect(() => {
    if (!momoOrderId) return;
    let stop = false;
    const started = Date.now();
    async function poll() {
      if (stop) return;
      const r = await api<MomoStatusResponse>("/api/pay/momo/status", { sessionId, momoOrderId });
      if (stop) return;
      if (!("error" in r) && r.status !== "PENDING") {
        setMomoWait(null);
        if (r.status === "FAILED") setMomoNote({ tone: "red", text: `MoMo: giao dịch không thành công. ${r.message} Chưa ghi nợ.` });
        else await settleRef.current(r, checkedVersion);
        return;
      }
      if (Date.now() - started > 15 * 60_000) {
        setMomoWait((w) => { if (w) setMomoParked({ momoOrderId: w.momoOrderId, payUrl: w.payUrl }); return null; });
        setMomoNote({ tone: "amber", text: "Đã chờ MoMo 15 phút mà chưa có kết quả. Giao dịch chưa bị hủy; bấm Kiểm tra MoMo để tra lại." });
        return;
      }
      setTimeout(poll, 3000);
    }
    const t = setTimeout(poll, 3000);
    return () => { stop = true; clearTimeout(t); };
  }, [momoOrderId, sessionId, checkedVersion]);

  const verdict = check?.verdict;
  const stale = check !== null && check.orderVersion !== order.version;
  const canApprove = verdict === "MATCH" && !stale && !checking && !mandateDirty && !mandateExpired && !selectionChanged && !momoParked;
  const payBlockedReason = selectionChanged ? "Bạn vừa đổi lựa chọn ở bước 3: bấm Tạo lại đơn cuối trước khi duyệt."
    : momoParked ? "Còn giao dịch MoMo chưa có kết quả: bấm Kiểm tra MoMo."
    : mandateDirty ? "Đang sửa giấy ủy quyền: xác nhận lại trước khi duyệt."
    : mandateExpired ? "Giấy ủy quyền hết hạn: xác nhận lại ở bước 2."
    : checking || stale ? "Đang kiểm tra đơn…"
    : verdict !== "MATCH" ? "Chỉ duyệt được đơn KHỚP." : null;

  return (
    <div className="space-y-5">
      {/* 1. Đơn cuối ví nhận được */}
      <section className="space-y-3" aria-label="Đơn cuối">
        <SectionTitle icon="receipt" aside={
          <Button size="sm" variant="subtle" icon="refresh" busy={checking} disabled={paid}
            onClick={() => reload("Nhà cung cấp đã sửa đơn.")}>Kiểm tra lại</Button>
        }>
          Đơn cuối{" "}
          <span className="whitespace-nowrap"><Badge>phiên bản {order.version}</Badge></span>
        </SectionTitle>
        {/* Thứ tự: nhận gì, trả cho ai, tổng bao nhiêu -> kết quả kiểm tra -> duyệt; các dòng và chi tiết đơn ở dưới nút duyệt. */}
        <OrderView order={order} catalog={catalog} service={service} part="head" />
        {supplierSent !== null && supplierSent !== order.version && !paid && (
          <Notice tone="blue" icon="store" title={`Nhà cung cấp vừa gửi đơn phiên bản ${supplierSent}`}>Ví chưa đọc lại.</Notice>
        )}
        {walletCompare && (
          <div className="space-y-2">
            <Notice tone="amber" title="Đơn đã thay đổi">{walletCompare.note}</Notice>
            <CompareView compare={{ ...walletCompare, note: "" }} catalog={catalog} />
          </div>
        )}
      </section>

      {/* 2. Kết quả đối chiếu */}
      <section className="space-y-2.5" aria-label="Kết quả kiểm tra" aria-live="polite">
        {(checking || stale) && !error && (
          <div role="status" className="flex items-center gap-2 rounded-ctl-lg border border-stroke bg-surface-2 px-4 py-3 text-sm text-ink-2">
            <Spinner label="Đang đối chiếu…" />
          </div>
        )}
        {verdict && !stale && !checking && (
          <VerdictBanner verdict={verdict}>
            {verdict === "MATCH" && (mandateDirty
              ? "Khớp phiên bản đã xác nhận trước, chưa theo điều kiện vừa sửa."
              : mandateExpired ? "Khớp điều kiện, nhưng giấy ủy quyền đã hết hạn."
              : "Đơn khớp giấy ủy quyền.")}
            {verdict === "CLARIFY" && "Thiếu dữ kiện hoặc cần hỏi bạn. Chưa trả tiền."}
            {verdict === "BLOCK" && "Đơn vi phạm giấy ủy quyền. Số dư giữ nguyên."}
          </VerdictBanner>
        )}
        {mandateExpired && !mandateDirty && !paid && (
          <Notice tone="red" icon="clock" title="Giấy ủy quyền đã hết hạn">Xác nhận lại ở bước 2 để duyệt.</Notice>
        )}
        {mandateDirty && verdict && !stale && (
          <Notice tone="amber" icon="edit" title="Kết quả theo điều kiện cũ">Xác nhận lại giấy ủy quyền để kiểm tra theo điều kiện mới.</Notice>
        )}
        {check && !stale && <ViolationList violations={check.violations} />}
        {error && <Notice tone="red" live="assertive">{error}</Notice>}
      </section>

      {/* 3. Kết quả duyệt chi và MoMo */}
      <PayOutcome pay={pay} />
      {momoNote && <Notice tone={momoNote.tone} live={momoNote.tone === "red" ? "assertive" : "polite"}>{momoNote.text}</Notice>}
      {momoWait && (
        <Notice tone="blue" icon={null} live="polite" title={<span className="flex items-center gap-2"><Spinner />Đang chờ MoMo xác nhận</span>}
          action={<>
            <a href={momoWait.payUrl} target="_blank" rel="opener"
              className="inline-flex min-h-10 items-center gap-2 rounded-ctl border border-info-stroke bg-surface px-4 text-sm font-medium text-info hover:bg-info-bg">
              <Icon name="open" className="size-[18px]" />Mở lại trang MoMo
            </a>
            <Button variant="secondary" onClick={() => { setMomoParked({ momoOrderId: momoWait.momoOrderId, payUrl: momoWait.payUrl }); setMomoWait(null); }}>Đóng màn chờ</Button>
          </>}>
          <p>{momoWait.message}</p>
          <p className="mt-1 text-ink-3">Đóng màn chờ không hủy giao dịch: MoMo báo kết quả về thì ví vẫn ghi đúng đơn này.</p>
        </Notice>
      )}
      {momoParked && !paid && (
        <Notice tone="amber" icon="clock" title="Giao dịch MoMo chưa có kết quả"
          action={<>
            <Button size="sm" variant="secondary" icon="refresh" busy={paying} onClick={() => void recheckMomo()}>Kiểm tra MoMo</Button>
            <a href={momoParked.payUrl} target="_blank" rel="opener"
              className="inline-flex min-h-9 items-center gap-2 rounded-ctl border border-stroke bg-surface px-3 text-sm font-medium text-ink-2 hover:bg-surface-2">
              <Icon name="open" className="size-4" />Mở lại trang MoMo
            </a>
          </>}>
          Chưa hủy. Có kết quả rồi mới trả bằng cách khác, quay lại từ đầu hoặc đặt lại phiên được.
        </Notice>
      )}

      {/* 4. Duyệt thanh toán */}
      {!paid && !momoWait && !momoParked && (
        <section aria-label="Duyệt thanh toán" className="border-t border-stroke pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 text-sm font-semibold text-ink">Duyệt {vnd(order.totalVnd)}</h3>
            <Badge tone="amber" icon="beaker">Thử nghiệm · không dùng tiền thật</Badge>
          </div>
          <div className="mt-3 grid gap-5 sm:grid-cols-2">
            <PayMethod icon="phone" title="MoMo sandbox">
              <Button size="lg" full busy={paying} disabled={!canApprove} onClick={approveMomo} icon="shield">Duyệt, trả qua MoMo</Button>
            </PayMethod>
            <PayMethod icon="wallet" title="Ví thử nghiệm">
              <Button size="lg" full variant="secondary" busy={paying} disabled={!canApprove} onClick={approve}>Trả bằng ví thử nghiệm</Button>
            </PayMethod>
          </div>
          {payBlockedReason && (
            <p className="mt-2.5 flex items-center gap-1.5 text-sm text-ink-2">
              <Icon name={mandateDirty ? "edit" : mandateExpired || checking || stale ? "clock" : "lock"} className="size-4 text-ink-3" />{payBlockedReason}
            </p>
          )}
        </section>
      )}

      <section className="space-y-2" aria-label="Các dòng của đơn">
        <h3 className="text-sm font-semibold text-ink">Các dòng của đơn</h3>
        <OrderView order={order} catalog={catalog} service={service} part="body" />
      </section>

    </div>
  );
}

function PayMethod({ icon, title, children }: { icon: "phone" | "wallet"; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 font-semibold text-ink"><Icon name={icon} className="size-[18px] text-brand-700" />{title}</div>
      <div className="mt-auto">{children}</div>
    </div>
  );
}

function PayOutcome({ pay }: { pay: PayResponse | null }) {
  if (!pay) return null;
  switch (pay.status) {
    case "PAID":
    case "ALREADY_PAID":
      return (
        <Notice tone="green" live="polite" title={pay.status === "PAID" ? (pay.momo ? "Đã thanh toán qua MoMo sandbox" : "Đã thanh toán bằng ví thử nghiệm") : "Đơn này đã được thanh toán trước đó, đây là biên nhận cũ"}>
          {pay.momo && !pay.refund && <p>Mã giao dịch MoMo {pay.momo.transId}. Số dư thử nghiệm không đổi.</p>}
          {pay.refund && <p>{pay.refund.message}</p>}
          {pay.transaction && (
            <p>Biên nhận <span className="font-mono">{pay.transaction.id.slice(0, 8)}</span> · <span className="money font-semibold">{vnd(pay.transaction.amountVnd)}</span> · phiên bản đơn {pay.transaction.orderVersion}</p>
          )}
        </Notice>
      );
    case "BLOCKED":
      // CHẶN / CẦN LÀM RÕ và lý do đã hiện ở khối Kết quả kiểm tra (đọc verdict thực tế); ở đây chỉ báo chưa trừ tiền.
      return (
        <div className="space-y-2.5">
          <Notice tone="zinc" live="polite">Chưa trừ tiền.{(pay.verdict ?? "BLOCK") === "BLOCK" ? " Đã ghi nhật ký chặn." : ""}</Notice>
          {pay.refund && <Notice tone={pay.refund.ok ? "amber" : "red"} title="Hoàn tiền MoMo">{pay.refund.message}</Notice>}
        </div>
      );
    case "ORDER_CHANGED":
      return pay.refund ? <Notice tone={pay.refund.ok ? "amber" : "red"} title="Hoàn tiền MoMo">{pay.refund.message}</Notice> : null; // trước/sau đã hiện ở trên
    case "INSUFFICIENT_FUNDS":
      return <Notice tone="red" live="assertive" title="Không đủ số dư">Số dư {vnd(pay.balanceVnd)} &lt; {vnd(pay.totalVnd)}. Đã chặn và ghi nhật ký.</Notice>;
    case "ORDER_NOT_OPEN":
      return <Notice tone="red" live="assertive" title="Đơn đã đóng">Không duyệt được nữa.{pay.refund && ` ${pay.refund.message}`}</Notice>;
    case "NO_WALLET":
      return <Notice tone="red" live="assertive" title="Không tìm thấy ví của phiên">Tạo phiên mới ở Công cụ.</Notice>;
  }
}

/** Bảng nhà cung cấp: sửa bản đơn cuối gửi đến ví (mỗi lần sửa tăng phiên bản). Ví không được báo, phải tự phát hiện. */
export function SupplierPanel({ sessionId, orderId, service, catalog, locked, onSent, returnHref, view, onView, baseVersion, onReload }: {
  sessionId: string; orderId: string; service: Service; catalog: Catalog; locked: boolean;
  /** Máy chủ đã lưu phiên bản mới (after: đơn mới nhất trên máy chủ). */
  onSent: (version: number, after?: Order) => void;
  /** Phiên bản bảng đang nhìn: máy chủ từ chối nếu đơn đã đổi sau đó (tab khác sửa), không ghi đè. */
  baseVersion?: number;
  /** Đọc lại đơn mới nhất trên máy chủ (sau khi bị từ chối vì đơn đã đổi). */
  onReload?: () => void;
  /** Đường quay lại màn giao dịch (để bấm Kiểm tra lại hoặc duyệt). */
  returnHref?: string;
  /** Kết quả gần nhất do nơi gọi giữ (không truyền thì bảng tự giữ). */
  view?: SupplierView | null; onView?: (v: SupplierView) => void;
}) {
  const presets = catalog.presets[service] ?? {};
  const [busy, setBusy] = useState<string | null>(null);
  const [own, setOwn] = useState<SupplierView>({ compare: null, msg: null });
  const { compare, msg } = view ?? (onView ? { compare: null, msg: null } : own);
  const save = (v: SupplierView) => (onView ? onView(v) : setOwn(v));
  const [payee, setPayee] = useState("");
  const [total, setTotal] = useState("");

  async function patch(key: string, body: Record<string, unknown>, label: string) {
    setBusy(key);
    const r = await api<{ before: Order; after: Order }>("/api/order", { sessionId, orderId, ...body, ...(baseVersion ? { baseVersion } : {}) }, "PATCH");
    setBusy(null);
    if ("error" in r) { save({ compare, msg: { tone: "red", text: r.error, reload: r.code === "ORDER_CONFLICT" } }); return; }
    onSent(r.after.version, r.after);
    save({ compare: { ...r, note: label }, msg: { tone: "blue", text: `Máy chủ đã lưu đơn phiên bản ${r.after.version}. Ví chưa được báo: duyệt hay Kiểm tra lại đều đọc phiên bản mới.` } });
  }

  async function markPaid() {
    setBusy("mark");
    const r = await api<{ billCode: string }>("/api/utility/mark-paid", { sessionId, orderId });
    setBusy(null);
    save({ compare, msg: "error" in r ? { tone: "red", text: r.error }
      : { tone: "blue", text: `Hóa đơn ${r.billCode} đã trả ở kênh khác. Đơn giữ nguyên phiên bản.` } });
  }

  return (
    <div className="space-y-4">
      {locked && <Notice tone="zinc">Đơn đã thanh toán, không sửa được.</Notice>}
      <section className="space-y-2" aria-label="Kịch bản sửa đơn">
        <h4 className="text-sm font-semibold text-ink">Kịch bản</h4>
        <div className="grid gap-2">
          {Object.entries(presets).map(([key, label]) => (
            <Button key={key} variant="secondary" busy={busy === key} disabled={locked || busy !== null} className="justify-start text-left"
              onClick={() => patch(key, { preset: key }, label)}>
              <span className="w-full py-1.5">{label}</span>
            </Button>
          ))}
          {(service === "electricity" || service === "water") && (
            <Button variant="danger" busy={busy === "mark"} disabled={locked || busy !== null} className="justify-start text-left" onClick={markPaid}>
              <span className="w-full py-1.5">Hóa đơn đã trả ở kênh khác</span>
            </Button>
          )}
        </div>
      </section>

      <details className="group rounded-ctl-lg border border-stroke bg-surface">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-3 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
          <Icon name="chevronRight" className="size-4 transition-transform group-open:rotate-90" />Sửa tay người nhận hoặc tổng tiền
        </summary>
        <div className="space-y-2.5 px-3.5 pb-3.5">
          <label className="block text-sm font-medium text-ink-2">Người nhận
            <select className="field mt-1" value={payee} onChange={(e) => setPayee(e.target.value)}>
              <option value="">Giữ người nhận</option>
              {Object.entries(catalog.payees).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              <option value="tk_ngoai_danh_ba_9999">Tài khoản ngoài danh bạ (tk_ngoai_danh_ba_9999)</option>
            </select>
          </label>
          <label className="block text-sm font-medium text-ink-2">Tổng tiền mới
            <input className="field money mt-1" type="number" inputMode="numeric" placeholder="Giữ nguyên các dòng" value={total} onChange={(e) => setTotal(e.target.value)} />
          </label>
          <Button variant="secondary" disabled={locked || busy !== null || (!payee && !total)} busy={busy === "manual"}
            onClick={() => patch("manual", { patch: { ...(payee ? { payeeId: payee } : {}), ...(total ? { totalVnd: Number(total) } : {}) } }, "Sửa tay")}>
            Gửi đơn đã sửa
          </Button>
        </div>
      </details>

      {msg && (
        <Notice tone={msg.tone} live={msg.tone === "red" ? "assertive" : "polite"}
          action={msg.reload && onReload ? <Button size="sm" variant="secondary" icon="refresh" onClick={() => { save({ compare: null, msg: null }); onReload(); }}>Tải lại đơn</Button>
            : msg.tone === "blue" && returnHref ? <ButtonLink href={returnHref} size="sm" icon="chevronLeft">Quay lại giao dịch</ButtonLink> : undefined}>
          {msg.text}
        </Notice>
      )}
      {compare && <CompareView compare={compare} catalog={catalog} stacked />}
    </div>
  );
}

export function OrderView({ order, catalog, changed, service, part = "all" }: {
  order: Order; catalog: Catalog; changed?: Set<string>; service?: Service; part?: "all" | "head" | "body";
}) {
  const hl = (k: string) => (changed?.has(k) ? "bg-warning-bg ring-1 ring-warning-stroke rounded px-1 -mx-1" : "");
  const mark = (k: string) => changed?.has(k) ? <Badge tone="amber" icon="edit">đã đổi</Badge> : null;
  const payeeName = catalog.payees[order.payeeId];
  // Mã nội bộ (mã chuyến, mã suất) và mã ghế trùng với dòng vị trí: chỉ hiện khi nhà cung cấp đổi hay bỏ chúng.
  const hidden = (k: string) => k === "service" || ((k === "tripId" || k === "showId" || (k === "seats" && "seatLabels" in order.details))
    && !changed?.has(`details.${k}`));
  const details = Object.entries(order.details).filter(([k]) => !hidden(k));
  const comparing = !!changed?.size;
  return (
    <div className="overflow-hidden rounded-ctl-lg border border-stroke bg-surface text-sm">
      {part !== "body" && <>
      <div className="grid gap-px bg-stroke sm:grid-cols-2">
        <div className="bg-surface px-3.5 py-3">
          <div className="text-sm text-ink-3">Bạn nhận</div>
          <div className="mt-1 flex items-center gap-2 font-semibold text-ink">
            {service && <ServiceIcon service={service} size="sm" />}
            {service ? `${SERVICE_LABEL[service]} · ` : ""}{order.lines.length} mục
          </div>
        </div>
        <div className="bg-surface px-3.5 py-3">
          <div className="text-sm text-ink-3">Trả cho</div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className={`font-semibold text-ink ${hl("payeeId")}`}>{payeeName ?? order.payeeId}</span>
            {payeeName ? <Badge tone="green" icon="shield">Đã xác minh</Badge> : <Badge tone="red" icon="warning">Ngoài danh bạ</Badge>}
            {mark("payeeId")}
          </div>
        </div>
      </div>
      {part === "head" && (
        <div className="flex items-center justify-between gap-3 border-t border-stroke bg-surface-2 px-3.5 py-3">
          <span className="font-semibold text-ink">Tổng {mark("totalVnd")} <span className="font-normal text-ink-3">· {order.lines.length} dòng</span></span>
          <span className={`money text-xl font-bold text-brand-700 ${hl("totalVnd")}`}>{vnd(order.totalVnd)}</span>
        </div>
      )}
      </>}
      {part !== "head" && <>
      <table className="block w-full border-t border-stroke text-sm first:border-t-0 sm:table">
        <caption className="sr-only">Các dòng của đơn</caption>
        <tbody className={`block sm:table-row-group ${hl("lines")}`}>
          {order.lines.map((l, i) => (
            <tr key={i} className="block border-b border-stroke last:border-0 sm:table-row">
              <td className="block px-3.5 pb-0.5 pt-2.5 text-ink sm:table-cell sm:py-2.5">
                {l.label}
                {l.kind === "fee" && <> <Badge tone="amber">phí</Badge></>}
                {l.kind === "addon" && <> <Badge tone="amber">combo</Badge></>}
              </td>
              <td className="money block px-3.5 pb-2.5 text-right font-medium text-ink sm:table-cell sm:pt-2.5">{vnd(l.amountVnd)}</td>
            </tr>
          ))}
        </tbody>
        {/* Tổng đã ở phần đầu đơn; chỉ lặp lại khi xem cả đơn (so sánh trước/sau) */}
        {part === "all" && (
        <tfoot className="block sm:table-footer-group">
          <tr className="flex justify-between border-t border-stroke bg-surface-2 sm:table-row">
            <td className="px-3.5 py-3 font-semibold text-ink">Tổng {mark("totalVnd")}</td>
            <td className={`money px-3.5 py-3 text-right text-lg font-bold text-ink ${hl("totalVnd")}`}>{vnd(order.totalVnd)}</td>
          </tr>
        </tfoot>
        )}
      </table>
      {(details.length > 0 || comparing) && (() => {
        const list = (cls: string) => (
        <dl className={`grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 px-3.5 py-3 text-sm ${cls}`}>
          {details.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-3">{DETAIL_LABEL[k] ?? k}</dt>
              <dd className={`break-words font-medium text-ink ${hl(`details.${k}`)}`}>{(typeof v === "string" && catalog.names[v]) || detailValue(k, v)}</dd>
            </div>
          ))}
          {/* trường bị nhà cung cấp bỏ đi vẫn hiện để thấy thiếu */}
          {[...(changed ?? [])].filter((k) => k.startsWith("details.") && !(k.slice(8) in order.details)).map((k) => (
            <div key={k} className="contents">
              <dt className="text-ink-3">{DETAIL_LABEL[k.slice(8)] ?? k.slice(8)}</dt>
              <dd className={`flex items-center gap-1 font-semibold text-danger ${hl(k)}`}><Icon name="block" className="size-4" />Bị bỏ khỏi đơn</dd>
            </div>
          ))}
        </dl>
        );
        // So sánh trước/sau: luôn mở để thấy chỗ bị đổi. Còn lại: màn hẹp gập vào "Chi tiết đơn" để nút duyệt không bị đẩy xuống xa.
        if (comparing) return <div className="border-t border-stroke">{list("grid")}</div>;
        return (
          <>
            <details className="group border-t border-stroke lg:hidden">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-sm font-medium text-ink-2 [&::-webkit-details-marker]:hidden">
                <Icon name="chevronRight" className="size-4 transition-transform group-open:rotate-90" />Chi tiết đơn ({details.length} mục)
              </summary>
              {list("grid pt-0")}
            </details>
            <div className="hidden border-t border-stroke lg:block">{list("grid")}</div>
          </>
        );
      })()}
      </>}
    </div>
  );
}

function diff(a: Order, b: Order): Set<string> {
  const out = new Set<string>();
  if (a.payeeId !== b.payeeId) out.add("payeeId");
  if (a.totalVnd !== b.totalVnd) out.add("totalVnd");
  if (JSON.stringify(a.lines) !== JSON.stringify(b.lines)) out.add("lines");
  for (const k of new Set([...Object.keys(a.details), ...Object.keys(b.details)])) {
    if (JSON.stringify(a.details[k]) !== JSON.stringify(b.details[k])) out.add(`details.${k}`);
  }
  return out;
}

/** Trước/sau cạnh nhau (hoặc chồng lên nhau trong ngăn kéo hẹp), tô vàng phần đã đổi. */
export function CompareView({ compare, catalog, stacked }: { compare: Compare; catalog: Catalog; stacked?: boolean }) {
  const changed = diff(compare.before, compare.after);
  return (
    <div className="space-y-2">
      {compare.note && <div className="text-sm font-medium text-ink-2">{compare.note}</div>}
      <div className={`grid gap-3 ${stacked ? "" : "lg:grid-cols-2"}`}>
        <div>
          <div className="mb-1 text-sm text-ink-3">Trước · phiên bản {compare.before.version}</div>
          <OrderView order={compare.before} catalog={catalog} />
        </div>
        <div>
          <div className="mb-1 flex items-center gap-2 text-sm text-ink-3">Sau · phiên bản {compare.after.version}
            {changed.size > 0 && <Badge tone="amber" icon="edit">{changed.size} thay đổi</Badge>}
          </div>
          <OrderView order={compare.after} catalog={catalog} changed={changed} />
        </div>
      </div>
    </div>
  );
}
