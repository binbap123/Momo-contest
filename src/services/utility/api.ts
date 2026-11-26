// Điện và nước cắm vào route /api/search và /api/order qua ServiceApi.
import { and, eq, ne, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { bills, orders, type OrderRow } from "@/db/schema";
import type { NewOrder, ServiceApi } from "@/core/service-api";
import { SERVICE_LABEL, formatPeriod, maskCode, placeOfAccount, providerById } from "./data";
import { type BillDetails, buildBillOrder, lookupBills } from "./lookup";

/** Kịch bản sửa đơn có sẵn cho bảng nhà cung cấp (đặc tả mục 7.4 và mục 8). */
export const UTILITY_PRESETS = {
  swap_place: "Đổi sang hóa đơn cùng kỳ của địa điểm khác (DI-01)",
  overcharge: "Tăng số yêu cầu thu thêm 30.000đ (DI-02)",
  wrong_period: "Đổi sang hóa đơn kỳ khác của cùng mã khách (NU-01)",
  add_fee: "Thêm phí thu hộ 5.000đ chưa thỏa thuận (CH-01)",
  foreign_payee: "Đổi người nhận sang tài khoản ngoài danh bạ (CH-01)",
  drop_bill_code: "Bỏ mã hóa đơn khỏi đơn (thiếu bằng chứng)",
} as const;
export type UtilityPreset = keyof typeof UTILITY_PRESETS;

/** Đơn mới trỏ sang một hóa đơn khác trong sổ công nợ (nhà cung cấp gửi nhầm hóa đơn). */
function retarget(order: OrderRow, b: typeof bills.$inferSelect): Partial<NewOrder> {
  const d = order.details as BillDetails;
  const place = placeOfAccount(d.service, b.providerId, b.customerCode);
  const label = `${SERVICE_LABEL[d.service]} kỳ ${formatPeriod(b.period)} · ${place?.name ?? "?"} · ${maskCode(b.customerCode)}`;
  return {
    details: { ...d, providerId: b.providerId, customerCode: b.customerCode, billCode: b.billCode, period: b.period },
    lines: [{ kind: "bill", code: b.billCode, label, amountVnd: b.amountVnd }],
    totalVnd: b.amountVnd,
  };
}

async function applyPreset(tx: Tx, order: OrderRow, preset: string): Promise<Partial<NewOrder> | { error: string }> {
  const d = order.details as BillDetails;
  const billLine = order.lines.find((l) => l.kind === "bill");
  switch (preset as UtilityPreset) {
    case "swap_place": {
      const others = await tx.select().from(bills).where(and(eq(bills.sessionId, order.sessionId),
        eq(bills.period, d.period), ne(bills.customerCode, d.customerCode)));
      const same = others.filter((b) => providerById(b.providerId)?.service === d.service);
      const pick = same.find((b) => b.amountVnd === order.totalVnd) ?? same[0];
      return pick ? retarget(order, pick) : { error: "Không có hóa đơn cùng kỳ của địa điểm khác." };
    }
    case "wrong_period": {
      const others = await tx.select().from(bills).where(and(eq(bills.sessionId, order.sessionId),
        eq(bills.providerId, d.providerId), eq(bills.customerCode, d.customerCode), ne(bills.period, d.period)));
      return others[0] ? retarget(order, others[0]) : { error: "Mã khách này không có hóa đơn kỳ khác." };
    }
    case "overcharge": {
      if (!billLine) return { error: "Đơn không có dòng hóa đơn." };
      const lines = order.lines.map((l) => (l === billLine ? { ...l, amountVnd: l.amountVnd + 30_000 } : l));
      return { lines, totalVnd: order.totalVnd + 30_000 };
    }
    case "add_fee":
      return { lines: [...order.lines, { kind: "fee", code: "thu_ho", label: "Phí dịch vụ thu hộ", amountVnd: 5_000 }], totalVnd: order.totalVnd + 5_000 };
    case "foreign_payee":
      return { payeeId: "tk_ngoai_danh_ba_9999" };
    case "drop_bill_code":
      return { details: { ...d, billCode: "" } };
    default:
      return { error: `Không có kịch bản "${preset}".` };
  }
}

export const utilityApi: ServiceApi = {
  search: lookupBills,
  buildOrder: buildBillOrder,
  applyPreset,
};

/** Mô phỏng hóa đơn được trả qua phiên thao tác khác giữa lúc tra và bấm duyệt (NU-02). */
export async function markBillPaidElsewhere(tx: Tx, sessionId: string, orderId: string): Promise<{ billCode: string } | { error: string }> {
  const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.sessionId, sessionId)));
  if (!order) return { error: "Không tìm thấy đơn." };
  const d = order.details as Partial<BillDetails>;
  if (!d.providerId || !d.billCode) return { error: "Đơn không có mã hóa đơn." };
  const rows = await tx.update(bills).set({ status: "paid", version: sql`${bills.version} + 1` })
    .where(and(eq(bills.sessionId, sessionId), eq(bills.providerId, d.providerId), eq(bills.billCode, d.billCode))).returning();
  return rows.length ? { billCode: d.billCode } : { error: "Không tìm thấy hóa đơn trong sổ công nợ." };
}
