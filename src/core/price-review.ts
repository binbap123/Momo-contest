// Trường giá "đã nói nhưng ví chưa hiểu đủ" (core/intent.ts): khác với "không đặt điều kiện giá" và "đã hiểu đủ".
// Bản nháp giữ trường đó ở dạng chưa đủ (giữ cách so / cận đã biết, bỏ số tiền) nên Zod của route xác nhận từ chối giá trị cũ.
// Ngoài ra máy chủ nhớ câu hỏi và cách hiểu đề xuất cùng bản nháp (PRICE_REVIEW_KEY trong cột conditions của bản nháp, mất khi
// xác nhận vì Zod bỏ khóa lạ) và route xác nhận đòi trường đó phải có điều kiện hợp lệ: không bỏ trống được, kể cả hạn mức
// điện/nước vốn tùy chọn. Tải lại trang, mở tab khác hay gọi thẳng API đều đi qua cùng kiểm tra này.
import { PriceCond } from "./price";

export const PRICE_KEYS = ["budget", "unitPrice", "pendingPrice"] as const;
export type PriceKey = (typeof PRICE_KEYS)[number];
export type PriceClarify = { question: string; suggest?: { label: string; value: unknown } };
export type PriceReview = Partial<Record<PriceKey, PriceClarify>>;
/** Khóa lưu kèm bản nháp; không thuộc schema Conditions. */
export const PRICE_REVIEW_KEY = "priceReview";

const LABEL: Record<PriceKey, string> = { budget: "điều kiện tổng tiền / giá gói / hạn mức", unitPrice: "giá mỗi vé", pendingPrice: "điều kiện giá" };

/** Trường giá còn chưa giải quyết trong bản nháp: có mặt nhưng chưa là điều kiện hợp lệ. */
export function unresolvedPrice(conditions: Record<string, unknown>): PriceKey[] {
  return PRICE_KEYS.filter((k) => conditions[k] !== undefined && !PriceCond.safeParse(conditions[k]).success);
}

/** Câu hỏi + đề xuất của các trường chưa giải quyết, để lưu cùng bản nháp. null = không có gì phải xác nhận. */
export function reviewOf(conditions: Record<string, unknown>, clarify: Record<string, PriceClarify> | undefined): PriceReview | null {
  const out: PriceReview = {};
  for (const k of unresolvedPrice(conditions)) out[k] = clarify?.[k] ?? { question: `Câu gốc có ${LABEL[k]} chưa đọc chắc: nhập điều kiện` };
  return Object.keys(out).length ? out : null;
}

/** Tách khóa review khỏi điều kiện đã lưu (route đọc lại trả riêng). */
export function splitReview(stored: Record<string, unknown>): { conditions: Record<string, unknown>; review: PriceReview | null } {
  const { [PRICE_REVIEW_KEY]: review, ...conditions } = stored;
  return { conditions, review: (review as PriceReview | undefined) ?? null };
}

/** Route xác nhận: trường giá chưa giải quyết trong bản nháp đã lưu phải có điều kiện hợp lệ trong bản gửi lên.
 *  "Giá này áp cho" (pendingPrice) được giải quyết khi người dùng đặt vào Mỗi vé hoặc Tổng tiền. Trả các trường còn thiếu. */
export function reviewGaps(stored: Record<string, unknown>, submitted: Record<string, unknown>): PriceKey[] {
  const has = (k: PriceKey) => PriceCond.safeParse(submitted[k]).success;
  const review = splitReview(stored).review ?? {};
  const open = new Set<PriceKey>([...unresolvedPrice(stored), ...(Object.keys(review) as PriceKey[])]);
  return [...open].filter((k) => k === "pendingPrice" ? !has("budget") && !has("unitPrice") : !has(k));
}

export function reviewMessage(gaps: PriceKey[]): string {
  return `Câu gốc có ${gaps.map((k) => LABEL[k]).join(", ")} mà ví chưa đọc trọn. Xác nhận cách hiểu đề xuất hoặc nhập điều kiện tại ô; `
    + "muốn bỏ điều kiện này thì sửa câu rồi bấm Phân tích lại.";
}
