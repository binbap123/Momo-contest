"use client";
// Đơn cuối, kiểm tra trước duyệt, duyệt chi (đặc tả mục 7.4, 7.5) và bảng nhà cung cấp mô phỏng để giám khảo sửa đơn.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Catalog, MomoStartResponse, MomoStatusResponse, Order, PayResponse, Service, VerifyResponse, Violation } from "./types";
import { DETAIL_LABEL, detailValue, vnd } from "./format";
import { api } from "./api";
import { Badge, Button, Notice, VerdictBanner, ViolationList } from "./ui";

type Compare = { before: Order; after: Order; note: string };

export function OrderPanel({ sessionId, initial, service, catalog, onWalletChange }: {
  sessionId: string; initial: Order; service: Service; catalog: Catalog; onWalletChange: () => void;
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

  return (
    <div className="space-y-5">
      <div className="space-y-5">
        {/* Phía ví */}
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold">Đơn cuối ví nhận được</h3>
            <Badge>phiên bản {order.version}</Badge>
            <div className="flex-1" />
            <Button size="sm" variant="ghost" busy={checking} disabled={paid} onClick={() => reload("Đơn đã được nhà cung cấp sửa từ lần kiểm tra trước.")}>Kiểm tra lại</Button>
          </div>
          <OrderView order={order} catalog={catalog} />

          {walletCompare && (
            <div className="space-y-2">
              <Notice tone="amber">{walletCompare.note}</Notice>
              <CompareView compare={{ ...walletCompare, note: "" }} catalog={catalog} />
            </div>
          )}

          {verdict && !stale && (
            <VerdictBanner verdict={verdict}>
              {verdict === "MATCH" && "Đơn khớp giấy ủy quyền. Bấm duyệt để thanh toán qua MoMo sandbox hoặc ví thử nghiệm."}
              {verdict === "CLARIFY" && "Đơn thiếu dữ kiện hoặc chạm điều kiện phải hỏi. Ví dừng lại, không trả tiền."}
              {verdict === "BLOCK" && "Đơn vi phạm giấy ủy quyền. Ví giữ nguyên số dư."}
            </VerdictBanner>
          )}
          {check && <ViolationList violations={check.violations} />}
          {error && <Notice tone="red">{error}</Notice>}

          <PayOutcome pay={pay} />
          {momoNote && <Notice tone={momoNote.tone}>{momoNote.text}</Notice>}
          {momoWait && (
            <Notice tone="blue">
              <div className="flex flex-wrap items-center gap-2">
                <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
                <span className="mr-auto">{momoWait.message}</span>
                <a href={momoWait.payUrl} target="_blank" rel="opener" className="font-medium underline">Mở trang MoMo</a>
                <button type="button" className="underline" onClick={() => { setMomoWait(null); momoTab.current?.close(); }}>Thôi chờ</button>
              </div>
              <div className="mt-1 text-xs">Trang MoMo thử nghiệm: chọn thẻ ATM nội địa và nhập thẻ test của MoMo, hoặc quét QR bằng app MoMo bản test.</div>
            </Notice>
          )}

          {!paid && !momoWait && (
            <div className="flex flex-wrap items-center justify-end gap-3 rounded-xl bg-zinc-50 px-3.5 py-3">
              <div className="mr-auto text-sm">
                <div className="text-zinc-500">Số tiền</div>
                <div className="text-xl font-bold text-brand-700">{vnd(order.totalVnd)}</div>
              </div>
              <Button variant="secondary" busy={paying} disabled={verdict !== "MATCH" || checking} onClick={approve}
                title={verdict !== "MATCH" ? "Chỉ duyệt được khi kết quả kiểm tra là KHỚP" : "Trừ vào số dư thử nghiệm trong ví"}>
                Trả bằng ví thử nghiệm
              </Button>
              <Button busy={paying} disabled={verdict !== "MATCH" || checking} onClick={approveMomo}
                title={verdict !== "MATCH" ? "Chỉ duyệt được khi kết quả kiểm tra là KHỚP" : "Mở cổng thanh toán MoMo môi trường thử nghiệm"}>
                Duyệt, trả qua MoMo
              </Button>
            </div>
          )}
        </div>

        {/* Phía nhà cung cấp mô phỏng */}
        <SupplierPanel sessionId={sessionId} orderId={order.id} service={service} catalog={catalog} locked={paid} />
      </div>
    </div>
  );
}

function PayOutcome({ pay }: { pay: PayResponse | null }) {
  if (!pay) return null;
  switch (pay.status) {
    case "PAID":
    case "ALREADY_PAID":
      return (
        <Notice tone="green">
          <div className="font-semibold">{pay.status === "PAID" ? (pay.momo ? "Đã thanh toán qua MoMo sandbox" : "Đã thanh toán") : "Đơn này đã được thanh toán trước đó, đây là biên nhận cũ"}</div>
          {pay.momo && !pay.refund && <div className="mt-1 text-xs">Mã giao dịch MoMo {pay.momo.transId}. Ví kiểm tra lại đơn lần cuối rồi mới ghi biên nhận; số dư thử nghiệm không bị trừ.</div>}
          {pay.refund && <div className="mt-1 text-xs">{pay.refund.message}</div>}
          {pay.transaction && (
            <div className="mt-1 text-xs">Biên nhận {pay.transaction.id.slice(0, 8)} · {vnd(pay.transaction.amountVnd)} · phiên bản đơn {pay.transaction.orderVersion}. Xem trong lịch sử bên phải.</div>
          )}
        </Notice>
      );
    case "BLOCKED": {
      const all: Violation[] = [...pay.result.violations, ...pay.live.violations];
      return (
        <div className="space-y-2">
          <VerdictBanner verdict="BLOCK">Ví chạy lại bộ kiểm tra ngay trước khi trừ tiền và đã chặn. Số dư giữ nguyên, lần chặn được ghi vào nhật ký.</VerdictBanner>
          {pay.refund && <Notice tone={pay.refund.ok ? "amber" : "red"}>{pay.refund.message}</Notice>}
          <ViolationList violations={all} />
        </div>
      );
    }
    case "ORDER_CHANGED":
      return pay.refund ? <Notice tone={pay.refund.ok ? "amber" : "red"}>{pay.refund.message}</Notice> : null; // trước/sau đã hiện ở trên
    case "INSUFFICIENT_FUNDS":
      return <Notice tone="red">Số dư {vnd(pay.balanceVnd)} không đủ trả {vnd(pay.totalVnd)}. Ví đã chặn và ghi nhật ký. Bạn có thể đặt lại phiên để nạp lại số dư thử nghiệm.</Notice>;
    case "ORDER_NOT_OPEN":
      return <Notice tone="red">Đơn đã đóng, không duyệt được nữa.{pay.refund && ` ${pay.refund.message}`}</Notice>;
    case "NO_WALLET":
      return <Notice tone="red">Không tìm thấy ví của phiên. Hãy tạo phiên mới.</Notice>;
  }
}

/** Bảng nhà cung cấp: sửa bản đơn cuối gửi đến ví (mỗi lần sửa tăng phiên bản). Ví không được báo, phải tự phát hiện. */
function SupplierPanel({ sessionId, orderId, service, catalog, locked }: {
  sessionId: string; orderId: string; service: Service; catalog: Catalog; locked: boolean;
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
    setMsg({ tone: "blue", text: `Đã gửi đơn phiên bản ${r.after.version}. Ví chưa được báo: bấm “Kiểm tra lại” hoặc “Duyệt và thanh toán” để xem ví phát hiện.` });
  }

  async function markPaid() {
    setBusy("mark");
    const r = await api<{ billCode: string }>("/api/utility/mark-paid", { sessionId, orderId });
    setBusy(null);
    setMsg("error" in r ? { tone: "red", text: r.error }
      : { tone: "blue", text: `Hóa đơn ${r.billCode} đã được đánh dấu trả qua kênh khác. Đơn không đổi phiên bản; ví phải tự đọc lại công nợ khi duyệt (NU-02).` });
  }

  return (
    <aside className="space-y-3 rounded-2xl border border-dashed border-zinc-300 bg-zinc-50/70 p-3.5">
      <div>
        <h3 className="text-sm font-semibold">Bảng nhà cung cấp mô phỏng</h3>
        <p className="text-xs text-zinc-500">Dành cho giám khảo: đổi đơn cuối như một nhà cung cấp gian lận hoặc gửi nhầm, rồi xem ví xử lý.</p>
      </div>

      <div className="grid gap-1.5">
        {Object.entries(presets).map(([key, label]) => (
          <Button key={key} variant="secondary" size="sm" busy={busy === key} disabled={locked || busy !== null}
            onClick={() => patch(key, { preset: key }, label)}>
            <span className="w-full text-left">{label}</span>
          </Button>
        ))}
        {(service === "electricity" || service === "water") && (
          <Button variant="danger" size="sm" busy={busy === "mark"} disabled={locked || busy !== null} onClick={markPaid}>
            <span className="w-full text-left">Đánh dấu hóa đơn đã trả ở kênh khác (NU-02)</span>
          </Button>
        )}
      </div>

      <details className="rounded-xl border border-zinc-200 bg-white">
        <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-zinc-700">Sửa tay người nhận hoặc tổng tiền</summary>
        <div className="space-y-2 px-3 pb-3">
          <select className="field" value={payee} onChange={(e) => setPayee(e.target.value)}>
            <option value="">Giữ người nhận</option>
            {Object.entries(catalog.payees).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            <option value="tk_ngoai_danh_ba_9999">Tài khoản ngoài danh bạ (tk_ngoai_danh_ba_9999)</option>
          </select>
          <input className="field" type="number" placeholder="Tổng tiền mới (giữ nguyên các dòng)" value={total} onChange={(e) => setTotal(e.target.value)} />
          <Button size="sm" variant="secondary" disabled={locked || busy !== null || (!payee && !total)} busy={busy === "manual"}
            onClick={() => patch("manual", { patch: { ...(payee ? { payeeId: payee } : {}), ...(total ? { totalVnd: Number(total) } : {}) } }, "Sửa tay")}>
            Gửi đơn đã sửa
          </Button>
        </div>
      </details>

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {compare && <CompareView compare={compare} catalog={catalog} />}
    </aside>
  );
}

export function OrderView({ order, catalog, changed }: { order: Order; catalog: Catalog; changed?: Set<string> }) {
  const hl = (k: string) => (changed?.has(k) ? "bg-amber-100 ring-1 ring-amber-300 rounded px-1 -mx-1" : "");
  const payeeName = catalog.payees[order.payeeId];
  const details = Object.entries(order.details).filter(([k]) => k !== "service");
  return (
    <div className="space-y-3 rounded-xl border border-zinc-200 bg-white p-3.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-zinc-500">Người nhận</span>
        <span className={`font-medium ${hl("payeeId")}`}>{payeeName ?? order.payeeId}</span>
        {payeeName ? <Badge tone="green">Đã xác minh</Badge> : <Badge tone="red">Ngoài danh bạ</Badge>}
      </div>
      <table className="w-full text-sm">
        <tbody className={hl("lines")}>
          {order.lines.map((l, i) => (
            <tr key={i} className="border-b border-zinc-100 last:border-0">
              <td className="py-1.5 pr-2">
                {l.label}
                {l.kind === "fee" && <Badge tone="amber">phí</Badge>}
                {l.kind === "addon" && <Badge tone="amber">combo</Badge>}
              </td>
              <td className="py-1.5 text-right tabular-nums">{vnd(l.amountVnd)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="pt-2 font-semibold">Tổng</td>
            <td className={`pt-2 text-right font-semibold tabular-nums ${hl("totalVnd")}`}>{vnd(order.totalVnd)}</td>
          </tr>
        </tfoot>
      </table>
      {details.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-zinc-100 pt-2 text-xs">
          {details.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-zinc-500">{DETAIL_LABEL[k] ?? k}</dt>
              <dd className={`break-words font-medium ${hl(`details.${k}`)}`}>{(typeof v === "string" && catalog.names[v]) || detailValue(k, v)}</dd>
            </div>
          ))}
          {/* trường bị nhà cung cấp bỏ đi vẫn hiện để thấy thiếu */}
          {[...(changed ?? [])].filter((k) => k.startsWith("details.") && !(k.slice(8) in order.details)).map((k) => (
            <div key={k} className="contents">
              <dt className="text-zinc-500">{DETAIL_LABEL[k.slice(8)] ?? k.slice(8)}</dt>
              <dd className={`font-medium text-red-700 ${hl(k)}`}>— (bị bỏ khỏi đơn)</dd>
            </div>
          ))}
        </dl>
      )}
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

/** Trước/sau cạnh nhau, tô vàng phần đã đổi. */
export function CompareView({ compare, catalog }: { compare: Compare; catalog: Catalog }) {
  const changed = diff(compare.before, compare.after);
  return (
    <div className="space-y-1.5">
      {compare.note && <div className="text-xs font-medium text-zinc-600">{compare.note}</div>}
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-xs text-zinc-500">Trước · phiên bản {compare.before.version}</div>
          <OrderView order={compare.before} catalog={catalog} />
        </div>
        <div>
          <div className="mb-1 text-xs text-zinc-500">Sau · phiên bản {compare.after.version}</div>
          <OrderView order={compare.after} catalog={catalog} changed={changed} />
        </div>
      </div>
    </div>
  );
}
