// Tra công nợ điện/nước theo địa điểm đã lưu, dựng đơn cuối từ các hóa đơn người dùng tick chọn trên giấy ủy quyền.
// Điện và nước dùng chung toàn bộ code, chỉ khác service và dữ liệu.
import { and, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import type { Tx } from "@/db";
import { billPayments, bills, type MandateRow } from "@/db/schema";
import type { ElecCond, WaterCond } from "@/core/mandate";
import type { NewOrder, SearchOption, SearchResult } from "@/core/service-api";
import { formatVnd } from "@/core/normalize";
import { budgetFit, type Fit } from "@/core/fits";
import { priceLabel, priceOk } from "@/core/price";
import {
  type Place, type UtilityService, SERVICE_LABEL, dueDateOf, formatPeriod, maskCode, placeById, providerById,
} from "./data";

export type UtilityCond = z.infer<typeof ElecCond> | z.infer<typeof WaterCond>;
type BillRow = typeof bills.$inferSelect;

/** Chi tiết hóa đơn trên đơn cuối. Đây là dữ liệu nhà cung cấp gửi đến ví; bảng giám khảo có thể sửa.
 * Một đơn có thể gồm nhiều hóa đơn của cùng mã khách: billCodes[i] là hóa đơn kỳ periods[i]. */
export type BillDetails = {
  service: UtilityService;
  providerId: string;
  customerCode: string;
  billCodes: string[];
  periods: string[];
};

/** Hóa đơn còn nợ hiện cho người dùng tick chọn trên thẻ ủy quyền. */
export type OutstandingBill = { billCode: string; period: string; amountVnd: number; dueDate: string };

/** Mã lựa chọn duy nhất của bước tra: "các hóa đơn đã chọn trên giấy ủy quyền". */
export const SELECTED_OPTION = "selected";

export function utilityCond(mandate: MandateRow): UtilityCond {
  const c = mandate.conditions;
  if (c.service !== "electricity" && c.service !== "water") throw new Error(`Không phải dịch vụ điện/nước: ${c.service}`);
  return c;
}

export function billLabel(service: UtilityService, place: Place | undefined, b: Pick<BillRow, "period" | "customerCode" | "amountVnd">): string {
  return `${SERVICE_LABEL[service]} kỳ ${formatPeriod(b.period)} · ${place?.name ?? "?"} · ${maskCode(b.customerCode)} · ${formatVnd(b.amountVnd)}`;
}

const byPeriod = (a: BillRow, b: BillRow) => a.period.localeCompare(b.period) || a.billCode.localeCompare(b.billCode);

/** Các hóa đơn chưa trả của địa điểm cho một dịch vụ, kỳ cũ trước (đặc tả 4.3: tra theo đơn vị thu và mã khách). */
export async function outstandingBills(tx: Tx, sessionId: string, service: UtilityService, placeId: string): Promise<OutstandingBill[] | null> {
  const place = placeById(placeId);
  if (!place) return null;
  const acc = place.accounts[service];
  const rows = await tx.select().from(bills).where(and(eq(bills.sessionId, sessionId),
    eq(bills.providerId, acc.providerId), eq(bills.customerCode, acc.customerCode), eq(bills.status, "unpaid")));
  return rows.sort(byPeriod).map((b) => ({ billCode: b.billCode, period: b.period, amountVnd: b.amountVnd, dueDate: dueDateOf(b.period) }));
}

/** Hóa đơn đã thanh toán của địa điểm (kỳ mới trước), để người dùng quên là đã trả thấy ngay trạng thái.
 * viaWallet: trả qua ví trong phiên này (có biên nhận); ngược lại là đã trả trước đó / qua kênh khác. */
export type PaidBill = { billCode: string; period: string; amountVnd: number; viaWallet: boolean };

export async function paidBills(tx: Tx, sessionId: string, service: UtilityService, placeId: string): Promise<PaidBill[] | null> {
  const place = placeById(placeId);
  if (!place) return null;
  const acc = place.accounts[service];
  const rows = await tx.select().from(bills).where(and(eq(bills.sessionId, sessionId),
    eq(bills.providerId, acc.providerId), eq(bills.customerCode, acc.customerCode), eq(bills.status, "paid")));
  const codes = rows.map((r) => r.billCode);
  const viaWallet = codes.length === 0 ? [] : (await tx.select({ code: billPayments.billCode }).from(billPayments).where(and(
    eq(billPayments.sessionId, sessionId), eq(billPayments.providerId, acc.providerId), inArray(billPayments.billCode, codes)))).map((x) => x.code);
  return rows.sort((a, b) => b.period.localeCompare(a.period) || a.billCode.localeCompare(b.billCode))
    .map((r) => ({ billCode: r.billCode, period: r.period, amountVnd: r.amountVnd, viaWallet: viaWallet.includes(r.billCode) }));
}

/**
 * Chọn sẵn hóa đơn từ câu lệnh (danh sách đã xếp kỳ cũ trước):
 * - có kỳ: các hóa đơn kỳ đó;
 * - pick "all" (người dùng nói rõ trả hết các kỳ còn nợ): mọi hóa đơn;
 * - pick "one" (người dùng cho ví chọn: "kỳ nào cũng được"): MỘT hóa đơn, kỳ cũ nhất (tránh quá hạn), không phải trả hết;
 * - không nói kỳ: chỉ chọn sẵn khi còn đúng một hóa đơn; nhiều kỳ thì để trống và hỏi (đặc tả CH-05: không tự chọn).
 */
export function preselect(list: OutstandingBill[], period: string | null | undefined, pick?: "one" | "all"): string[] {
  if (period) return list.filter((b) => b.period === period).map((b) => b.billCode);
  if (pick === "all") return list.map((b) => b.billCode);
  if (pick === "one") return list.slice(0, 1).map((b) => b.billCode);
  return list.length === 1 ? [list[0].billCode] : [];
}

/** Kết quả chọn sẵn hóa đơn cho thẻ nháp. notice: báo kết quả tra khi không chọn sẵn được hóa đơn nào (đặc tả 4.3:
 * "không tìm thấy khoản phải trả thì báo kết quả tra cứu", "hóa đơn đã trả thì hiển thị trạng thái và dừng").
 * nothingToPay: địa điểm không còn hóa đơn nào chưa trả cho dịch vụ này. */
export type DraftBills = { picked: string[]; notice?: string; nothingToPay?: boolean; suggest?: string;
  /** Không nói kỳ mà còn nhiều kỳ chưa trả: câu hỏi chọn kỳ (không tự chọn hết). */
  question?: string;
  /** Ví tự chọn một kỳ theo quyền người dùng giao: kỳ đã chọn và lý do, để hiện trên thẻ cho người dùng xem lại. */
  autoNote?: string };

/** Chọn sẵn hóa đơn cho thẻ ủy quyền nháp điện/nước (route parse và lượt thứ hai của "điện lẫn nước"). */
export async function preselectForDraft(tx: Tx, sessionId: string, c: Record<string, unknown>, pick?: "one" | "all"): Promise<DraftBills> {
  if ((c.service !== "electricity" && c.service !== "water") || typeof c.placeId !== "string") return { picked: [] };
  const place = placeById(c.placeId);
  const list = await outstandingBills(tx, sessionId, c.service, c.placeId);
  if (!place || !list) return { picked: [] };
  const period = typeof c.period === "string" ? c.period : null;
  const picked = preselect(list, period, pick);
  if (picked.length) {
    const b = list.find((x) => x.billCode === picked[0])!;
    return { picked, ...(!period && pick === "one" && list.length > 1
      ? { autoNote: `Hệ thống chọn kỳ ${formatPeriod(b.period)} (${formatVnd(b.amountVnd)}): kỳ cũ nhất trong ${list.length} kỳ chưa trả. Chỉ trả một hóa đơn; bạn có thể đổi.` } : {}) };
  }
  if (!period && list.length > 1) {
    return { picked: [], question: `Có ${list.length} hóa đơn chưa trả (${list.map((b) => `kỳ ${formatPeriod(b.period)}`).join(", ")}): chọn hóa đơn cần thanh toán` };
  }
  const label = `${SERVICE_LABEL[c.service]} ${place.name}`;
  // Gợi ý hóa đơn mới nhất chưa trả (người hay nói "tháng này" với ý "hóa đơn mới nhất"), nhưng không tự chọn: người dùng tự tick.
  const latest = list[list.length - 1];
  const rest = list.length
    ? ` Còn ${list.length} hóa đơn kỳ khác chưa trả (${list.map((b) => formatPeriod(b.period)).join(", ")}).`
      + ` Mới nhất là kỳ ${formatPeriod(latest.period)}, ${formatVnd(latest.amountVnd)}: tick bên dưới nếu muốn trả.`
    : " Không còn hóa đơn nào cần trả.";
  if (!period) return { picked: [], notice: `${label} không còn hóa đơn nào cần trả.`, nothingToPay: true };
  const acc = place.accounts[c.service];
  const paid = await tx.select({ code: bills.billCode }).from(bills).where(and(eq(bills.sessionId, sessionId),
    eq(bills.providerId, acc.providerId), eq(bills.customerCode, acc.customerCode), eq(bills.period, period), eq(bills.status, "paid")));
  const head = paid.length
    ? `Hóa đơn ${label.toLowerCase()} kỳ ${formatPeriod(period)} đã được thanh toán.`
    : `Không có hóa đơn ${label.toLowerCase()} kỳ ${formatPeriod(period)} trong sổ công nợ`
      + `${period >= new Date().toISOString().slice(0, 7) ? " (hóa đơn tháng này thường phát hành sang tháng sau)" : ""}.`;
  return { picked: [], notice: head + rest, nothingToPay: list.length === 0, ...(latest ? { suggest: latest.billCode } : {}) };
}

async function selectedRows(tx: Tx, mandate: MandateRow, cond: UtilityCond, place: Place) {
  const acc = place.accounts[cond.service];
  const codes = [...new Set(cond.billCodes)];
  const rows = codes.length === 0 ? [] : await tx.select().from(bills).where(and(eq(bills.sessionId, mandate.sessionId),
    eq(bills.providerId, acc.providerId), eq(bills.customerCode, acc.customerCode), inArray(bills.billCode, codes)));
  return { codes, rows: rows.sort(byPeriod), unknown: codes.filter((c) => !rows.some((r) => r.billCode === c)) };
}

/** Tra lại các hóa đơn người dùng đã chọn trên giấy ủy quyền (đặc tả 4.3). */
export async function lookupBills(tx: Tx, mandate: MandateRow): Promise<SearchResult> {
  const cond = utilityCond(mandate);
  const service = cond.service;
  const place = placeById(cond.placeId);
  if (!place) return { status: "none", message: "Địa điểm này chưa có trong danh bạ. Hãy chọn một địa điểm đã lưu.", options: [] };
  const acc = place.accounts[service];
  const label = `${SERVICE_LABEL[service].toLowerCase()} ${place.name} (mã khách ${maskCode(acc.customerCode)})`;

  const { rows, unknown } = await selectedRows(tx, mandate, cond, place);
  if (unknown.length) {
    return { status: "none", options: [],
      message: `Không tìm thấy hóa đơn ${unknown.join(", ")} trong công nợ ${label}. Hãy chọn lại hóa đơn trên giấy ủy quyền.` };
  }
  const total = rows.reduce((s, b) => s + b.amountVnd, 0);
  const b = cond.budget;
  const option: SearchOption = {
    id: SELECTED_OPTION,
    label: `${rows.length} hóa đơn ${SERVICE_LABEL[service].toLowerCase()} · ${place.name} · ${formatVnd(total)}`,
    data: {
      placeName: place.name, address: place.address, customerCode: maskCode(acc.customerCode),
      providerName: providerById(acc.providerId)?.name ?? acc.providerId,
      bills: rows.map((r) => ({ billCode: r.billCode, period: r.period, amountVnd: r.amountVnd, dueDate: dueDateOf(r.period), status: r.status })),
      totalVnd: total,
      ...(b ? { withinBudget: priceOk(total, b) } : {}),
    },
  };
  // Vì sao phù hợp (đặc tả 7.3): chỉ khi mọi hóa đơn còn nợ và trong hạn mức (không thì ví dừng / chặn, không có gì để "phù hợp").
  // Hạn mức chỉ để kiểm tra: số tiền là số thật của các hóa đơn, ví không bao giờ đổi hay trả một phần cho khớp điều kiện.
  const withinCap = !b || priceOk(total, b);
  if (rows.every((r) => r.status === "unpaid") && withinCap) {
    const fits: Fit[] = [
      { key: "place", label: "Địa điểm", detail: `${place.name}, mã khách ${maskCode(acc.customerCode)} lấy từ danh bạ` },
      { key: "provider", label: "Đơn vị thu", detail: `${providerById(acc.providerId)?.name ?? acc.providerId}, người nhận đã xác minh` },
      { key: "bills", label: "Hóa đơn", detail: `Đúng ${rows.length} hóa đơn bạn đã chọn (${rows.map((r) => `kỳ ${formatPeriod(r.period)}`).join(", ")}), còn nợ` },
      { key: "amount", label: "Số tiền", detail: `${formatVnd(total)}, đúng số phải trả trong sổ công nợ` },
      ...(b ? [budgetFit(total, b, "Hạn mức")] : []),
    ];
    option.data.fits = fits;
  }
  const paid = rows.filter((r) => r.status !== "unpaid");
  if (paid.length) {
    const which = paid.map((r) => `kỳ ${formatPeriod(r.period)}`).join(", ");
    return { status: "stop", options: [option],
      message: paid.length === rows.length
        ? `Hóa đơn ${which} của ${label} đã được thanh toán. Không cần trả thêm.`
        : `Hóa đơn ${which} của ${label} đã được thanh toán. Hãy bỏ chọn hóa đơn đó trên giấy ủy quyền rồi xác nhận lại.` };
  }
  if (!withinCap && b) {
    // Không đạt điều kiện tổng tiền: dừng như hóa đơn đã trả (hiện hóa đơn để người dùng thấy số thật, không cho tạo đơn).
    // Ví không đổi số tiền hóa đơn hay trả một phần cho khớp; người dùng sửa điều kiện trên thẻ rồi xác nhận lại.
    return { status: "stop", options: [option],
      message: `Tổng hóa đơn ${formatVnd(total)} không đạt điều kiện tổng tiền ${priceLabel(b)}. Ví không đổi số tiền hóa đơn; `
        + "hãy sửa điều kiện trên giấy ủy quyền rồi xác nhận lại nếu muốn trả." };
  }
  return { status: "found", options: [option],
    message: rows.length === 1
      ? `Tìm thấy hóa đơn kỳ ${formatPeriod(rows[0].period)} của ${label}.`
      : `Tìm thấy ${rows.length} hóa đơn bạn đã chọn của ${label}, tổng ${formatVnd(total)}.` };
}

/** Dựng đơn cuối từ các hóa đơn trên giấy ủy quyền. Đọc lại hóa đơn trên máy chủ, không tin dữ liệu client gửi. */
export async function buildBillOrder(tx: Tx, mandate: MandateRow, optionId: string): Promise<NewOrder | { error: string }> {
  const cond = utilityCond(mandate);
  const place = placeById(cond.placeId);
  if (!place) return { error: "Địa điểm này chưa có trong danh bạ." };
  if (optionId !== SELECTED_OPTION) return { error: "Lựa chọn không hợp lệ." };
  const { rows, unknown } = await selectedRows(tx, mandate, cond, place);
  if (unknown.length || rows.length === 0) return { error: "Hóa đơn đã chọn không thuộc địa điểm trên giấy ủy quyền." };
  const paid = rows.filter((r) => r.status !== "unpaid");
  if (paid.length) return { error: `Hóa đơn ${paid.map((r) => r.billCode).join(", ")} đã được thanh toán.` };
  const acc = place.accounts[cond.service];
  const provider = providerById(acc.providerId)!;
  const details: BillDetails = { service: cond.service, providerId: acc.providerId, customerCode: acc.customerCode,
    billCodes: rows.map((r) => r.billCode), periods: rows.map((r) => r.period) };
  return {
    payeeId: provider.payeeId,
    lines: rows.map((r) => ({ kind: "bill", code: r.billCode, label: billLabel(cond.service, place, r), amountVnd: r.amountVnd })),
    totalVnd: rows.reduce((s, r) => s + r.amountVnd, 0),
    details,
  };
}
