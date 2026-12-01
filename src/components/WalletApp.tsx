"use client";
// Màn giao việc + ví: giao việc → thẻ ủy quyền → kết quả AI → đơn cuối, bảng nhà cung cấp và duyệt chi; bên cạnh là ví và lịch sử.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Catalog, Conditions, Confirmed, MandateDraft, Order, SearchResult, Service, SessionState } from "./types";
import { FIELD_LABEL, SERVICE_ICON, SERVICE_LABEL, vnd } from "./format";
import { api } from "./api";
import { MandateCard } from "./MandateCard";
import { SearchResults } from "./SearchResults";
import { OrderPanel } from "./OrderPanel";
import { HistoryPanel } from "./HistoryPanel";
import { Button, Card, Notice } from "./ui";

const SESSION_KEY = "vi-uy-quyen:session";

function readStored(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}
function store(id: string) {
  try { localStorage.setItem(SESSION_KEY, id); } catch { /* chế độ riêng tư: phiên chỉ sống trong tab */ }
}

export function WalletApp({ catalog }: { catalog: Catalog }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [state, setState] = useState<SessionState | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<{ message: string; manual: boolean } | null>(null);

  const [flow, setFlow] = useState(0); // đổi khi giao việc mới để dựng lại các thẻ bên dưới
  const [draft, setDraft] = useState<MandateDraft | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const [search, setSearch] = useState<SearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const [order, setOrder] = useState<Order | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);

  // Lệnh "đóng cả điện lẫn nước" (đặc tả 4.3): mỗi giấy ủy quyền một dịch vụ, ví mời lập lượt thứ hai cho dịch vụ còn lại.
  const [turn, setTurn] = useState<{ index: 1 | 2; next?: MandateDraft["followUp"]; text: string } | null>(null);

  const inputRef = useRef<HTMLTextAreaElement>(null);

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
    setDraft(null); setConfirmed(null); setConfirmError(null);
    setSearch(null); setSearchError(null); setSelected(null);
    setOrder(null); setOrderError(null);
  }

  async function resetSession() {
    if (!sessionId) return;
    setResetting(true);
    const r = await api("/api/session/reset", { sessionId });
    setResetting(false);
    if ("error" in (r as object)) { setSessionError((r as { error: string }).error); return; }
    clearFlow();
    setTurn(null);
    await refresh(sessionId);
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
    window.scrollTo({ top: 0, behavior: "smooth" });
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
      const fields = [...new Set((r.issues ?? []).map((raw) => raw.replace(/^conditions\./, ""))
        .map((p) => FIELD_LABEL[p] ?? FIELD_LABEL[p.split(".")[0]] ?? p))];
      setConfirmError(fields.length ? `Còn thiếu hoặc chưa hợp lệ: ${fields.join(", ")}.` : r.error);
      return;
    }
    setConfirmed(r);
    setSearch(null); setSelected(null); setOrder(null); setOrderError(null);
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
  }

  const service = (confirmed?.conditions.service ?? draft?.conditions.service) as Service | undefined;
  const walletChange = useCallback(() => { if (sessionId) void refresh(sessionId); }, [sessionId, refresh]);

  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b border-brand-700/20 bg-brand-600 text-white shadow-sm">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/15 text-lg font-bold">Ví</div>
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold leading-tight">Ví Ủy Quyền</h1>
            <p className="truncate text-xs text-white/75">Ví chỉ trả khi đơn cuối khớp giấy ủy quyền và bạn bấm duyệt</p>
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wide text-white/70">Số dư thử nghiệm</div>
            <div className="text-lg font-bold tabular-nums">{state ? vnd(state.balanceVnd) : "…"}</div>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-5 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {sessionError && <Notice tone="red">{sessionError} <button className="underline" onClick={createSession}>Tạo phiên mới</button></Notice>}

          <Card step={1} title="Giao việc cho AI">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={500}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }}
                placeholder="Ví dụ: Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026, tối đa 600.000đ."
                className="field resize-none text-base leading-relaxed" />
              <div className="flex flex-wrap gap-2">
                {catalog.samples.map((s) => (
                  <button key={s.label} type="button" title={s.text}
                    onClick={() => { setText(s.text); inputRef.current?.focus(); }}
                    className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700 transition hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700">
                    {s.icon ?? SERVICE_ICON[s.service]} {s.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <p className="mr-auto text-xs text-zinc-500">Bấm câu mẫu để điền, sửa tùy ý rồi gửi. Câu mẫu giữ nguyên không tốn lượt gọi AI.</p>
                <Button type="submit" busy={parsing} disabled={!sessionId || !text.trim()}>Giao việc</Button>
              </div>
              {parseError && (
                <Notice tone={parseError.manual ? "amber" : "red"}>
                  <div>{parseError.message}</div>
                  {parseError.manual && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <span className="text-xs">Nhập tay cho:</span>
                      {(Object.keys(SERVICE_LABEL) as Service[]).map((s) => (
                        <Button key={s} size="sm" variant="secondary" onClick={() => manual(s)}>{SERVICE_ICON[s]} {SERVICE_LABEL[s]}</Button>
                      ))}
                    </div>
                  )}
                </Notice>
              )}
            </form>
          </Card>

          {draft && sessionId && (
            <Card step={2} title="Giấy ủy quyền" aside={service && <span className="text-sm text-zinc-500">{SERVICE_ICON[service]} {SERVICE_LABEL[service]}</span>}>
              {turn && <TurnNotice turn={turn} service={draft.conditions.service as Service | undefined} busy={parsing} onNext={nextTurn}
                nothingToPay={!!draft.billNotice?.nothingToPay} />}
              <MandateCard key={`${flow}-${draft.mandateId}`} draft={draft} confirmed={confirmed} catalog={catalog} sessionId={sessionId}
                busy={confirming} error={confirmError} onConfirm={confirm}
                next={pendingNext ? { label: `${SERVICE_ICON[pendingNext]} Kiểm tra hóa đơn ${SERVICE_LABEL[pendingNext].toLowerCase()}${nextPlace ? ` ${nextPlace}` : ""}`,
                  onClick: nextTurn, busy: parsing } : undefined} />
            </Card>
          )}

          {confirmed && service && (
            <Card step={3} title="Kết quả AI tìm được" aside={search && !order && (
              <Button size="sm" variant="ghost" busy={searching} onClick={() => runSearch(confirmed.mandateId)}>Tìm lại</Button>
            )}>
              {!catalog.services.includes(service) && <Notice tone="blue">{SERVICE_LABEL[service]} chưa nối vào bước tìm. Hãy thử vé xe, tiền điện, tiền nước hoặc gói data.</Notice>}
              {searching && !search && <div className="h-24 animate-pulse rounded-xl bg-zinc-100" />}
              {searchError && <Notice tone="red">{searchError}</Notice>}
              {search && (
                <SearchResults service={service} result={search} selected={selected} onSelect={setSelected}
                  onCreate={createOrder} busy={ordering} ordered={order !== null} />
              )}
              {orderError && <div className="mt-3"><Notice tone="red">{orderError}</Notice></div>}
            </Card>
          )}

          {order && service && sessionId && (
            <Card step={4} title="Đơn cuối và duyệt chi">
              <OrderPanel key={order.id} sessionId={sessionId} initial={order} service={service} catalog={catalog} onWalletChange={walletChange} />
              <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-zinc-100 pt-4">
                {pendingNext && (
                  <Button busy={parsing} onClick={nextTurn}>{SERVICE_ICON[pendingNext]} Lập lượt 2/2: {SERVICE_LABEL[pendingNext]}</Button>
                )}
                <Button variant="secondary" onClick={() => { clearFlow(); setTurn(null); setText(""); window.scrollTo({ top: 0, behavior: "smooth" }); inputRef.current?.focus(); }}>
                  Giao việc mới
                </Button>
              </div>
            </Card>
          )}

          {!draft && <HowItWorks />}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-emerald-500" aria-hidden />
              <span className="text-sm font-semibold">Phiên thử nghiệm</span>
              <span className="ml-auto font-mono text-xs text-zinc-500">{sessionId ? sessionId.slice(0, 8) : "đang tạo…"}</span>
            </div>
            <p className="mt-1.5 text-xs text-zinc-500">Mỗi phiên có ví và dữ liệu mẫu riêng (hư cấu). Đặt lại để về số dư {vnd(5_000_000)} và công nợ ban đầu.</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="secondary" busy={resetting} disabled={!sessionId} onClick={resetSession}>Đặt lại dữ liệu mẫu</Button>
              <Button size="sm" variant="ghost" onClick={() => { clearFlow(); void createSession(); }}>Phiên mới</Button>
            </div>
          </section>
          <HistoryPanel state={state} catalog={catalog} />
        </aside>
      </main>
    </div>
  );
}

function HowItWorks() {
  const steps = [
    ["Giao việc", "Gõ lời dặn tiếng Việt: mua vé xe, đóng tiền điện, nước hay mua gói data."],
    ["Xác nhận ủy quyền", "AI lập giấy ủy quyền. Bạn kiểm tra, sửa từng điều kiện rồi xác nhận."],
    ["Xem kết quả", "AI tìm chuyến, tra hóa đơn, chọn gói và cho biết vì sao phù hợp hay bị loại."],
    ["Duyệt chi", "Bộ kiểm tra bằng code đối chiếu đơn cuối. Chỉ đơn KHỚP mới được trả, và chỉ khi bạn bấm duyệt."],
  ];
  return (
    <section className="grid gap-3 sm:grid-cols-2">
      {steps.map(([t, d], i) => (
        <div key={t} className="rounded-2xl border border-zinc-200 bg-white p-4">
          <div className="text-xs font-semibold text-brand-600">Bước {i + 1}</div>
          <div className="mt-0.5 font-semibold">{t}</div>
          <p className="mt-1 text-sm text-zinc-600">{d}</p>
        </div>
      ))}
    </section>
  );
}

/** Báo lệnh có nhiều dịch vụ và mời lập lượt còn lại (đặc tả 4.3: mỗi lượt duyệt chi một dịch vụ). */
function TurnNotice({ turn, service, busy, onNext, nothingToPay }: {
  turn: { index: 1 | 2; next?: MandateDraft["followUp"] }; service: Service | undefined; busy: boolean; onNext: () => void;
  nothingToPay: boolean;
}) {
  const label = service ? SERVICE_LABEL[service].toLowerCase() : "dịch vụ này";
  if (turn.index === 2) {
    return (
      <div className="mb-4"><Notice tone="blue">
        <b>Lượt 2/2:</b> {label} cho cùng địa điểm và kỳ đã nói ở lượt trước. Kiểm tra hóa đơn được chọn sẵn rồi xác nhận.
      </Notice></div>
    );
  }
  const next = turn.next;
  if (!next) return null;
  if (next.service === null) {
    return (
      <div className="mb-4"><Notice tone="amber">
        Lệnh của bạn có nhiều dịch vụ. Mỗi giấy ủy quyền chỉ trả một dịch vụ: thẻ này lập cho <b>{label}</b>.
        Phần còn lại, hãy giao việc riêng sau khi xong lượt này.
      </Notice></div>
    );
  }
  if (nothingToPay) {
    // Nút kiểm tra hóa đơn còn lại nằm ngay trong ô "Hóa đơn cần trả" bên dưới, không lặp ở đây.
    return (
      <div className="mb-4"><Notice tone="amber">
        Lệnh của bạn có cả <b>{label}</b> và <b>{SERVICE_LABEL[next.service].toLowerCase()}</b>, ví trả lần lượt từng khoản.
        Khoản 1/2 ({label}) <b>không còn hóa đơn nào cần trả</b>. Xem bên dưới và bấm kiểm tra hóa đơn {SERVICE_LABEL[next.service].toLowerCase()}.
      </Notice></div>
    );
  }
  return (
    <div className="mb-4"><Notice tone="amber">
      <div>
        Lệnh của bạn có cả <b>{label}</b> và <b>{SERVICE_LABEL[next.service].toLowerCase()}</b>. Mỗi giấy ủy quyền chỉ trả một dịch vụ,
        nên ví tách thành <b>hai lượt duyệt chi riêng</b>, mỗi lượt kiểm tra và ghi nợ riêng. Đây là <b>lượt 1/2</b>;
        trả xong, bấm nút lập lượt 2/2 ở cuối đơn.
      </div>
      <div className="mt-2">
        <Button size="sm" variant="secondary" busy={busy} onClick={onNext}>
          {SERVICE_ICON[next.service]} Không trả lượt này, chuyển sang lượt 2/2: {SERVICE_LABEL[next.service]}
        </Button>
      </div>
    </Notice></div>
  );
}
