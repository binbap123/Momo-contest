"use client";
// Thẻ ủy quyền (đặc tả mục 7.2): điều kiện đã hiểu, trường thiếu (đỏ), trường code tự hiểu (vàng), câu hỏi làm rõ, nút xác nhận.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Catalog, Choice, Conditions, Confirmed, MandateDraft, Service } from "./types";
import { FIELD_LABEL, SERVICE_ICON, SERVICE_LABEL, dateTime, dayLabel, escalateLabel, vnd } from "./format";
import { Badge, Button, Notice } from "./ui";
import { api } from "./api";
import { CarrierLogo } from "./DataPackagePicker";
import { detectCarrier, formatMsisdn, normalizeMsisdn } from "@/services/mobile/carriers";

/** Câu hỏi làm rõ cho từng trường còn thiếu. */
const QUESTION: Record<string, string> = {
  service: "Bạn muốn làm việc gì: vé xe, vé phim, tiền điện, tiền nước hay gói data?",
  budget: "Bạn cho phép chi tối đa bao nhiêu?",
  origin: "Bạn đi từ đâu?", destination: "Bạn muốn đến đâu?", date: "Ngày nào? Câu lệnh chưa rõ ngày cụ thể.",
  quantity: "Bạn cần mấy vé?", movieId: "Bạn muốn xem phim nào?", cinemaIds: "Tìm ở rạp nào, hay mọi rạp trong danh mục?",
  placeId: "Trả cho địa điểm nào trong danh bạ?", billCodes: "Bạn muốn trả những hóa đơn nào?",
  contactId: "Mua data cho ai trong danh bạ?", subscriberId: "Người này có nhiều số. Bạn muốn nạp cho số nào?",
  gb: "Bạn cần bao nhiêu GB?", days: "Bạn cần dùng trong bao nhiêu ngày?",
  allocation: "Bạn cần dung lượng đó mỗi ngày hay cho cả kỳ?",
  autoRenew: "Bản thử nghiệm chỉ hỗ trợ mua một lần, không tự gia hạn. Bạn có muốn mua một lần không?",
};

const DEFAULTS: Record<Service, Conditions> = {
  bus: { service: "bus", escalateIf: [], quantity: 1, seatsAdjacent: false, deck: "any", operatorIds: null, departFrom: "00:00", departTo: "23:59" },
  movie: { service: "movie", escalateIf: [], quantity: 1, cinemaIds: null, language: "any", seatsAdjacent: false, noCombo: false, timeFrom: "00:00", timeTo: "23:59" },
  electricity: { service: "electricity", escalateIf: [], period: null },
  water: { service: "water", escalateIf: [], period: null },
  mobile_data: { service: "mobile_data", escalateIf: [], network: "any", autoRenew: false, scope: null },
};

const topKey = (k: string) => k.split(".")[0];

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
export type NextAction = { label: string; onClick: () => void; busy: boolean };

export function MandateCard({ draft, confirmed, catalog, sessionId, busy, error, onConfirm, next }: {
  draft: MandateDraft; confirmed: Confirmed | null; catalog: Catalog; sessionId: string | null; busy: boolean; error: string | null;
  onConfirm: (conditions: Conditions) => void; next?: NextAction;
}) {
  const [c, setC] = useState<Conditions>(() => ({ ...draft.conditions }));
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [phone, setPhone] = useState(""); // gói data: số nhập tay
  // Điện/nước: khoá "dịch vụ|địa điểm" mà danh sách hóa đơn vừa báo là không còn hóa đơn nào cần trả.
  const [noBills, setNoBills] = useState<string | null>(null);
  const onEmpty = useCallback((key: string | null) => setNoBills(key), []);
  const service = c.service as Service | undefined;

  const set = (key: string, value: unknown) => {
    setC((prev) => ({ ...prev, [key]: value }));
    setTouched((t) => new Set(t).add(key));
  };
  const missing = new Set(draft.missing.map(topKey).filter((k) => !touched.has(k)));
  const assumed = new Set(draft.assumptions.map(topKey).filter((k) => !touched.has(k)));
  const dirty = confirmed !== null && stable(confirmed.conditions) !== stable(c);
  const empty = (service === "electricity" || service === "water") && typeof c.placeId === "string"
    && noBills === `${service}|${c.placeId}`;

  const tone = (key: string) => (missing.has(key) || (c[key] === undefined && key !== "service") ? "missing" : assumed.has(key) ? "assumed" : "ok");
  const choicesFor = (key: string, fallback: Choice[]) => draft.choices[key]?.length ? draft.choices[key] : fallback;

  const row = (key: string, input: ReactNode, hint?: ReactNode, wide?: boolean) => (
    <Field key={key} label={FIELD_LABEL[key] ?? key} tone={tone(key)} hint={hint} wide={wide}>{input}</Field>
  );
  const str = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : "");
  const num = (k: string) => (typeof c[k] === "number" ? String(c[k]) : "");
  const select = (k: string, options: Choice[], placeholder = "Chọn…") => (
    <select className="field" value={str(k)} onChange={(e) => set(k, e.target.value || undefined)}>
      <option value="">{placeholder}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
  const enumSelect = (k: string, options: [string, string][]) => select(k, options.map(([id, label]) => ({ id, label })));
  /** Ô tùy chọn: bỏ trống nghĩa là "sao cũng được" (không tô đỏ). Chọn "any" thì xoá điều kiện. */
  const optionalSelect = (k: string, label: string, options: [string, string][], hint?: ReactNode) => (
    <Field key={k} label={label} tone={assumed.has(k) ? "assumed" : "ok"} hint={hint}>
      <select className="field" value={str(k) || "any"} onChange={(e) => set(k, e.target.value === "any" ? undefined : e.target.value)}>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </Field>
  );
  /** Lời dặn vị trí máy chưa kiểm được: hiện rõ để người dùng xoá hoặc sửa, nếu giữ thì ví dừng lại hỏi. */
  const seatNoteField = () => typeof c.seatNote === "string" && c.seatNote ? (
    <Field key="seatNote" wide label={FIELD_LABEL.seatNote} tone="assumed"
      hint="Ví chưa tự kiểm được yêu cầu này nên sẽ dừng lại hỏi (CẦN LÀM RÕ). Xoá nếu không bắt buộc.">
      <div className="flex gap-2">
        <input className="field" value={str("seatNote")} onChange={(e) => set("seatNote", e.target.value || undefined)} />
        <Button size="sm" variant="secondary" onClick={() => set("seatNote", undefined)}>Bỏ yêu cầu</Button>
      </div>
    </Field>
  ) : null;
  const numberInput = (k: string, step = 1, min = 1) => (
    <input className="field" type="number" min={min} step={step} value={num(k)}
      onChange={(e) => set(k, e.target.value === "" ? undefined : Number(e.target.value))} />
  );
  const time = (k: string) => <input className="field" type="time" value={str(k)} onChange={(e) => set(k, e.target.value || undefined)} />;
  const check = (k: string, label: string) => (
    <label className="flex items-center gap-2 py-1.5 text-sm">
      <input type="checkbox" className="size-4 accent-brand-600" checked={c[k] === true} onChange={(e) => set(k, e.target.checked)} />
      {label}
    </label>
  );
  const dateInput = (k: string) => (
    <input className="field" type="date" value={str(k)} onChange={(e) => set(k, e.target.value || undefined)} />
  );

  const budget = c.budget as { op?: "lte" | "lt"; amountVnd?: number } | undefined;
  const setBudget = (patch: Partial<{ op: "lte" | "lt"; amountVnd: number | undefined }>) =>
    set("budget", { op: budget?.op ?? "lte", amountVnd: budget?.amountVnd, ...patch });
  const escalate = Array.isArray(c.escalateIf) ? (c.escalateIf as string[]) : [];
  const afterTime = escalate.find((e) => e.startsWith("after:"))?.slice(6) ?? "";

  /** Nhà xe đã dặn (đặc tả 4.1): một hoặc vài nhà xe, hoặc mọi nhà xe (null). Sai nhà xe thì ví chặn (B5). */
  function operatorField(): ReactNode {
    const picked = Array.isArray(c.operatorIds) ? (c.operatorIds as string[]) : [];
    const anyOp = !Array.isArray(c.operatorIds) || picked.length === 0;
    const toggle = (id: string, on: boolean) => {
      const next = on ? [...picked.filter((x) => x !== id), id] : picked.filter((x) => x !== id);
      set("operatorIds", next.length ? next : null);
    };
    return (
      <Field key="operatorIds" wide label={FIELD_LABEL.operatorIds} tone={missing.has("operatorIds") ? "missing" : assumed.has("operatorIds") ? "assumed" : "ok"}
        hint="Không chọn nhà xe nào = đi xe nào cũng được. Đã chọn thì đơn của nhà xe khác sẽ bị chặn.">
        <div className="flex flex-wrap gap-x-4">
          {choicesFor("operatorIds", catalog.operators).map((x) => (
            <label key={x.id} className="flex items-center gap-2 py-1.5 text-sm">
              <input type="checkbox" className="size-4 accent-brand-600" checked={picked.includes(x.id)}
                onChange={(e) => toggle(x.id, e.target.checked)} />
              {x.label}
            </label>
          ))}
          <label className="flex items-center gap-2 py-1.5 text-sm text-zinc-500">
            <input type="checkbox" className="size-4 accent-brand-600" checked={anyOp} onChange={() => set("operatorIds", null)} />
            Nhà xe nào cũng được
          </label>
        </div>
      </Field>
    );
  }

  function fieldsFor(s: Service): ReactNode[] {
    switch (s) {
      case "bus": return [
        row("origin", select("origin", choicesFor("origin", catalog.cities))),
        row("destination", select("destination", choicesFor("destination", catalog.cities))),
        row("date", dateInput("date"), typeof c.date === "string" ? dayLabel(c.date) : undefined),
        <TimeRange key="t" label="Khung giờ khởi hành" from={time("departFrom")} to={time("departTo")} tone={tone("departFrom") === "ok" ? tone("departTo") : tone("departFrom")} />,
        row("quantity", numberInput("quantity")),
        row("deck", enumSelect("deck", [["any", "Tầng nào cũng được"], ["lower", "Tầng dưới"], ["upper", "Tầng trên"]])),
        <Field key="adj" label="Vị trí" tone="ok">{check("seatsAdjacent", "Các giường phải cạnh nhau")}</Field>,
        optionalSelect("zone", FIELD_LABEL.zone, [["any", "Chỗ nào cũng được"], ["front", "Đầu xe (hàng 1–2)"], ["middle", "Giữa xe (hàng 3–4)"], ["back", "Cuối xe (hàng 5–6)"]]),
        optionalSelect("position", FIELD_LABEL.position, [["any", "Sao cũng được"], ["window", "Cạnh cửa sổ"], ["aisle", "Cạnh lối đi"]],
          (c.quantity as number) > 1 ? "Đặt nhiều giường: ít nhất một giường đạt yêu cầu này." : undefined),
        operatorField(),
        seatNoteField(),
        <Field key="esc" label="Dặn phải hỏi" tone={assumed.has("escalateIf") ? "assumed" : "ok"}
          hint="Chuyến khởi hành sau giờ này sẽ không tự chọn, AI phải hỏi bạn trước.">
          <input className="field" type="time" value={afterTime}
            onChange={(e) => set("escalateIf", [...escalate.filter((x) => !x.startsWith("after:")), ...(e.target.value ? [`after:${e.target.value}`] : [])])} />
        </Field>,
      ];
      case "movie": {
        // Phạm vi rạp (đặc tả 4.2): một hoặc vài rạp cụ thể, hoặc "mọi rạp trong danh mục" (null). Chưa chọn = undefined -> phải hỏi.
        const picked = Array.isArray(c.cinemaIds) ? (c.cinemaIds as string[]) : [];
        const anyCinema = c.cinemaIds === null;
        const toggleCinema = (id: string, on: boolean) => {
          const next = on ? [...picked.filter((x) => x !== id), id] : picked.filter((x) => x !== id);
          set("cinemaIds", next.length ? next : undefined);
        };
        return [
        row("movieId", select("movieId", choicesFor("movieId", catalog.movies), "Chọn phim…")),
        <Field key="cinemaIds" wide label={FIELD_LABEL.cinemaIds} tone={c.cinemaIds === undefined || missing.has("cinemaIds") ? "missing" : "ok"}
          hint="Chọn rạp cụ thể, hoặc cho phép tìm ở mọi rạp trong danh mục.">
          <div className="flex flex-wrap gap-x-4">
            {choicesFor("cinemaIds", catalog.cinemas).map((x) => (
              <label key={x.id} className="flex items-center gap-2 py-1.5 text-sm">
                <input type="checkbox" className="size-4 accent-brand-600" disabled={anyCinema}
                  checked={picked.includes(x.id)} onChange={(e) => toggleCinema(x.id, e.target.checked)} />
                {x.label}
              </label>
            ))}
            <label className="flex items-center gap-2 py-1.5 text-sm">
              <input type="checkbox" className="size-4 accent-brand-600" checked={anyCinema}
                onChange={(e) => set("cinemaIds", e.target.checked ? null : undefined)} />
              Mọi rạp trong danh mục
            </label>
          </div>
        </Field>,
        row("date", dateInput("date"), typeof c.date === "string" ? dayLabel(c.date) : undefined),
        <TimeRange key="t" label="Khung giờ suất chiếu" from={time("timeFrom")} to={time("timeTo")} tone={tone("timeFrom") === "ok" ? tone("timeTo") : tone("timeFrom")} />,
        row("quantity", numberInput("quantity")),
        row("language", enumSelect("language", [["any", "Bản nào cũng được"], ["subtitled", "Phụ đề"], ["dubbed", "Lồng tiếng"]])),
        optionalSelect("format", FIELD_LABEL.format, [["any", "2D hay 3D đều được"], ["2D", "2D"], ["3D", "3D"]]),
        optionalSelect("zone", FIELD_LABEL.zone, [["any", "Chỗ nào cũng được"], ["front", "Hàng đầu (A–B, gần màn hình)"], ["middle", "Hàng giữa (C–D)"], ["back", "Hàng cuối (E–F)"]]),
        seatNoteField(),
        <Field key="opt" label="Yêu cầu khác" tone="ok">
          {check("seatsAdjacent", "Ghế cạnh nhau")}
          {check("noCombo", "Không mua combo")}
        </Field>,
        ];
      }
      case "electricity":
      case "water": return [
        row("placeId", (
          <select className="field" value={str("placeId")} onChange={(e) => {
            // Đổi địa điểm thì danh sách hóa đơn đổi theo: bỏ các hóa đơn đã chọn của địa điểm cũ
            setC((p) => ({ ...p, placeId: e.target.value || undefined, billCodes: undefined, period: null }));
            setTouched((t) => new Set(t).add("placeId").add("billCodes"));
          }}>
            <option value="">Chọn…</option>
            {choicesFor("placeId", catalog.places).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        ), "Mã khách lấy từ danh bạ địa điểm, AI không tự suy ra.", true),
        <Field key="billCodes" wide label={FIELD_LABEL.billCodes} tone={empty ? "ok" : tone("billCodes")}
          hint={empty ? undefined : "Tick từng hóa đơn muốn trả. Ví chỉ trả đúng các hóa đơn này, đúng số tiền ghi trong công nợ."}>
          <BillPicker sessionId={sessionId} service={s} placeId={str("placeId")} next={next}
            placeName={catalog.places.find((p) => p.id === str("placeId"))?.label.split(" · ")[0] ?? ""}
            picked={Array.isArray(c.billCodes) ? (c.billCodes as string[]) : []}
            onEmpty={onEmpty}
            onChange={(codes) => set("billCodes", codes.length ? codes : undefined)} />
        </Field>,
      ];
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
        };
        return [
          <Field key="sub" wide label={FIELD_LABEL.subscriberId} tone={tone("subscriberId") === "ok" ? tone("contactId") : tone("subscriberId")}
            hint="Nhà mạng nhận diện theo đầu số và là bên nhận tiền. Số nhập tay được coi là trả trước, chỉ 4G.">
            <div className="flex items-center gap-2">
              <CarrierLogo carrierId={subCarrier} size="sm" />
              <select className="field" value={subId} onChange={(e) => {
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
              <input className="field" inputMode="tel" placeholder="Hoặc nhập số điện thoại, vd 0912 345 678" value={phone}
                onChange={(e) => {
                  const v = e.target.value;
                  setPhone(v);
                  const n = normalizeMsisdn(v);
                  if (n && detectCarrier(n)) setSub(`tel:${n}`, `tel:${n}`);
                }} />
              {phone && (
                <span className={`shrink-0 text-xs ${phoneCarrier && phoneOk ? "text-emerald-700" : "text-red-600"}`}>
                  {!phoneOk ? "Chưa đủ 10 số" : phoneCarrier ? phoneCarrier.name : "Đầu số lạ"}
                </span>
              )}
            </div>
          </Field>,
          row("gb", numberInput("gb", 0.5, 0.5)),
          row("allocation", enumSelect("allocation", [["daily", "Mỗi ngày"], ["total", "Tổng cả kỳ"]])),
          row("days", numberInput("days")),
          row("network", enumSelect("network", [["any", "4G hoặc 5G"], ["4g", "Chỉ 4G"], ["5g", "Chỉ 5G"]])),
          <Field key="renew" label={FIELD_LABEL.autoRenew} tone={missing.has("autoRenew") ? "missing" : assumed.has("autoRenew") ? "assumed" : "ok"}>
            <label className="flex items-center gap-2 py-1.5 text-sm">
              <input type="checkbox" className="size-4 accent-brand-600" checked={c.autoRenew === false}
                onChange={(e) => set("autoRenew", e.target.checked ? false : undefined)} />
              Mua một lần, hết gói thì dừng
            </label>
          </Field>,
        ];
      }
    }
  }

  // Không chọn sẵn được hóa đơn (kỳ đã trả, kỳ không có): báo kết quả tra thay vì hỏi "trả những hóa đơn nào?".
  // Hết hẳn hóa đơn thì danh sách hóa đơn tự báo (kèm hóa đơn đã trả), không lặp thông báo ở đây.
  const billNotice = draft.billNotice && !draft.billNotice.nothingToPay && !empty && (service === "electricity" || service === "water")
    ? draft.billNotice : null;
  const questions = [...missing].filter((k) => QUESTION[k] && !((billNotice || empty) && k === "billCodes"));
  const notSupported = service && !catalog.services.includes(service);

  return (
    <div className="space-y-4">
      <blockquote className="rounded-xl bg-zinc-50 px-3.5 py-2.5 text-sm text-zinc-700">
        <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Lời dặn gốc</span>
        <p className="mt-0.5">“{draft.rawText || "(nhập tay)"}”</p>
      </blockquote>

      {questions.length > 0 && (
        <Notice tone="amber">
          <div className="mb-1 font-semibold">AI cần bạn làm rõ trước khi tìm</div>
          <ul className="list-disc space-y-0.5 pl-5">{questions.map((k) => <li key={k}>{QUESTION[k]}</li>)}</ul>
        </Notice>
      )}
      {billNotice && <Notice tone="blue"><div className="mb-1 font-semibold">Kết quả tra công nợ</div>{billNotice.message}</Notice>}

      <Field label="Dịch vụ" tone={service ? "ok" : "missing"}>
        <select className="field" value={service ?? ""} onChange={(e) => {
          const s = e.target.value as Service;
          if (!s) return;
          const bill = s === "electricity" || s === "water"; // hóa đơn không cần ngân sách
          setC({ ...DEFAULTS[s], ...(budget && !bill ? { budget } : {}) });
          setTouched(new Set(["service"]));
        }}>
          <option value="">Chọn dịch vụ…</option>
          {(Object.keys(SERVICE_LABEL) as Service[]).map((s) => <option key={s} value={s}>{SERVICE_ICON[s]} {SERVICE_LABEL[s]}</option>)}
        </select>
      </Field>

      {service && (
        <>
          {service === "electricity" || service === "water" ? null : (
          <Field label="Ngân sách" tone={tone("budget")}
            hint={<>“Tối đa 500k” cho phép đúng 500.000đ; “dưới 500k” phải nhỏ hơn hẳn 500.000đ.{budget?.amountVnd ? ` Hiện: ${budget.op === "lt" ? "dưới" : "tối đa"} ${vnd(budget.amountVnd)}.` : ""}</>}>
            <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2">
              <select className="field" value={budget?.op ?? "lte"} onChange={(e) => setBudget({ op: e.target.value as "lte" | "lt" })}>
                <option value="lte">Tối đa (≤)</option>
                <option value="lt">Dưới (&lt;)</option>
              </select>
              <input className="field" type="number" min={1000} step={1000} placeholder="Số tiền (đồng)" value={budget?.amountVnd ?? ""}
                onChange={(e) => setBudget({ amountVnd: e.target.value === "" ? undefined : Number(e.target.value) })} />
            </div>
          </Field>
          )}
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{fieldsFor(service)}</div>
          {(service === "electricity" || service === "water") && <OptionalCap budget={budget} onChange={(b) => set("budget", b)} />}
          {escalate.filter((e) => !e.startsWith("after:")).length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="text-zinc-500">Dặn phải hỏi:</span>
              {escalate.filter((e) => !e.startsWith("after:")).map((e) => <Badge key={e} tone="amber">{escalateLabel(e)}</Badge>)}
            </div>
          )}
        </>
      )}

      {notSupported && <Notice tone="blue">{SERVICE_LABEL[service]} đang được hoàn thiện. Bạn vẫn xác nhận được giấy ủy quyền nhưng chưa tìm được kết quả.</Notice>}
      {error && !empty && <Notice tone="red">{error}</Notice>}

      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-100 pt-4">
        <Legend />
        <div className="flex-1" />
        {confirmed && !dirty && (
          <span className="text-xs text-zinc-500">Đã xác nhận phiên bản {confirmed.version} · hiệu lực đến {dateTime(confirmed.expiresAt)}</span>
        )}
        <Button busy={busy} disabled={!service || empty || (confirmed !== null && !dirty)} onClick={() => onConfirm(c)}>
          {empty ? "Không có hóa đơn cần trả" : confirmed ? (dirty ? `Xác nhận lại (phiên bản ${confirmed.version + 1})` : "Đã xác nhận") : "Xác nhận ủy quyền"}
        </Button>
      </div>
    </div>
  );
}

type Bill = { billCode: string; period: string; amountVnd: number; dueDate: string };
type PaidBill = { billCode: string; period: string; amountVnd: number; viaWallet: boolean };

const fmtPeriod = (p: string) => `${p.slice(5)}/${p.slice(0, 4)}`;
const fmtDate = (d: string) => d.split("-").reverse().join("/");

/** Danh sách hóa đơn còn nợ của địa điểm (kỳ, số tiền, hạn) để tick chọn, như màn thanh toán hóa đơn của MoMo. */
function BillPicker({ sessionId, service, placeId, placeName, picked, onChange, onEmpty, next }: {
  sessionId: string | null; service: "electricity" | "water"; placeId: string; placeName: string; picked: string[];
  onChange: (codes: string[]) => void; onEmpty: (key: string | null) => void; next?: NextAction;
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

  if (!placeId) return <p className="py-1.5 text-sm text-zinc-500">Chọn địa điểm để xem các hóa đơn còn nợ.</p>;
  const current = loaded?.key === key ? loaded : null;
  if (!current) return <div className="h-16 animate-pulse rounded-lg bg-zinc-100" />;
  if (current.error) return <p className="py-1.5 text-sm text-red-700">{current.error}</p>;
  const bills = current.bills ?? [];
  // Hóa đơn đã chọn nhưng không còn trong danh sách (vd vừa được trả ở kênh khác)
  const stale = picked.filter((c) => !bills.some((b) => b.billCode === c));
  if (bills.length === 0) {
    // Hết nợ (ngoài đời: người dùng quên là đã trả): báo rõ như một kết quả tra, liệt kê hóa đơn đã trả, không coi là lỗi.
    const label = `${service === "electricity" ? "Tiền điện" : "Tiền nước"} ${placeName}`.trim();
    return (
      <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-sm">
        <div className="font-semibold text-emerald-800">✓ {label} không còn hóa đơn nào cần trả</div>
        {current.paid.length > 0 ? (
          <>
            <div className="text-xs text-emerald-900/80">Các hóa đơn gần đây đều đã được thanh toán:</div>
            <ul className="space-y-1">
              {current.paid.map((b) => (
                <li key={b.billCode} className="flex flex-wrap items-center gap-2 rounded-md bg-white/70 px-2.5 py-1.5">
                  <span className="font-medium">Kỳ {fmtPeriod(b.period)}</span>
                  <span className="font-mono text-xs text-zinc-500">{b.billCode}</span>
                  <span className="flex-1" />
                  <span className="tabular-nums">{vnd(b.amountVnd)}</span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
                    {b.viaWallet ? "Đã trả qua ví này" : "Đã thanh toán trước đó"}
                  </span>
                </li>
              ))}
            </ul>
            {current.paid.some((b) => b.viaWallet) && <div className="text-xs text-emerald-900/70">Hóa đơn trả qua ví có biên nhận ở cột bên phải.</div>}
          </>
        ) : <div className="text-xs text-emerald-900/80">Sổ công nợ của đơn vị thu không có khoản nào phải trả.</div>}
        {next && <div className="pt-1"><Button size="sm" busy={next.busy} onClick={next.onClick}>{next.label}</Button></div>}
      </div>
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  const total = bills.filter((b) => picked.includes(b.billCode)).reduce((s, b) => s + b.amountVnd, 0);
  const all = bills.every((b) => picked.includes(b.billCode));
  const toggle = (code: string, on: boolean) =>
    onChange(bills.map((b) => b.billCode).filter((c) => (c === code ? on : picked.includes(c))));
  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-2 py-1 text-xs font-medium text-zinc-600">
        <input type="checkbox" className="size-4 accent-brand-600" checked={all}
          onChange={(e) => onChange(e.target.checked ? bills.map((b) => b.billCode) : [])} />
        Chọn tất cả ({bills.length} hóa đơn)
      </label>
      <ul className="space-y-1.5">
        {bills.map((b) => {
          const on = picked.includes(b.billCode);
          const overdue = b.dueDate < today;
          return (
            <li key={b.billCode}>
              <label className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition ${on ? "border-brand-500 bg-brand-50/50" : "border-zinc-200 bg-white hover:border-zinc-300"}`}>
                <input type="checkbox" className="size-4 shrink-0 accent-brand-600" checked={on} onChange={(e) => toggle(b.billCode, e.target.checked)} />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Kỳ {fmtPeriod(b.period)}</div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                    <span>Hạn {fmtDate(b.dueDate)}</span>
                    {overdue && <Badge tone="red">Quá hạn</Badge>}
                    <span className="font-mono">{b.billCode}</span>
                  </div>
                </div>
                <div className="shrink-0 font-semibold tabular-nums">{vnd(b.amountVnd)}</div>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between border-t border-zinc-100 pt-2 text-sm">
        <span className="text-zinc-600">Đã chọn {picked.filter((c) => bills.some((b) => b.billCode === c)).length} hóa đơn</span>
        <span className="font-semibold tabular-nums">Tổng {vnd(total)}</span>
      </div>
      {stale.length > 0 && <p className="text-xs text-amber-700">Hóa đơn {stale.join(", ")} không còn nợ. Hãy chọn lại rồi xác nhận.</p>}
    </div>
  );
}

/** Hạn mức tổng cho hóa đơn: không bắt buộc, vì số phải trả đã là tổng các hóa đơn được chọn. */
function OptionalCap({ budget, onChange }: {
  budget: { op?: "lte" | "lt"; amountVnd?: number } | undefined; onChange: (b: { op: "lte" | "lt"; amountVnd?: number } | undefined) => void;
}) {
  const on = budget !== undefined;
  return (
    <div className="rounded-xl border border-transparent p-2">
      <label className="flex items-center gap-2 text-xs font-medium text-zinc-600">
        <input type="checkbox" className="size-4 accent-brand-600" checked={on}
          onChange={(e) => onChange(e.target.checked ? { op: "lte", amountVnd: undefined } : undefined)} />
        Đặt thêm hạn mức tổng (không bắt buộc)
      </label>
      {on && (
        <input className="field mt-1.5" type="number" min={1000} step={1000} placeholder="Tối đa (đồng)" value={budget?.amountVnd ?? ""}
          onChange={(e) => onChange({ op: budget?.op ?? "lte", amountVnd: e.target.value === "" ? undefined : Number(e.target.value) })} />
      )}
      <p className="mt-1 text-xs text-zinc-500">Số tiền trả bằng tổng các hóa đơn bạn chọn bên dưới, đối chiếu đúng sổ công nợ.</p>
    </div>
  );
}

function Field({ label, tone, hint, children, wide }: {
  label: string; tone: "ok" | "missing" | "assumed"; hint?: ReactNode; children: ReactNode; wide?: boolean;
}) {
  const ring = tone === "missing" ? "border-red-300 bg-red-50/60" : tone === "assumed" ? "border-amber-300 bg-amber-50/70" : "border-transparent";
  return (
    <div className={`min-w-0 rounded-xl border p-2 ${ring} ${wide ? "sm:col-span-2" : ""}`}>
      <div className="mb-1 flex items-center gap-2 text-xs font-medium text-zinc-600">
        {label}
        {tone === "missing" && <Badge tone="red">Thiếu</Badge>}
        {tone === "assumed" && <Badge tone="amber">AI tự hiểu, kiểm tra lại</Badge>}
      </div>
      {children}
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

function TimeRange({ label, from, to, tone }: { label: string; from: ReactNode; to: ReactNode; tone: "ok" | "missing" | "assumed" }) {
  return (
    <Field label={label} tone={tone}>
      <div className="flex items-center gap-2">{from}<span className="text-zinc-400">→</span>{to}</div>
    </Field>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-3 text-xs text-zinc-500">
      <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm border border-red-300 bg-red-50" /> Thiếu</span>
      <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm border border-amber-300 bg-amber-50" /> AI tự hiểu</span>
    </div>
  );
}
