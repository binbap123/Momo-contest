"use client";
// Màn giao việc + ví: giao việc → xác nhận ủy quyền → chọn kết quả → duyệt thanh toán; bên cạnh là ví và lịch sử.
// Các bước đã xong thu gọn thành bản tóm tắt nhưng vẫn mount (giữ form, lựa chọn, đơn và polling MoMo).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Catalog, Conditions, Confirmed, MandateDraft, Order, SearchResult, Service, SessionState } from "./types";
import { FIELD_LABEL, SERVICE_LABEL, dateTime, vnd } from "./format";
import { api } from "./api";
import { MandateCard } from "./MandateCard";
import { SearchResults } from "./SearchResults";
import { OrderPanel } from "./OrderPanel";
import { HistoryPanel } from "./HistoryPanel";
import { Badge, Button, Drawer, Notice, Spinner, StepDot, StepSection, scrollToEl } from "./ui";
import { Icon, ServiceIcon, servicesOfIcon } from "./icons";
import { STEP_TITLES, flowView, reachable, remainingLabel, validity, type StepId } from "./flow";
import { useNow } from "./useNow";
import { conditionSummary } from "./conditions";
import { ScenarioGuide } from "./ScenarioGuide";

const SESSION_KEY = "vi-uy-quyen:session";
const MAX_TEXT = 500;

function readStored(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}
function store(id: string) {
  try { localStorage.setItem(SESSION_KEY, id); } catch { /* chế độ riêng tư: phiên chỉ sống trong tab */ }
}

const ALL_OPEN: Record<StepId, boolean> = { 1: true, 2: true, 3: true, 4: true };

export function WalletApp({ catalog }: { catalog: Catalog }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [state, setState] = useState<SessionState | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [toolsMsg, setToolsMsg] = useState<string | null>(null);

  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<{ message: string; manual: boolean } | null>(null);

  const [flow, setFlow] = useState(0); // đổi khi giao việc mới để dựng lại các thẻ bên dưới
  const [draft, setDraft] = useState<MandateDraft | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<{ message: string; keys: string[] } | null>(null);
  const [mandateDirty, setMandateDirty] = useState(false);

  const [search, setSearch] = useState<SearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const [order, setOrder] = useState<Order | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  // Lệnh "đóng cả điện lẫn nước" (đặc tả 4.3): mỗi giấy ủy quyền một dịch vụ, ví mời lập lượt thứ hai cho dịch vụ còn lại.
  const [turn, setTurn] = useState<{ index: 1 | 2; next?: MandateDraft["followUp"]; text: string } | null>(null);

  // Trình bày: bước nào đang mở, ngăn kéo lịch sử (mobile) và công cụ thử nghiệm.
  const [open, setOpen] = useState<Record<StepId, boolean>>(ALL_OPEN);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);

  /** Mở một bước và cuộn tới (sau khi React vẽ xong). */
  const goStep = useCallback((n: StepId, patch: Partial<Record<StepId, boolean>> = {}) => {
    setOpen((o) => ({ ...o, ...patch, [n]: true }));
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToEl(document.getElementById(`step-${n}`))));
  }, []);

  // ------------------------------------------------------------ Phiên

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

  function clearFlow() {
    setFlow((f) => f + 1);
    setDraft(null); setConfirmed(null); setConfirmError(null); setMandateDirty(false);
    setSearch(null); setSearchError(null); setSelected(null);
    setOrder(null); setOrderError(null);
    setOpen(ALL_OPEN);
  }

  async function resetSession() {
    if (!sessionId) return;
    setResetting(true);
    setToolsMsg(null);
    const r = await api("/api/session/reset", { sessionId });
    setResetting(false);
    if ("error" in (r as object)) { setSessionError((r as { error: string }).error); return; }
    clearFlow();
    setTurn(null);
    await refresh(sessionId);
    setToolsMsg("Đã đặt lại dữ liệu mẫu của phiên này.");
  }

  // ------------------------------------------------------------ Luồng

  async function submit() {
    if (!sessionId || !text.trim()) return;
    setParsing(true);
    setParseError(null);
    const r = await api<MandateDraft>("/api/mandate/parse", { sessionId, text: text.trim() });
    setParsing(false);
    if ("error" in r) { setParseError({ message: r.error, manual: r.fallback === "manual" }); return; }
    clearFlow();
    setDraft(r);
    setTurn(r.followUp ? { index: 1, next: r.followUp, text: text.trim() } : null);
    goStep(2, { 1: false });
  }

  async function manual(service: Service) {
    if (!sessionId) return;
    setParsing(true);
    const r = await api<MandateDraft>("/api/mandate/manual", { sessionId, service, text: text.trim() });
    setParsing(false);
    if ("error" in r) { setParseError({ message: r.error, manual: true }); return; }
    setParseError(null);
    clearFlow();
    setDraft(r);
    setTurn(null);
    goStep(2, { 1: false });
  }

  /** Lượt 2/2 của lệnh điện + nước: cùng địa điểm và kỳ, hóa đơn chọn sẵn; không gọi Gemini lần nữa. */
  async function nextTurn() {
    const next = turn?.next;
    if (!sessionId || !turn || !next || next.service === null) return;
    setParsing(true);
    const r = await api<MandateDraft>("/api/mandate/manual", { sessionId, service: next.service, text: turn.text,
      prefill: { placeId: next.placeId, period: next.period ?? null } });
    setParsing(false);
    if ("error" in r) { setParseError({ message: r.error, manual: true }); return; }
    setParseError(null);
    clearFlow();
    setDraft(r);
    setTurn({ index: 2, text: turn.text });
    goStep(2, { 1: false });
  }

  const pendingNext = turn?.index === 1 && turn.next?.service ? turn.next.service : null;
  const nextPlaceId = turn?.next?.service ? turn.next.placeId : undefined;
  const nextPlace = nextPlaceId ? catalog.places.find((p) => p.id === nextPlaceId)?.label.split(" · ")[0] : undefined;

  async function confirm(conditions: Conditions) {
    if (!sessionId || !draft) return;
    setConfirming(true);
    setConfirmError(null);
    const r = await api<Confirmed>("/api/mandate/confirm", { sessionId, mandateId: draft.mandateId, conditions });
    setConfirming(false);
    if ("error" in r) {
      // Zod trả đường dẫn kèm tiền tố "conditions." (body route confirm); bỏ tiền tố để ra tên trường dễ đọc.
      const paths = (r.issues ?? []).map((raw) => raw.replace(/^conditions\./, ""));
      const fields = [...new Set(paths.map((p) => FIELD_LABEL[p] ?? FIELD_LABEL[p.split(".")[0]] ?? p))];
      setConfirmError({ message: fields.length ? `Còn thiếu hoặc chưa hợp lệ: ${fields.join(", ")}.` : r.error, keys: paths });
      return;
    }
    setConfirmed(r);
    setSearch(null); setSelected(null); setOrder(null); setOrderError(null);
    goStep(3, { 2: false, 4: true });
    const service = r.conditions.service as Service;
    if (catalog.services.includes(service)) await runSearch(r.mandateId);
  }

  async function runSearch(mandateId: string) {
    if (!sessionId) return;
    setSearching(true);
    setSearchError(null);
    const r = await api<SearchResult>("/api/search", { sessionId, mandateId });
    setSearching(false);
    if ("error" in r) { setSearchError(r.error); return; }
    setSearch(r);
    const pick = r.recommendedId ?? (r.status === "found" ? r.options[0]?.id : null) ?? null;
    setSelected(pick);
  }

  async function createOrder() {
    if (!sessionId || !confirmed || !selected) return;
    setOrdering(true);
    setOrderError(null);
    const r = await api<Order>("/api/order", { sessionId, mandateId: confirmed.mandateId, optionId: selected });
    setOrdering(false);
    if ("error" in r) { setOrderError(r.error); return; }
    setOrder(r);
    goStep(4, { 3: false });
  }

  function newTask() {
    clearFlow();
    setTurn(null);
    setText("");
    setParseError(null);
    requestAnimationFrame(() => { scrollToEl(document.getElementById("step-1")); inputRef.current?.focus({ preventScroll: true }); });
  }

  const service = (confirmed?.conditions.service ?? draft?.conditions.service) as Service | undefined;
  const walletChange = useCallback(() => { if (sessionId) void refresh(sessionId); }, [sessionId, refresh]);

  // ------------------------------------------------------------ Trình bày

  const paid = !!order && !!state?.receipts.some((r) => r.orderId === order.id);
  const now = useNow();
  const mandateExpired = !!confirmed && now !== null && validity(confirmed.expiresAt, now).expired;
  const view = flowView({ hasDraft: !!draft, confirmed: !!confirmed, dirty: mandateDirty, hasResults: !!confirmed, hasOrder: !!order, paid });
  const toggle = (n: StepId) => setOpen((o) => ({ ...o, [n]: !o[n] }));
  const staleNote = confirmed && mandateDirty
    ? `Bạn vừa sửa giấy ủy quyền. Kết quả bên dưới theo phiên bản ${confirmed.version} đã xác nhận trước đó; hãy xác nhận lại để ví tìm theo điều kiện mới.`
    : null;
  const showOf = (id: string | null) => (id ? id.split(":")[0] : null);
  const selectedOpt = search?.options.find((o) => (service === "movie" ? showOf(selected) === String(o.data.showId)
    : service === "bus" ? showOf(selected) === String(o.data.tripId) : o.id === selected));
  const movieSeats = (service === "movie" || service === "bus") && selected?.includes(":") ? selected.split(":")[1].split("+").join(", ") : "";
  const receipts = state?.receipts.length ?? 0;
  const blocks = state?.blocks.length ?? 0;
  const closeHistory = useCallback(() => setHistoryOpen(false), []);
  const closeTools = useCallback(() => setToolsOpen(false), []);

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-30 border-b border-stroke bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2.5 px-4 sm:gap-3">
          <div aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-sm font-bold text-white shadow-e2 sm:size-10 sm:text-base">Ví</div>
          <div className="min-w-0 flex-1">
            <h1 className="whitespace-nowrap text-base font-bold leading-tight text-ink">Ví Ủy Quyền</h1>
            <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-warning">
              <Icon name="beaker" className="size-3.5" />
              <span className="sm:hidden">Thử nghiệm</span><span className="hidden sm:inline">Môi trường thử nghiệm · dữ liệu hư cấu</span>
            </span>
          </div>
          <div className="text-right" aria-live="polite">
            <div className="text-xs text-ink-3"><span className="sm:hidden">Số dư</span><span className="hidden sm:inline">Số dư thử nghiệm</span></div>
            <div className="money text-base font-bold leading-tight text-ink sm:text-lg">{state ? vnd(state.balanceVnd) : "…"}</div>
          </div>
          <div className="relative lg:hidden">
            <Button variant="subtle" icon="receipt" compact onClick={() => setHistoryOpen(true)} ariaExpanded={historyOpen}
              ariaLabel={`Lịch sử: ${receipts} biên nhận, ${blocks} lần chặn`}>
              <span className="hidden sm:inline">Lịch sử</span>
            </Button>
            {receipts + blocks > 0 && (
              <span aria-hidden className="pointer-events-none absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-brand-600 px-1 text-center text-[11px] font-semibold leading-5 text-white">{receipts + blocks}</span>
            )}
          </div>
          <Button variant="subtle" icon="beaker" compact onClick={() => setToolsOpen(true)} ariaExpanded={toolsOpen} ariaLabel="Công cụ thử nghiệm">
            <span className="hidden md:inline">Công cụ</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-6 px-4 py-5 sm:py-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {sessionError && (
            <Notice tone="red" live="assertive" action={<Button size="sm" variant="secondary" icon="add" onClick={createSession}>Tạo phiên mới</Button>}>{sessionError}</Notice>
          )}

          <Stepper view={view} onGo={(n) => goStep(n)} />

          <StepSection step={1} title={open[1] || !draft ? "Bạn muốn làm gì hôm nay?" : "Yêu cầu của bạn"} state={view.states[1]}
            open={open[1] || !draft} onToggle={draft ? () => toggle(1) : undefined} toggleLabels={["Thu gọn", "Sửa yêu cầu"]}
            summary={draft && <p className="text-[15px] leading-relaxed text-ink">“{draft.rawText || "(nhập tay)"}”</p>}>
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <p className="text-[15px] text-ink-2">Gõ việc cần làm bằng tiếng Việt. Ví lập giấy ủy quyền để bạn kiểm tra, rồi chỉ trả khi đơn cuối khớp và bạn bấm duyệt.</p>
              <div>
                <label htmlFor="task-text" className="mb-1.5 block text-sm font-medium text-ink-2">Yêu cầu của bạn</label>
                <textarea id="task-text" ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={MAX_TEXT}
                  aria-describedby="task-hint"
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }}
                  placeholder="Ví dụ: Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026, tối đa 600.000đ."
                  className="field resize-none text-base leading-relaxed" />
                <div id="task-hint" className="mt-1 flex justify-between gap-3 text-xs text-ink-3">
                  <span>Ctrl + Enter để gửi nhanh</span>
                  <span className="money">{text.length}/{MAX_TEXT}</span>
                </div>
              </div>

              <fieldset>
                <legend className="mb-2 text-sm font-medium text-ink-2">Hoặc bắt đầu từ câu mẫu</legend>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {catalog.samples.map((s) => {
                    const on = text === s.text;
                    return (
                      <button key={s.label} type="button" title={s.text} aria-pressed={on}
                        onClick={() => { setText(s.text); inputRef.current?.focus(); }}
                        className={`flex flex-col items-start gap-2 rounded-ctl-lg border p-3 text-left transition-[border-color,background-color,box-shadow] hover:border-brand-500 hover:shadow-e4 ${on ? "border-brand-600 bg-brand-50/60" : "border-stroke bg-surface"}`}>
                        <span className="flex gap-1">{servicesOfIcon(s.icon, s.service).map((x) => <ServiceIcon key={x} service={x} />)}</span>
                        <span className="text-sm font-semibold text-ink">{s.label}</span>
                        <span className="line-clamp-2 text-xs text-ink-3">{s.text}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <Button type="submit" size="lg" icon="send" busy={parsing} disabled={!sessionId || !text.trim()}>Giao việc</Button>
              </div>

              {parseError && (
                <Notice tone={parseError.manual ? "amber" : "red"} live="assertive"
                  title={parseError.manual ? "Chưa tách được lệnh bằng AI" : undefined}
                  action={parseError.manual ? (
                    <>
                      <span className="w-full text-sm font-medium text-ink-2">Nhập tay giấy ủy quyền cho:</span>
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

              <HowItWorks />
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
                next={pendingNext ? { label: `Kiểm tra hóa đơn ${SERVICE_LABEL[pendingNext].toLowerCase()}${nextPlace ? ` ${nextPlace}` : ""}`,
                  service: pendingNext, onClick: nextTurn, busy: parsing } : undefined} />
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
              {!catalog.services.includes(service) && <Notice tone="blue">{SERVICE_LABEL[service]} chưa nối vào bước tìm. Hãy thử vé xe, tiền điện, tiền nước hoặc gói data.</Notice>}
              {searching && !search && (
                <div role="status" className="space-y-3">
                  <div className="flex items-center gap-2 text-sm text-ink-2"><Spinner label="AI đang tìm kết quả theo giấy ủy quyền…" /></div>
                  <div className="h-24 animate-pulse rounded-ctl-lg bg-surface-3" />
                </div>
              )}
              {searchError && <Notice tone="red" live="assertive">{searchError}</Notice>}
              {search && (
                <SearchResults service={service} result={search} selected={selected} onSelect={setSelected}
                  onCreate={createOrder} busy={ordering} ordered={order !== null} locked={staleNote} />
              )}
              {orderError && <div className="mt-3"><Notice tone="red" live="assertive">{orderError}</Notice></div>}
            </StepSection>
          )}

          {order && service && sessionId && (
            <StepSection step={4} title={STEP_TITLES[4]} state={view.states[4]} open={open[4]}>
              <OrderPanel key={order.id} sessionId={sessionId} initial={order} service={service} catalog={catalog}
                onWalletChange={walletChange} mandateDirty={mandateDirty} mandateExpired={mandateExpired} />
              <div className="mt-5 flex flex-col-reverse gap-2.5 border-t border-stroke pt-4 sm:flex-row sm:justify-end">
                <Button variant="secondary" icon="add" onClick={newTask}>Giao việc mới</Button>
                {pendingNext && (
                  <Button busy={parsing} onClick={nextTurn} icon={pendingNext}>Lập lượt 2/2: {SERVICE_LABEL[pendingNext]}</Button>
                )}
              </div>
            </StepSection>
          )}
        </div>

        {/* Cột ví và lịch sử: cạnh bên trên desktop, ngăn kéo trên mobile (cùng một bản, không mount lại) */}
        <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto lg:pb-2">
          <Drawer open={historyOpen} onClose={closeHistory} title="Ví và lịch sử" icon="receipt" desktopStatic label="Ví và lịch sử">
            <div className="space-y-4">
              <WalletCard balance={state?.balanceVnd} />
              <HistoryPanel state={state} catalog={catalog} />
            </div>
          </Drawer>
        </aside>
      </main>

      <Drawer open={toolsOpen} onClose={closeTools} title="Công cụ thử nghiệm" icon="beaker"
        description="Dành cho người chạy thử và giám khảo. Mọi dữ liệu là hư cấu.">
        <DemoTools sessionId={sessionId} resetting={resetting} message={toolsMsg} catalog={catalog}
          onFill={(t) => {
            // Điền câu của ca thử vào ô giao việc; đóng ngăn kéo rồi mới focus (ngăn kéo trả focus về nút mở khi đóng).
            setText(t);
            setParseError(null);
            setOpen((o) => ({ ...o, 1: true }));
            setToolsOpen(false);
            setTimeout(() => { scrollToEl(document.getElementById("step-1")); inputRef.current?.focus({ preventScroll: true }); }, 80);
          }}
          onReset={resetSession} onNewSession={() => { setToolsMsg(null); clearFlow(); void createSession().then(() => setToolsMsg("Đã tạo phiên mới.")); }} />
      </Drawer>
    </div>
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
                  <span className={`block text-xs font-semibold leading-tight sm:text-sm ${st === "todo" ? "text-ink-3" : "text-ink"}`}>{STEP_TITLES[n]}</span>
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
          ? <Badge tone="red" icon="clock">Đã hết hạn lúc {dateTime(confirmed.expiresAt)} · mở để xác nhận lại</Badge>
          : <Badge tone="green" icon="checkCircle">Đã xác nhận · phiên bản {confirmed.version}</Badge>}
        {!v?.expired && <span className={v?.soon ? "font-medium text-warning" : "text-ink-3"}>Hiệu lực đến {dateTime(confirmed.expiresAt)}{v ? ` (${remainingLabel(v)})` : ""}</span>}
      </div>
      <ul className="flex flex-wrap gap-1.5" aria-label="Điều kiện đã xác nhận">
        {items.map((i) => (
          <li key={i.key} className="rounded-ctl bg-surface-3 px-2.5 py-1 text-ink-2">{i.label}: <b className="font-semibold text-ink">{i.value}</b></li>
        ))}
      </ul>
    </div>
  );
}

function WalletCard({ balance }: { balance: number | undefined }) {
  return (
    <section className="rounded-card border border-stroke bg-surface p-4 shadow-e2" aria-label="Số dư">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><Icon name="wallet" /></span>
        <div>
          <div className="text-sm text-ink-3">Số dư thử nghiệm</div>
          <div className="money text-2xl font-bold text-ink">{balance === undefined ? "…" : vnd(balance)}</div>
        </div>
      </div>
      <p className="mt-2.5 text-sm text-ink-3">Không dùng tiền thật. Mỗi biên nhận ghi rõ nguồn tiền: ví thử nghiệm hoặc MoMo sandbox.</p>
    </section>
  );
}

function DemoTools({ sessionId, resetting, message, catalog, onFill, onReset, onNewSession }: {
  sessionId: string | null; resetting: boolean; message: string | null; catalog: Catalog; onFill: (text: string) => void;
  onReset: () => void; onNewSession: () => void;
}) {
  return (
    <div className="space-y-4">
      <section className="rounded-card border border-stroke bg-surface p-4">
        <div className="flex items-center gap-2">
          <span className={`size-2 rounded-full ${sessionId ? "bg-success" : "bg-stroke-strong"}`} aria-hidden />
          <span className="font-semibold text-ink">Phiên thử nghiệm</span>
          <span className="ml-auto font-mono text-sm text-ink-3">{sessionId ? sessionId.slice(0, 8) : "đang tạo…"}</span>
        </div>
        <p className="mt-1.5 text-sm text-ink-3">Mỗi phiên có ví và dữ liệu mẫu riêng (hư cấu), lưu trên trình duyệt này.</p>
      </section>
      <section className="space-y-2.5 rounded-card border border-stroke bg-surface p-4">
        <h3 className="flex items-center gap-2 font-semibold text-ink"><Icon name="reset" className="size-[18px] text-ink-3" />Đặt lại dữ liệu mẫu</h3>
        <p className="text-sm text-ink-2">Giữ <b>phiên này</b>. Đưa số dư về {vnd(5_000_000)}, nạp lại công nợ điện/nước và ghế trống; xóa biên nhận, nhật ký chặn và các đơn của phiên.</p>
        <Button variant="secondary" icon="reset" busy={resetting} disabled={!sessionId} onClick={onReset}>Đặt lại dữ liệu mẫu</Button>
      </section>
      {message && <Notice tone="green" live="polite">{message}</Notice>}
      <ScenarioGuide catalog={catalog} onFill={onFill} />
      <section className="space-y-2.5 rounded-card border border-stroke bg-surface p-4">
        <h3 className="flex items-center gap-2 font-semibold text-ink"><Icon name="add" className="size-[18px] text-ink-3" />Phiên mới</h3>
        <p className="text-sm text-ink-2">Tạo <b>một ví thử nghiệm khác</b> với dữ liệu ban đầu. Phiên hiện tại không bị xóa, chỉ không dùng nữa trên trình duyệt này.</p>
        <Button variant="secondary" icon="add" onClick={onNewSession}>Tạo phiên mới</Button>
      </section>
    </div>
  );
}

function HowItWorks() {
  const steps: [string, string][] = [
    ["Giao việc", "Gõ lời dặn tiếng Việt: mua vé xe, vé phim, đóng tiền điện, nước hay mua gói data."],
    ["Xác nhận ủy quyền", "AI lập giấy ủy quyền. Bạn kiểm tra, sửa từng điều kiện rồi xác nhận. Xác nhận chưa trừ tiền."],
    ["Chọn kết quả", "AI tìm chuyến, suất chiếu, tra hóa đơn hoặc chọn gói, và cho biết vì sao phù hợp hay bị loại."],
    ["Duyệt thanh toán", "Bộ kiểm tra bằng code đối chiếu đơn cuối. Chỉ đơn KHỚP mới được trả, và chỉ khi bạn bấm duyệt."],
  ];
  return (
    <details className="group rounded-ctl-lg border border-stroke bg-surface-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-3 text-sm font-medium text-ink-2 [&::-webkit-details-marker]:hidden">
        <Icon name="info" className="size-[18px] text-ink-3" />
        <span className="flex-1">Cách hoạt động</span>
        <Icon name="chevronDown" className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 px-3.5 pb-3.5">
        <ol className="grid gap-2.5 sm:grid-cols-2">
          {steps.map(([t, d], i) => (
            <li key={t} className="rounded-ctl-lg border border-stroke bg-surface p-3">
              <div className="text-xs font-semibold text-brand-700">Bước {i + 1}</div>
              <div className="font-semibold text-ink">{t}</div>
              <p className="mt-0.5 text-sm text-ink-2">{d}</p>
            </li>
          ))}
        </ol>
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink-3">
          <li>Câu mẫu giữ nguyên văn dùng kết quả tách lệnh lưu sẵn, không tốn lượt gọi AI. Sửa câu thì AI tách lại.</li>
          <li>Mỗi phiên có giới hạn lượt gọi AI. Khi AI không dùng được, bạn vẫn nhập tay giấy ủy quyền được.</li>
          <li>Lời dặn tối đa {MAX_TEXT} ký tự.</li>
        </ul>
      </div>
    </details>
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
      <Notice tone="blue" title="Lượt 2/2">
        {label[0].toUpperCase() + label.slice(1)} cho cùng địa điểm và kỳ đã nói ở lượt trước. Kiểm tra hóa đơn được chọn sẵn rồi xác nhận.
      </Notice>,
    );
  }
  const next = turn.next;
  if (!next) return null;
  if (next.service === null) {
    return wrap(
      <Notice tone="amber" title="Lệnh có nhiều dịch vụ">
        Mỗi giấy ủy quyền chỉ trả một dịch vụ: thẻ này lập cho <b>{label}</b>. Phần còn lại, hãy giao việc riêng sau khi xong lượt này.
      </Notice>,
    );
  }
  const other = SERVICE_LABEL[next.service].toLowerCase();
  if (nothingToPay) {
    // Nút kiểm tra hóa đơn còn lại nằm ngay trong ô "Hóa đơn cần trả" bên dưới, không lặp ở đây.
    return wrap(
      <Notice tone="amber" title={`Lượt 1/2: ${label}`}>
        Lệnh của bạn có cả <b>{label}</b> và <b>{other}</b>, ví trả lần lượt từng khoản.
        Khoản 1/2 ({label}) <b>không còn hóa đơn nào cần trả</b>. Xem bên dưới và bấm kiểm tra hóa đơn {other}.
      </Notice>,
    );
  }
  return wrap(
    <Notice tone="amber" title={`Lượt 1/2: ${label}`}
      action={<Button size="sm" variant="secondary" busy={busy} onClick={onNext} icon={next.service}>Không trả lượt này, chuyển sang lượt 2/2: {SERVICE_LABEL[next.service]}</Button>}>
      Lệnh của bạn có cả <b>{label}</b> và <b>{other}</b>. Mỗi giấy ủy quyền chỉ trả một dịch vụ,
      nên ví tách thành <b>hai lượt duyệt chi riêng</b>, mỗi lượt kiểm tra và ghi nợ riêng. Trả xong lượt này, bấm nút lập lượt 2/2 ở cuối đơn.
    </Notice>,
  );
}
