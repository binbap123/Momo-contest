"use client";
// Sơ đồ ghế của một suất chiếu: AI gợi ý ghế, người dùng bấm để đổi. Máy chủ kiểm lại khi tạo đơn cuối.
import { vnd } from "./format";
import { Icon } from "./icons";

type LayoutSeat = { code: string; row: string; number: number; block: number };

export type SeatPickData = {
  showId: string; quantity: number; seatsAdjacent: boolean; priceVnd: number;
  budget: { op: "lte" | "lt"; amountVnd: number };
  layout: LayoutSeat[]; taken: string[];
};

/** Lỗi phía giao diện cho lựa chọn hiện tại (máy chủ vẫn kiểm lại); null = hợp lệ. */
export function seatProblem(d: SeatPickData, picked: string[]): string | null {
  if (picked.length !== d.quantity) return `Chọn đủ ${d.quantity} ghế (đang chọn ${picked.length}).`;
  if (d.seatsAdjacent && picked.length > 1) {
    const seats = picked.map((c) => d.layout.find((s) => s.code === c)!)
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number);
    const ok = seats.every((s, i) => i === 0 || (s.row === seats[i - 1].row && s.block === seats[i - 1].block && s.number === seats[i - 1].number + 1));
    if (!ok) return "Bạn đã dặn ghế cạnh nhau: chọn các ghế liền nhau, cùng hàng, không cách lối đi.";
  }
  const total = picked.length * d.priceVnd;
  if (!(d.budget.op === "lte" ? total <= d.budget.amountVnd : total < d.budget.amountVnd)) {
    return `Tổng ${vnd(total)} vượt ngân sách ${vnd(d.budget.amountVnd)}.`;
  }
  return null;
}

export function SeatPicker({ data, picked, onChange, disabled }: {
  data: SeatPickData; picked: string[]; onChange: (seats: string[]) => void; disabled?: boolean;
}) {
  const taken = new Set(data.taken);
  const rows = [...new Set(data.layout.map((s) => s.row))].sort();
  const blocks = [...new Set(data.layout.map((s) => s.block))].sort((a, b) => a - b);
  const problem = seatProblem(data, picked);

  function toggle(code: string) {
    if (disabled || taken.has(code)) return;
    if (picked.includes(code)) onChange(picked.filter((c) => c !== code));
    else if (data.quantity === 1) onChange([code]);
    else if (picked.length < data.quantity) onChange([...picked, code]);
    else onChange([...picked.slice(1), code]); // đủ số ghế: bỏ ghế chọn sớm nhất
  }

  return (
    <div className="mt-2.5 rounded-ctl-lg border border-stroke bg-surface-2 p-3.5" role="group" aria-label="Sơ đồ ghế">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-ink-2">
        <span>Bấm ghế để đổi chỗ (AI đã gợi ý sẵn). Cần <b className="text-ink">{data.quantity} ghế{data.seatsAdjacent ? " cạnh nhau" : ""}</b>.</span>
        <span className="flex items-center gap-3 text-xs">
          <Legend cls="border-stroke-strong bg-surface" text="Trống" />
          <Legend cls="border-brand-600 bg-brand-600 text-white" text="Đang chọn" />
          <Legend cls="border-stroke bg-surface-3 text-ink-3" text="Đã bán" mark="×" />
        </span>
      </div>
      <div className="mx-auto mb-3 h-1.5 max-w-xs rounded-full bg-stroke-strong" aria-hidden />
      <div className="mb-2 text-center text-xs font-medium uppercase tracking-widest text-ink-3">Màn hình</div>
      <div className="overflow-x-auto pb-1">
        <div className="mx-auto w-max space-y-1.5">
          {rows.map((row) => (
            <div key={row} className="flex items-center gap-1.5">
              <span className="w-5 text-center text-xs font-semibold text-ink-3">{row}</span>
              {blocks.map((b, bi) => (
                <div key={b} className={`flex gap-1.5 ${bi > 0 ? "ml-4" : ""}`}>
                  {data.layout.filter((s) => s.row === row && s.block === b).sort((x, y) => x.number - y.number).map((s) => {
                    const isTaken = taken.has(s.code);
                    const isPicked = picked.includes(s.code);
                    const cls = isTaken ? "cursor-not-allowed border-stroke bg-surface-3 text-ink-3"
                      : isPicked ? "border-brand-600 bg-brand-600 text-white shadow-e2"
                      : "border-stroke-strong bg-surface text-ink-2 hover:border-brand-500 hover:bg-brand-50";
                    return (
                      <button key={s.code} type="button" disabled={disabled || isTaken} onClick={() => toggle(s.code)}
                        aria-pressed={isPicked} aria-label={`Ghế ${s.code}${isTaken ? ", đã bán" : isPicked ? ", đang chọn" : ""}`}
                        className={`size-8 rounded-md border font-semibold transition-colors disabled:cursor-not-allowed ${isTaken ? "text-base" : "text-xs"} ${cls}`}>
                        {isTaken ? "×" : s.number}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stroke pt-2.5 text-sm">
        <span className="text-ink-2">Ghế: <b className="text-ink">{picked.length ? picked.join(", ") : "chưa chọn"}</b> · <span className="money font-semibold text-ink">{vnd(picked.length * data.priceVnd)}</span></span>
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
