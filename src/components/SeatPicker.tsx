"use client";
// Sơ đồ ghế của một suất chiếu: AI gợi ý ghế, người dùng bấm để đổi. Máy chủ kiểm lại khi tạo đơn cuối.
import { vnd } from "./format";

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
    <div className="mt-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600">
        <span>Bấm ghế để đổi chỗ (AI đã gợi ý sẵn). Cần {data.quantity} ghế{data.seatsAdjacent ? " cạnh nhau" : ""}.</span>
        <span className="flex items-center gap-3">
          <Legend cls="border-zinc-300 bg-white" text="Trống" />
          <Legend cls="border-brand-600 bg-brand-600" text="Đang chọn" />
          <Legend cls="border-zinc-300 bg-zinc-300" text="Đã bán" />
        </span>
      </div>
      <div className="mb-2 rounded bg-zinc-200 py-0.5 text-center text-[10px] uppercase tracking-widest text-zinc-500">Màn hình</div>
      <div className="overflow-x-auto">
        <div className="mx-auto w-max space-y-1">
          {rows.map((row) => (
            <div key={row} className="flex items-center gap-1">
              <span className="w-4 text-center text-[11px] font-medium text-zinc-500">{row}</span>
              {blocks.map((b, bi) => (
                <div key={b} className={`flex gap-1 ${bi > 0 ? "ml-3" : ""}`}>
                  {data.layout.filter((s) => s.row === row && s.block === b).sort((x, y) => x.number - y.number).map((s) => {
                    const isTaken = taken.has(s.code);
                    const isPicked = picked.includes(s.code);
                    const cls = isTaken ? "cursor-not-allowed border-zinc-300 bg-zinc-300 text-zinc-500"
                      : isPicked ? "border-brand-600 bg-brand-600 text-white"
                      : "border-zinc-300 bg-white text-zinc-700 hover:border-brand-500";
                    return (
                      <button key={s.code} type="button" disabled={disabled || isTaken} onClick={() => toggle(s.code)}
                        aria-pressed={isPicked} aria-label={`Ghế ${s.code}${isTaken ? " đã bán" : ""}`}
                        className={`size-7 rounded-md border text-[10px] font-medium transition ${cls}`}>
                        {s.number}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-zinc-700">Ghế: <b>{picked.length ? picked.join(", ") : "chưa chọn"}</b> · {vnd(picked.length * data.priceVnd)}</span>
        {problem && <span className="text-xs text-amber-700">{problem}</span>}
      </div>
    </div>
  );
}

function Legend({ cls, text }: { cls: string; text: string }) {
  return <span className="flex items-center gap-1"><span className={`inline-block size-3 rounded border ${cls}`} />{text}</span>;
}
