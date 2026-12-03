"use client";
// Sơ đồ giường xe khách (hai tầng): AI gợi ý giường, người dùng bấm để đổi. Máy chủ kiểm lại khi tạo đơn cuối
// (checkBusSeatChoice: đúng tầng, cạnh nhau, khu vực, cửa sổ / lối đi, ngân sách, giường còn trống).
import { vnd } from "./format";
import { ticketPriceIssues, type PriceCond } from "@/core/price";
import { Icon } from "./icons";

type Deck = "lower" | "upper";
type Seat = { code: string; deck: Deck; row: number; side: "left" | "right"; col: number };

export type BusSeatMapData = {
  seats: Seat[]; taken: string[]; priceVnd: Record<Deck, number>; quantity: number; seatsAdjacent: boolean;
  deck: Deck | "any"; zone: "front" | "middle" | "back" | "any"; position: "window" | "aisle" | "any";
  budget?: PriceCond; unitPrice?: PriceCond; // cùng bộ so sánh với máy chủ (core/price.ts)
};

const DECK_NAME: Record<Deck, string> = { lower: "Tầng dưới", upper: "Tầng trên" };
const ZONE_NAME = { front: "đầu xe", middle: "giữa xe", back: "cuối xe" } as const;
const zoneOf = (s: Seat) => (s.row <= 2 ? "front" : s.row <= 4 ? "middle" : "back");

/** Số giường mỗi phía lối đi (bố trí 2|1 hay 1|2). */
const widthOf = (d: BusSeatMapData, side: Seat["side"]) =>
  Math.max(0, ...d.seats.filter((s) => s.side === side && s.row === 1 && s.deck === "lower").map((s) => s.col));

/** Cạnh cửa sổ / cạnh lối đi: bên trái cột 1 sát cửa sổ; bên phải cột 1 sát lối đi (giống máy chủ). */
function positionsOf(d: BusSeatMapData, s: Seat): ("window" | "aisle")[] {
  const w = widthOf(d, s.side);
  const window = s.side === "left" ? s.col === 1 : s.col === w;
  const aisle = s.side === "left" ? s.col === w : s.col === 1;
  return [...(window ? ["window" as const] : []), ...(aisle ? ["aisle" as const] : [])];
}

/** Các giường cạnh nhau: cùng tầng, cùng hàng, cùng phía lối đi, cột liên tiếp. */
function adjacent(seats: Seat[]): boolean {
  const s = [...seats].sort((a, b) => a.col - b.col);
  return s.every((x, i) => i === 0 || (x.deck === s[0].deck && x.row === s[0].row && x.side === s[0].side && x.col === s[i - 1].col + 1));
}

/** Một điểm lựa chọn chưa đạt. consentable: điều kiện vị trí người dùng tự đồng ý đổi được (máy chủ miễn đúng quy tắc này). */
export type SeatIssue = { rule: string; text: string; consentable: boolean };

/** Mọi điểm chưa đạt của lựa chọn hiện tại (máy chủ vẫn kiểm lại, cùng mã quy tắc B7, B8, B13, B14). */
export function busSeatIssues(d: BusSeatMapData, picked: string[]): SeatIssue[] {
  if (picked.length !== d.quantity) return [{ rule: "count", text: `Chọn đủ ${d.quantity} giường (đang chọn ${picked.length}).`, consentable: false }];
  const seats = picked.map((c) => d.seats.find((s) => s.code === c)).filter((s): s is Seat => !!s);
  if (seats.length !== picked.length) return [{ rule: "unknown", text: "Có giường không thuộc xe này.", consentable: false }];
  const out: SeatIssue[] = [];
  const wrongDeck = d.deck === "any" ? [] : seats.filter((s) => s.deck !== d.deck);
  if (wrongDeck.length) {
    out.push({ rule: "B7", consentable: true, text: `Bạn đã chọn ${DECK_NAME[d.deck as Deck].toLowerCase()}. Giường ${wrongDeck.map((s) => s.code).join(", ")} ở ${DECK_NAME[wrongDeck[0].deck].toLowerCase()}.` });
  }
  if (d.seatsAdjacent && seats.length > 1 && !adjacent(seats)) {
    out.push({ rule: "B8", consentable: true, text: `Bạn đã dặn giường cạnh nhau. Giường ${picked.join(", ")} không nằm liền nhau cùng hàng, cùng phía lối đi.` });
  }
  const wrongZone = d.zone === "any" ? [] : seats.filter((s) => zoneOf(s) !== d.zone);
  if (wrongZone.length) {
    out.push({ rule: "B13", consentable: true, text: `Bạn đã dặn giường ở ${ZONE_NAME[d.zone as keyof typeof ZONE_NAME]}. Giường ${wrongZone.map((s) => s.code).join(", ")} ở ${ZONE_NAME[zoneOf(wrongZone[0])]}.` });
  }
  if (d.position !== "any" && !seats.some((s) => positionsOf(d, s).includes(d.position as "window" | "aisle"))) {
    const where = d.position === "window" ? "cạnh cửa sổ" : "cạnh lối đi";
    out.push({ rule: "B14", consentable: true, text: `Bạn đã dặn ${seats.length > 1 ? "ít nhất một giường " : "giường "}${where}. Không giường nào đang chọn ${where}.` });
  }
  // Giá: không đồng ý đổi được (đổi giường không phải nới ngân sách).
  for (const p of ticketPriceIssues(d, seats.map((s) => ({ code: s.code, amountVnd: d.priceVnd[s.deck] })))) out.push({ rule: "price", text: p.reason, consentable: false });
  return out;
}

/** Lỗi phía giao diện cho lựa chọn hiện tại, bỏ qua các quy tắc người dùng đã đồng ý đổi (skip); null = hợp lệ. */
export function busSeatProblem(d: BusSeatMapData, picked: string[], skip: readonly string[] = []): string | null {
  return busSeatIssues(d, picked).find((i) => !skip.includes(i.rule))?.text ?? null;
}

/** Tổng tiền của các giường đang chọn (giá theo tầng). */
export function busSeatTotal(d: BusSeatMapData, picked: string[]): number {
  return picked.reduce((a, c) => a + (d.priceVnd[d.seats.find((s) => s.code === c)?.deck ?? "lower"] ?? 0), 0);
}

export function BusSeatPicker({ data, picked, onChange, disabled, consented = [] }: {
  data: BusSeatMapData; picked: string[]; onChange: (seats: string[]) => void; disabled?: boolean;
  /** Quy tắc vị trí người dùng đã đồng ý đổi cho đúng lựa chọn đang chọn. */
  consented?: readonly string[];
}) {
  const taken = new Set(data.taken);
  const decks: Deck[] = ["lower", "upper"];
  const rows = [...new Set(data.seats.map((s) => s.row))].sort((a, b) => a - b);
  const problem = busSeatProblem(data, picked, consented);
  const offDeck = (s: Seat) => data.deck !== "any" && s.deck !== data.deck;

  function toggle(code: string) {
    if (disabled || taken.has(code)) return;
    if (picked.includes(code)) onChange(picked.filter((c) => c !== code));
    else if (data.quantity === 1) onChange([code]);
    else if (picked.length < data.quantity) onChange([...picked, code]);
    else onChange([...picked.slice(1), code]); // đủ số giường: bỏ giường chọn sớm nhất
  }

  const seatBtn = (s: Seat) => {
    const isTaken = taken.has(s.code), isPicked = picked.includes(s.code), off = offDeck(s);
    const cls = isTaken ? "cursor-not-allowed border-stroke bg-surface-3 text-ink-3"
      : isPicked ? "border-brand-600 bg-brand-600 text-white shadow-e2"
      : off ? "border-dashed border-stroke-strong bg-surface text-ink-3 hover:border-warning-stroke hover:bg-warning-bg"
      : "border-stroke-strong bg-surface text-ink-2 hover:border-brand-500 hover:bg-brand-50";
    const pos = positionsOf(data, s).map((p) => (p === "window" ? "cạnh cửa sổ" : "cạnh lối đi")).join(", ");
    return (
      <button key={s.code} type="button" disabled={disabled || isTaken} onClick={() => toggle(s.code)} aria-pressed={isPicked} title={isTaken ? "Đã bán" : off ? "Khác tầng đã dặn" : undefined}
        aria-label={`Giường ${s.code}, ${DECK_NAME[s.deck].toLowerCase()}, hàng ${s.row}${pos ? `, ${pos}` : ""}${isTaken ? ", đã bán" : isPicked ? ", đang chọn" : off ? ", khác tầng đã dặn" : ""}`}
        className={`h-9 w-11 rounded-md border font-semibold transition-colors disabled:cursor-not-allowed ${isTaken ? "text-base" : "text-xs"} ${cls}`}>
        {isTaken ? "×" : s.code}
      </button>
    );
  };

  return (
    <div className="mt-2.5 rounded-ctl-lg bg-surface-2 p-3.5" role="group" aria-label="Sơ đồ giường">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-ink-2">
        <span>Bấm giường để đổi chỗ (AI đã gợi ý sẵn). Cần <b className="text-ink">{data.quantity} giường
          {data.deck !== "any" ? ` ${DECK_NAME[data.deck].toLowerCase()}` : ""}{data.seatsAdjacent ? " cạnh nhau" : ""}</b>.</span>
        <span className="flex items-center gap-3 text-xs">
          <Legend cls="border-stroke-strong bg-surface" text="Trống" />
          <Legend cls="border-brand-600 bg-brand-600" text="Đang chọn" />
          <Legend cls="border-stroke bg-surface-3 text-ink-3" text="Đã bán" mark="×" />
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {decks.map((deck) => (
          <section key={deck} aria-label={DECK_NAME[deck]}
            className={`rounded-ctl-lg bg-surface p-3 ${data.deck !== "any" && data.deck !== deck ? "opacity-70" : ""}`}>
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-semibold text-ink">{DECK_NAME[deck]}
                {data.deck !== "any" && data.deck !== deck && <span className="ml-1.5 font-normal text-ink-3">· khác lời dặn, chọn thì ví hỏi lại</span>}
              </span>
              <span className="money text-ink-3">{vnd(data.priceVnd[deck])}/giường</span>
            </div>
            <div className="mb-2 flex items-center gap-1.5 text-xs text-ink-3"><Icon name="arrowRight" className="size-3.5 -rotate-90" />Đầu xe</div>
            <div className="space-y-1.5 overflow-x-auto">
              {rows.map((row) => {
                const left = data.seats.filter((s) => s.deck === deck && s.row === row && s.side === "left").sort((a, b) => a.col - b.col);
                const right = data.seats.filter((s) => s.deck === deck && s.row === row && s.side === "right").sort((a, b) => a.col - b.col);
                return (
                  <div key={row} className="flex items-center gap-1.5">
                    <span className="w-4 text-center text-xs font-semibold text-ink-3">{row}</span>
                    <div className="flex gap-1">{left.map(seatBtn)}</div>
                    <span className="w-5 shrink-0" aria-hidden />
                    <div className="flex gap-1">{right.map(seatBtn)}</div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stroke pt-2.5 text-sm">
        <span className="text-ink-2">Giường: <b className="text-ink">{picked.length ? picked.join(", ") : "chưa chọn"}</b> · <span className="money font-semibold text-ink">{vnd(busSeatTotal(data, picked))}</span></span>
        {problem && <span role="status" className="flex items-center gap-1.5 text-warning"><Icon name="warning" className="size-4" />{problem}</span>}
      </div>
    </div>
  );
}

function Legend({ cls, text, mark }: { cls: string; text: string; mark?: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden className={`inline-flex size-4 items-center justify-center rounded border text-[10px] leading-none ${cls}`}>{mark}</span>{text}
    </span>
  );
}
