"use client";
// Thẻ ủy quyền (đặc tả mục 7.2): điều kiện đã hiểu, trường thiếu (đỏ), trường code tự hiểu (vàng), câu hỏi làm rõ, nút xác nhận.
// Chia "Thông tin chính" và "Tùy chọn bổ sung"; nhóm có trường thiếu/lỗi tự mở và focus tới trường lỗi.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Catalog, Choice, Conditions, Confirmed, MandateDraft, Service, CardEdits } from "./types";
import { FIELD_LABEL, SERVICE_LABEL, budgetLabel, dateTime, dayLabel, escalateLabel, vnd } from "./format";
import { PriceInput } from "./PriceInput";
import { PriceCond, type PriceDraft } from "@/core/price";
import { Badge, Button, Notice, SectionTitle, scrollToEl } from "./ui";
import { Icon, ServiceIcon } from "./icons";
import { api } from "./api";
import { CarrierLogo } from "./DataPackagePicker";
import {
  ALLOCATION_OPTS, BUS_ZONE_OPTS, DECK_OPTS, FORMAT_OPTS, LANGUAGE_OPTS, MOVIE_ZONE_OPTS, NETWORK_OPTS, OPTIONAL_KEYS, POSITION_OPTS,
  PREFER_OPTS, conditionSummary, type Opt,
} from "./conditions";
import { detectCarrier, formatMsisdn, normalizeMsisdn } from "@/services/mobile/carriers";
import { remainingLabel, validity } from "./flow";
import { useNow } from "./useNow";

/** Câu hỏi làm rõ cho từng trường còn thiếu. */
const QUESTION: Record<string, string> = {
  service: "Chọn dịch vụ", budget: "Nhập ngân sách",
  origin: "Chọn điểm đi", destination: "Chọn điểm đến", date: "Chọn ngày",
  quantity: "Nhập số vé", movieId: "Chọn phim", cinemaIds: "Chọn rạp",
  placeId: "Chọn địa điểm", billCodes: "Chọn hóa đơn",
  contactId: "Chọn người nhận", subscriberId: "Chọn số nhận",
  gb: "Nhập dung lượng (GB)", days: "Nhập số ngày",
  allocation: "Chọn: dung lượng mỗi ngày hay cả kỳ",
  autoRenew: "Ví chỉ mua một lần, không tự gia hạn. Đồng ý?",
  seatsAdjacent: "Chọn: có bắt buộc cạnh nhau không", noCombo: "Chọn: có cấm combo không",
};

const DEFAULTS: Record<Service, Conditions> = {
  bus: { service: "bus", escalateIf: [], quantity: 1, seatsAdjacent: false, deck: "any", operatorIds: null, departFrom: "00:00", departTo: "23:59" },
  movie: { service: "movie", escalateIf: [], quantity: 1, cinemaIds: null, language: "any", seatsAdjacent: false, noCombo: false, timeFrom: "00:00", timeTo: "23:59" },
  electricity: { service: "electricity", escalateIf: [], period: null },
  water: { service: "water", escalateIf: [], period: null },
  mobile_data: { service: "mobile_data", escalateIf: [], network: "any", autoRenew: false, scope: null },
};

const topKey = (k: string) => k.split(".")[0];
/** Trường lỗi nằm chung một ô với trường khác: dùng khóa của ô để focus. */
const FIELD_ALIAS: Record<string, string> = { departTo: "departFrom", timeTo: "timeFrom", contactId: "subscriberId", noCombo: "seatsAdjacent" };
const cellKey = (k: string) => FIELD_ALIAS[k] ?? k;

/** So sánh điều kiện không phụ thuộc thứ tự khóa (máy chủ trả về theo thứ tự của Zod). */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** Hành động mời làm tiếp khi thẻ điện/nước không còn hóa đơn (lệnh "điện lẫn nước": kiểm tra hóa đơn nước). */
export type NextAction = { label: string; service?: Service; onClick: () => void; busy: boolean };

type Tone = "ok" | "missing" | "assumed";

/** Quyền tự chọn trên giấy ủy quyền: mục, nguồn (câu lệnh / chọn trên thẻ; "reply" chỉ có ở dữ liệu cũ), đoạn câu làm bằng chứng. */
type AutoPickItem = { field: string; source: "text" | "reply" | "card"; evidence?: string };
const AUTO = "__auto"; // giá trị của lựa chọn "Hệ thống tự chọn" trong ô chọn
export function MandateCard({ draft, confirmed, catalog, sessionId, busy, error, errorKeys, onConfirm, onDirtyChange, next, initialEdits, onEdit }: {
  draft: MandateDraft; confirmed: Confirmed | null; catalog: Catalog; sessionId: string | null; busy: boolean; error: string | null;
  /** Khóa các trường máy chủ báo thiếu/sai ở lần xác nhận gần nhất. */
  errorKeys?: string[];
  onConfirm: (conditions: Conditions) => void; onDirtyChange?: (dirty: boolean) => void; next?: NextAction;
  /** Sửa chưa xác nhận đã lưu (mở lại trang / trình duyệt): dựng lại đúng ô người dùng đang sửa. */
  initialEdits?: CardEdits | null;
  /** Báo sửa chưa xác nhận để lưu tự động; null = không còn gì khác bản đang có. */
  onEdit?: (e: CardEdits | null) => void;
}) {
  const uid = useId();
  const fid = (k: string) => `${uid}-${k}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const saved = initialEdits?.mandateId === draft.mandateId ? initialEdits : null;
  const [c, setC] = useState<Conditions>(() => ({ ...(saved?.c ?? draft.conditions) }));
  const [touched, setTouched] = useState<Set<string>>(() => new Set(saved?.touched ?? []));
  const [phone, setPhone] = useState(saved?.phone ?? ""); // gói data: số nhập tay
  // Điện/nước: khoá "dịch vụ|địa điểm" mà danh sách hóa đơn vừa báo là không còn hóa đơn nào cần trả.
  const [noBills, setNoBills] = useState<string | null>(null);
  const onEmpty = useCallback((key: string | null) => setNoBills(key), []);
  const [optOpen, setOptOpen] = useState(false);
  // Điện/nước: địa điểm người dùng vừa chọn tay; khi danh sách hóa đơn của nơi đó tải xong thì tick sẵn như lúc tách lệnh.
  const [autoPickFor, setAutoPickFor] = useState<string | null>(null);
  const [rawOpen] = useState(!confirmed); // lời dặn gốc mở sẵn khi còn là bản nháp
  // Trường lỗi của lần xác nhận gần nhất: tô đỏ tới khi người dùng sửa lại trường đó.
  const [err, setErr] = useState<{ error: string | null; fixed: Set<string> }>({ error, fixed: new Set() });
  if (err.error !== error) setErr({ error, fixed: new Set() });
  const service = c.service as Service | undefined;

  const set = (key: string, value: unknown) => {
    setC((prev) => ({ ...prev, [key]: value }));
    setTouched((t) => new Set(t).add(key));
    setErr((e) => ({ ...e, fixed: new Set(e.fixed).add(cellKey(key)) }));
  };
  // Quyền tự chọn: bật (giữ bằng chứng cũ nếu có, không thì ghi "chọn trên thẻ") hoặc tắt khi người dùng chọn giá trị cụ thể.
  const picks = Array.isArray(c.autoPick) ? (c.autoPick as AutoPickItem[]) : [];
  const autoOf = (field: string) => picks.find((p) => p.field === field);
  const withAuto = (field: string, on: boolean, patch: Conditions) => {
    setC((prev) => {
      const cur = Array.isArray(prev.autoPick) ? (prev.autoPick as AutoPickItem[]) : [];
      const kept = cur.find((p) => p.field === field);
      const list = [...cur.filter((p) => p.field !== field), ...(on ? [kept ?? { field, source: "card" as const }] : [])];
      return { ...prev, ...patch, autoPick: list.length ? list : undefined };
    });
    const keys = Object.keys(patch);
    setTouched((t) => new Set([...t, ...keys]));
    setErr((e) => ({ ...e, fixed: new Set([...e.fixed, ...keys.map(cellKey)]) }));
  };
  /** Vì sao có quyền tự chọn: lời dặn, câu trả lời, hay người dùng chọn trên thẻ. */
  const autoWhy = (field: string) => {
    const a = autoOf(field);
    if (!a) return undefined;
    return a.evidence ? `Theo ${a.source === "reply" ? "câu trả lời" : "lời dặn"} “${a.evidence}”` : a.source === "card" ? "Bạn chọn trên thẻ" : "Theo yêu cầu của bạn";
  };
  const autoHint = (field: string, what: string) => {
    const a = autoOf(field);
    if (!a) return undefined;
    if (!a.evidence) return `Hệ thống tự chọn ${what}${a.source === "card" ? " (bạn chọn trên thẻ)" : ""}`;
    return `Hệ thống tự chọn ${what} theo ${a.source === "reply" ? "câu trả lời" : "lời dặn"} “${a.evidence}”`;
  };
  /** Ví lấy mặc định vì người dùng không dặn (khác với giao quyền tự chọn). */
  const isDefault = (k: string) => !!draft.defaults?.includes(k) && !touched.has(k);
  const errorSet = new Set((error ? errorKeys ?? [] : []).map((k) => cellKey(topKey(k))).filter((k) => !err.fixed.has(k)));
  const missing = new Set(draft.missing.map(topKey).filter((k) => !touched.has(k)));
  const assumed = new Set(draft.assumptions.map(topKey).filter((k) => !touched.has(k)));
  const dirty = confirmed !== null && stable(confirmed.conditions) !== stable(c);
  // Hạn hiệu lực: đếm ngược; hết hạn thì cho xác nhận lại cùng điều kiện để gia hạn (route confirm giữ phiên bản, tính lại hạn).
  const now = useNow();
  const valid = confirmed && now !== null ? validity(confirmed.expiresAt, now) : null;
  const expired = !!valid?.expired && !dirty;
  const empty = (service === "electricity" || service === "water") && typeof c.placeId === "string"
    && noBills === `${service}|${c.placeId}`;

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  // Sửa chưa xác nhận: bản nháp thì mọi ô đã chạm; đã xác nhận thì chỉ khi khác điều kiện đã xác nhận.
  const pendingEdit = confirmed ? dirty : touched.size > 0 || phone !== "";
  const editKey = pendingEdit ? stable(c) + "|" + [...touched].sort().join() + "|" + phone : "";
  const editRef = useRef({ c, touched, phone });
  editRef.current = { c, touched, phone };
  useEffect(() => {
    const e = editRef.current;
    onEdit?.(editKey ? { mandateId: draft.mandateId, c: e.c, touched: [...e.touched], phone: e.phone } : null);
  }, [editKey, draft.mandateId, onEdit]);

  // Xác nhận bị từ chối: cuộn và focus tới trường lỗi đầu tiên (nhóm chứa nó đã tự mở ở lần render này).
  useEffect(() => {
    if (!error || !errorKeys?.length) return;
    const root = rootRef.current;
    for (const k of errorKeys.map((x) => cellKey(topKey(x)))) {
      const cell = root?.querySelector<HTMLElement>(`[data-field="${k}"]`);
      if (!cell) continue;
      scrollToEl(cell, "center");
      (cell.querySelector<HTMLElement>("input:not([disabled]), select, textarea, button:not([disabled])") ?? cell).focus({ preventScroll: true });
      return;
    }
  }, [error, errorKeys]);

  const tone = (key: string): Tone => (missing.has(key) || errorSet.has(key) || (c[key] === undefined && key !== "service") ? "missing" : assumed.has(key) ? "assumed" : "ok");
  const optTone = (key: string): Tone => (missing.has(key) || errorSet.has(key) ? "missing" : assumed.has(key) ? "assumed" : "ok");
  const choicesFor = (key: string, fallback: Choice[]) => draft.choices[key]?.length ? draft.choices[key] : fallback;

  const row = (key: string, input: ReactNode, hint?: ReactNode, wide?: boolean) => (
    <Field key={key} fieldKey={key} htmlFor={fid(key)} label={FIELD_LABEL[key] ?? key} tone={tone(key)} hint={hint} wide={wide}>{input}</Field>
  );
  const str = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : "");
  const num = (k: string) => (typeof c[k] === "number" ? String(c[k]) : "");
  const select = (k: string, options: Choice[], placeholder = "Chọn…") => (
    <select id={fid(k)} className="field" value={str(k)} onChange={(e) => set(k, e.target.value || undefined)}>
      <option value="">{placeholder}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
  const enumSelect = (k: string, options: Opt[]) => select(k, options.map(([id, label]) => ({ id, label })));
  /** Ô tùy chọn: bỏ trống nghĩa là "sao cũng được" (không tô đỏ). Chọn "any" thì xoá điều kiện. */
  const optionalSelect = (k: string, label: string, options: Opt[], hint?: ReactNode) => (
    <Field key={k} fieldKey={k} htmlFor={fid(k)} label={label} tone={optTone(k)} hint={hint}>
      <select id={fid(k)} className="field" value={str(k) || "any"} onChange={(e) => set(k, e.target.value === "any" ? undefined : e.target.value)}>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </Field>
  );
  /** Lời dặn vị trí máy chưa kiểm được: hiện rõ để người dùng xoá hoặc sửa, nếu giữ thì ví dừng lại hỏi. */
  const seatNoteField = () => typeof c.seatNote === "string" && c.seatNote ? (
    <Field key="seatNote" fieldKey="seatNote" htmlFor={fid("seatNote")} wide label={FIELD_LABEL.seatNote} tone="assumed"
      hint="Ví chưa kiểm tự động được: sẽ hỏi lại trước khi trả.">
      <div className="flex gap-2">
        <input id={fid("seatNote")} className="field" value={str("seatNote")} onChange={(e) => set("seatNote", e.target.value || undefined)} />
        <Button variant="secondary" icon="dismiss" onClick={() => set("seatNote", undefined)}>Bỏ yêu cầu</Button>
      </div>
    </Field>
  ) : null;
  const numberInput = (k: string, step = 1, min = 1) => (
    <input id={fid(k)} className="field money" type="number" inputMode="decimal" min={min} step={step} value={num(k)}
      onChange={(e) => set(k, e.target.value === "" ? undefined : Number(e.target.value))} />
  );
  const time = (k: string, label: string) => (
    <input id={fid(k)} aria-label={label} className="field" type="time" value={str(k)} onChange={(e) => set(k, e.target.value || undefined)} />
  );
  /** Ô có/không. Khi ví cần người dùng chốt (giá trị đang để trống), hiện ô chọn ba trạng thái để chọn rõ một lần. */
  const check = (k: string, label: string, offLabel = "Không yêu cầu") => (c[k] === undefined && missing.has(k) ? (
    <select id={fid(k)} aria-label={label} className="field" value="" onChange={(e) => e.target.value && set(k, e.target.value === "true")}>
      <option value="">Chọn…</option>
      <option value="true">{label}</option>
      <option value="false">{offLabel}</option>
    </select>
  ) : (
    <label className="flex min-h-10 items-center gap-2.5 text-sm text-ink">
      <input type="checkbox" className="size-[18px]" checked={c[k] === true} onChange={(e) => set(k, e.target.checked)} />
      {label}
    </label>
  ));
  const dateInput = (k: string) => (
    <input id={fid(k)} className="field" type="date" value={str(k)} onChange={(e) => set(k, e.target.value || undefined)} />
  );

  const budget = c.budget as PriceDraft | undefined;
  const unitPrice = c.unitPrice as PriceDraft | undefined;
  const pendingPrice = c.pendingPrice as PriceDraft | undefined;
  /** "2 vé đúng 150k" chưa rõ phạm vi: người dùng chọn Mỗi vé / Tổng tiền; chỉ đổi hai trường này, không đụng trường khác. */
  const placePending = (to: "unitPrice" | "budget") => { set(to, pendingPrice); set("pendingPrice", undefined); };
  const escalate = Array.isArray(c.escalateIf) ? (c.escalateIf as string[]) : [];
  const afterTime = escalate.find((e) => e.startsWith("after:"))?.slice(6) ?? "";

  /** Nhà xe đã dặn (đặc tả 4.1): một hoặc vài nhà xe, hoặc mọi nhà xe (null). Sai nhà xe thì ví chặn (B5). */
  function operatorField(): ReactNode {
    const picked = Array.isArray(c.operatorIds) ? (c.operatorIds as string[]) : [];
    const anyOp = !Array.isArray(c.operatorIds) || picked.length === 0;
    // Chọn nhà xe cụ thể thì thôi giao quyền tự chọn nhà xe; bỏ hết thì quay về mọi nhà xe.
    const toggle = (id: string, on: boolean) => {
      const next = on ? [...picked.filter((x) => x !== id), id] : picked.filter((x) => x !== id);
      withAuto("operator", !next.length && !!autoOf("operator"), { operatorIds: next.length ? next : null });
    };
    const hint = anyOp ? autoHint("operator", "nhà xe") ?? (isDefault("operatorIds") ? "Bạn không dặn nhà xe: xét mọi nhà xe" : undefined) : undefined;
    return (
      <Field key="operatorIds" fieldKey="operatorIds" wide label={FIELD_LABEL.operatorIds} tone={optTone("operatorIds")} hint={hint}>
        <div className="flex flex-wrap gap-x-5">
          {choicesFor("operatorIds", catalog.operators).map((x) => (
            <label key={x.id} className="flex min-h-10 items-center gap-2.5 text-sm text-ink">
              <input type="checkbox" className="size-[18px]" checked={picked.includes(x.id)} onChange={(e) => toggle(x.id, e.target.checked)} />
              {x.label}
            </label>
          ))}
          <label className="flex min-h-10 items-center gap-2.5 text-sm text-ink-2">
            <input type="checkbox" className="size-[18px]" checked={anyOp} onChange={() => withAuto("operator", !!autoOf("operator"), { operatorIds: null })} />
            Nhà xe nào cũng được
          </label>
        </div>
      </Field>
    );
  }

  const timeRange = (key: string, label: string, from: string, to: string) => (
    <Field key={key} fieldKey={from} label={label} tone={tone(from) === "ok" ? tone(to) : tone(from)}
      hint={isDefault(from) && str(from) === "00:00" && str(to) === "23:59" ? "Cả ngày (bạn không dặn giờ)"
        : str(from) && str(to) ? `Từ ${str(from)} đến ${str(to)} (giờ 24h)` : undefined}>
      <div className="flex items-center gap-2">{time(from, `${label}: từ`)}<Icon name="arrowRight" className="size-4 text-ink-3" />{time(to, `${label}: đến`)}</div>
    </Field>
  );

  function fieldsFor(s: Service): { main: ReactNode[]; optional: ReactNode[] } {
    switch (s) {
      case "bus": return {
        main: [
          row("origin", select("origin", choicesFor("origin", catalog.cities))),
          row("destination", select("destination", choicesFor("destination", catalog.cities))),
          row("date", dateInput("date"), typeof c.date === "string" ? dayLabel(c.date) : undefined),
          timeRange("t", "Khung giờ khởi hành", "departFrom", "departTo"),
          row("quantity", numberInput("quantity")),
        ],
        optional: [
          <Field key="deck" fieldKey="deck" htmlFor={fid("deck")} label={FIELD_LABEL.deck} tone={optTone("deck")}>{enumSelect("deck", DECK_OPTS)}</Field>,
          <Field key="adj" fieldKey="seatsAdjacent" label="Vị trí" tone={optTone("seatsAdjacent")}>{check("seatsAdjacent", "Các giường phải cạnh nhau", "Không bắt buộc cạnh nhau")}</Field>,
          optionalSelect("zone", FIELD_LABEL.zone, BUS_ZONE_OPTS),
          optionalSelect("position", FIELD_LABEL.position, POSITION_OPTS,
            (c.quantity as number) > 1 ? "Ít nhất một giường" : undefined),
          operatorField(),
          ...(typeof c.arriveBy === "string" ? [
            <Field key="arriveBy" fieldKey="arriveBy" htmlFor={fid("arriveBy")} label={FIELD_LABEL.arriveBy} tone={optTone("arriveBy")}
              hint="Giờ xe dự kiến tới nơi, trong ngày khởi hành hoặc sáng hôm sau">
              <div className="flex gap-2">
                {time("arriveBy", FIELD_LABEL.arriveBy)}
                <Button variant="secondary" icon="dismiss" onClick={() => set("arriveBy", undefined)}>Bỏ</Button>
              </div>
            </Field>] : []),
          optionalSelect("prefer", FIELD_LABEL.prefer, PREFER_OPTS),
          seatNoteField(),
          <Field key="esc" fieldKey="escalateIf" htmlFor={fid("escalateIf")} label="Hỏi trước nếu khởi hành sau" tone={optTone("escalateIf")}>
            <input id={fid("escalateIf")} className="field" type="time" value={afterTime}
              onChange={(e) => set("escalateIf", [...escalate.filter((x) => !x.startsWith("after:")), ...(e.target.value ? [`after:${e.target.value}`] : [])])} />
          </Field>,
        ],
      };
      case "movie": {
        // Phạm vi rạp (đặc tả 4.2): một hoặc vài rạp cụ thể, hoặc "mọi rạp trong danh mục" (null). Chưa chọn = undefined -> phải hỏi.
        const picked = Array.isArray(c.cinemaIds) ? (c.cinemaIds as string[]) : [];
        const anyCinema = c.cinemaIds === null;
        const toggleCinema = (id: string, on: boolean) => {
          const next = on ? [...picked.filter((x) => x !== id), id] : picked.filter((x) => x !== id);
          withAuto("cinema", false, { cinemaIds: next.length ? next : undefined });
        };
        const movieAuto = c.movieId === null && !!autoOf("movie");
        const inc = Array.isArray(c.genres) ? (c.genres as string[]) : [];
        const exc = Array.isArray(c.excludeGenres) ? (c.excludeGenres as string[]) : [];
        const movieHint = [autoHint("movie", "phim"), inc.length ? `chỉ phim ${inc.join(", ")}` : "", exc.length ? `trừ ${exc.join(", ")}` : ""]
          .filter(Boolean).join("; ") + ". Ví chọn trong các suất đạt mọi điều kiện, bạn xem lại trước khi trả.";
        return {
          main: [
            row("movieId", (
              <select id={fid("movieId")} className="field" value={movieAuto ? AUTO : str("movieId")} onChange={(e) => {
                const v = e.target.value;
                // Chọn phim cụ thể: bỏ quyền tự chọn phim và phạm vi thể loại (chỉ dùng khi ví chọn thay).
                if (v === AUTO) withAuto("movie", true, { movieId: null });
                else withAuto("movie", false, { movieId: v || undefined, genres: undefined, excludeGenres: undefined });
              }}>
                <option value="">Chọn phim…</option>
                <option value={AUTO}>Hệ thống tự chọn</option>
                {choicesFor("movieId", catalog.movies).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            ), movieAuto ? movieHint : undefined),
            <Field key="cinemaIds" fieldKey="cinemaIds" wide label={FIELD_LABEL.cinemaIds}
              hint={anyCinema ? autoHint("cinema", "rạp") : undefined}
              tone={c.cinemaIds === undefined || missing.has("cinemaIds") || errorSet.has("cinemaIds") ? "missing" : "ok"}>
              <div className="flex flex-wrap gap-x-5">
                {choicesFor("cinemaIds", catalog.cinemas).map((x) => (
                  <label key={x.id} className={`flex min-h-10 items-center gap-2.5 text-sm ${anyCinema ? "text-ink-3" : "text-ink"}`}>
                    <input type="checkbox" className="size-[18px]" disabled={anyCinema}
                      checked={picked.includes(x.id)} onChange={(e) => toggleCinema(x.id, e.target.checked)} />
                    {x.label}
                  </label>
                ))}
                <label className="flex min-h-10 items-center gap-2.5 text-sm text-ink">
                  <input type="checkbox" className="size-[18px]" checked={anyCinema}
                    onChange={(e) => withAuto("cinema", e.target.checked && !!autoOf("cinema"), { cinemaIds: e.target.checked ? null : undefined })} />
                  Mọi rạp trong danh mục
                </label>
              </div>
            </Field>,
            row("date", dateInput("date"), typeof c.date === "string" ? dayLabel(c.date) : undefined),
            timeRange("t", "Khung giờ suất chiếu", "timeFrom", "timeTo"),
            row("quantity", numberInput("quantity")),
            row("language", enumSelect("language", LANGUAGE_OPTS)),
          ],
          optional: [
            optionalSelect("format", FIELD_LABEL.format, FORMAT_OPTS),
            optionalSelect("zone", FIELD_LABEL.zone, MOVIE_ZONE_OPTS),
            optionalSelect("prefer", FIELD_LABEL.prefer, PREFER_OPTS),
            seatNoteField(),
            <Field key="opt" fieldKey="seatsAdjacent" label="Yêu cầu khác"
              tone={[optTone("seatsAdjacent"), optTone("noCombo")].includes("missing") ? "missing" : [optTone("seatsAdjacent"), optTone("noCombo")].includes("assumed") ? "assumed" : "ok"}>
              {check("seatsAdjacent", "Ghế cạnh nhau", "Không bắt buộc cạnh nhau")}
              {check("noCombo", "Không mua combo", "Cho phép combo")}
            </Field>,
          ],
        };
      }
      case "electricity":
      case "water": return {
        main: [
          row("placeId", (
            <select id={fid("placeId")} className="field" value={str("placeId")} onChange={(e) => {
              // Đổi địa điểm thì danh sách hóa đơn đổi theo: bỏ các hóa đơn đã chọn của địa điểm cũ, giữ kỳ người dùng đã nói
              // để tick sẵn hóa đơn kỳ đó (không nói kỳ thì tick mọi hóa đơn còn nợ) khi danh sách tải xong.
              setC((p) => ({ ...p, placeId: e.target.value || undefined, billCodes: undefined }));
              setTouched((t) => new Set(t).add("placeId").add("billCodes"));
              setAutoPickFor(e.target.value || null);
            }}>
              <option value="">Chọn…</option>
              {choicesFor("placeId", catalog.places).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          ), undefined, true),
          <Field key="billCodes" fieldKey="billCodes" wide label={FIELD_LABEL.billCodes} tone={empty ? "ok" : tone("billCodes")}
            hint={autoOf("period") ? `${autoHint("period", "một kỳ")}: kỳ cũ nhất còn nợ. Bạn có thể đổi.` : undefined}>
            <BillPicker sessionId={sessionId} service={s} placeId={str("placeId")} next={next}
              period={typeof c.period === "string" ? c.period : null} suggest={draft.billNotice?.suggest}
              pickMode={autoOf("period") ? "one" : draft.billPick === "all" ? "all" : undefined}
              onPreselect={(codes) => set("billCodes", codes)}
              autoPick={autoPickFor !== null && autoPickFor === str("placeId")} onAutoPicked={() => setAutoPickFor(null)}
              placeName={catalog.places.find((p) => p.id === str("placeId"))?.label.split(" · ")[0] ?? ""}
              picked={Array.isArray(c.billCodes) ? (c.billCodes as string[]) : []}
              onEmpty={onEmpty}
              onChange={(codes) => withAuto("period", false, { billCodes: codes.length ? codes : undefined })} />
          </Field>,
        ],
        optional: [<OptionalCap key="cap" id={fid("budget")} budget={budget} onChange={(b) => set("budget", b)}
          // Đã đặt điều kiện nhưng ví chưa đọc chắc: tô đỏ, nêu đoạn câu gốc và cách hiểu đề xuất, gợi ý một chạm; xác nhận bị chặn tới khi
          // ô hợp lệ. Câu gốc có điều kiện thì không bỏ chọn được (máy chủ cũng chặn); muốn bỏ thì sửa câu rồi Phân tích lại.
          attention={(missing.has("budget") || errorSet.has("budget")) && !PriceCond.safeParse(budget).success}
          hint={missing.has("budget") ? draft.clarify?.budget?.question : undefined}
          locked={reviewed("budget")}
          suggest={budgetSuggest} />],
      };
      case "mobile_data": {
        const subs = draft.choices.subscriberId?.length ? draft.choices.subscriberId
          : catalog.subscribers.filter((x) => !c.contactId || x.contactId === c.contactId);
        const subId = str("subscriberId");
        const typed = subId.startsWith("tel:") ? subId.slice(4) : null;
        const subCarrier = typed ? detectCarrier(typed)?.id : catalog.subscribers.find((x) => x.id === subId)?.carrierId;
        const phoneCarrier = phone ? detectCarrier(phone) : undefined;
        const phoneOk = phone ? normalizeMsisdn(phone) : null;
        const setSub = (id: string | undefined, contactId: string | undefined) => {
          setC((p) => ({ ...p, subscriberId: id, contactId: contactId ?? p.contactId }));
          setTouched((t) => new Set(t).add("subscriberId").add("contactId"));
          setErr((e) => ({ ...e, fixed: new Set(e.fixed).add("subscriberId") }));
        };
        // Ví tự chọn gói: nhu cầu đã nói giữ nguyên, ô để trống là "không yêu cầu" (null); tắt thì ô trống lại là thiếu.
        const pkgAuto = !!autoOf("package");
        const togglePkg = (on: boolean) => {
          const v = (k: string) => (on ? c[k] ?? null : c[k] ?? undefined);
          withAuto("package", on, { gb: v("gb"), days: v("days"),
            allocation: on ? c.allocation ?? (typeof c.gb === "number" ? "total" : null) : c.allocation ?? undefined });
        };
        const needInput = (k: string, step = 1, min = 1) => (
          <input id={fid(k)} className="field money" type="number" inputMode="decimal" min={min} step={step} value={num(k)}
            placeholder={pkgAuto ? "Không yêu cầu" : undefined}
            onChange={(e) => set(k, e.target.value === "" ? (pkgAuto ? null : undefined) : Number(e.target.value))} />
        );
        return {
          main: [
            <Field key="sub" fieldKey="subscriberId" htmlFor={fid("subscriberId")} wide label={FIELD_LABEL.subscriberId}
              tone={tone("subscriberId") === "ok" ? tone("contactId") : tone("subscriberId")}
              hint="Số nhập tay: trả trước, 4G">
              <div className="flex items-center gap-2">
                <CarrierLogo carrierId={subCarrier} size="sm" />
                <select id={fid("subscriberId")} className="field" value={subId} onChange={(e) => {
                  const sub = catalog.subscribers.find((x) => x.id === e.target.value);
                  setPhone("");
                  setSub(sub?.id, sub?.contactId);
                }}>
                  <option value="">Chọn số trong danh bạ…</option>
                  {typed && <option value={subId}>Số nhập tay: {formatMsisdn(typed)}</option>}
                  {subs.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input className="field" inputMode="tel" aria-label="Hoặc nhập số điện thoại" placeholder="Hoặc nhập số điện thoại, vd 0912 345 678" value={phone}
                  aria-describedby={phone ? fid("phone-state") : undefined}
                  onChange={(e) => {
                    const v = e.target.value;
                    setPhone(v);
                    const n = normalizeMsisdn(v);
                    if (n && detectCarrier(n)) setSub(`tel:${n}`, `tel:${n}`);
                  }} />
                {phone && (
                  <span id={fid("phone-state")} role="status" className={`inline-flex shrink-0 items-center gap-1 text-sm ${phoneCarrier && phoneOk ? "text-success" : "text-danger"}`}>
                    <Icon name={phoneCarrier && phoneOk ? "checkCircle" : "warning"} className="size-4" />
                    {!phoneOk ? "Chưa đủ 10 số" : phoneCarrier ? phoneCarrier.name : "Đầu số lạ"}
                  </span>
                )}
              </div>
            </Field>,
            <Field key="package" fieldKey="package" wide label="Gói" tone="ok"
              hint={pkgAuto ? `${autoWhy("package")}. Ô để trống nghĩa là không yêu cầu.` : undefined}>
              <label className="flex min-h-10 items-center gap-2.5 text-sm text-ink">
                <input type="checkbox" className="size-[18px]" checked={pkgAuto} onChange={(e) => togglePkg(e.target.checked)} />
                Hệ thống tự chọn gói theo yêu cầu bên dưới
              </label>
            </Field>,
            row("gb", needInput("gb", 0.5, 0.5)),
            row("allocation", (
              <select id={fid("allocation")} className="field" value={str("allocation")}
                onChange={(e) => set("allocation", e.target.value || (pkgAuto ? null : undefined))}>
                <option value="">{pkgAuto ? "Không yêu cầu" : "Chọn…"}</option>
                {ALLOCATION_OPTS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
              </select>
            )),
            row("days", needInput("days")),
            <Field key="renew" fieldKey="autoRenew" label={FIELD_LABEL.autoRenew} tone={optTone("autoRenew")}
              hint={draft.defaults?.includes("autoRenew") && !touched.has("autoRenew") ? "Mặc định của ví" : undefined}>
              <label className="flex min-h-10 items-center gap-2.5 text-sm text-ink">
                <input type="checkbox" className="size-[18px]" checked={c.autoRenew === false}
                  onChange={(e) => set("autoRenew", e.target.checked ? false : undefined)} />
                Mua một lần, hết gói thì dừng
              </label>
            </Field>,
          ],
          optional: [
            <Field key="network" fieldKey="network" htmlFor={fid("network")} label={FIELD_LABEL.network} tone={optTone("network")}>{enumSelect("network", NETWORK_OPTS)}</Field>,
          ],
        };
      }
    }
  }

  // Không chọn sẵn được hóa đơn (kỳ đã trả, kỳ không có): báo kết quả tra thay vì hỏi "trả những hóa đơn nào?".
  // Hết hẳn hóa đơn thì danh sách hóa đơn tự báo (kèm hóa đơn đã trả), không lặp thông báo ở đây.
  const billNotice = draft.billNotice && !draft.billNotice.nothingToPay && !empty && (service === "electricity" || service === "water")
    ? draft.billNotice : null;
  // Câu hỏi riêng của bước đối chiếu (nêu đúng lời dặn) thay câu hỏi chung; mỗi trường một câu, trường đã sửa thì thôi hỏi.
  const questionOf = (k: string) => draft.clarify?.[k]?.question ?? QUESTION[k];
  const questions = [...missing].filter((k) => questionOf(k) && !((billNotice || empty) && k === "billCodes"));
  const corrections = confirmed ? [] : (draft.corrections ?? []).filter((x) => !touched.has(x.field));
  const autoNote = draft.autoNote && !touched.has("billCodes") ? draft.autoNote : null;
  // Gợi ý (vd "Dùng = 500.000đ") còn hiện khi ô giá chưa hợp lệ: chưa có cách so ("tầm 300k") hoặc chưa có số tiền ("tổng đúng 500").
  const budgetSuggest = !PriceCond.safeParse(budget).success && !touched.has("budget") ? draft.clarify?.budget?.suggest : undefined;
  const unitSuggest = !PriceCond.safeParse(unitPrice).success && !touched.has("unitPrice") ? draft.clarify?.unitPrice?.suggest : undefined;
  /** Trường giá câu gốc có nói mà ví chưa đọc trọn (cùng quy tắc với route xác nhận, core/price-review.ts). */
  function reviewed(k: "budget" | "unitPrice"): boolean {
    return !!draft.clarify?.[k] && draft.conditions[k] !== undefined && !PriceCond.safeParse(draft.conditions[k]).success;
  }
  /** Ô giá cần xác nhận: nêu đoạn câu gốc và cách hiểu đề xuất ngay tại ô tới khi ô hợp lệ. */
  const reviewHint = (k: "budget" | "unitPrice") => reviewed(k) && !PriceCond.safeParse(c[k]).success ? draft.clarify?.[k]?.question : undefined;
  const ticketService = service === "bus" || service === "movie";
  /** Xe/phim: tổng tiền và mỗi vé đều tùy chọn nhưng cần ít nhất một; ô có số mà chưa đủ (vd chưa chọn cách so) thì tô đỏ. */
  const priceTone = (key: "budget" | "unitPrice"): Tone => {
    if (!ticketService) return tone(key);
    const v = c[key], none = c.budget === undefined && c.unitPrice === undefined && !pendingPrice;
    return missing.has(key) || errorSet.has(key) || none || (v !== undefined && !PriceCond.safeParse(v).success) ? "missing"
      : assumed.has(key) ? "assumed" : "ok";
  };
  const notSupported = service && !catalog.services.includes(service);
  const isBill = service === "electricity" || service === "water";
  const fields = service ? fieldsFor(service) : null;

  // Nhóm tùy chọn: tự mở khi có trường thiếu, AI tự hiểu, lỗi, hoặc lời dặn máy chưa kiểm được.
  const optKeys = service ? OPTIONAL_KEYS[service] : [];
  const optAttention = optKeys.some((k) => missing.has(k) || assumed.has(k) || errorSet.has(cellKey(k)))
    || (optKeys.includes("seatNote") && typeof c.seatNote === "string" && c.seatNote !== "");
  const optShown = optOpen || optAttention;
  const summary = conditionSummary(c, catalog);
  const optSummary = summary.filter((i) => optKeys.includes(i.key));

  return (
    <div ref={rootRef} className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {!confirmed && <Badge icon="document">Bản nháp · chưa xác nhận</Badge>}
        {confirmed && !dirty && !expired && <Badge tone="green" icon="checkCircle">Đã xác nhận · phiên bản {confirmed.version}</Badge>}
        {confirmed && dirty && <Badge tone="amber" icon="edit">Đã sửa · cần xác nhận lại</Badge>}
        {expired && <Badge tone="red" icon="clock">Đã hết hạn · cần xác nhận lại</Badge>}
        {confirmed && valid && (
          <span className={`text-sm ${valid.expired ? "text-danger" : valid.soon ? "font-medium text-warning" : "text-ink-3"}`} aria-live="polite">
            {valid.expired ? `Hết hạn lúc ${dateTime(confirmed.expiresAt)}` : `Hiệu lực đến ${dateTime(confirmed.expiresAt)} (${remainingLabel(valid)})`}
          </span>
        )}
      </div>

      <details open={rawOpen} className="group rounded-ctl-lg bg-surface-2">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-sm font-medium text-ink-2 [&::-webkit-details-marker]:hidden">
          <Icon name="chevronRight" className="size-4 transition-transform group-open:rotate-90" />
          Lời dặn gốc
        </summary>
        <p className="px-3.5 pb-3 text-[15px] leading-relaxed text-ink">“{draft.rawText || "(nhập tay)"}”</p>
      </details>

      {questions.length > 0 && (
        <Notice tone="amber" icon="question" title="Cần bổ sung">
          <ul className="list-disc space-y-0.5 pl-5">{questions.map((k) => <li key={k}>{questionOf(k)}</li>)}</ul>
        </Notice>
      )}
      {autoNote && <Notice tone="blue" icon="sparkle" title="Hệ thống tự chọn">{autoNote}</Notice>}
      {corrections.length > 0 && (
        <Notice tone="blue" icon="checkCircle" title="Đã sửa theo lời dặn">
          <ul className="list-disc space-y-0.5 pl-5">{corrections.map((x) => <li key={x.field}>{x.message}</li>)}</ul>
        </Notice>
      )}
      {billNotice && <Notice tone="blue" title="Kết quả tra công nợ">{billNotice.message}</Notice>}

      <Field fieldKey="service" htmlFor={fid("service")} label="Dịch vụ" tone={service ? "ok" : "missing"}>
        <div className="flex items-center gap-2">
          {service && <ServiceIcon service={service} />}
          <select id={fid("service")} className="field" value={service ?? ""} onChange={(e) => {
            const s = e.target.value as Service;
            if (!s) return;
            const bill = s === "electricity" || s === "water"; // hóa đơn không cần ngân sách
            setC({ ...DEFAULTS[s], ...(budget && !bill ? { budget } : {}) });
            setTouched(new Set(["service"]));
          }}>
            <option value="">Chọn dịch vụ…</option>
            {(Object.keys(SERVICE_LABEL) as Service[]).map((s) => <option key={s} value={s}>{SERVICE_LABEL[s]}</option>)}
          </select>
        </div>
      </Field>

      {service && fields && (
        <>
          <section className="space-y-3" aria-label="Thông tin chính">
            <SectionTitle icon="document">Thông tin chính</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-2">
              {pendingPrice && (
                <Field fieldKey="pendingPrice" wide label="Giá này áp cho" tone="missing"
                  hint={draft.clarify?.pendingPrice?.question}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="money text-base font-semibold text-ink">{budgetLabel(pendingPrice) ?? "?"}</span>
                    <Button size="sm" variant="secondary" onClick={() => placePending("unitPrice")}>Mỗi vé</Button>
                    <Button size="sm" variant="secondary" onClick={() => placePending("budget")}>Tổng tiền</Button>
                  </div>
                </Field>
              )}
              {!isBill && (
                <Field fieldKey="budget" wide label={service === "mobile_data" ? "Giá gói" : ticketService ? "Tổng tiền" : "Ngân sách"} tone={priceTone("budget")}
                  attention={!!reviewHint("budget")}
                  hint={reviewHint("budget") ?? (ticketService ? "Tổng đơn sau phí và combo" : undefined)}>
                  <PriceInput id={fid("budget")} name={service === "mobile_data" ? "giá gói" : "tổng tiền"} value={budget}
                    optional={ticketService} onChange={(v) => set("budget", v)} />
                  {budgetSuggest && (
                    <div className="mt-2">
                      <Button size="sm" variant="secondary" onClick={() => set("budget", budgetSuggest.value)}>{budgetSuggest.label}</Button>
                    </div>
                  )}
                </Field>
              )}
              {ticketService && (
                <Field fieldKey="unitPrice" wide label="Mỗi vé" tone={priceTone("unitPrice")} attention={!!reviewHint("unitPrice")}
                  hint={reviewHint("unitPrice") ?? "Từng vé phải đạt, không tính trung bình"}>
                  <PriceInput id={fid("unitPrice")} name="giá mỗi vé" value={unitPrice} optional onChange={(v) => set("unitPrice", v)} />
                  {unitSuggest && (
                    <div className="mt-2">
                      <Button size="sm" variant="secondary" onClick={() => set("unitPrice", unitSuggest.value)}>{unitSuggest.label}</Button>
                    </div>
                  )}
                </Field>
              )}
              {fields.main}
            </div>
            {escalate.filter((e) => !e.startsWith("after:")).length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="text-ink-3">Dặn phải hỏi:</span>
                {escalate.filter((e) => !e.startsWith("after:")).map((e) => <Badge key={e} tone="amber" icon="question">{escalateLabel(e)}</Badge>)}
              </div>
            )}
          </section>

          {fields.optional.some(Boolean) && (
            <section className="border-t border-stroke pt-2" aria-label="Tùy chọn bổ sung">
              <button type="button" aria-expanded={optShown} aria-controls={fid("opt")} disabled={optAttention}
                onClick={() => setOptOpen((o) => !o)}
                className="flex w-full items-start gap-2 rounded-ctl-lg px-3.5 py-3 text-left transition-colors hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent">
                <Icon name="chevronRight" className={`mt-0.5 size-4 text-ink-3 transition-transform ${optShown ? "rotate-90" : ""}`} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                    Tùy chọn bổ sung
                    {optAttention && <Badge tone="amber" icon="warning">Có mục cần kiểm tra</Badge>}
                  </span>
                  {/* Điều kiện đã nêu luôn hiện ở đây, kể cả khi nhóm đang thu gọn */}
                  <span className="mt-1 block text-sm text-ink-3">
                    {optSummary.length ? optSummary.map((i) => `${i.label}: ${i.value}`).join(" · ") : "Không có yêu cầu thêm."}
                  </span>
                </span>
              </button>
              <div id={fid("opt")} hidden={!optShown} className="grid gap-3 pt-2 sm:grid-cols-2">{fields.optional}</div>
            </section>
          )}
        </>
      )}

      {notSupported && <Notice tone="blue">Chưa hỗ trợ tìm {SERVICE_LABEL[service].toLowerCase()}.</Notice>}
      {error && !empty && <Notice tone="red" live="assertive">{error}</Notice>}

      <div className="flex flex-col gap-3 border-t border-stroke pt-4 sm:flex-row sm:items-center">
        <Legend missing={missing.size > 0 || errorSet.size > 0} assumed={assumed.size > 0} />
        <div className="hidden flex-1 sm:block" />
        <div className="flex flex-col gap-1.5 sm:items-end">
          <Button size="lg" busy={busy} icon={empty ? undefined : dirty || !confirmed ? "lock" : expired ? "refresh" : "checkCircle"}
            disabled={!service || empty || (confirmed !== null && !dirty && !expired)} onClick={() => onConfirm(c)}>
            {empty ? "Không có hóa đơn cần trả" : confirmed
              ? (dirty ? `Xác nhận lại (phiên bản ${confirmed.version + 1})` : expired ? "Xác nhận lại để gia hạn" : "Đã xác nhận")
              : "Xác nhận ủy quyền"}
          </Button>
        </div>
      </div>
    </div>
  );
}

type Bill = { billCode: string; period: string; amountVnd: number; dueDate: string };
type PaidBill = { billCode: string; period: string; amountVnd: number; viaWallet: boolean };

const fmtPeriod = (p: string) => `${p.slice(5)}/${p.slice(0, 4)}`;
const fmtDate = (d: string) => d.split("-").reverse().join("/");

/** Danh sách hóa đơn còn nợ của địa điểm (kỳ, số tiền, hạn) để tick chọn, như màn thanh toán hóa đơn của MoMo. */
function BillPicker({ sessionId, service, placeId, placeName, picked, onChange, onEmpty, next, period, suggest, autoPick, onAutoPicked, pickMode, onPreselect }: {
  sessionId: string | null; service: "electricity" | "water"; placeId: string; placeName: string; picked: string[];
  onChange: (codes: string[]) => void; onEmpty: (key: string | null) => void; next?: NextAction;
  /** Kỳ người dùng đã nói (YYYY-MM) hoặc null. */
  period: string | null;
  /** Mã hóa đơn máy chủ gợi ý (mới nhất chưa trả) khi kỳ đã nói không có hóa đơn. */
  suggest?: string;
  /** Vừa chọn địa điểm bằng tay: tick sẵn khi danh sách tải xong. */
  autoPick: boolean; onAutoPicked: () => void;
  /** Cách tick sẵn khi không nói kỳ: "one" = người dùng cho ví chọn một kỳ (kỳ cũ nhất), "all" = trả hết; không có thì chỉ tick khi còn một hóa đơn. */
  pickMode?: "one" | "all";
  /** Tick sẵn (không phải người dùng tick): giữ quyền tự chọn kỳ. */
  onPreselect: (codes: string[]) => void;
}) {
  const key = sessionId && placeId ? `${sessionId}|${service}|${placeId}` : null;
  const [loaded, setLoaded] = useState<{ key: string; bills: Bill[] | null; paid: PaidBill[]; error: string | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    api<{ bills: Bill[]; paid?: PaidBill[] }>("/api/utility/bills", { sessionId, service, placeId }).then((r) => {
      if (!alive) return;
      setLoaded("error" in r ? { key, bills: null, paid: [], error: r.error } : { key, bills: r.bills, paid: r.paid ?? [], error: null });
      onEmpty(!("error" in r) && r.bills.length === 0 ? `${service}|${placeId}` : null);
    });
    return () => { alive = false; };
  }, [key, sessionId, service, placeId, onEmpty]);

  // Chọn địa điểm bằng tay: tick sẵn như preselect ở route parse (kỳ đã nói; "kỳ nào cũng được" = kỳ cũ nhất; "trả hết" = mọi kỳ;
  // không nói thì chỉ khi còn đúng một hóa đơn, nhiều kỳ thì người dùng tự tick). Kỳ đã nói không có hóa đơn thì chỉ gợi ý bên dưới.
  const autoRef = useRef({ autoPick, period, pickMode, onPreselect, onAutoPicked });
  useEffect(() => { autoRef.current = { autoPick, period, pickMode, onPreselect, onAutoPicked }; });
  const loadedKey = loaded?.key, loadedBills = loaded?.bills;
  useEffect(() => {
    const a = autoRef.current;
    if (!a.autoPick || !loadedBills || loadedKey !== key) return;
    a.onAutoPicked();
    const hit = a.period ? loadedBills.filter((b) => b.period === a.period)
      : a.pickMode === "all" ? loadedBills : a.pickMode === "one" || loadedBills.length === 1 ? loadedBills.slice(0, 1) : [];
    if (hit.length) a.onPreselect(hit.map((b) => b.billCode));
  }, [loadedKey, loadedBills, key]);

  if (!placeId) return <p className="py-1.5 text-sm text-ink-3">Chọn địa điểm để xem các hóa đơn còn nợ.</p>;
  const current = loaded?.key === key ? loaded : null;
  if (!current) return <div role="status" className="h-16 animate-pulse rounded-ctl bg-surface-3"><span className="sr-only">Đang tra công nợ…</span></div>;
  if (current.error) return <p role="alert" className="py-1.5 text-sm text-danger">{current.error}</p>;
  const bills = current.bills ?? [];
  // Hóa đơn đã chọn nhưng không còn trong danh sách (vd vừa được trả ở kênh khác)
  const stale = picked.filter((c) => !bills.some((b) => b.billCode === c));
  if (bills.length === 0) {
    // Hết nợ (ngoài đời: người dùng quên là đã trả): báo rõ như một kết quả tra, liệt kê hóa đơn đã trả, không coi là lỗi.
    const label = `${service === "electricity" ? "Tiền điện" : "Tiền nước"} ${placeName}`.trim();
    return (
      <div role="status" className="space-y-2.5 rounded-ctl-lg border border-success-stroke bg-success-bg px-3.5 py-3 text-sm">
        <div className="flex items-center gap-2 font-semibold text-success"><Icon name="checkCircle" /> {label} không còn hóa đơn nào cần trả</div>
        {current.paid.length > 0 ? (
          <>
            <div className="text-ink-2">Các hóa đơn gần đây đều đã được thanh toán:</div>
            <ul className="space-y-1.5">
              {current.paid.map((b) => (
                <li key={b.billCode} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-ctl bg-surface px-3 py-2">
                  <span className="font-semibold text-ink">Kỳ {fmtPeriod(b.period)}</span>
                  <span className="font-mono text-xs text-ink-3">{b.billCode}</span>
                  <span className="flex-1" />
                  <span className="money font-medium text-ink">{vnd(b.amountVnd)}</span>
                  <Badge tone="green" icon="check">{b.viaWallet ? "Đã trả qua ví này" : "Đã thanh toán trước đó"}</Badge>
                </li>
              ))}
            </ul>
          </>
        ) : <div className="text-ink-2">Không có hóa đơn cần trả.</div>}
        {next && (
          <div className="pt-1">
            <Button busy={next.busy} onClick={next.onClick} icon={next.service}>{next.label}</Button>
          </div>
        )}
      </div>
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  // Kỳ đã nói không có trong công nợ ("tháng này" khi hóa đơn chưa phát hành): gợi ý hóa đơn mới nhất, không tự tick.
  const periodMissing = !!period && !bills.some((b) => b.period === period);
  const latest = periodMissing ? (bills.find((b) => b.billCode === suggest) ?? bills[bills.length - 1]) : undefined;
  const total = bills.filter((b) => picked.includes(b.billCode)).reduce((s, b) => s + b.amountVnd, 0);
  const all = bills.every((b) => picked.includes(b.billCode));
  const toggle = (code: string, on: boolean) =>
    onChange(bills.map((b) => b.billCode).filter((c) => (c === code ? on : picked.includes(c))));
  return (
    <div className="space-y-2">
      {latest && (
        <p role="status" className="flex items-start gap-1.5 rounded-ctl bg-info-bg px-3 py-2 text-sm text-info">
          <Icon name="info" className="mt-0.5 size-4" />
          <span>Chưa có hóa đơn kỳ {fmtPeriod(period!)}. Hóa đơn mới nhất chưa trả là <b>kỳ {fmtPeriod(latest.period)}</b> ({vnd(latest.amountVnd)}). Tick nếu đó là khoản bạn muốn trả.</span>
        </p>
      )}
      <label className="flex min-h-9 items-center gap-2.5 text-sm font-medium text-ink-2">
        <input type="checkbox" className="size-[18px]" checked={all}
          onChange={(e) => onChange(e.target.checked ? bills.map((b) => b.billCode) : [])} />
        Chọn tất cả ({bills.length} hóa đơn)
      </label>
      <ul className="space-y-2">
        {bills.map((b) => {
          const on = picked.includes(b.billCode);
          const overdue = b.dueDate < today;
          return (
            <li key={b.billCode}>
              <label className={`flex cursor-pointer items-center gap-3 rounded-ctl-lg border px-3.5 py-3 text-sm transition-colors ${on ? "border-brand-500 bg-brand-50/60" : "border-stroke bg-surface hover:border-stroke-strong"}`}>
                <input type="checkbox" className="size-[18px] shrink-0" checked={on} onChange={(e) => toggle(b.billCode, e.target.checked)} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-ink">Kỳ {fmtPeriod(b.period)}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-3">
                    <span>Hạn {fmtDate(b.dueDate)}</span>
                    {overdue && <Badge tone="red" icon="clock">Quá hạn</Badge>}
                    {latest?.billCode === b.billCode && <Badge tone="blue" icon="sparkle">Mới nhất</Badge>}
                    <span className="font-mono text-xs">{b.billCode}</span>
                  </div>
                </div>
                <div className="money shrink-0 text-base font-semibold text-ink">{vnd(b.amountVnd)}</div>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between border-t border-stroke pt-2.5 text-sm">
        <span className="text-ink-2">Đã chọn {picked.filter((c) => bills.some((b) => b.billCode === c)).length} hóa đơn</span>
        <span className="money text-base font-semibold text-ink">Tổng {vnd(total)}</span>
      </div>
      {stale.length > 0 && <p role="status" className="flex items-center gap-1.5 text-sm text-warning"><Icon name="warning" className="size-4" />Hóa đơn {stale.join(", ")} không còn nợ. Hãy chọn lại rồi xác nhận.</p>}
    </div>
  );
}

/** Hạn mức tổng cho hóa đơn: không bắt buộc, vì số phải trả đã là tổng các hóa đơn được chọn. Chỉ để kiểm tra:
 * ví không đổi hay trả một phần hóa đơn cho khớp điều kiện. */
function OptionalCap({ id, budget, onChange, attention = false, hint, suggest, locked = false }: {
  id: string; budget: PriceDraft | undefined; onChange: (b: PriceDraft | undefined) => void;
  attention?: boolean; hint?: string; suggest?: { label: string; value: unknown };
  /** Câu gốc có đặt điều kiện: không bỏ chọn được (sửa câu rồi Phân tích lại nếu muốn bỏ). */ locked?: boolean;
}) {
  const on = budget !== undefined;
  return (
    <div data-field="budget" className={`rounded-ctl-lg border p-2 sm:col-span-2 ${attention ? "border-danger-stroke bg-danger-bg/70" : "border-transparent"}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="flex min-h-10 items-center gap-2.5 text-sm font-medium text-ink">
          <input type="checkbox" className="size-[18px]" checked={on} disabled={locked && on}
            title={locked && on ? "Câu gốc có điều kiện này; muốn bỏ thì sửa câu rồi bấm Phân tích lại" : undefined}
            onChange={(e) => onChange(e.target.checked ? { op: "lte", amountVnd: undefined } : undefined)} />
          Điều kiện tổng tiền hóa đơn (tùy chọn)
        </label>
        {attention && <Badge tone="red" icon="warning">Cần xác nhận</Badge>}
      </div>
      {hint && <p className="mt-1 text-sm text-ink-2">{hint}</p>}
      {on && <div className="mt-1.5"><PriceInput id={id} name="tổng tiền hóa đơn" value={budget} onChange={(v) => onChange(v ?? { op: "lte" })} /></div>}
      {suggest && (
        <div className="mt-2">
          <Button size="sm" variant="secondary" onClick={() => onChange(suggest.value as PriceDraft)}>{suggest.label}</Button>
        </div>
      )}
    </div>
  );
}

/** Ô điều kiện. htmlFor: ô chỉ có một control (nhãn gắn với control); không có thì cả ô là một nhóm có nhãn. */
function Field({ label, tone, hint, children, wide, htmlFor, fieldKey, attention = false }: {
  label: string; tone: Tone; hint?: ReactNode; children: ReactNode; wide?: boolean; htmlFor?: string; fieldKey?: string;
  /** Câu gốc có nói mà ví chưa đọc trọn: nhãn "Cần xác nhận" thay "Thiếu". */ attention?: boolean;
}) {
  const id = useId();
  const ring = tone === "missing" ? "border-danger-stroke bg-danger-bg/70" : tone === "assumed" ? "border-warning-stroke bg-warning-bg/80" : "border-transparent";
  const labelCls = "text-sm font-medium text-ink-2";
  return (
    <div data-field={fieldKey} role={htmlFor ? undefined : "group"} aria-labelledby={htmlFor ? undefined : `${id}-l`}
      aria-describedby={hint ? `${id}-h` : undefined}
      className={`min-w-0 rounded-ctl-lg border px-2.5 py-2 ${ring} ${wide ? "sm:col-span-2" : ""}`}>
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        {htmlFor ? <label htmlFor={htmlFor} className={labelCls}>{label}</label> : <span id={`${id}-l`} className={labelCls}>{label}</span>}
        {attention ? <Badge tone="red" icon="warning">Cần xác nhận</Badge> : tone === "missing" && <Badge tone="red" icon="warning">Thiếu</Badge>}
        {tone === "assumed" && <Badge tone="amber" icon="sparkle">AI tự hiểu</Badge>}
      </div>
      {children}
      {hint && <p id={`${id}-h`} className={`mt-1.5 text-sm ${attention ? "text-ink-2" : "text-ink-3"}`}>{hint}</p>}
    </div>
  );
}

/** Chú thích màu ô: chỉ hiện loại đang có trên thẻ (không còn ô thiếu thì không nhắc "Thiếu"). */
function Legend({ missing, assumed }: { missing: boolean; assumed: boolean }) {
  if (!missing && !assumed) return null;
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      {missing && <Badge tone="red" icon="warning">Thiếu</Badge>}
      {assumed && <Badge tone="amber" icon="sparkle">AI tự hiểu</Badge>}
    </div>
  );
}
