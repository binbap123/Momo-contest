// Điều kiện giá dùng chung từ lúc tách câu tới lúc trừ tiền: schema, so sánh, nhãn hiển thị. Mọi nơi so một số tiền với điều kiện
// (thẻ ủy quyền, tìm kiếm, xếp hạng, chọn ghế, tạo đơn, verify, kiểm tra trước khi trừ tiền) chỉ gọi priceOk(), không tự viết phép so.
// Tiền là số nguyên đồng; "=" so đúng từng đồng.
import { z } from "zod";

export const PRICE_OPS = ["lt", "lte", "gt", "gte", "eq"] as const;
export type PriceOp = (typeof PRICE_OPS)[number];
const Amount = z.number().int().positive();

/** Một vế: "< 150k", "≤ 150k" (cũ: "dưới", "tối đa"), "> 150k", "≥ 150k", "= 150k". Dữ liệu cũ chỉ có lt/lte vẫn hợp lệ, giữ nguyên nghĩa. */
export const PriceSingle = z.object({ op: z.enum(PRICE_OPS), amountVnd: Amount });
export const PriceBound = z.object({ amountVnd: Amount, inclusive: z.boolean() });
/** Khoảng hai đầu, mỗi đầu có hoặc không gồm biên: "từ 100k đến 150k" = [100k, 150k]; "trên 100k nhưng dưới 150k" = (100k, 150k). */
export const PriceRange = z.object({ op: z.literal("range"), min: PriceBound, max: PriceBound });
export type PriceSingle = z.infer<typeof PriceSingle>;
export type PriceRange = z.infer<typeof PriceRange>;

/** Khoảng số nguyên đồng mà điều kiện cho phép: [lo, hi], hi = null nghĩa là không có trần. */
export function priceInterval(c: PriceCond): { lo: number; hi: number | null } {
  if (c.op === "range") {
    return { lo: c.min.inclusive ? c.min.amountVnd : c.min.amountVnd + 1, hi: c.max.inclusive ? c.max.amountVnd : c.max.amountVnd - 1 };
  }
  const a = c.amountVnd;
  switch (c.op) {
    case "lt": return { lo: 0, hi: a - 1 };
    case "lte": return { lo: 0, hi: a };
    case "gt": return { lo: a + 1, hi: null };
    case "gte": return { lo: a, hi: null };
    case "eq": return { lo: a, hi: a };
  }
}

/** Lỗi của khoảng (hiện ngay tại trường): không tự đảo biên, không tự sửa. */
export function rangeIssue(r: PriceRange): string | null {
  if (r.min.amountVnd > r.max.amountVnd) return "Giá thấp nhất đang lớn hơn giá cao nhất";
  const { lo, hi } = priceInterval(r);
  if (hi !== null && lo > hi) return "Khoảng giá rỗng: không có số tiền nào thỏa cả hai đầu";
  return null;
}

export const PriceCond = z.union([PriceSingle, PriceRange]).superRefine((c, ctx) => {
  if (c.op !== "range") return;
  const issue = rangeIssue(c);
  if (issue) ctx.addIssue({ code: "custom", path: ["max"], message: issue });
});
export type PriceCond = z.infer<typeof PriceCond>;

/** So một số tiền (đồng, nguyên) với điều kiện. Bộ so sánh duy nhất của ví. */
export function priceOk(amountVnd: number, c: PriceCond): boolean {
  if (!Number.isInteger(amountVnd)) return false;
  const { lo, hi } = priceInterval(c);
  return amountVnd >= lo && (hi === null || amountVnd <= hi);
}

/** Mức tối đa có thể phải trả theo điều kiện; null = không có trần (">", "≥"): ví không coi đó là được chi bao nhiêu cũng được,
 *  số tiền cụ thể của đơn vẫn phải được người dùng duyệt trước khi trả. */
export function priceCap(c: PriceCond): number | null {
  return priceInterval(c).hi;
}

export const OP_SYMBOL: Record<PriceOp, string> = { lt: "<", lte: "≤", gt: ">", gte: "≥", eq: "=" };
export const OP_NAME: Record<PriceOp, string> = { lt: "dưới", lte: "tối đa", gt: "trên", gte: "tối thiểu", eq: "đúng" };

const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(n)}đ`; // như formatVnd (normalize.ts), tránh import vòng

/** "≤ 900.000đ", "= 150.000đ", "≥ 100.000đ và < 150.000đ". */
export function priceLabel(c: PriceCond): string {
  if (c.op === "range") {
    return `${c.min.inclusive ? "≥" : ">"} ${vnd(c.min.amountVnd)} và ${c.max.inclusive ? "≤" : "<"} ${vnd(c.max.amountVnd)}`;
  }
  return `${OP_SYMBOL[c.op]} ${vnd(c.amountVnd)}`;
}

/** Cách hiểu viết thành câu so sánh với tên đại lượng: "425.000đ ≤ tổng < 500.000đ", "tổng = 500.000đ", "mỗi vé ≥ 400.000đ". */
export function priceSentence(c: PriceCond, noun: string): string {
  if (c.op === "range") {
    return `${vnd(c.min.amountVnd)} ${c.min.inclusive ? "≤" : "<"} ${noun} ${c.max.inclusive ? "≤" : "<"} ${vnd(c.max.amountVnd)}`;
  }
  return `${noun} ${OP_SYMBOL[c.op]} ${vnd(c.amountVnd)}`;
}

/** Điều kiện có trần (lt, lte, eq, khoảng): dùng cho các câu "vượt"; không trần thì nói "chưa đạt". */
export function priceFailWord(amountVnd: number, c: PriceCond): string {
  const { lo, hi } = priceInterval(c);
  if (hi !== null && amountVnd > hi) return "vượt";
  if (amountVnd < lo) return "thấp hơn";
  return "không khớp";
}

/** Câu lý do khi không đạt: "Tổng tiền 840.000đ thấp hơn điều kiện = 900.000đ." */
export function priceReason(what: string, amountVnd: number, c: PriceCond, scope = ""): string {
  // "dưới" / "tối đa" (kể cả giấy ủy quyền cũ) vẫn đọc là ngân sách như trước.
  const name = c.op === "lt" || c.op === "lte" ? "ngân sách" : "điều kiện";
  return `${what} ${vnd(amountVnd)} ${priceFailWord(amountVnd, c)} ${name}${scope} ${priceLabel(c)}.`;
}

/** Điều kiện giá đang hiện: có số tiền mà chưa có cách so (vd "tầm 150k") thì op thiếu, thẻ hỏi lại; khoảng thiếu một đầu cũng vậy. */
export type PriceDraft = { op?: PriceOp | "range"; amountVnd?: number; min?: Partial<z.infer<typeof PriceBound>>; max?: Partial<z.infer<typeof PriceBound>> };

/** Điều kiện giá của vé xe / vé phim không đạt, cùng dạng Mismatch của bước tìm (rule, field, expected, actual, reason).
 *  tickets: giá từng vé (code để nêu vé nào vượt); total: tổng đơn dự kiến. Cùng phép so với C2/C6 lúc kiểm tra đơn cuối. */
export function ticketPriceIssues(c: { budget?: PriceCond; unitPrice?: PriceCond }, tickets: { code: string; amountVnd: number }[],
  total: number = tickets.reduce((s, t) => s + t.amountVnd, 0)) {
  const out: { rule: string; field: string; expected: string; actual: string; reason: string }[] = [];
  const u = c.unitPrice;
  if (u) {
    const bad = tickets.filter((t) => !priceOk(t.amountVnd, u));
    if (bad.length) {
      out.push({ rule: "C6", field: "unit", expected: `mỗi vé ${priceLabel(u)}`, actual: bad.map((t) => `${t.code} ${vnd(t.amountVnd)}`).join(", "),
        reason: bad.length === 1 ? priceReason(`Vé ${bad[0].code}`, bad[0].amountVnd, u, " mỗi vé")
          : `${bad.length} vé không đạt điều kiện mỗi vé ${priceLabel(u)}: ${bad.map((t) => `${t.code} ${vnd(t.amountVnd)}`).join(", ")}.` });
    }
  }
  if (c.budget && !priceOk(total, c.budget)) {
    out.push({ rule: "C2", field: "total", expected: priceLabel(c.budget), actual: vnd(total), reason: priceReason("Tổng tiền", total, c.budget) });
  }
  return out;
}
