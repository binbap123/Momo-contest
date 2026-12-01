// Transaction giả trong bộ nhớ cho bộ đánh giá phần B: đủ để chạy kịch bản sửa đơn và kiểm tra sống (live.recheck)
// của điện/nước trên sổ công nợ mẫu, không cần database. Chỉ hiểu đúng dạng truy vấn các hàm đó dùng:
// select([cột]).from(bảng).where(and(eq | ne | inArray ...))[.for("update")].
import { getTableColumns, type Table } from "drizzle-orm";
import type { Tx } from "@/db";

type Row = Record<string, unknown>;
type Cond = { key: string; op: string; value: unknown };

const isColumn = (x: unknown): x is object => !!x && typeof x === "object" && "columnType" in x;
const chunksOf = (x: unknown): unknown[] | null =>
  x && typeof x === "object" && "queryChunks" in x ? (x as { queryChunks: unknown[] }).queryChunks : null;
const valueOf = (x: unknown): unknown => (Array.isArray(x) ? x.map(valueOf) : (x as { value: unknown }).value);

/** Tách điều kiện where thành các phép so sánh (nối bằng "and"). Gặp dạng lạ thì báo lỗi để không chấm sai lặng lẽ. */
function conditions(sql: unknown, keyOf: (col: object) => string): Cond[] {
  const chunks = chunksOf(sql);
  if (!chunks) return [];
  const col = chunks.findIndex(isColumn);
  if (col >= 0) {
    const op = String((chunks[col + 1] as { value: string[] }).value[0]).trim();
    if (!["=", "<>", "in"].includes(op)) throw new Error(`mem-tx: chưa hỗ trợ phép "${op}"`);
    return [{ key: keyOf(chunks[col] as object), op, value: valueOf(chunks[col + 2]) }];
  }
  for (const c of chunks) {
    const s = (c as { value?: unknown }).value;
    if (Array.isArray(s) && s.some((x) => typeof x === "string" && /\bor\b/i.test(x))) throw new Error("mem-tx: chưa hỗ trợ or");
  }
  return chunks.flatMap((c) => conditions(c, keyOf));
}

const test = (row: Row, c: Cond) =>
  c.op === "=" ? row[c.key] === c.value : c.op === "<>" ? row[c.key] !== c.value : (c.value as unknown[]).includes(row[c.key]);

/** Tạo transaction giả trên dữ liệu cho sẵn theo từng bảng. */
export function memTx(data: Map<Table, Row[]>): Tx {
  const keyFor = (table: Table) => {
    const cols = Object.entries(getTableColumns(table));
    return (col: object) => {
      const hit = cols.find(([, c]) => c === col);
      if (!hit) throw new Error("mem-tx: cột không thuộc bảng đang truy vấn");
      return hit[0];
    };
  };
  const tx = {
    select: (projection?: Record<string, object>) => ({
      from: (table: Table) => ({
        where: (where: unknown) => {
          const keyOf = keyFor(table);
          const conds = conditions(where, keyOf);
          const rows = (data.get(table) ?? []).filter((r) => conds.every((c) => test(r, c)));
          const out = projection
            ? rows.map((r) => Object.fromEntries(Object.entries(projection).map(([k, col]) => [k, r[keyOf(col)]])))
            : rows.map((r) => ({ ...r }));
          return Object.assign(Promise.resolve(out), { for: () => Promise.resolve(out) });
        },
      }),
    }),
  };
  return tx as unknown as Tx;
}
