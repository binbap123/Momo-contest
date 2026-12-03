"use client";
// Ô nhập điều kiện giá trên thẻ ủy quyền: <, ≤, >, ≥, = hoặc khoảng (mỗi đầu có/không gồm biên). Cùng dạng dữ liệu với core/price.ts.
// Không tự đảo biên, không tự sửa: khoảng sai báo ngay dưới ô; route xác nhận kiểm lại bằng Zod.
import { OP_NAME, OP_SYMBOL, PRICE_OPS, rangeIssue, type PriceDraft, type PriceOp, type PriceRange } from "@/core/price";

type Mode = PriceOp | "range";
const MODES: Mode[] = [...PRICE_OPS, "range"];
const NONE = "none", PICK = "pick";

const num = (v: string) => (v === "" ? undefined : Math.round(Number(v)));

/** optional: cho phép "Không đặt" (vd giá mỗi vé khi đã có tổng tiền). name: tên đọc của ô cho trình đọc màn hình. */
export function PriceInput({ id, name, value, onChange, optional = false }: {
  id: string; name: string; value: PriceDraft | undefined; optional?: boolean;
  onChange: (v: PriceDraft | undefined) => void;
}) {
  const mode: string = value === undefined ? NONE : value.op ?? PICK;
  const single = value && value.op !== "range" ? value.amountVnd : undefined;

  function setMode(next: string) {
    if (next === NONE) return onChange(undefined);
    if (next === PICK) return;
    if (next === "range") {
      const base = single ?? value?.min?.amountVnd;
      return onChange({ op: "range", min: { amountVnd: base, inclusive: true }, max: { amountVnd: value?.max?.amountVnd, inclusive: true } });
    }
    const amount = value?.op === "range" ? value.max?.amountVnd ?? value.min?.amountVnd : value?.amountVnd;
    onChange({ op: next as PriceOp, amountVnd: amount });
  }

  const issue = value?.op === "range" && value.min?.amountVnd && value.max?.amountVnd
    ? rangeIssue({ op: "range", min: { amountVnd: value.min.amountVnd, inclusive: value.min.inclusive ?? true },
      max: { amountVnd: value.max.amountVnd, inclusive: value.max.inclusive ?? true } } as PriceRange) : null;
  const noCap = value?.op === "gt" || value?.op === "gte";

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
        <select id={id} aria-label={`Cách so ${name}`} className="field text-center" value={mode} onChange={(e) => setMode(e.target.value)}>
          {optional && <option value={NONE}>Không đặt</option>}
          {mode === PICK && <option value={PICK}>Chọn…</option>}
          {!optional && mode === NONE && <option value={NONE}>Chọn…</option>}
          {MODES.map((m) => <option key={m} value={m} aria-label={m === "range" ? "khoảng" : OP_NAME[m]}>{m === "range" ? "Khoảng" : OP_SYMBOL[m]}</option>)}
        </select>
        {value?.op !== "range" && (
          <input aria-label={`Số tiền ${name} (đồng)`} className="field money" type="number" inputMode="numeric" min={1000} step={1000}
            placeholder="Số tiền (đồng)" disabled={mode === NONE} value={single ?? ""}
            onChange={(e) => onChange({ ...(value?.op && value.op !== "range" ? { op: value.op } : {}), amountVnd: num(e.target.value) })} />
        )}
      </div>
      {value?.op === "range" && (
        <div className="grid gap-2">
          {(["min", "max"] as const).map((end) => {
            const b = value[end] ?? {};
            const syms = end === "min" ? ["≥", ">"] : ["≤", "<"];
            return (
              <div key={end} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
                <select aria-label={`${end === "min" ? "Đầu dưới" : "Đầu trên"} ${name}: gồm hay không gồm biên`} className="field text-center"
                  value={b.inclusive === false ? "x" : "i"}
                  onChange={(e) => onChange({ ...value, [end]: { ...b, inclusive: e.target.value === "i" } })}>
                  <option value="i">{syms[0]}</option>
                  <option value="x">{syms[1]}</option>
                </select>
                <input aria-label={`${end === "min" ? "Giá thấp nhất" : "Giá cao nhất"} ${name} (đồng)`} className="field money" type="number"
                  inputMode="numeric" min={1000} step={1000} placeholder={end === "min" ? "Từ (đồng)" : "Đến (đồng)"} value={b.amountVnd ?? ""}
                  onChange={(e) => onChange({ ...value, [end]: { ...b, amountVnd: num(e.target.value) } })} />
              </div>
            );
          })}
        </div>
      )}
      {issue && <p role="alert" className="text-sm text-danger">{issue}</p>}
      {noCap && <p className="text-sm text-ink-3">Không có mức trần: bạn vẫn duyệt số tiền cụ thể của từng đơn trước khi trả.</p>}
    </div>
  );
}
