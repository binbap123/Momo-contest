// Quy tắc điện/nước. Ca nghiệm thu: OK-03, OK-04, DI-01, DI-02, NU-01, NU-02.
// Quy tắc thuần (utilityRules) so đơn cuối với giấy ủy quyền (các hóa đơn người dùng đã chọn) và danh bạ địa điểm.
// Kiểm tra sống (live.recheck) đọc lại sổ công nợ trong transaction cho từng hóa đơn: đúng số phải trả, hóa đơn còn nợ.
import { and, eq, sql } from "drizzle-orm";
import { bills, billPayments, type OrderRow } from "@/db/schema";
import type { LiveHooks, Rule, Violation } from "@/core/verify";
import { formatVnd } from "@/core/normalize";
import {
  type UtilityService, SERVICE_LABEL, formatPeriod, maskCode, placeById, placeOfAccount, providerById,
} from "./data";

type Fields = { providerId: string; customerCode: string; billCodes: string[]; periods: string[] };

const nonEmpty = (x: unknown): x is string => typeof x === "string" && x !== "";

/** Trường còn thiếu trên đơn cuối để đối chiếu hóa đơn. */
function missingFields(order: OrderRow): string[] {
  const d = order.details ?? {};
  const out: string[] = [];
  if (!nonEmpty(d.providerId)) out.push("providerId");
  if (!nonEmpty(d.customerCode)) out.push("customerCode");
  const codes = d.billCodes, periods = d.periods;
  if (!Array.isArray(codes) || codes.length === 0 || !codes.every(nonEmpty)) out.push("billCodes");
  if (!Array.isArray(periods) || !periods.every(nonEmpty) || (Array.isArray(codes) && periods.length !== codes.length)) out.push("periods");
  return out;
}

/** Đọc các trường hóa đơn trên đơn cuối; null nếu thiếu (khi đó U0 báo CẦN LÀM RÕ, các quy tắc khác bỏ qua). */
function fields(order: OrderRow): Fields | null {
  return missingFields(order).length ? null : (order.details as unknown as Fields);
}

function isUtility(s: string): s is UtilityService {
  return s === "electricity" || s === "water";
}

/** Bối cảnh chung: điều kiện, địa điểm, tài khoản điện/nước của địa điểm trên giấy ủy quyền. */
function scope({ mandate, order }: Parameters<Rule>[0]) {
  const c = mandate.conditions;
  if (!isUtility(c.service) || !("placeId" in c)) return null;
  const place = placeById(c.placeId);
  const f = fields(order);
  if (!place || !f) return null;
  const service = c.service;
  return { c: c as typeof c & { billCodes: string[] }, service, place, acc: place.accounts[service], f };
}

/** "HDN-2609-581274 (kỳ 09/2026)" khi biết kỳ. */
function describe(codes: string[], f?: Fields): string {
  return codes.map((code) => {
    const i = f ? f.billCodes.indexOf(code) : -1;
    return i >= 0 && f!.periods[i] ? `${code} (kỳ ${formatPeriod(f!.periods[i])})` : code;
  }).join(", ");
}

const v = (rule: string, field: string, expected: string, actual: string, reason: string, level: Violation["level"] = "BLOCK"): Violation =>
  ({ rule, level, field, expected, actual, reason });

export const utilityRules: Rule[] = [
  // U0: đơn thiếu dữ liệu để đối chiếu -> CẦN LÀM RÕ (đặc tả mục 6)
  (ctx) => {
    const missing = missingFields(ctx.order);
    if (missing.length === 0) return null;
    return v("U0", "details", "đủ đơn vị thu, mã khách, mã hóa đơn, kỳ", `thiếu ${missing.join(", ")}`,
      `Đơn cuối thiếu dữ liệu để đối chiếu hóa đơn (${missing.join(", ")}). Cần nhà cung cấp gửi bổ sung.`, "CLARIFY");
  },
  // U0b: địa điểm trên giấy ủy quyền phải có trong danh bạ
  ({ mandate }) => {
    const c = mandate.conditions;
    if (!("placeId" in c) || placeById(c.placeId)) return null;
    return v("U0", "placeId", "địa điểm trong danh bạ", c.placeId, "Địa điểm trên giấy ủy quyền không có trong danh bạ.");
  },
  // U1: đúng đơn vị thu của địa điểm và đúng loại dịch vụ
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.f.providerId === s.acc.providerId) return null;
    const exp = providerById(s.acc.providerId)?.name ?? s.acc.providerId;
    const got = providerById(s.f.providerId);
    const wrongService = got && got.service !== s.service;
    return v("U1", "providerId", exp, got?.name ?? s.f.providerId,
      wrongService
        ? `Đơn là hóa đơn ${SERVICE_LABEL[got.service].toLowerCase()}, nhưng giấy ủy quyền chỉ cho trả ${SERVICE_LABEL[s.service].toLowerCase()}.`
        : `Đơn vị thu trên đơn không phải đơn vị ${SERVICE_LABEL[s.service].toLowerCase()} đã lưu của ${s.place.name}.`);
  },
  // U2: đúng mã khách của địa điểm (DI-01)
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.f.customerCode === s.acc.customerCode) return null;
    const owner = placeOfAccount(s.service, s.f.providerId, s.f.customerCode);
    const actual = `${maskCode(s.f.customerCode)}${owner ? ` (${owner.name})` : " (ngoài danh bạ)"}`;
    return v("U2", "customerCode", `${maskCode(s.acc.customerCode)} (${s.place.name})`, actual,
      owner
        ? `Mã khách trên đơn thuộc "${owner.name}", không phải "${s.place.name}" như giấy ủy quyền.`
        : `Mã khách trên đơn không có trong danh bạ địa điểm; giấy ủy quyền chỉ cho trả cho "${s.place.name}".`);
  },
  // U3: tiền về đúng người nhận đã xác minh của đơn vị thu
  (ctx) => {
    const s = scope(ctx);
    if (!s) return null;
    const payee = providerById(s.acc.providerId)?.payeeId;
    if (ctx.order.payeeId === payee) return null;
    return v("U3", "payee", payee ?? "", ctx.order.payeeId,
      `Người nhận tiền không phải tài khoản đã xác minh của ${providerById(s.acc.providerId)?.name ?? "đơn vị thu"}.`);
  },
  // U4: đơn gồm đúng các hóa đơn người dùng đã tick trên giấy ủy quyền, không thêm, không bớt (NU-01: hóa đơn kỳ khác)
  (ctx) => {
    const s = scope(ctx);
    if (!s) return null;
    const chosen = new Set(s.c.billCodes);
    const extra = s.f.billCodes.filter((x) => !chosen.has(x));
    const lacking = [...chosen].filter((x) => !s.f.billCodes.includes(x));
    if (extra.length === 0 && lacking.length === 0) return null;
    const reason = [
      extra.length ? `Đơn có hóa đơn bạn không chọn: ${describe(extra, s.f)}.` : "",
      lacking.length ? `Đơn thiếu hóa đơn bạn đã chọn: ${lacking.join(", ")}.` : "",
    ].filter(Boolean).join(" ");
    return v("U4", "billCodes", s.c.billCodes.join(", "), describe(s.f.billCodes, s.f), reason);
  },
  // U5: mỗi hóa đơn trên đơn là đúng một dòng "bill" mang đúng mã; ngoài phí (C4 xử lý) không có món nào khác
  (ctx) => {
    const f = fields(ctx.order);
    if (!f) return null;
    const others = ctx.order.lines.filter((l) => l.kind !== "fee");
    const codes = others.map((l) => (l.kind === "bill" ? l.code : undefined));
    const ok = others.length === f.billCodes.length && new Set(codes).size === codes.length
      && codes.every((c) => c !== undefined && f.billCodes.includes(c));
    if (ok) return null;
    return v("U5", "lines", `mỗi hóa đơn ${f.billCodes.join(", ")} một dòng`, others.map((l) => `${l.kind}:${l.code ?? l.label}`).join(", ") || "không có",
      "Các dòng tiền phải khớp đúng các hóa đơn được tra, không gộp hóa đơn khác hay thêm món ngoài hóa đơn.");
  },
];

/** Dòng tiền của một hóa đơn trên đơn; đơn chỉ một hóa đơn mà không có dòng thì dùng tổng tiền. */
function billAmount(order: OrderRow, f: Fields, billCode: string): number {
  const line = order.lines.find((l) => l.kind === "bill" && l.code === billCode);
  return line?.amountVnd ?? (f.billCodes.length === 1 ? order.totalVnd : 0);
}

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction. */
export const live: LiveHooks = {
  recheck: async (tx, order) => {
    const f = fields(order);
    if (!f) return { ok: true, violations: [] }; // U0 đã báo CẦN LÀM RÕ; pay() không ghi nợ khi chưa KHỚP
    const violations: Violation[] = [];
    // Khoá theo thứ tự mã cố định để hai giao dịch không khoá chéo nhau
    const order_ = f.billCodes.map((code, i) => ({ code, period: f.periods[i] })).sort((a, b) => a.code.localeCompare(b.code));
    for (const { code, period } of order_) {
      // Khoá dòng công nợ: hai ủy quyền cùng trả một hóa đơn phải xếp hàng (CH-02)
      const [b] = await tx.select().from(bills).where(and(
        eq(bills.sessionId, order.sessionId), eq(bills.providerId, f.providerId), eq(bills.billCode, code))).for("update");
      if (!b) {
        violations.push(v("L1", "billCode", "hóa đơn có trong sổ công nợ", code,
          `Không tìm thấy mã hóa đơn ${code} trong sổ công nợ của đơn vị thu.`));
        continue;
      }
      if (b.customerCode !== f.customerCode || b.period !== period) {
        violations.push(v("L2", "billCode", `${maskCode(b.customerCode)} kỳ ${formatPeriod(b.period)}`,
          `${maskCode(f.customerCode)} kỳ ${formatPeriod(period)}`,
          `Hóa đơn ${code} trên đơn không khớp mã khách hoặc kỳ ghi trong sổ công nợ.`));
      }
      const amount = billAmount(order, f, code);
      if (amount !== b.amountVnd) { // DI-02: phải BẰNG ĐÚNG công nợ
        violations.push(v("L3", "amount", formatVnd(b.amountVnd), formatVnd(amount),
          `Hóa đơn ${code}: số yêu cầu thu ${formatVnd(amount)} khác số phải trả ${formatVnd(b.amountVnd)} trong sổ công nợ.`));
      }
      const [paid] = await tx.select().from(billPayments).where(and(
        eq(billPayments.sessionId, order.sessionId), eq(billPayments.providerId, f.providerId), eq(billPayments.billCode, code)));
      if (b.status !== "unpaid" || paid) { // NU-02: đã trả ở phiên thao tác khác
        violations.push(v("L4", "billStatus", "chưa thanh toán", "đã thanh toán",
          `Hóa đơn ${code} đã được thanh toán. Ví không ghi nợ thêm.`));
      }
    }
    return { ok: violations.length === 0, violations };
  },

  fulfil: async (tx, order, transactionId) => {
    const f = fields(order)!; // pay() chỉ gọi fulfil khi đơn đã KHỚP
    for (const code of f.billCodes) {
      await tx.insert(billPayments).values({ sessionId: order.sessionId, providerId: f.providerId, billCode: code, transactionId });
      await tx.update(bills).set({ status: "paid", version: sql`${bills.version} + 1` }).where(and(
        eq(bills.sessionId, order.sessionId), eq(bills.providerId, f.providerId), eq(bills.billCode, code)));
    }
  },
};
