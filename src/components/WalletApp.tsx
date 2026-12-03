"use client";
// Màn giao việc + ví: giao việc → xác nhận ủy quyền → chọn kết quả → duyệt thanh toán; bên cạnh là ví và lịch sử.
// Các bước đã xong thu gọn thành bản tóm tắt nhưng vẫn mount (giữ form, lựa chọn, đơn và polling MoMo).
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import type { CardEdits, Catalog, Conditions, Confirmed, FlowSnapshot, FlowUi, MandateDraft, MandateView, Order, PendingMomo, Receipt,
  SearchResult, SeatConsentUi, Service, SessionState, TurnState } from "./types";
import { FIELD_LABEL, SERVICE_LABEL, dateTime, vnd } from "./format";
import { api } from "./api";
import { MandateCard } from "./MandateCard";
import { SearchResults } from "./SearchResults";
import { OrderPanel, type SupplierView } from "./OrderPanel";
import { HistoryPanel } from "./HistoryPanel";
import { Badge, Button, ButtonLink, ConfirmDialog, Drawer, Notice, Spinner, StepDot, StepSection, scrollToEl } from "./ui";
import { Icon, ServiceIcon } from "./icons";
import { STEP_SHORT, STEP_TITLES, flowView, reachable, remainingLabel, validity, type StepId } from "./flow";
import { useNow } from "./useNow";
import { conditionSummary } from "./conditions";
import { TaskComposer, type ComposerHandle } from "./TaskComposer";
import { buildFlowQuery, matchesOption, parseFlowQuery, type FlowParams } from "./flowUrl";
import { TAB_ID, clearLocal, emitFlow, onFlow, readLocal, writeLocal } from "./flowStore";

const SESSION_KEY = "vi-uy-quyen:session";

function readStored(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}
function store(id: string) {
  try { localStorage.setItem(SESSION_KEY, id); } catch { /* chế độ riêng tư: phiên chỉ sống trong tab */ }
}

/**
 * Khóa nội dung bản nháp giao diện (bỏ phần trình bày như bước nào đang mở). Tab chỉ lưu khi khóa của mình khác bản máy chủ đang
 * giữ: tab đang đứng xem (Công cụ, tab cũ) không gửi lại bản cũ của nó đè lên thay đổi mới hơn của tab khác, kể cả localStorage.
 */
const uiKey = (ui: FlowUi | null | undefined) => JSON.stringify([ui?.text ?? "", ui?.draft?.mandateId ?? null, ui?.draft?.choices ?? null,
  ui?.edits ?? null, ui?.selected ?? null, ui?.consent ?? null, ui?.turn ?? null, !!ui?.reselect]);

const ALL_OPEN: Record<StepId, boolean> = { 1: true, 2: true, 3: true, 4: true };
/** Thời điểm hiện tại (ms) cho bản lưu cục bộ; chỉ gọi trong hàm xử lý sự kiện / effect. */
const nowMs = () => Date.now();

/** Ghi mã luồng lên URL. push: tạo một mục lịch sử (Back lùi về bước trước); replace: chỉ sửa mục hiện tại. */
function writeFlowUrl(p: FlowParams, mode: "push" | "replace") {
  const { pathname, search, hash } = window.location;
  if (pathname !== "/") return; // đang ở Công cụ / Hướng dẫn: URL của trang đó không mang mã luồng
  const q = buildFlowQuery(p, search);
  const url = `${pathname}${q ? `?${q}` : ""}${hash}`;
  if (url === `${pathname}${search}${hash}`) return;
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

const LINK_GONE = "Không mở được liên kết: giấy ủy quyền thuộc phiên khác hoặc đã bị xóa khi đặt lại dữ liệu.";
const LINK_REPLACED = "Giấy ủy quyền trong liên kết đã được thay bằng yêu cầu phân tích lại sau đó.";
const MOMO_WAIT = "Đang chờ MoMo xác nhận đơn hiện tại. Có kết quả rồi hãy phân tích lại.";
const REMOTE_RESTART = "Giao dịch đã được bắt đầu lại ở tab khác. Số dư và lịch sử giữ nguyên.";
const REMOTE_RESET = "Phiên vừa được đặt lại toàn bộ ở tab khác: số dư, đơn và lịch sử đã về ban đầu.";

/** Ghế trong mã lựa chọn "<chuyến|suất>:<ghế>+<ghế>", sắp xếp để so. */
const seatKey = (id: string) => { const [k, seats = ""] = id.split(":"); return `${k}:${seats.split("+").filter(Boolean).sort().join("+")}`; };
/** Lựa chọn ở bước 3 còn đúng với đơn cuối đang có không (đã quay lại bước 3 và chọn khác thì phải tạo lại đơn). */
function orderMatchesSelection(service: Service | undefined, order: Order, selected: string | null): boolean {
  if (!selected) return true;
  const d = order.details as { tripId?: string; showId?: string; seats?: string[]; packageId?: string };
  if (service === "bus" || service === "movie") {
    const key = service === "bus" ? d.tripId : d.showId;
    return !key || seatKey(`${key}:${(d.seats ?? []).join("+")}`) === seatKey(selected);
  }
  if (service === "mobile_data") return !d.packageId || d.packageId === selected;
  return true;
}

/** Trạng thái ví cho các trang con trong cùng layout (Công cụ thử nghiệm). Chỉ đọc và vài hành động có sẵn của ví. */
export type WalletContextValue = {
  catalog: Catalog;
  sessionId: string | null;
  /** Phiên bản bộ dữ liệu mẫu của phiên; null = bộ mặc định. */
  datasetVersionId: string | null;
  /** Đường quay lại màn giao dịch, mang mã luồng hiện tại (?m=&s=&o=). */
  returnHref: string;
  order: Order | null;
  service: Service | undefined;
  paid: boolean;
  resetting: boolean;
  toolsMsg: string | null;
  /** Đặt lại toàn bộ phiên; false = máy chủ từ chối (lý do ở resetError). */
  resetSession: () => Promise<boolean>;
  newSession: () => void;
  /** Điền câu vào ô giao việc rồi quay lại màn giao dịch (không gửi). */
  fillSample: (text: string) => void;
  /** Nhà cung cấp mô phỏng vừa gửi đơn phiên bản mới; ví chưa đọc lại (bước 4 chỉ nhắc). */
  onSupplierSent: (version: number) => void;
  /** Trước/sau và thông báo gần nhất của bảng nhà cung cấp cho đơn đang thử (giữ khi rời trang Công cụ). */
  /** Theo mã đơn trang Công cụ đang hiện (đơn đang làm trên máy chủ), không theo đơn ví của tab này. */
  supplierViewOf: (orderId: string) => SupplierView | null;
  onSupplierView: (orderId: string, v: SupplierView) => void;
  /** Đang chờ kết quả MoMo của đơn đang xem: không đổi/đặt lại phiên lúc này để không mất theo dõi giao dịch. */
  momoPending: boolean;
  /** Lỗi của lần đặt lại phiên gần nhất (vd còn giao dịch MoMo chờ, máy chủ kiểm). */
  resetError: string | null;
  /** Chuyển sang phiên khác (vừa xuất bản bộ dữ liệu): xoá luồng đang làm của phiên cũ, tải lại ví và danh mục. */
  switchSession: (sessionId: string) => Promise<void>;
  /** Bản nháp đang sửa ở trang Thiết kế dữ liệu (giữ khi chuyển trang); chủ sở hữu là phiên hiện tại. */
  designer: { sessionId: string; data: unknown; dirty: boolean } | null;
  setDesigner: (v: { sessionId: string; data: unknown; dirty: boolean } | null) => void;
};
const WalletContext = createContext<WalletContextValue | null>(null);
export function useWallet(): WalletContextValue {
  const v = useContext(WalletContext);
  if (!v) throw new Error("useWallet chỉ dùng trong layout của ví");
  return v;
}

export function WalletApp({ catalog: initialCatalog, children }: { catalog: Catalog; children?: ReactNode }) {
  const pathname = usePathname();
  // Danh mục hiển thị: bộ mặc định dựng sẵn ở layout, rồi thay bằng danh mục theo bộ dữ liệu của phiên.
  const [catalog, setCatalog] = useState<Catalog>(initialCatalog);
  const [datasetVersionId, setDatasetVersionId] = useState<string | null>(null);
  const router = useRouter();
  const onWallet = pathname === "/";
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [state, setState] = useState<SessionState | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [toolsMsg, setToolsMsg] = useState<string | null>(null);

  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<{ message: string; manual: boolean } | null>(null);

  const [flow, setFlow] = useState(0); // đổi khi giao việc mới để dựng lại các thẻ bên dưới
  const [draft, setDraft] = useState<MandateDraft | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<{ message: string; keys: string[] } | null>(null);
  const [mandateDirty, setMandateDirty] = useState(false);
  // Mô phỏng nhà cung cấp (trong Công cụ thử nghiệm): phiên bản đơn vừa gửi, để bước 4 nhắc ví chưa được báo.
  const [supplierSent, setSupplierSent] = useState<number | null>(null);
  const clearSupplierSent = useCallback(() => setSupplierSent(null), []);
  const [supplierView, setSupplierView] = useState<{ orderId: string; view: SupplierView } | null>(null);
  const [momoPending, setMomoPending] = useState(false);
  const [designer, setDesigner] = useState<WalletContextValue["designer"]>(null);

  const [search, setSearch] = useState<SearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const [order, setOrder] = useState<Order | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  // Lệnh "đóng cả điện lẫn nước" (đặc tả 4.3): mỗi giấy ủy quyền một dịch vụ, ví mời lập lượt thứ hai cho dịch vụ còn lại.
  const [turn, setTurn] = useState<TurnState | null>(null);
  // Giao dịch đang làm lưu trên máy chủ theo phiên (core/session-flow.ts) và trong localStorage (gõ tới đâu giữ tới đó).
  const [edits, setEdits] = useState<CardEdits | null>(null);          // sửa chưa xác nhận trên thẻ
  const [consent, setConsent] = useState<SeatConsentUi | null>(null);  // "Có, đổi ghế" cho lựa chọn hiện tại
  const [reselect, setReselect] = useState(false);                     // quay lại bước 3 từ bước 4
  const [momoResume, setMomoResume] = useState<PendingMomo | null>(null); // giao dịch MoMo đang chờ khi mở lại trang
  const [flowNote, setFlowNote] = useState<{ tone: "amber" | "red" | "blue"; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startOverAsk, setStartOverAsk] = useState(false);
  const [startingOver, setStartingOver] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const epochRef = useRef(0);          // epoch máy chủ tab đang theo
  const revRef = useRef(0);            // revision máy chủ tab đã thấy
  const restoredRef = useRef(false);   // đã dựng lại xong: từ giờ mới lưu (tab trống vừa mở không ghi đè bản đã lưu)
  const detachedRef = useRef(false);   // đang xem liên kết của lượt khác: không lưu đè giao dịch đang làm của phiên
  // Mở lại luồng từ URL (tải lại trang, Back/Forward, liên kết): đang tải và lỗi nếu mã không còn trong phiên.
  const [restoring, setRestoring] = useState(false);
  const [linkNote, setLinkNote] = useState<string | null>(null);

  // Trình bày: bước nào đang mở, ngăn kéo lịch sử (mobile) và công cụ thử nghiệm.
  const [open, setOpen] = useState<Record<StepId, boolean>>(ALL_OPEN);
  const [historyOpen, setHistoryOpen] = useState(false);

  const composer = useRef<ComposerHandle>(null);

  /** Mở một bước và cuộn tới (sau khi React vẽ xong). */
  const goStep = useCallback((n: StepId, patch: Partial<Record<StepId, boolean>> = {}) => {
    setOpen((o) => ({ ...o, ...patch, [n]: true }));
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToEl(document.getElementById(`step-${n}`))));
  }, []);

  // ------------------------------------------------------------ Phiên

  useEffect(() => {
    if (!sessionId) return;
    let stop = false;
    void api<{ catalog: Catalog; datasetVersionId: string | null }>("/api/catalog", { sessionId }).then((r) => {
      if (stop || "error" in r) return;
      setCatalog(r.catalog);
      setDatasetVersionId(r.datasetVersionId);
    });
    return () => { stop = true; };
  }, [sessionId]);

  const refresh = useCallback(async (id: string) => {
    const r = await api<SessionState>("/api/session/state", { sessionId: id });
    if ("error" in r) return r;
    setState(r);
    return r;
  }, []);

  const createSession = useCallback(async () => {
    const r = await api<{ sessionId: string }>("/api/session/reset", {});
    if ("error" in r) { setSessionError(r.error); return; }
    store(r.sessionId);
    setSessionId(r.sessionId);
    setSessionError(null);
    await refresh(r.sessionId);
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = readStored();
      if (saved) {
        const r = await refresh(saved);
        if (cancelled) return;
        if (!("error" in r)) { setSessionId(saved); return; }
        if (r.status !== 404 && r.status !== 400) { setSessionError(r.error); return; }
      }
      if (!cancelled) await createSession();
    })();
    return () => { cancelled = true; };
  }, [refresh, createSession]);

  // Mỗi lần dựng luồng mới (giao việc, phân tích lại, nhập tay, mở liên kết) tăng số này; phản hồi của yêu cầu gửi trước đó
  // đến muộn thì bị bỏ, không ghi đè giấy ủy quyền / kết quả tìm / đơn của luồng mới.
  const flowGen = useRef(0);
  const stale = (gen: number) => gen !== flowGen.current;

  function clearFlow() {
    flowGen.current += 1;
    setFlow((f) => f + 1);
    setParsing(false); setConfirming(false); setSearching(false); setOrdering(false); // yêu cầu đang chạy của luồng cũ bị bỏ
    setDraft(null); setConfirmed(null); setConfirmError(null); setMandateDirty(false); setSupplierSent(null); setSupplierView(null);
    setSearch(null); setSearchError(null); setSelected(null);
    setOrder(null); setOrderError(null);
    setEdits(null); setConsent(null); setReselect(false); setMomoResume(null);
    setOpen(ALL_OPEN);
  }

  /** Đặt lại toàn bộ phiên (Công cụ): máy chủ kiểm giao dịch MoMo đang chờ, xoá dữ liệu của phiên, tăng epoch; báo các tab khác. */
  async function resetSession(): Promise<boolean> {
    if (!sessionId) return false;
    setResetting(true);
    setToolsMsg(null);
    setResetError(null);
    const r = await api<{ epoch: number }>("/api/session/reset", { sessionId });
    setResetting(false);
    if ("error" in r) { setResetError(r.error); return false; }
    localRestart(r.epoch);
    emitFlow({ type: "epoch", sessionId, epoch: r.epoch, tabId: TAB_ID, reason: "reset" });
    await refresh(sessionId);
    setToolsMsg("Đã đặt lại toàn bộ phiên: số dư 5.000.000đ, đơn, biên nhận và nhật ký chặn đã xoá; ghế, công nợ về theo bộ dữ liệu.");
    return true;
  }

  /** Về bước 1 với ô trống, theo epoch mới (sau Quay lại từ đầu / đặt lại phiên ở tab này hoặc tab khác). */
  function localRestart(epoch: number) {
    epochRef.current = epoch;
    detachedRef.current = false;
    lastSent.current = uiKey(null); // máy chủ đã xoá bản nháp khi tăng epoch
    if (sessionId) clearLocal(sessionId);
    clearFlow();
    setTurn(null);
    setLinkNote(null);
    setParseError(null);
    setFlowNote(null);
    composer.current?.set("");
    writeFlowUrl({}, "replace"); // mã cũ không còn dùng được
  }

  // ------------------------------------------------------------ Luồng

  /** Giấy ủy quyền đang hiện, bị thay khi phân tích lại / nhập tay. Đang chờ MoMo thì không thay (tiền về sẽ đối chiếu giấy này). */
  function beginReplace(): { ok: true; replaces?: string } | { ok: false } {
    if (momoPending) { setParseError({ message: MOMO_WAIT, manual: false }); return { ok: false }; }
    detachedRef.current = false; // người dùng làm tiếp ở tab này: đây là giao dịch đang làm của phiên
    setFlowNote(null);
    const replaces = confirmed?.mandateId ?? draft?.mandateId;
    clearFlow(); // xác nhận, kết quả tìm và đơn cũ hết hiệu lực ngay khi bắt đầu; câu đang gõ vẫn giữ trong ô
    return { ok: true, ...(replaces ? { replaces } : {}) };
  }

  async function submit() {
    const text = composer.current?.get() ?? "";
    if (!sessionId || !text.trim()) return;
    const begin = beginReplace();
    if (!begin.ok) return;
    const gen = flowGen.current;
    setParsing(true);
    setParseError(null);
    setTurn(null);
    const r = await api<MandateDraft>("/api/mandate/parse", { sessionId, text: text.trim(), replaces: begin.replaces });
    if (stale(gen)) return;
    setParsing(false);
    if ("error" in r) { setParseError({ message: r.error, manual: r.fallback === "manual" }); writeFlowUrl({}, "replace"); return; }
    setDraft(r);
    setTurn(r.followUp ? { index: 1, next: r.followUp, text: text.trim() } : null);
    writeFlowUrl({ m: r.mandateId }, "push");
    goStep(2, { 1: false });
  }

  async function manual(service: Service) {
    if (!sessionId) return;
    const begin = beginReplace();
    if (!begin.ok) return;
    const gen = flowGen.current;
    setParsing(true);
    const r = await api<MandateDraft>("/api/mandate/manual", { sessionId, service, text: (composer.current?.get() ?? "").trim(),
      replaces: begin.replaces });
    if (stale(gen)) return;
    setParsing(false);
    if ("error" in r) { setParseError({ message: r.error, manual: true }); return; }
    setParseError(null);
    setDraft(r);
    setTurn(null);
    writeFlowUrl({ m: r.mandateId }, "push");
    goStep(2, { 1: false });
  }

  /** Lượt 2/2 của lệnh điện + nước: cùng địa điểm và kỳ, hóa đơn chọn sẵn; không gọi Gemini lần nữa. */
  async function nextTurn() {
    const next = turn?.next;
    if (!sessionId || !turn || !next || next.service === null) return;
    detachedRef.current = false;
    const gen = flowGen.current;
    setParsing(true);
    const r = await api<MandateDraft>("/api/mandate/manual", { sessionId, service: next.service, text: turn.text,
      prefill: { placeId: next.placeId, period: next.period ?? null, ...(next.pick ? { pick: next.pick } : {}) } });
    if (stale(gen)) return;
    setParsing(false);
    if ("error" in r) { setParseError({ message: r.error, manual: true }); return; }
    setParseError(null);
    clearFlow();
    setDraft(r);
    setTurn({ index: 2, text: turn.text });
    writeFlowUrl({ m: r.mandateId }, "push");
    goStep(2, { 1: false });
  }

  const pendingNext = turn?.index === 1 && turn.next?.service ? turn.next.service : null;
  const nextPlaceId = turn?.next?.service ? turn.next.placeId : undefined;
  const nextPlace = nextPlaceId ? catalog.places.find((p) => p.id === nextPlaceId)?.label.split(" · ")[0] : undefined;

  async function confirm(conditions: Conditions) {
    if (!sessionId || !draft) return;
    detachedRef.current = false;
    const gen = flowGen.current;
    setConfirming(true);
    setConfirmError(null);
    const r = await api<Confirmed>("/api/mandate/confirm", { sessionId, mandateId: draft.mandateId, conditions });
    if (stale(gen)) return;
    setConfirming(false);
    if ("error" in r) {
      // Zod trả đường dẫn kèm tiền tố "conditions." (body route confirm); bỏ tiền tố để ra tên trường dễ đọc.
      const paths = (r.issues ?? []).map((raw) => raw.replace(/^conditions\./, ""));
      const fields = [...new Set(paths.map((p) => FIELD_LABEL[p] ?? FIELD_LABEL[p.split(".")[0]] ?? p))];
      // Trường giá đã nói mà ví chưa đọc trọn: máy chủ nêu lý do riêng (không bỏ trống được), hiện nguyên văn.
      setConfirmError({ message: r.review || !fields.length ? r.error : `Còn thiếu hoặc chưa hợp lệ: ${fields.join(", ")}.`, keys: paths });
      return;
    }
    setConfirmed(r);
    setEdits(null); setConsent(null); setReselect(false);
    setSearch(null); setSelected(null); setOrder(null); setOrderError(null);
    goStep(3, { 2: false, 4: true });
    const service = r.conditions.service as Service;
    if (catalog.services.includes(service)) await runSearch(r.mandateId);
  }

  /** prefer: lựa chọn đọc từ URL; chỉ giữ nếu kết quả tìm lại vẫn còn chuyến/suất/gói đó, không thì lấy gợi ý của ví. */
  async function runSearch(mandateId: string, prefer?: string) {
    if (!sessionId) return;
    const gen = flowGen.current;
    setSearching(true);
    setSearchError(null);
    const r = await api<SearchResult>("/api/search", { sessionId, mandateId });
    if (stale(gen)) return;
    setSearching(false);
    if ("error" in r) { setSearchError(r.error); return; }
    setSearch(r);
    const ids = [...r.options, ...(r.escalated ?? [])].map((o) => o.id);
    // Lựa chọn đã lưu: ghế/giường vừa có người đặt (tab khác, lúc tab đóng) thì không giữ, báo chọn lại.
    let kept = prefer && matchesOption(prefer, ids) ? prefer : null;
    if (kept?.includes(":")) {
      const opt = r.options.find((o) => o.id.split(":")[0] === kept!.split(":")[0]);
      const taken = new Set([...((opt?.data.taken as string[] | undefined) ?? []),
        ...(((opt?.data.seatMap as { taken?: string[] } | undefined)?.taken) ?? [])]);
      const gone = kept.split(":")[1].split("+").filter((x) => taken.has(x));
      if (gone.length) {
        setFlowNote({ tone: "amber", text: `${gone.join(", ")} vừa có người đặt. Hãy chọn lại ${opt && "seatMap" in opt.data ? "giường" : "ghế"}.` });
        kept = null;
      }
    }
    const pick = kept ?? r.recommendedId ?? (r.status === "found" ? r.options[0]?.id : null) ?? null;
    setSelected(pick);
  }

  async function createOrder() {
    if (!sessionId || !confirmed || !selected) return;
    detachedRef.current = false;
    const gen = flowGen.current;
    setOrdering(true);
    setOrderError(null);
    const seatConsent = consent && consent.optionId === selected ? { seats: consent.seats, rules: consent.rules } : undefined;
    const r = await api<Order>("/api/order", { sessionId, mandateId: confirmed.mandateId, optionId: selected, seatConsent });
    if (stale(gen)) return;
    setOrdering(false);
    if ("error" in r) { setOrderError(r.error); return; }
    setOrder(r);
    setReselect(false);
    setMomoResume(null);
    setFlowNote(null);
    writeFlowUrl({ m: confirmed.mandateId, s: selected, o: r.id }, "push");
    emitFlow({ type: "order", sessionId, orderId: r.id, version: r.version, tabId: TAB_ID, by: "wallet" });
    goStep(4, { 3: false });
  }

  /** Đổi lựa chọn ở bước 3. Sự đồng ý đổi ghế chỉ giữ cho đúng lựa chọn đã đồng ý. */
  function select(id: string, agreed?: SeatConsentUi) {
    detachedRef.current = false;
    setSelected(id);
    setConsent(agreed ?? (consent?.optionId === id ? consent : null));
    setFlowNote(null);
  }

  /**
   * "Quay lại từ đầu": máy chủ kết thúc lượt (giấy chưa dùng và đơn chưa trả bị hủy, không trả bằng xác nhận cũ được), về bước 1
   * với ô trống. Giữ số dư, biên nhận, nhật ký chặn, bộ dữ liệu. MoMo còn chờ thì máy chủ từ chối (cần chờ kết quả).
   */
  async function startOver() {
    if (!sessionId) return;
    setStartingOver(true);
    const r = await api<{ epoch: number }>("/api/session/flow/abandon", { sessionId, epoch: epochRef.current,
      ...(confirmed?.mandateId ?? draft?.mandateId ? { mandateId: confirmed?.mandateId ?? draft?.mandateId } : {}) });
    setStartingOver(false);
    setStartOverAsk(false);
    if ("error" in r) {
      if (r.code === "STALE_EPOCH") { writeFlowUrl({}, "replace"); await loadFlow(sessionId, { note: REMOTE_RESTART }); return; } // mã trên URL là của lượt đã bỏ
      setFlowNote({ tone: "red", text: r.error });
      return;
    }
    localRestart(r.epoch);
    writeFlowUrl({}, "push");
    emitFlow({ type: "epoch", sessionId, epoch: r.epoch, tabId: TAB_ID, reason: "abandon" });
    void refresh(sessionId);
    requestAnimationFrame(() => { scrollToEl(document.getElementById("step-1")); composer.current?.focus(); });
  }

  /** "Quay lại bước trước": mở bước n, giữ dữ liệu. Bước 4 → 3 mở khóa chọn lại (đổi thì phải tạo lại đơn trước khi duyệt). */
  function backTo(n: StepId) {
    if (n === 3) setReselect(true);
    goStep(n, { [n + 1]: false } as Partial<Record<StepId, boolean>>);
    if (n === 1) requestAnimationFrame(() => composer.current?.focus());
  }

  /** Dựng lại luồng từ mã trên URL: đọc giấy ủy quyền (và đơn) trong đúng phiên rồi mở đúng bước. Không dựng lại
   *  lượt điện + nước, thông báo hóa đơn và các ô "AI tự hiểu" (không lưu trên máy chủ). */
  async function restore(p: FlowParams) {
    if (!sessionId || !p.m) return;
    setRestoring(true);
    setLinkNote(null);
    const gen = flowGen.current;
    const m = await api<MandateView>("/api/mandate/view", { sessionId, mandateId: p.m });
    if (stale(gen)) { setRestoring(false); return; } // người dùng đã giao việc khác trong lúc chờ
    if ("error" in m || m.status === "replaced") {
      setRestoring(false);
      clearFlow(); setTurn(null);
      setLinkNote("error" in m ? (m.status === 404 || m.status === 400 ? LINK_GONE : m.error) : LINK_REPLACED);
      writeFlowUrl({}, "replace");
      return;
    }
    const o = p.o && m.status !== "draft" ? await api<Order>("/api/order/view", { sessionId, orderId: p.o }) : null;
    if (stale(gen)) { setRestoring(false); return; }
    const found = o && !("error" in o) && o.mandateId === m.mandateId ? o : null;
    setRestoring(false);
    clearFlow(); setTurn(null); setParseError(null);
    setDraft({ mandateId: m.mandateId, conditions: m.conditions, missing: m.missing, assumptions: [], choices: {}, rawText: m.rawText,
      ...(m.clarify ? { clarify: m.clarify } : {}) });
    if (m.rawText && !composer.current?.get().trim()) composer.current?.set(m.rawText); // "Sửa yêu cầu" mở ra đúng câu đã gõ
    if (m.status === "draft") {
      writeFlowUrl({ m: m.mandateId }, "replace");
      goStep(2, { 1: false });
      return;
    }
    setConfirmed({ mandateId: m.mandateId, version: m.version, status: m.status, expiresAt: m.expiresAt, conditions: m.conditions });
    if (found) setOrder(found);
    else if (p.o) {
      setLinkNote("Đơn trong liên kết không còn. Chọn lại kết quả.");
      writeFlowUrl({ m: m.mandateId, s: p.s }, "replace");
    }
    goStep(found ? 4 : 3, found ? { 1: false, 2: false, 3: false } : { 1: false, 2: false });
    if (catalog.services.includes(m.conditions.service as Service)) await runSearch(m.mandateId, p.s);
  }

  /**
   * Dựng lại giao dịch đang làm của phiên từ máy chủ (tab mới, tải lại, mở lại trình duyệt). Bản trên máy chủ là chuẩn; bản
   * localStorage chỉ thắng khi cùng epoch và ghi sau lần máy chủ nhận gần nhất (gõ rồi đóng tab trước khi kịp gửi).
   * Có mã giấy ủy quyền khác trên URL (liên kết cũ, lịch sử): mở đúng liên kết đó nhưng không ghi đè giao dịch đang làm.
   */
  async function loadFlow(id: string, opts: { note?: string } = {}) {
    restoredRef.current = false;
    const snap = await api<FlowSnapshot>("/api/session/flow", { sessionId: id });
    if ("error" in snap) {
      // Lỗi mạng / máy chủ: không dựng trang trắng, không tạo phiên mới, không ghi đè bản đã lưu; cho thử lại.
      if (snap.status !== 404) setLoadError(`Chưa tải được giao dịch đang làm: ${snap.error}`);
      return;
    }
    setLoadError(null);
    epochRef.current = snap.epoch;
    revRef.current = snap.revision;
    lastSent.current = uiKey(snap.ui);
    const local = readLocal(id);
    let ui = snap.ui;
    let pushLocal = false;
    if (local && local.epoch === snap.epoch && local.pending && local.at > Date.parse(snap.updatedAt)) { ui = local.ui; pushLocal = true; }
    else if (local && local.epoch !== snap.epoch) clearLocal(id); // giao dịch đã bỏ / phiên đã đặt lại sau lần lưu cục bộ
    const p = window.location.pathname === "/" ? parseFlowQuery(window.location.search) : {};
    if (p.m && p.m !== snap.mandate?.mandateId) {
      detachedRef.current = true;
      await restore(p);
      restoredRef.current = true;
      return;
    }
    detachedRef.current = false;
    await applySnapshot(snap, ui);
    if (opts.note) setFlowNote({ tone: "blue", text: opts.note });
    restoredRef.current = true;
    if (pushLocal) persist();
  }

  /** Dựng các bước theo bản trên máy chủ + bản nháp giao diện; đọc lại giá, ghế, công nợ, đơn, thanh toán từ máy chủ. */
  async function applySnapshot(snap: FlowSnapshot, ui: FlowUi | null) {
    clearFlow();
    const gen = flowGen.current;
    setLinkNote(null);
    setParseError(null);
    setFlowNote(null);
    composer.current?.set(ui?.text ?? snap.mandate?.rawText ?? "");
    setTurn(ui?.turn ?? null);
    const m = snap.mandate;
    if (!m) { writeFlowUrl({}, "replace"); return; }
    const saved = ui?.draft?.mandateId === m.mandateId ? ui.draft : null;
    setDraft({ assumptions: [], choices: {}, ...saved, mandateId: m.mandateId, conditions: m.conditions, missing: m.missing, rawText: m.rawText,
      ...(m.clarify ? { clarify: m.clarify } : {}) });
    setEdits(ui?.edits?.mandateId === m.mandateId ? ui.edits : null);
    if (m.status === "draft") {
      writeFlowUrl({ m: m.mandateId }, "replace");
      goStep(2, { 1: false });
      return;
    }
    setConfirmed({ mandateId: m.mandateId, version: m.version, status: m.status, expiresAt: m.expiresAt, conditions: m.conditions });
    const order = snap.order;
    if (order) { setOrder(order); setMomoResume(snap.momo); }
    setReselect(!!order && !!ui?.reselect);
    const open = ui?.open;
    goStep(order ? 4 : 3, order ? { 1: !!open?.[1], 2: !!open?.[2], 3: !!ui?.reselect } : { 1: !!open?.[1], 2: !!open?.[2] });
    writeFlowUrl({ m: m.mandateId, s: ui?.selected ?? undefined, o: order?.id }, "replace");
    if (catalog.services.includes(m.conditions.service as Service)) {
      await runSearch(m.mandateId, ui?.selected ?? undefined);
      if (stale(gen)) return;
      if (ui?.consent) setConsent((c) => c ?? ui.consent ?? null);
    }
  }

  // Có phiên (mở trang, Phiên mới, chuyển phiên): dựng lại giao dịch đang làm của phiên đó.
  const loadOnSession = useEffectEvent((id: string) => { void loadFlow(id); });
  useEffect(() => { if (sessionId) loadOnSession(sessionId); }, [sessionId]);

  // Back/Forward: như "Quay lại bước trước" / đi tiếp trong cùng giao dịch (giữ dữ liệu); mã của lượt khác thì mở liên kết đó.
  const onHistory = useEffectEvent(() => {
    if (window.location.pathname !== "/") return; // Back/Forward sang Công cụ / Hướng dẫn: giữ nguyên luồng
    const p = parseFlowQuery(window.location.search);
    setLinkNote(null);
    if (!p.m) {
      if (draft) backTo(1);
      else requestAnimationFrame(() => scrollToEl(document.getElementById("step-1")));
      return;
    }
    if (draft?.mandateId !== p.m) { void restore(p); return; }
    if (p.o) {
      if (order?.id === p.o) { setReselect(false); goStep(4, { 3: false }); } // Forward về lại đơn: thôi chọn lại
      else void restore(p);
      return;
    }
    if (order) backTo(3);
    else goStep(confirmed ? 3 : 2);
  });
  useEffect(() => {
    const h = () => onHistory();
    window.addEventListener("popstate", h);
    return () => window.removeEventListener("popstate", h);
  }, []);

  // ------------------------------------------------------------ Lưu tự động giao dịch đang làm

  const sessionRef = useRef<string | null>(null);
  useEffect(() => { sessionRef.current = sessionId; }, [sessionId]);
  const snapRef = useRef<Omit<FlowUi, "text">>({ v: 1 });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef("");
  const remoteDirty = useRef(false);

  const currentUi = (): FlowUi => ({ ...snapRef.current, text: composer.current?.get() ?? "" });

  /** Ghi ngay vào localStorage (đồng bộ: đóng tab ngay sau đó vẫn còn), gửi máy chủ sau 400 ms không đổi gì thêm. */
  function persist() {
    const id = sessionRef.current;
    if (!id || !restoredRef.current || detachedRef.current) return;
    const ui = currentUi();
    if (uiKey(ui) === lastSent.current) return; // không có gì mới của tab này
    writeLocal(id, { epoch: epochRef.current, ui, at: nowMs(), pending: true });
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flush(), 400);
  }

  async function flush() {
    saveTimer.current = null;
    const id = sessionRef.current;
    if (!id || !restoredRef.current || detachedRef.current) return;
    const ui = currentUi();
    const body = uiKey(ui);
    const at = nowMs();
    if (body === lastSent.current) { const l = readLocal(id); if (l) writeLocal(id, { ...l, pending: false }); return; }
    const r = await api<{ revision: number; epoch: number }>("/api/session/flow/save", { sessionId: id, epoch: epochRef.current, tabId: TAB_ID, ui });
    if (sessionRef.current !== id) return;
    if ("error" in r) {
      // Giao dịch đã bị bỏ / phiên đã đặt lại ở nơi khác: không hồi sinh, dựng theo bản trên máy chủ.
      if (r.code === "STALE_EPOCH") { writeFlowUrl({}, "replace"); await loadFlow(id, { note: REMOTE_RESTART }); return; } // mã trên URL là của lượt đã bỏ
      if (r.status !== 404 && !saveTimer.current) saveTimer.current = setTimeout(() => void flush(), 3000); // lỗi mạng: thử lại, bản cục bộ còn
      return;
    }
    lastSent.current = body;
    revRef.current = r.revision;
    const l = readLocal(id);
    if (l && l.at <= at) writeLocal(id, { ...l, pending: false });
    emitFlow({ type: "saved", sessionId: id, revision: r.revision, tabId: TAB_ID });
  }

  useEffect(() => {
    snapRef.current = { v: 1, draft, edits, selected, consent, turn, open, reselect };
    persist();
  });

  // Đóng tab / ẩn tab / chuyển trang khi bản cục bộ chưa gửi: gửi bằng sendBeacon (không chờ trả lời). visibilitychange → hidden
  // chạy cả khi đóng cửa sổ, tắt trình duyệt trên di động (pagehide có lúc không chạy).
  useEffect(() => {
    const onHide = () => {
      const id = sessionRef.current;
      const l = id ? readLocal(id) : null;
      if (!id || !l?.pending || detachedRef.current || !restoredRef.current) return;
      navigator.sendBeacon?.("/api/session/flow/save", new Blob([JSON.stringify({ sessionId: id, epoch: l.epoch, tabId: TAB_ID, ui: l.ui })],
        { type: "application/json" }));
    };
    const onVis = () => { if (document.visibilityState === "hidden") onHide(); };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("pagehide", onHide); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  /** Khóa cấu trúc của giao dịch (không tính chữ đang gõ): đổi thì mới dựng lại theo tab khác. */
  const structKey = (m: { mandateId: string; status: string; version: number } | null, o: { id: string; version: number } | null, ui: FlowUi | null) =>
    JSON.stringify([m?.mandateId, m?.status, m?.version, o?.id, o?.version, ui?.selected ?? null, ui?.edits ?? null, ui?.consent ?? null,
      ui?.turn ?? null, !!ui?.reselect]);

  /** Tab khác vừa lưu / đổi: đọc bản trên máy chủ; epoch đổi thì về bước 1; giao dịch đổi thì dựng lại; chỉ khác chữ thì cập nhật ô. */
  async function syncFromServer() {
    const id = sessionRef.current;
    if (!id || !restoredRef.current) return;
    remoteDirty.current = false;
    const snap = await api<FlowSnapshot>("/api/session/flow", { sessionId: id });
    if ("error" in snap || sessionRef.current !== id) return;
    if (snap.epoch < epochRef.current) return; // phản hồi gửi trước khi tab này bắt đầu lại / đặt lại: đã cũ
    if (snap.epoch > epochRef.current) {
      localRestart(snap.epoch);
      setFlowNote({ tone: "blue", text: REMOTE_RESTART });
      void refresh(id);
      return;
    }
    if (detachedRef.current || snap.revision <= revRef.current || snap.tabId === TAB_ID) return;
    revRef.current = snap.revision;
    const mine = structKey(confirmed ?? (draft ? { mandateId: draft.mandateId, status: "draft", version: 0 } : null), order, currentUi());
    const theirs = structKey(snap.mandate ? { ...snap.mandate, version: snap.mandate.status === "draft" ? 0 : snap.mandate.version } : null,
      snap.order, snap.ui);
    lastSent.current = uiKey(snap.ui);
    if (mine !== theirs) { await applySnapshot(snap, snap.ui); return; }
    if (snap.ui && snap.ui.text !== composer.current?.get()) composer.current?.set(snap.ui.text);
  }

  // Tin từ tab khác cùng phiên (BroadcastChannel): bỏ lượt / đặt lại phiên áp ngay; bản lưu mới áp khi tab này không được focus.
  const onRemote = useEffectEvent((m: Parameters<Parameters<typeof onFlow>[0]>[0]) => {
    const id = sessionRef.current;
    if (!id || m.sessionId !== id || m.tabId === TAB_ID) return;
    if (m.type === "epoch") {
      if (m.epoch <= epochRef.current) return;
      localRestart(m.epoch);
      setFlowNote({ tone: "blue", text: m.reason === "reset" ? REMOTE_RESET : REMOTE_RESTART });
      if (m.reason === "reset") setToolsMsg(null);
      void refresh(id);
      return;
    }
    if (m.type === "order" && m.by === "supplier" && m.orderId && m.orderId === order?.id && m.version) setSupplierSent(m.version);
    if (m.type === "order") void refresh(id); // nhà cung cấp sửa đơn / tab khác vừa trả: số dư, biên nhận
    // Đang nhìn màn giao dịch của tab này thì không thay dưới tay người dùng (đồng bộ khi quay lại tab); ở trang khác thì đồng bộ ngay.
    if (window.location.pathname === "/" && document.hasFocus() && document.visibilityState === "visible") { remoteDirty.current = true; return; }
    void syncFromServer();
  });
  useEffect(() => onFlow((m) => onRemote(m)), []);
  const onVisible = useEffectEvent(() => {
    if (document.visibilityState !== "visible") return;
    if (sessionRef.current && restoredRef.current) void syncFromServer();
  });
  useEffect(() => {
    const h = () => onVisible();
    document.addEventListener("visibilitychange", h);
    window.addEventListener("focus", h);
    return () => { document.removeEventListener("visibilitychange", h); window.removeEventListener("focus", h); };
  }, []);

  // Lựa chọn ở bước 3 ghi vào mục lịch sử hiện tại (không tạo mục mới mỗi lần bấm).
  useEffect(() => {
    if (!confirmed || !selected) return;
    const p = parseFlowQuery(window.location.search);
    if (p.m !== confirmed.mandateId || p.s === selected) return;
    writeFlowUrl({ ...p, s: selected }, "replace");
  }, [confirmed, selected]);

  const service = (confirmed?.conditions.service ?? draft?.conditions.service) as Service | undefined;
  // Số dư / biên nhận / nhật ký chặn vừa đổi (trả, chặn): đọc lại, báo các tab khác (trang Công cụ hiện "Đã thanh toán").
  const walletChange = useCallback(() => {
    if (!sessionId) return;
    void refresh(sessionId);
    emitFlow({ type: "order", sessionId, orderId: null, tabId: TAB_ID, by: "wallet" });
  }, [sessionId, refresh]);
  // Bắt đầu / hết chờ MoMo: báo các tab khác (trang Công cụ hiện "còn giao dịch MoMo chưa có kết quả").
  const momoWaitChange = useCallback((v: boolean) => {
    setMomoPending(v);
    if (sessionId) emitFlow({ type: "order", sessionId, orderId: null, tabId: TAB_ID, by: "wallet" });
  }, [sessionId]);

  // ------------------------------------------------------------ Trình bày

  const receipt: Receipt | null = (order && state?.receipts.find((r) => r.orderId === order.id)) ?? null;
  const paid = !!receipt;
  const selectionChanged = !!order && !paid && !orderMatchesSelection(confirmed?.conditions.service as Service | undefined, order, selected);
  const inProgress = !!draft && !paid;
  const onEdit = useCallback((e: CardEdits | null) => setEdits(e), []);
  const now = useNow();
  const mandateExpired = !!confirmed && now !== null && validity(confirmed.expiresAt, now).expired;
  const view = flowView({ hasDraft: !!draft, confirmed: !!confirmed, dirty: mandateDirty, hasResults: !!confirmed, hasOrder: !!order, paid });
  const toggle = (n: StepId) => setOpen((o) => ({ ...o, [n]: !o[n] }));
  const staleNote = confirmed && mandateDirty
    ? `Đã sửa giấy ủy quyền. Kết quả theo phiên bản ${confirmed.version}; xác nhận lại để tìm theo điều kiện mới.`
    : null;
  const showOf = (id: string | null) => (id ? id.split(":")[0] : null);
  const selectedOpt = search?.options.find((o) => (service === "movie" ? showOf(selected) === String(o.data.showId)
    : service === "bus" ? showOf(selected) === String(o.data.tripId) : o.id === selected));
  const movieSeats = (service === "movie" || service === "bus") && selected?.includes(":") ? selected.split(":")[1].split("+").join(", ") : "";
  const receipts = state?.receipts.length ?? 0;
  const blocks = state?.blocks.length ?? 0;
  const closeHistory = useCallback(() => setHistoryOpen(false), []);

  // ------------------------------------------------------------ Trang Công cụ (cùng layout)

  const flowQuery = buildFlowQuery({ m: draft?.mandateId, s: confirmed ? selected ?? undefined : undefined, o: order?.id });
  const returnHref = flowQuery ? `/?${flowQuery}` : "/";
  const pendingFocus = useRef(false);
  useEffect(() => {
    if (!onWallet || !pendingFocus.current) return;
    pendingFocus.current = false;
    requestAnimationFrame(() => { scrollToEl(document.getElementById("step-1")); composer.current?.focus(); });
  }, [onWallet]);
  async function switchSession(id: string) {
    restoredRef.current = false;
    store(id);
    setToolsMsg(null); clearFlow(); setTurn(null); setLinkNote(null); writeFlowUrl({}, "replace");
    setSessionId(id);
    await refresh(id);
  }
  function newSession() {
    restoredRef.current = false;
    setToolsMsg(null); clearFlow(); setTurn(null); setLinkNote(null); writeFlowUrl({}, "replace"); composer.current?.set("");
    void createSession().then(() => setToolsMsg("Đã tạo phiên mới."));
  }
  const tools: WalletContextValue = {
    catalog, sessionId, datasetVersionId, returnHref, order, service, paid, resetting, toolsMsg, resetSession, newSession,
    fillSample: (text) => {
      composer.current?.set(text);
      setParseError(null);
      setOpen((o) => ({ ...o, 1: true }));
      pendingFocus.current = true;
      router.push(returnHref);
    },
    onSupplierSent: setSupplierSent,
    supplierViewOf: (orderId) => (supplierView?.orderId === orderId ? supplierView.view : null),
    onSupplierView: (orderId, v) => setSupplierView({ orderId, view: v }),
    momoPending: momoPending || !!momoResume, resetError, switchSession, designer, setDesigner,
  };

  return (
    <WalletContext.Provider value={tools}>
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-30 border-b border-stroke bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2.5 px-4 sm:gap-3">
          {/* Logo: về trang giao dịch bằng điều hướng nội bộ (giữ mã luồng, không tải lại trang, không mất đơn hay theo dõi MoMo) */}
          <Link href={returnHref} aria-label="Về trang giao dịch"
            className="shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">
            <Image src="/vi-uy-quyen.svg" alt="" width={40} height={40} unoptimized priority className="size-9 sm:size-10" />
          </Link>
          <div className="min-w-0 flex-1">
            {/* Tiêu đề trang chính là h1 ở màn giao dịch; trang con có h1 riêng nên ở đây chỉ là tên ứng dụng */}
            {/* Màn nhỏ: chỉ còn logo "Ví" và nhãn Thử nghiệm (tên vẫn có cho trình đọc màn hình) để header không chồng chữ */}
            {onWallet
              ? <h1 className="sr-only whitespace-nowrap text-base font-bold leading-tight text-ink sm:not-sr-only">Ví Ủy Quyền</h1>
              : <p className="sr-only whitespace-nowrap text-base font-bold leading-tight text-ink sm:not-sr-only">Ví Ủy Quyền</p>}
            <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-warning">
              <Icon name="beaker" className="size-3.5" />
              <span className="sm:hidden">Thử nghiệm</span><span className="hidden sm:inline">Môi trường thử nghiệm · dữ liệu hư cấu</span>
            </span>
          </div>
          <div className="text-right" aria-live="polite">
            <div className="text-xs text-ink-3"><span className="sm:hidden">Số dư</span><span className="hidden sm:inline">Số dư thử nghiệm</span></div>
            <div className="money text-base font-bold leading-tight text-ink sm:text-lg">{state ? vnd(state.balanceVnd) : "…"}</div>
          </div>
          <div className={`relative lg:hidden ${onWallet ? "" : "hidden"}`}>
            <Button variant="subtle" icon="receipt" compact onClick={() => setHistoryOpen(true)} ariaExpanded={historyOpen}
              ariaLabel={`Lịch sử: ${receipts} biên nhận, ${blocks} lần chặn`}>
              <span className="hidden sm:inline">Lịch sử</span>
            </Button>
            {receipts + blocks > 0 && (
              <span aria-hidden className="pointer-events-none absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-brand-600 px-1 text-center text-[11px] font-semibold leading-5 text-white">{receipts + blocks}</span>
            )}
          </div>
          <ButtonLink href="/huong-dan" variant="subtle" icon="info" compact ariaLabel="Hướng dẫn"
            ariaCurrent={pathname === "/huong-dan" ? "page" : undefined}>
            <span className="hidden md:inline">Hướng dẫn</span>
          </ButtonLink>
          <ButtonLink href="/thu-nghiem" variant="subtle" icon="beaker" compact ariaLabel="Công cụ thử nghiệm"
            ariaCurrent={pathname === "/thu-nghiem" ? "page" : undefined}>
            <span className="hidden md:inline">Công cụ</span>
          </ButtonLink>
        </div>
      </header>

      {/* Trang con (Công cụ, Hướng dẫn). Màn giao dịch bên dưới chỉ bị ẩn, không gỡ, để giữ trạng thái và polling MoMo. */}
      {/* Luôn đặt trang con vào cây (ở "/" trang trả về null) để Next nhận đủ các segment khi điều hướng. */}
      {onWallet ? children : <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-5 sm:py-6">{children}</main>}
      <main hidden={!onWallet} className="mx-auto grid w-full max-w-6xl flex-1 gap-6 px-4 py-5 sm:py-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {sessionError && (
            <Notice tone="red" live="assertive" action={<Button size="sm" variant="secondary" icon="add" onClick={createSession}>Tạo phiên mới</Button>}>{sessionError}</Notice>
          )}

          {restoring && <div role="status" className="text-sm text-ink-2"><Spinner label="Đang mở lại giấy ủy quyền trong liên kết…" /></div>}
          {linkNote && <Notice tone="amber" live="polite">{linkNote}</Notice>}
          {loadError && sessionId && (
            <Notice tone="red" live="assertive" action={<Button size="sm" variant="secondary" icon="refresh" onClick={() => void loadFlow(sessionId)}>Thử lại</Button>}>
              {loadError}
            </Notice>
          )}
          {flowNote && <Notice tone={flowNote.tone} live={flowNote.tone === "red" ? "assertive" : "polite"}>{flowNote.text}</Notice>}

          <Stepper view={view} onGo={(n) => goStep(n)} />

          <StepSection step={1} title={open[1] || !draft ? "Bạn muốn làm gì hôm nay?" : "Yêu cầu của bạn"} state={view.states[1]}
            open={open[1] || !draft} onToggle={draft ? () => toggle(1) : undefined} toggleLabels={["Thu gọn", "Sửa yêu cầu"]}
            summary={draft && <p className="text-[15px] leading-relaxed text-ink">“{draft.rawText || "(nhập tay)"}”</p>}>
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <TaskComposer ref={composer} busy={parsing} ready={!!sessionId} again={!!draft} onSubmit={() => void submit()}
                onChange={() => { detachedRef.current = false; persist(); }} />

              {parseError && (
                <Notice tone={parseError.manual ? "amber" : "red"} live="assertive"
                  title={parseError.manual ? "Chưa tách được lệnh bằng AI" : undefined}
                  action={parseError.manual ? (
                    <>
                      <span className="w-full text-sm font-medium text-ink-2">Nhập tay:</span>
                      {(Object.keys(SERVICE_LABEL) as Service[]).map((s) => (
                        <Button key={s} size="sm" variant="secondary" disabled={parsing} onClick={() => manual(s)}>
                          <ServiceIcon service={s} size="sm" /> {SERVICE_LABEL[s]}
                        </Button>
                      ))}
                    </>
                  ) : undefined}>
                  {parseError.message}
                </Notice>
              )}

            </form>
          </StepSection>

          {draft && sessionId && (
            <StepSection step={2} title={STEP_TITLES[2]} state={view.states[2]} open={open[2]}
              onToggle={view.states[2] === "done" ? () => toggle(2) : undefined}
              aside={service && <span className="flex items-center gap-2 text-sm font-medium text-ink-2"><ServiceIcon service={service} size="sm" label /><span className="hidden sm:inline" aria-hidden>{SERVICE_LABEL[service]}</span></span>}
              summary={confirmed && <ConfirmedSummary confirmed={confirmed} catalog={catalog} />}>
              {turn && <TurnNotice turn={turn} service={draft.conditions.service as Service | undefined} busy={parsing} onNext={nextTurn}
                nothingToPay={!!draft.billNotice?.nothingToPay} />}
              <MandateCard key={`${flow}-${draft.mandateId}`} draft={draft} confirmed={confirmed} catalog={catalog} sessionId={sessionId}
                busy={confirming} error={confirmError?.message ?? null} errorKeys={confirmError?.keys} onConfirm={confirm} onDirtyChange={setMandateDirty}
                initialEdits={edits} onEdit={onEdit}
                next={pendingNext ? { label: `Kiểm tra hóa đơn ${SERVICE_LABEL[pendingNext].toLowerCase()}${nextPlace ? ` ${nextPlace}` : ""}`,
                  service: pendingNext, onClick: nextTurn, busy: parsing } : undefined} />
              <StepNav onBack={() => backTo(1)} onRestart={() => setStartOverAsk(true)} />
            </StepSection>
          )}

          {confirmed && service && (
            <StepSection step={3} title={STEP_TITLES[3]} state={view.states[3]} open={open[3]}
              onToggle={view.states[3] === "done" ? () => toggle(3) : undefined}
              aside={search && !order && <Button size="sm" variant="subtle" icon="refresh" busy={searching} onClick={() => runSearch(confirmed.mandateId)}>Tìm lại</Button>}
              summary={selectedOpt && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-ink">{service === "bus" ? selectedOpt.label.split(" · ").slice(0, -2).join(" · ") : selectedOpt.label}
                    {movieSeats ? ` · ${service === "bus" ? "giường" : "ghế"} ${movieSeats}` : ""}</span>
                  {order && <span className="money text-ink-2">Đơn cuối {vnd(order.totalVnd)}</span>}
                </div>
              )}>
              {!catalog.services.includes(service) && <Notice tone="blue">Chưa hỗ trợ tìm {SERVICE_LABEL[service].toLowerCase()}.</Notice>}
              {searching && !search && (
                <div role="status" className="space-y-3">
                  <div className="flex items-center gap-2 text-sm text-ink-2"><Spinner label="Đang tìm…" /></div>
                  <div className="h-24 animate-pulse rounded-ctl-lg bg-surface-3" />
                </div>
              )}
              {searchError && <Notice tone="red" live="assertive">{searchError}</Notice>}
              {search && (
                <SearchResults service={service} result={search} selected={selected} onSelect={select}
                  onCreate={createOrder} busy={ordering} ordered={order !== null && !reselect} locked={staleNote}
                  recreate={order !== null} consent={consent} />
              )}
              {orderError && <div className="mt-3"><Notice tone="red" live="assertive">{orderError}</Notice></div>}
              {!paid && <StepNav onBack={() => backTo(2)} onRestart={() => setStartOverAsk(true)} />}
            </StepSection>
          )}

          {order && service && sessionId && (
            <StepSection step={4} title={STEP_TITLES[4]} state={view.states[4]} open={open[4]}>
              <OrderPanel key={order.id} sessionId={sessionId} initial={order} service={service} catalog={catalog}
                onWalletChange={walletChange} mandateDirty={mandateDirty} mandateExpired={mandateExpired}
                supplierSent={supplierSent} onSupplierSeen={clearSupplierSent} onMomoWait={momoWaitChange}
                initialMomo={momoResume} receipt={receipt} selectionChanged={selectionChanged} />
              <div className="mt-5 flex flex-col-reverse gap-2.5 border-t border-stroke pt-4 sm:flex-row sm:justify-end">
                {paid ? (
                  <Button variant="secondary" icon="add" busy={startingOver} onClick={() => void startOver()}>Giao việc mới</Button>
                ) : (
                  <>
                    <Button variant="subtle" icon="reset" onClick={() => setStartOverAsk(true)}>Quay lại từ đầu</Button>
                    <Button variant="secondary" icon="chevronLeft" onClick={() => backTo(3)}>Quay lại bước trước</Button>
                  </>
                )}
                {pendingNext && (
                  <Button busy={parsing} onClick={nextTurn} icon={pendingNext}>Lập lượt 2/2: {SERVICE_LABEL[pendingNext]}</Button>
                )}
              </div>
            </StepSection>
          )}
        </div>

        <ConfirmDialog open={startOverAsk} title="Quay lại từ đầu?" danger busy={startingOver}
          confirmLabel="Quay lại từ đầu" cancelLabel="Ở lại" onCancel={() => setStartOverAsk(false)} onConfirm={() => void startOver()}>
          <p>Lượt giao dịch này kết thúc: giấy ủy quyền và đơn chưa trả {inProgress ? "bị hủy, không trả được nữa" : "không dùng tiếp"}.
            Ô giao việc được xoá trống.</p>
          <p>Số dư, biên nhận và nhật ký chặn giữ nguyên.</p>
        </ConfirmDialog>

        {/* Cột ví và lịch sử: cạnh bên trên desktop, ngăn kéo trên mobile (cùng một bản, không mount lại) */}
        <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto lg:pb-2">
          <Drawer open={historyOpen} onClose={closeHistory} title="Ví và lịch sử" icon="receipt" desktopStatic label="Ví và lịch sử">
            <div className="space-y-4">
              <HistoryPanel state={state} catalog={catalog} />
            </div>
          </Drawer>
        </aside>
      </main>

    </div>
    </WalletContext.Provider>
  );
}

/** Chỉ báo tiến trình bốn bước. Chỉ mở lại được bước đã tới; không nhảy qua bước xác nhận. */
function Stepper({ view, onGo }: { view: ReturnType<typeof flowView>; onGo: (n: StepId) => void }) {
  const steps = [1, 2, 3, 4] as const;
  return (
    <nav aria-label="Tiến trình">
      <ol className="grid grid-cols-4 gap-1.5 rounded-card border border-stroke bg-surface p-1.5 shadow-e2">
        {steps.map((n) => {
          const st = view.states[n];
          const current = view.current === n;
          return (
            <li key={n} className="min-w-0">
              <button type="button" disabled={!reachable(st)} onClick={() => onGo(n)} aria-current={current ? "step" : undefined}
                className={`flex w-full flex-col items-center gap-1 rounded-ctl px-1 py-2 text-center transition-colors sm:flex-row sm:gap-2 sm:px-2.5 sm:text-left ${current ? "bg-brand-50" : "hover:bg-surface-2"} disabled:cursor-default disabled:hover:bg-transparent`}>
                <StepDot step={n} state={st} />
                <span className="min-w-0">
                  <span className={`block text-xs font-semibold leading-tight sm:text-sm ${st === "todo" ? "text-ink-3" : "text-ink"}`}>
                    <span className="sm:hidden">{STEP_SHORT[n]}</span><span className="hidden sm:inline">{STEP_TITLES[n]}</span>
                  </span>
                  {view.note[n] && <span className={`hidden text-xs sm:block ${st === "stale" || view.note[n]?.startsWith("Đã sửa") ? "text-warning" : "text-ink-3"}`}>{view.note[n]}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function ConfirmedSummary({ confirmed, catalog }: { confirmed: Confirmed; catalog: Catalog }) {
  const items = conditionSummary(confirmed.conditions, catalog);
  const now = useNow();
  const v = now === null ? null : validity(confirmed.expiresAt, now);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {v?.expired
          ? <Badge tone="red" icon="clock">Hết hạn {dateTime(confirmed.expiresAt)} · cần xác nhận lại</Badge>
          : <Badge tone="green" icon="checkCircle">Đã xác nhận · phiên bản {confirmed.version}</Badge>}
        {!v?.expired && <span className={v?.soon ? "font-medium text-warning" : "text-ink-3"}>Hiệu lực đến {dateTime(confirmed.expiresAt)}{v ? ` (${remainingLabel(v)})` : ""}</span>}
      </div>
      {/* Mobile: một đoạn gọn thay cho cột chip dài; từ sm: các chip */}
      <p className="leading-relaxed text-ink-2 sm:hidden">
        {items.map((i, k) => <span key={i.key}>{k > 0 && " · "}{i.label}: <b className="font-semibold text-ink">{i.value}</b></span>)}
      </p>
      <ul className="hidden flex-wrap gap-1.5 sm:flex" aria-label="Điều kiện đã xác nhận">
        {items.map((i) => (
          <li key={i.key} className="rounded-ctl bg-surface-3 px-2.5 py-1 text-ink-2">{i.label}: <b className="font-semibold text-ink">{i.value}</b></li>
        ))}
      </ul>
    </div>
  );
}

/** Báo lệnh có nhiều dịch vụ và mời lập lượt còn lại (đặc tả 4.3: mỗi lượt duyệt chi một dịch vụ). */
function TurnNotice({ turn, service, busy, onNext, nothingToPay }: {
  turn: { index: 1 | 2; next?: MandateDraft["followUp"] }; service: Service | undefined; busy: boolean; onNext: () => void;
  nothingToPay: boolean;
}) {
  const label = service ? SERVICE_LABEL[service].toLowerCase() : "dịch vụ này";
  const wrap = (n: ReactNode) => <div className="mb-4">{n}</div>;
  if (turn.index === 2) {
    return wrap(
      <Notice tone="blue" title={`Lượt 2/2: ${label}`}>Cùng địa điểm và kỳ với lượt 1.</Notice>,
    );
  }
  const next = turn.next;
  if (!next) return null;
  if (next.service === null) {
    return wrap(
      <Notice tone="amber" title="Lệnh có nhiều dịch vụ">Thẻ này chỉ cho <b>{label}</b>. Phần còn lại: giao việc riêng.</Notice>,
    );
  }
  const other = SERVICE_LABEL[next.service].toLowerCase();
  if (nothingToPay) {
    // Nút kiểm tra hóa đơn còn lại nằm ngay trong ô "Hóa đơn cần trả" bên dưới, không lặp ở đây.
    return wrap(
      <Notice tone="amber" title={`Lượt 1/2: ${label}`}>Không còn hóa đơn {label} cần trả. Lượt 2/2: {other}.</Notice>,
    );
  }
  return wrap(
    <Notice tone="amber" title={`Lượt 1/2: ${label}`}
      action={<Button size="sm" variant="secondary" busy={busy} onClick={onNext} icon={next.service}>Bỏ qua, sang lượt 2/2: {SERVICE_LABEL[next.service]}</Button>}>
      Lượt 2/2: <b>{other}</b>, duyệt và ghi nợ riêng.
    </Notice>,
  );
}

/** Điều hướng trong giao dịch: lùi một bước (giữ dữ liệu) hoặc bỏ lượt, về bước 1 với ô trống. */
function StepNav({ onBack, onRestart }: { onBack: () => void; onRestart: () => void }) {
  return (
    <div className="mt-5 flex flex-col-reverse gap-2.5 border-t border-stroke pt-4 sm:flex-row sm:justify-end">
      <Button variant="subtle" icon="reset" onClick={onRestart}>Quay lại từ đầu</Button>
      <Button variant="secondary" icon="chevronLeft" onClick={onBack}>Quay lại bước trước</Button>
    </div>
  );
}
