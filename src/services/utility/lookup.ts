// Tra công nợ điện/nước theo địa điểm đã lưu và kỳ hóa đơn, dựng đơn cuối từ hóa đơn người dùng chọn.
// Điện và nước dùng chung toàn bộ code, chỉ khác service và dữ liệu.
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import type { Tx } from "@/db";
import { bills, type MandateRow } from "@/db/schema";
import type { ElecCond, WaterCond } from "@/core/mandate";
import type { NewOrder, SearchOption, SearchResult } from "@/core/service-api";
import { formatVnd } from "@/core/normalize";
import {
  type Place, type UtilityService, SERVICE_LABEL, formatPeriod, maskCode, placeById, providerById,
} from "./data";

export type UtilityCond = z.infer<typeof ElecCond> | z.infer<typeof WaterCond>;
type BillRow = typeof bills.$inferSelect;

/** Chi tiết hóa đơn trên đơn cuối. Đây là dữ liệu nhà cung cấp gửi đến ví; bảng giám khảo có thể sửa. */
export type BillDetails = {
  service: UtilityService;
  providerId: string;
  customerCode: string;
  billCode: string;
  period: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function utilityCond(mandate: MandateRow): UtilityCond {
  const c = mandate.conditions;
  if (c.service !== "electricity" && c.service !== "water") throw new Error(`Không phải dịch vụ điện/nước: ${c.service}`);
  return c;
}

function billLabel(service: UtilityService, place: Place, b: BillRow): string {
  return `${SERVICE_LABEL[service]} kỳ ${formatPeriod(b.period)} · ${place.name} · ${maskCode(b.customerCode)} · ${formatVnd(b.amountVnd)}`;
}

function toOption(service: UtilityService, place: Place, b: BillRow, budget: UtilityCond["budget"]): SearchOption {
  const within = budget.op === "lte" ? b.amountVnd <= budget.amountVnd : b.amountVnd < budget.amountVnd;
  return {
    id: b.id,
    label: billLabel(service, place, b),
    data: {
      billCode: b.billCode, period: b.period, amountVnd: b.amountVnd, status: b.status,
      placeName: place.name, address: place.address, customerCode: maskCode(b.customerCode),
      providerName: providerById(b.providerId)?.name ?? b.providerId, withinBudget: within,
    },
  };
}

/** Tra theo loại dịch vụ, nhà cung cấp, mã khách và kỳ (đặc tả 4.3). */
export async function lookupBills(tx: Tx, mandate: MandateRow): Promise<SearchResult> {
  const cond = utilityCond(mandate);
  const service = cond.service;
  const place = placeById(cond.placeId);
  if (!place) return { status: "none", message: "Địa điểm này chưa có trong danh bạ. Hãy chọn một địa điểm đã lưu.", options: [] };
  const acc = place.accounts[service];
  const label = `${SERVICE_LABEL[service].toLowerCase()} ${place.name} (mã khách ${maskCode(acc.customerCode)})`;

  const all = await tx.select().from(bills).where(and(
    eq(bills.sessionId, mandate.sessionId), eq(bills.providerId, acc.providerId), eq(bills.customerCode, acc.customerCode)));
  const rows = all.filter((b) => b.period === cond.period);

  if (rows.length === 0) {
    const others = [...new Set(all.filter((b) => b.status === "unpaid").map((b) => formatPeriod(b.period)))].sort();
    return { status: "none", options: [],
      message: `Không tìm thấy khoản phải trả kỳ ${formatPeriod(cond.period)} cho ${label}.`
        + (others.length ? ` Các kỳ còn nợ: ${others.join(", ")}. Bạn có thể sửa kỳ trên giấy ủy quyền.` : "") };
  }
  const unpaid = rows.filter((b) => b.status === "unpaid");
  if (unpaid.length === 0) {
    return { status: "stop", options: rows.map((b) => toOption(service, place, b, cond.budget)),
      message: `Hóa đơn kỳ ${formatPeriod(cond.period)} của ${label} đã được thanh toán. Không cần trả thêm.` };
  }
  const options = unpaid.map((b) => toOption(service, place, b, cond.budget));
  if (unpaid.length === 1) {
    return { status: "found", options, message: `Tìm thấy hóa đơn kỳ ${formatPeriod(cond.period)} của ${label}.` };
  }
  return { status: "choose", options,
    message: `Có ${unpaid.length} hóa đơn kỳ ${formatPeriod(cond.period)} của ${label}. Hãy chọn hóa đơn cụ thể cần trả.` };
}

/** Dựng đơn cuối từ hóa đơn người dùng chọn. Đọc lại hóa đơn trên máy chủ, không tin dữ liệu client gửi. */
export async function buildBillOrder(tx: Tx, mandate: MandateRow, billId: string): Promise<NewOrder | { error: string }> {
  const cond = utilityCond(mandate);
  const place = placeById(cond.placeId);
  if (!place) return { error: "Địa điểm này chưa có trong danh bạ." };
  if (!UUID.test(billId)) return { error: "Mã hóa đơn không hợp lệ." };
  const [b] = await tx.select().from(bills).where(and(eq(bills.id, billId), eq(bills.sessionId, mandate.sessionId)));
  const acc = place.accounts[cond.service];
  if (!b || b.providerId !== acc.providerId || b.customerCode !== acc.customerCode || b.period !== cond.period) {
    return { error: "Hóa đơn này không thuộc địa điểm và kỳ trên giấy ủy quyền." };
  }
  if (b.status !== "unpaid") return { error: "Hóa đơn này đã được thanh toán." };
  const provider = providerById(b.providerId)!;
  const details: BillDetails = { service: cond.service, providerId: b.providerId, customerCode: b.customerCode, billCode: b.billCode, period: b.period };
  return {
    payeeId: provider.payeeId,
    lines: [{ kind: "bill", code: b.billCode, label: billLabel(cond.service, place, b), amountVnd: b.amountVnd }],
    totalVnd: b.amountVnd,
    details,
  };
}
