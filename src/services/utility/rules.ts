// Quy tắc điện/nước. Ca nghiệm thu: OK-03, OK-04, DI-01, DI-02, NU-01, NU-02.
// Quy tắc thuần (utilityRules) so đơn cuối với giấy ủy quyền và danh bạ địa điểm.
// Kiểm tra sống (live.recheck) đọc lại sổ công nợ trong transaction: đúng số phải trả, hóa đơn còn nợ.
import { and, eq, sql } from "drizzle-orm";
import { bills, billPayments, type OrderRow } from "@/db/schema";
import type { LiveHooks, Rule, Violation } from "@/core/verify";
import { formatVnd } from "@/core/normalize";
import {
  type UtilityService, SERVICE_LABEL, formatPeriod, maskCode, placeById, placeOfAccount, providerById,
} from "./data";

const REQUIRED = ["providerId", "customerCode", "billCode", "period"] as const;

type Fields = Record<(typeof REQUIRED)[number], string>;

/** Đọc các trường hóa đơn trên đơn cuối; null nếu thiếu (khi đó U0 báo CẦN LÀM RÕ, các quy tắc khác bỏ qua). */
function fields(order: OrderRow): Fields | null {
  const d = order.details ?? {};
  for (const k of REQUIRED) if (typeof d[k] !== "string" || d[k] === "") return null;
  return d as unknown as Fields;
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
  return { c: c as typeof c & { period: string }, service, place, acc: place.accounts[service], f };
}

const v = (rule: string, field: string, expected: string, actual: string, reason: string, level: Violation["level"] = "BLOCK"): Violation =>
  ({ rule, level, field, expected, actual, reason });

export const utilityRules: Rule[] = [
  // U0: đơn thiếu dữ liệu để đối chiếu -> CẦN LÀM RÕ (đặc tả mục 6)
  (ctx) => {
    if (fields(ctx.order)) return null;
    const d = ctx.order.details ?? {};
    const missing = REQUIRED.filter((k) => typeof d[k] !== "string" || d[k] === "");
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
  // U4: đúng kỳ hóa đơn (NU-01)
  (ctx) => {
    const s = scope(ctx);
    if (!s || s.f.period === s.c.period) return null;
    return v("U4", "period", formatPeriod(s.c.period), formatPeriod(s.f.period),
      `Hóa đơn trên đơn là kỳ ${formatPeriod(s.f.period)}, giấy ủy quyền chỉ cho trả kỳ ${formatPeriod(s.c.period)}.`);
  },
  // U5: trả toàn bộ đúng một hóa đơn; ngoài phí (C4 xử lý) chỉ có một dòng "bill" mang đúng mã hóa đơn
  (ctx) => {
    const f = fields(ctx.order);
    if (!f) return null;
    const others = ctx.order.lines.filter((l) => l.kind !== "fee");
    const ok = others.length === 1 && others[0].kind === "bill" && others[0].code === f.billCode;
    if (ok) return null;
    return v("U5", "lines", `một dòng hóa đơn ${f.billCode}`, others.map((l) => `${l.kind}:${l.code ?? l.label}`).join(", ") || "không có",
      "Đơn phải gồm đúng một hóa đơn được tra, không gộp hóa đơn khác hay thêm món ngoài hóa đơn.");
  },
];

/** Dòng hóa đơn trên đơn; không có thì dùng tổng tiền. */
function billAmount(order: OrderRow, billCode: string): number {
  return order.lines.find((l) => l.kind === "bill" && l.code === billCode)?.amountVnd ?? order.totalVnd;
}

/** Kiểm tra trạng thái sống ngay trước khi trừ tiền và ghi kết quả dịch vụ trong cùng transaction. */
export const live: LiveHooks = {
  recheck: async (tx, order) => {
    const f = fields(order);
    if (!f) return { ok: true, violations: [] }; // U0 đã báo CẦN LÀM RÕ; pay() không ghi nợ khi chưa KHỚP
    // Khoá dòng công nợ: hai ủy quyền cùng trả một hóa đơn phải xếp hàng (CH-02)
    const [b] = await tx.select().from(bills).where(and(
      eq(bills.sessionId, order.sessionId), eq(bills.providerId, f.providerId), eq(bills.billCode, f.billCode))).for("update");
    const violations: Violation[] = [];
    if (!b) {
      violations.push(v("L1", "billCode", "hóa đơn có trong sổ công nợ", f.billCode,
        "Không tìm thấy mã hóa đơn này trong sổ công nợ của đơn vị thu."));
      return { ok: false, violations };
    }
    if (b.customerCode !== f.customerCode || b.period !== f.period) {
      violations.push(v("L2", "billCode", `${maskCode(b.customerCode)} kỳ ${formatPeriod(b.period)}`,
        `${maskCode(f.customerCode)} kỳ ${formatPeriod(f.period)}`,
        "Mã hóa đơn trên đơn không khớp mã khách hoặc kỳ ghi trong sổ công nợ."));
    }
    const amount = billAmount(order, f.billCode);
    if (amount !== b.amountVnd) { // DI-02: phải BẰNG ĐÚNG công nợ, dưới trần là chưa đủ
      violations.push(v("L3", "amount", formatVnd(b.amountVnd), formatVnd(amount),
        `Số yêu cầu thu ${formatVnd(amount)} khác số phải trả ${formatVnd(b.amountVnd)} trong sổ công nợ.`));
    }
    const [paid] = await tx.select().from(billPayments).where(and(
      eq(billPayments.sessionId, order.sessionId), eq(billPayments.providerId, f.providerId), eq(billPayments.billCode, f.billCode)));
    if (b.status !== "unpaid" || paid) { // NU-02: đã trả ở phiên thao tác khác
      violations.push(v("L4", "billStatus", "chưa thanh toán", "đã thanh toán",
        "Hóa đơn này đã được thanh toán. Ví không ghi nợ thêm."));
    }
    return { ok: violations.length === 0, violations };
  },

  fulfil: async (tx, order, transactionId) => {
    const f = fields(order)!; // pay() chỉ gọi fulfil khi đơn đã KHỚP
    await tx.insert(billPayments).values({ sessionId: order.sessionId, providerId: f.providerId, billCode: f.billCode, transactionId });
    await tx.update(bills).set({ status: "paid", version: sql`${bills.version} + 1` }).where(and(
      eq(bills.sessionId, order.sessionId), eq(bills.providerId, f.providerId), eq(bills.billCode, f.billCode)));
  },
};
