"use client";
// Đơn cuối, kiểm tra trước duyệt, duyệt chi (đặc tả mục 7.4, 7.5) và bảng nhà cung cấp mô phỏng để giám khảo sửa đơn.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Catalog, MomoStartResponse, MomoStatusResponse, Order, PayResponse, Service, VerifyResponse, Violation } from "./types";
import { DETAIL_LABEL, SERVICE_LABEL, detailValue, vnd } from "./format";
import { api } from "./api";
import { Badge, Button, Drawer, Notice, SectionTitle, Spinner, VerdictBanner, ViolationList } from "./ui";
import { Icon, ServiceIcon } from "./icons";

type Compare = { before: Order; after: Order; note: string };

export function OrderPanel({ sessionId, initial, service, catalog, onWalletChange, mandateDirty = false, mandateExpired = false }: {
  sessionId: string; initial: Order; service: Service; catalog: Catalog; onWalletChange: () => void;
  /** Người dùng đang sửa giấy ủy quyền (chưa xác nhận lại): kết quả kiểm tra hiện tại theo điều kiện cũ, chưa cho duyệt. */
  mandateDirty?: boolean;
  /** Giấy ủy quyền đã hết hạn: ví sẽ chặn (C1) nên chưa cho duyệt, mời xác nhận lại ở bước 2. */
  mandateExpired?: boolean;
}) {
  const [order, setOrder] = useState<Order>(initial);          // bản ví đang nhìn thấy
  const [check, setCheck] = useState<VerifyResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [pay, setPay] = useState<PayResponse | null>(null);
  const [walletCompare, setWalletCompare] = useState<Compare | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Thanh toán MoMo sandbox: đang chờ trên trang MoMo (tab riêng), hoặc thông báo MoMo không dùng được / thất bại.
  const [momoWait, setMomoWait] = useState<{ momoOrderId: string; payUrl: string; message: string } | null>(null);
  const [momoNote, setMomoNote] = useState<{ tone: "amber" | "red"; text: string } | null>(null);
  const momoTab = useRef<Window | null>(null);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierSent, setSupplierSent] = useState<number | null>(null); // phiên bản nhà cung cấp vừa gửi (ví chưa biết)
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
    if (started.current) return;
    started.current = true;
    void verify(initial);
  }, [initial, verify]);

  /** Đọc lại đơn trên máy chủ; đơn đã đổi thì hiện trước/sau rồi kiểm tra phiên bản mới. */
  async function reload(note: string) {
    const fresh = await api<Order>("/api/order/view", { sessionId, orderId: order.id });
    if ("error" in fresh) { setError(fresh.error); return; }
    setSupplierSent(null);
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
  async function settle(r: PayResponse, checkedVersion: number) {
    setPay(r);
    onWalletChange();
    if (r.status === "ORDER_CHANGED") {
      await reload(`Ví phát hiện đơn đã đổi từ phiên bản ${checkedVersion} sang ${r.currentVersion} sau khi bạn xem. Hãy xem lại rồi duyệt lại.`);
      setPay(r);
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
    setMomoWait({ momoOrderId: r.momoOrderId, payUrl: r.payUrl,
      message: tab ? "Đã mở trang MoMo ở tab mới. Thanh toán xong, ví tự cập nhật ở đây." : "Trình duyệt chặn tab mới. Bấm \"Mở trang MoMo\" để thanh toán." });
  }

  // Hỏi trạng thái MoMo mỗi 3 giây trong lúc chờ (tối đa 15 phút).
  const momoOrderId = momoWait?.momoOrderId;
  const checkedVersion = check?.orderVersion ?? order.version;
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
        if (r.status === "FAILED") setMomoNote({ tone: "red", text: `MoMo báo giao dịch không thành công: ${r.message} Ví không ghi nợ khoản nào.` });
        else await settleRef.current(r, checkedVersion);
        return;
      }
      if (Date.now() - started > 15 * 60_000) {
        setMomoWait(null);
        setMomoNote({ tone: "amber", text: "Quá 15 phút chưa thấy kết quả MoMo nên ví thôi chờ. Đơn chưa bị trừ tiền." });
        return;
      }
      setTimeout(poll, 3000);
    }
    const t = setTimeout(poll, 3000);
    return () => { stop = true; clearTimeout(t); };
  }, [momoOrderId, sessionId, checkedVersion]);

  const verdict = check?.verdict;
  const stale = check !== null && check.orderVersion !== order.version;
  const canApprove = verdict === "MATCH" && !stale && !checking && !mandateDirty && !mandateExpired;
  const payBlockedReason = mandateDirty ? "Bạn đang sửa giấy ủy quyền. Xác nhận lại (hoặc trả về như cũ) trước khi duyệt."
    : mandateExpired ? "Giấy ủy quyền đã hết hạn. Mở bước 2 và bấm “Xác nhận lại để gia hạn”."
    : checking || stale ? "Đang kiểm tra đơn…"
    : verdict !== "MATCH" ? "Chỉ duyệt được khi kết quả kiểm tra là KHỚP." : null;
  const closeSupplier = useCallback(() => setSupplierOpen(false), []);

  return (
    <div className="space-y-5">
      {/* 1. Đơn cuối ví nhận được */}
      <section className="space-y-3" aria-label="Đơn cuối">
        <SectionTitle icon="receipt" aside={
          <Button size="sm" variant="subtle" icon="refresh" busy={checking} disabled={paid}
            onClick={() => reload("Đơn đã được nhà cung cấp sửa từ lần kiểm tra trước.")}>Kiểm tra lại</Button>
        }>
          <span className="sm:hidden">Đơn cuối</span><span className="hidden sm:inline">Đơn cuối ví nhận được</span>{" "}
          <span className="whitespace-nowrap"><Badge>phiên bản {order.version}</Badge></span>
        </SectionTitle>
        {/* Thứ tự: nhận gì, trả cho ai, tổng bao nhiêu -> kết quả kiểm tra -> duyệt; các dòng và chi tiết đơn ở dưới nút duyệt. */}
        <OrderView order={order} catalog={catalog} service={service} part="head" />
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
            <Spinner label="Ví đang đối chiếu đơn với giấy ủy quyền…" />
          </div>
        )}
        {verdict && !stale && !checking && (
          <VerdictBanner verdict={verdict}>
            {verdict === "MATCH" && (mandateDirty
              ? "Đơn khớp giấy ủy quyền đã xác nhận trước đó, chưa đối chiếu với điều kiện bạn vừa sửa."
              : mandateExpired ? "Đơn khớp điều kiện, nhưng giấy ủy quyền đã hết hạn nên chưa duyệt được."
              : "Đơn khớp giấy ủy quyền. Bạn có thể duyệt thanh toán bên dưới.")}
            {verdict === "CLARIFY" && "Đơn thiếu dữ kiện hoặc chạm điều kiện phải hỏi. Ví dừng lại, không trả tiền."}
            {verdict === "BLOCK" && "Đơn vi phạm giấy ủy quyền. Ví giữ nguyên số dư."}
          </VerdictBanner>
        )}
        {mandateExpired && !mandateDirty && !paid && (
          <Notice tone="red" icon="clock" title="Giấy ủy quyền đã hết hạn">
            Ví sẽ không trả đơn này (quy tắc C1). Mở bước 2 và bấm “Xác nhận lại để gia hạn”, ví sẽ tìm và kiểm tra lại.
          </Notice>
        )}
        {mandateDirty && verdict && !stale && (
          <Notice tone="amber" icon="edit" title="Kết quả này theo điều kiện cũ">
            Bạn vừa sửa giấy ủy quyền. Xác nhận lại để ví tìm và kiểm tra theo điều kiện mới.
          </Notice>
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
            <Button variant="secondary" onClick={() => { setMomoWait(null); momoTab.current?.close(); }}>Thôi chờ</Button>
          </>}>
          <p>{momoWait.message}</p>
          <p className="mt-1 text-sm">Trang MoMo thử nghiệm: chọn thẻ ATM nội địa và nhập thẻ test của MoMo, hoặc quét QR bằng app MoMo bản test.
            “Thôi chờ” chỉ dừng chờ ở đây, không hủy giao dịch bên MoMo.</p>
        </Notice>
      )}

      {/* 4. Duyệt thanh toán */}
      {!paid && !momoWait && (
        <section aria-label="Duyệt thanh toán" className="border-t border-stroke pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 text-sm font-semibold text-ink">Duyệt {vnd(order.totalVnd)}</h3>
            <Badge tone="amber" icon="beaker">Môi trường thử nghiệm · không dùng tiền thật</Badge>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            <PayMethod icon="phone" title="MoMo sandbox" desc="Mở cổng MoMo thử nghiệm ở tab mới. Ví kiểm tra lại đơn lần cuối trước khi ghi biên nhận.">
              <Button size="lg" full busy={paying} disabled={!canApprove} onClick={approveMomo} icon="shield">Duyệt, trả qua MoMo</Button>
            </PayMethod>
            <PayMethod icon="wallet" title="Ví thử nghiệm" desc="Trừ vào số dư thử nghiệm của phiên này. Ví chạy lại bộ kiểm tra ngay trước khi trừ.">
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

      {/* Công cụ giám khảo: bảng nhà cung cấp mô phỏng (luôn mount trong ngăn kéo để giữ trước/sau và ô sửa tay) */}
      <div className="flex flex-wrap items-center gap-3 rounded-ctl-lg border border-dashed border-stroke-strong bg-surface px-4 py-3">
        <div className="min-w-0 flex-1 basis-52 text-sm">
          <div className="font-semibold text-ink">Mô phỏng nhà cung cấp</div>
          <div className="text-ink-3">
            {supplierSent !== null
              ? <>Nhà cung cấp vừa gửi đơn phiên bản {supplierSent}. Ví chưa được báo: bấm <b>Kiểm tra lại</b> hoặc duyệt để xem ví phát hiện.</>
              : "Dành cho giám khảo: đổi đơn như nhà cung cấp gian lận hoặc gửi nhầm, rồi xem ví xử lý."}
          </div>
        </div>
        <Button variant="secondary" icon="store" onClick={() => setSupplierOpen(true)} ariaExpanded={supplierOpen}>Mở bảng</Button>
      </div>
      <Drawer open={supplierOpen} onClose={closeSupplier} title="Mô phỏng nhà cung cấp" icon="store"
        description="Mỗi lần sửa tăng phiên bản đơn. Ví không được báo, phải tự phát hiện khi kiểm tra hoặc duyệt.">
        <SupplierPanel sessionId={sessionId} orderId={order.id} service={service} catalog={catalog} locked={paid} onSent={setSupplierSent} />
      </Drawer>
    </div>
  );
}

function PayMethod({ icon, title, desc, children }: { icon: "phone" | "wallet"; title: string; desc: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-ctl-lg border border-stroke bg-surface p-3.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2 font-semibold text-ink"><Icon name={icon} className="size-[18px] text-brand-700" />{title}</div>
        <p className="mt-0.5 text-sm text-ink-3">{desc}</p>
      </div>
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
          {pay.momo && !pay.refund && <p>Mã giao dịch MoMo {pay.momo.transId}. Ví kiểm tra lại đơn lần cuối rồi mới ghi biên nhận; số dư thử nghiệm không bị trừ.</p>}
          {pay.refund && <p>{pay.refund.message}</p>}
          {pay.transaction && (
            <p>Biên nhận <span className="font-mono">{pay.transaction.id.slice(0, 8)}</span> · <span className="money font-semibold">{vnd(pay.transaction.amountVnd)}</span> · phiên bản đơn {pay.transaction.orderVersion}. Xem trong mục Lịch sử.</p>
          )}
        </Notice>
      );
    case "BLOCKED": {
      const all: Violation[] = [...pay.result.violations, ...pay.live.violations];
      return (
        <div className="space-y-2.5">
          <VerdictBanner verdict="BLOCK">Ví chạy lại bộ kiểm tra ngay trước khi trừ tiền và đã chặn. Số dư giữ nguyên, lần chặn được ghi vào nhật ký.</VerdictBanner>
          {pay.refund && <Notice tone={pay.refund.ok ? "amber" : "red"} title="Hoàn tiền MoMo">{pay.refund.message}</Notice>}
          <ViolationList violations={all} />
        </div>
      );
    }
    case "ORDER_CHANGED":
      return pay.refund ? <Notice tone={pay.refund.ok ? "amber" : "red"} title="Hoàn tiền MoMo">{pay.refund.message}</Notice> : null; // trước/sau đã hiện ở trên
    case "INSUFFICIENT_FUNDS":
      return <Notice tone="red" live="assertive" title="Không đủ số dư">Số dư {vnd(pay.balanceVnd)} không đủ trả {vnd(pay.totalVnd)}. Ví đã chặn và ghi nhật ký. Bạn có thể đặt lại dữ liệu mẫu (Công cụ thử nghiệm) để nạp lại số dư.</Notice>;
    case "ORDER_NOT_OPEN":
      return <Notice tone="red" live="assertive" title="Đơn đã đóng">Đơn đã đóng, không duyệt được nữa.{pay.refund && ` ${pay.refund.message}`}</Notice>;
    case "NO_WALLET":
      return <Notice tone="red" live="assertive">Không tìm thấy ví của phiên. Hãy tạo phiên mới trong Công cụ thử nghiệm.</Notice>;
  }
}

/** Bảng nhà cung cấp: sửa bản đơn cuối gửi đến ví (mỗi lần sửa tăng phiên bản). Ví không được báo, phải tự phát hiện. */
function SupplierPanel({ sessionId, orderId, service, catalog, locked, onSent }: {
  sessionId: string; orderId: string; service: Service; catalog: Catalog; locked: boolean; onSent: (version: number) => void;
}) {
  const presets = catalog.presets[service] ?? {};
  const [busy, setBusy] = useState<string | null>(null);
  const [compare, setCompare] = useState<Compare | null>(null);
  const [msg, setMsg] = useState<{ tone: "red" | "green" | "blue"; text: string } | null>(null);
  const [payee, setPayee] = useState("");
  const [total, setTotal] = useState("");

  async function patch(key: string, body: Record<string, unknown>, label: string) {
    setBusy(key);
    const r = await api<{ before: Order; after: Order }>("/api/order", { sessionId, orderId, ...body }, "PATCH");
    setBusy(null);
    if ("error" in r) { setMsg({ tone: "red", text: r.error }); return; }
    setCompare({ ...r, note: label });
    onSent(r.after.version);
    setMsg({ tone: "blue", text: `Đã gửi đơn phiên bản ${r.after.version}. Ví chưa được báo: đóng bảng này rồi bấm “Kiểm tra lại” hoặc duyệt để xem ví phát hiện.` });
  }

  async function markPaid() {
    setBusy("mark");
    const r = await api<{ billCode: string }>("/api/utility/mark-paid", { sessionId, orderId });
    setBusy(null);
    setMsg("error" in r ? { tone: "red", text: r.error }
      : { tone: "blue", text: `Hóa đơn ${r.billCode} đã được đánh dấu trả qua kênh khác. Đơn không đổi phiên bản; ví phải tự đọc lại công nợ khi duyệt (NU-02).` });
  }

  return (
    <div className="space-y-4">
      {locked && <Notice tone="zinc">Đơn đã được thanh toán nên không sửa được nữa.</Notice>}
      <section className="space-y-2" aria-label="Kịch bản sửa đơn">
        <h3 className="text-sm font-semibold text-ink">Kịch bản có sẵn</h3>
        <div className="grid gap-2">
          {Object.entries(presets).map(([key, label]) => (
            <Button key={key} variant="secondary" busy={busy === key} disabled={locked || busy !== null} className="justify-start text-left"
              onClick={() => patch(key, { preset: key }, label)}>
              <span className="w-full py-1.5">{label}</span>
            </Button>
          ))}
          {(service === "electricity" || service === "water") && (
            <Button variant="danger" busy={busy === "mark"} disabled={locked || busy !== null} className="justify-start text-left" onClick={markPaid}>
              <span className="w-full py-1.5">Đánh dấu hóa đơn đã trả ở kênh khác (NU-02)</span>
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

      {msg && <Notice tone={msg.tone} live={msg.tone === "red" ? "assertive" : "polite"}>{msg.text}</Notice>}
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
          <span className={`money text-xl font-bold text-ink ${hl("totalVnd")}`}>{vnd(order.totalVnd)}</span>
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
