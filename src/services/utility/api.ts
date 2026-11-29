// Điện và nước cắm vào route /api/search và /api/order qua ServiceApi.
import { and, eq, ne, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { bills, orders, type OrderRow } from "@/db/schema";
import type { NewOrder, ServiceApi } from "@/core/service-api";
import { placeOfAccount, providerById } from "./data";
import { type BillDetails, billLabel, buildBillOrder, lookupBills } from "./lookup";

/** Kịch bản sửa đơn có sẵn cho bảng nhà cung cấp (đặc tả mục 7.4 và mục 8). */
export const UTILITY_PRESETS = {
  swap_place: "Đổi sang hóa đơn cùng kỳ của địa điểm khác (DI-01)",
  overcharge: "Tăng số yêu cầu thu thêm 30.000đ (DI-02)",
  wrong_period: "Đổi một hóa đơn sang kỳ khác bạn không chọn (NU-01)",
  add_fee: "Thêm phí thu hộ 5.000đ chưa thỏa thuận (CH-01)",
  foreign_payee: "Đổi người nhận sang tài khoản ngoài danh bạ (CH-01)",
  drop_bill_code: "Bỏ mã hóa đơn khỏi đơn (thiếu bằng chứng)",
} as const;
export type UtilityPreset = keyof typeof UTILITY_PRESETS;

type BillRow = typeof bills.$inferSelect;

/** Đơn mới trỏ sang các hóa đơn khác trong sổ công nợ (nhà cung cấp gửi nhầm hóa đơn). Giữ nguyên các dòng phí. */
function retarget(order: OrderRow, picked: BillRow[]): Partial<NewOrder> {
  const d = order.details as BillDetails;
  const first = picked[0];
  const place = placeOfAccount(d.service, first.providerId, first.customerCode);
  const fees = order.lines.filter((l) => l.kind === "fee");
  const lines = [...picked.map((b) => ({ kind: "bill" as const, code: b.billCode, label: billLabel(d.service, place, b), amountVnd: b.amountVnd })), ...fees];
  return {
    details: { ...d, providerId: first.providerId, customerCode: first.customerCode,
      billCodes: picked.map((b) => b.billCode), periods: picked.map((b) => b.period) },
    lines,
    totalVnd: lines.reduce((s, l) => s + l.amountVnd, 0),
  };
}

async function applyPreset(tx: Tx, order: OrderRow, preset: string): Promise<Partial<NewOrder> | { error: string }> {
  const d = order.details as BillDetails;
  const codes = Array.isArray(d.billCodes) ? d.billCodes : [];
  const periods = Array.isArray(d.periods) ? d.periods : [];
  const billLine = order.lines.find((l) => l.kind === "bill");
  switch (preset as UtilityPreset) {
    case "swap_place": {
      // Cùng kỳ, cùng loại dịch vụ, mã khách của địa điểm khác; ưu tiên hóa đơn cùng số tiền (kịch bản video)
      const others = (await tx.select().from(bills).where(and(eq(bills.sessionId, order.sessionId), ne(bills.customerCode, d.customerCode))))
        .filter((b) => providerById(b.providerId)?.service === d.service);
      const owner = others.find((b) => periods.includes(b.period));
      if (!owner) return { error: "Không có hóa đơn cùng kỳ của địa điểm khác." };
      const same = others.filter((b) => b.customerCode === owner.customerCode);
      const amountOf = (code: string) => order.lines.find((l) => l.kind === "bill" && l.code === code)?.amountVnd;
      const picked = periods.map((p, i) => {
        const cands = same.filter((b) => b.period === p);
        return cands.find((b) => b.amountVnd === amountOf(codes[i])) ?? cands[0];
      }).filter((b): b is BillRow => !!b);
      return retarget(order, picked);
    }
    case "wrong_period": {
      // Thay hóa đơn đầu bằng một hóa đơn kỳ khác của cùng mã khách mà người dùng không chọn
      const others = await tx.select().from(bills).where(and(eq(bills.sessionId, order.sessionId),
        eq(bills.providerId, d.providerId), eq(bills.customerCode, d.customerCode)));
      const swap = others.find((b) => !codes.includes(b.billCode) && !periods.includes(b.period));
      if (!swap || codes.length === 0) return { error: "Mã khách này không có hóa đơn kỳ khác." };
      const kept = others.filter((b) => codes.slice(1).includes(b.billCode));
      return retarget(order, [swap, ...kept]);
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
      return { details: { ...d, billCodes: codes.map(() => "") } };
    default:
      return { error: `Không có kịch bản "${preset}".` };
  }
}

export const utilityApi: ServiceApi = {
  search: lookupBills,
  buildOrder: buildBillOrder,
  applyPreset,
};

/** Mô phỏng hóa đơn được trả qua phiên thao tác khác giữa lúc tra và bấm duyệt (NU-02). Đánh dấu hóa đơn đầu tiên trên đơn. */
export async function markBillPaidElsewhere(tx: Tx, sessionId: string, orderId: string): Promise<{ billCode: string } | { error: string }> {
  const [order] = await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.sessionId, sessionId)));
  if (!order) return { error: "Không tìm thấy đơn." };
  const d = order.details as Partial<BillDetails>;
  const billCode = Array.isArray(d.billCodes) ? d.billCodes.find((c) => c) : undefined;
  if (!d.providerId || !billCode) return { error: "Đơn không có mã hóa đơn." };
  const rows = await tx.update(bills).set({ status: "paid", version: sql`${bills.version} + 1` })
    .where(and(eq(bills.sessionId, sessionId), eq(bills.providerId, d.providerId), eq(bills.billCode, billCode))).returning();
  return rows.length ? { billCode } : { error: "Không tìm thấy hóa đơn trong sổ công nợ." };
}
