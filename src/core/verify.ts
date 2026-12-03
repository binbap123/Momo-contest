// Bộ kiểm tra: mỗi quy tắc là một hàm thuần, trả về vi phạm hoặc null.
// Kiểm tra trước duyệt (/api/verify) và trong lúc ghi nợ (core/wallet.ts) dùng cùng hàm verify().
import type { Service } from "./mandate";
import type { MandateRow, OrderRow, OrderLine } from "@/db/schema";
import type { Tx } from "@/db";
import { formatVnd } from "./normalize";
import { priceLabel, priceOk, priceReason } from "./price";
import * as busData from "@/services/bus/data";
import * as movieData from "@/services/movie/data";
import * as utilityData from "@/services/utility/data";
import * as mobileData from "@/services/mobile/data";
import { busRules } from "@/services/bus/rules";
import { movieRules } from "@/services/movie/rules";
import { utilityRules } from "@/services/utility/rules";
import { dataRules } from "@/services/mobile/rules";

export type Level = "BLOCK" | "CLARIFY";
export type Verdict = "MATCH" | "CLARIFY" | "BLOCK";
/** reason: lý do tiếng Việt theo mã quy tắc (bổ sung so với code mẫu, đặc tả mục 5 yêu cầu). */
export type Violation = { rule: string; level: Level; field: string; expected: string; actual: string; reason: string };
export type Ctx = { mandate: MandateRow; order: OrderRow; now: Date };
export type Rule = (ctx: Ctx) => Violation | null;
export type VerifyResult = { verdict: Verdict; violations: Violation[] };

/** Kiểm tra trạng thái sống (ghế, công nợ, gói) ngay trước khi trừ tiền, và ghi kết quả dịch vụ. Mỗi dịch vụ cung cấp trong rules.ts. */
export type LiveCheck = { ok: boolean; violations: Violation[] };
export type LiveHooks = {
  recheck: (tx: Tx, order: OrderRow) => Promise<LiveCheck>;
  fulfil: (tx: Tx, order: OrderRow, transactionId: string) => Promise<void>;
};

/** Người nhận tiền đã xác minh, khai báo trong services/*\/data.ts. */
export type VerifiedPayee = { id: string; name: string; services: readonly Service[] };

const catalogs = [busData, movieData, utilityData, mobileData];

export function isVerifiedPayee(service: Service, payeeId: string): boolean {
  return catalogs.some((c) => c.verifiedPayees.some((p) => p.id === payeeId && p.services.includes(service)));
}

/** Phí đã thỏa thuận: mã phí có trong danh mục của dịch vụ. Mọi dòng "fee" khác là phí ngoài thỏa thuận. */
export function unapprovedFees(service: Service, lines: OrderLine[]): string[] {
  const approved = new Set(catalogs.flatMap((c) => c.approvedFees.filter((f) => f.services.includes(service)).map((f) => f.code)));
  return lines.filter((l) => l.kind === "fee" && !(l.code && approved.has(l.code))).map((l) => l.label);
}

export function sumLines(lines: OrderLine[]): number {
  return lines.reduce((s, l) => s + l.amountVnd, 0);
}

/** Giờ Việt Nam dễ đọc cho lý do chặn: "16:52 ngày 01/12/2026". */
export function vnTime(d: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit",
    day: "2-digit", month: "2-digit", year: "numeric", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute} ngày ${p.day}/${p.month}/${p.year}`;
}

export const commonRules: Rule[] = [
  // C1: ủy quyền còn hiệu lực
  ({ mandate, now }) => {
    const expired = mandate.expiresAt !== null && mandate.expiresAt < now;
    if (mandate.status === "confirmed" && !expired) return null;
    const actual = expired ? `hết hạn lúc ${vnTime(mandate.expiresAt!)}` : mandate.status;
    return { rule: "C1", level: "BLOCK", field: "mandate", expected: "ủy quyền còn hiệu lực", actual,
      reason: expired ? "Giấy ủy quyền đã hết hạn."
        : mandate.status === "replaced" ? "Yêu cầu đã được phân tích lại; giấy ủy quyền cũ không dùng để trả tiền được."
        : `Giấy ủy quyền đang ở trạng thái "${mandate.status}", không dùng để trả tiền được.` };
  },
  // C2: tổng tiền của đơn (sau phí, combo) đạt điều kiện giá tổng: <, ≤, >, ≥, = hoặc khoảng (core/price.ts)
  ({ mandate, order }) => {
    const b = mandate.conditions.budget;
    if (!b) return null; // điện/nước: hạn mức không bắt buộc, số phải trả đối chiếu sổ công nợ (L3); xe/phim có thể chỉ có giá mỗi vé
    return priceOk(order.totalVnd, b) ? null : { rule: "C2", level: "BLOCK", field: "total",
      expected: priceLabel(b), actual: formatVnd(order.totalVnd), reason: priceReason("Tổng tiền", order.totalVnd, b) };
  },
  // C3: người nhận nằm trong danh bạ đã xác minh của đúng dịch vụ
  ({ mandate, order }) => isVerifiedPayee(mandate.conditions.service, order.payeeId) ? null
    : { rule: "C3", level: "BLOCK", field: "payee", expected: "người nhận trong danh bạ đã xác minh", actual: order.payeeId,
      reason: "Người nhận tiền không nằm trong danh bạ đã xác minh." },
  // C4: không có phí ngoài thỏa thuận
  ({ mandate, order }) => {
    const fees = unapprovedFees(mandate.conditions.service, order.lines);
    return fees.length === 0 ? null : { rule: "C4", level: "BLOCK", field: "lines", expected: "không có phí ngoài thỏa thuận",
      actual: fees.join(", "), reason: `Đơn có khoản phí chưa được duyệt: ${fees.join(", ")}.` };
  },
  // C5: tổng khớp từng dòng tiền
  ({ order }) => sumLines(order.lines) === order.totalVnd ? null
    : { rule: "C5", level: "BLOCK", field: "total", expected: formatVnd(sumLines(order.lines)), actual: formatVnd(order.totalVnd),
      reason: "Tổng tiền không bằng tổng các dòng trên đơn." },
  // C6: giá mỗi vé (xe, phim): từng dòng vé phải đạt, không lấy trung bình; combo và phí không tính vào giá vé
  ({ mandate, order }) => {
    const c = mandate.conditions;
    const u = c.service === "bus" || c.service === "movie" ? c.unitPrice : undefined;
    if (!u) return null;
    const tickets = order.lines.filter((l) => l.kind === "ticket");
    if (tickets.length === 0) return { rule: "C6", level: "CLARIFY", field: "lines", expected: `mỗi vé ${priceLabel(u)}`,
      actual: "không có dòng vé", reason: "Đơn không có dòng vé nên chưa kiểm được giá mỗi vé." };
    const bad = tickets.filter((t) => !priceOk(t.amountVnd, u));
    return bad.length === 0 ? null : { rule: "C6", level: "BLOCK", field: "lines", expected: `mỗi vé ${priceLabel(u)}`,
      actual: bad.map((t) => `${t.code ?? t.label} ${formatVnd(t.amountVnd)}`).join(", "),
      reason: bad.length === 1 ? priceReason(`Vé ${bad[0].code ?? bad[0].label}`, bad[0].amountVnd, u, " mỗi vé")
        : `${bad.length} vé không đạt điều kiện mỗi vé ${priceLabel(u)}: ${bad.map((t) => `${t.code ?? t.label} ${formatVnd(t.amountVnd)}`).join(", ")}.` };
  },
];

const serviceRules: Record<Service, Rule[]> = { bus: busRules, movie: movieRules,
  electricity: utilityRules, water: utilityRules, mobile_data: dataRules };

export function decide(violations: Violation[]): Verdict {
  // BLOCK luôn thắng CLARIFY (đặc tả mục 6)
  return violations.some((v) => v.level === "BLOCK") ? "BLOCK"
    : violations.some((v) => v.level === "CLARIFY") ? "CLARIFY" : "MATCH";
}

export function verify(ctx: Ctx, rules: Rule[] = [...commonRules, ...serviceRules[ctx.mandate.conditions.service]]): VerifyResult {
  const violations = rules.map((r) => r(ctx)).filter((v): v is Violation => v !== null);
  return { verdict: decide(violations), violations };
}
