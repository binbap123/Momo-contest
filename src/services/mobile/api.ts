// Gói data cắm vào route /api/search và /api/order qua services/registry.ts.
import type { ServiceApi, NewOrder, SearchOption, SearchResult } from "@/core/service-api";
import type { MandateRow, OrderRow } from "@/db/schema";
import { formatVnd } from "@/core/normalize";
import { unmetSummary } from "@/core/fits";
import { autoPicked } from "@/core/mandate";
import { findCarrier, findPackage, findSubscriber, maskMsisdn, describeQuota, subscribers, packages, type DataPackage, type Subscriber } from "./data";
import { searchDataPackage, type DataConditions, type PackageOption } from "./search";
import type { DataOrderDetails } from "./rules";
import type { Mismatch } from "./search";

/** Kết quả tìm gói: thêm gói đề xuất và các gói bị loại kèm lý do để giao diện cho xem. */
export type DataSearchResponse = SearchResult & {
  recommendedId: string | null;
  excluded: { id: string; label: string; reasons: Mismatch[]; data: PackageOption }[];
  /** Thuê bao nhận data: nhà mạng (để hiện logo) và số đã che. */
  subscriber?: { id: string; carrierId: string; carrierName: string; msisdnMasked: string };
};

function dataCond(m: MandateRow): DataConditions | null {
  return m.conditions.service === "mobile_data" ? m.conditions : null;
}

const optionLabel = (o: PackageOption) =>
  `${o.name} (${o.code}) · ${o.quota} · ${o.network.toUpperCase()} · ${formatVnd(o.priceVnd)} · ${o.autoRenew ? "tự gia hạn" : "mua một lần"}`;

const toSearchOption = (o: PackageOption): SearchOption => ({ id: o.id, label: optionLabel(o), data: o });

/** Dựng phần đơn cuối từ gói và thuê bao; mọi giá trị đọc từ danh mục phía máy chủ. */
export function orderFor(pkg: DataPackage, sub: Subscriber): NewOrder {
  const carrier = findCarrier(pkg.carrierId)!;
  const details: DataOrderDetails = {
    contactId: sub.contactId, subscriberId: sub.id, msisdnMasked: maskMsisdn(sub.msisdn),
    carrierId: pkg.carrierId, packageId: pkg.id, termsVersion: pkg.termsVersion,
    quota: describeQuota(pkg), days: pkg.days, autoRenew: pkg.autoRenew,
  };
  return {
    payeeId: carrier.payeeId,
    lines: [{ kind: "package", code: pkg.id, label: `${pkg.name} (${pkg.code}): ${describeQuota(pkg)}`, amountVnd: pkg.priceVnd }],
    totalVnd: pkg.priceVnd,
    details,
  };
}

/** Kịch bản sửa đơn của bảng nhà cung cấp cho các ca nghiệm thu data. */
export const DATA_PRESETS = {
  swap_auto_renew: "Thay bằng gói cùng giá nhưng tự gia hạn (DATA-02)",
  change_subscriber: "Đổi số nhận data sang số khác cùng nhà mạng (DATA-03)",
  swap_low_quota: "Thay bằng gói cùng giá hoặc rẻ hơn, dung lượng ít hơn (DATA-04)",
  drop_renew_field: "Bỏ trường gia hạn khỏi đơn (DATA-05)",
  swap_5g: "Thay bằng gói 5G cùng nhà mạng (DATA-06)",
  enable_auto_renew: "Bật cờ tự gia hạn trên gói đang chọn",
} as const;
export type DataPreset = keyof typeof DATA_PRESETS;

const totalGb = (p: DataPackage) => (p.allocation === "daily" ? p.gb * p.days : p.gb);

/** Gói thay thế cho kịch bản: cùng nhà mạng, thỏa điều kiện chọn. */
function sibling(current: DataPackage, pick: (p: DataPackage) => boolean, all: DataPackage[]): DataPackage | undefined {
  return all.filter((p) => p.carrierId === current.carrierId && p.id !== current.id && pick(p))
    .sort((a, b) => a.priceVnd - b.priceVnd)[0];
}

export function presetChange(order: Pick<OrderRow, "details" | "lines">, preset: string, all: DataPackage[]): Partial<NewOrder> | { error: string } {
  const d = order.details as DataOrderDetails;
  const pkg = d.packageId ? findPackage(d.packageId) : undefined;
  const sub = d.subscriberId ? findSubscriber(d.subscriberId) : undefined;
  if (!pkg || !sub) return { error: "Đơn không có gói hoặc thuê bao để sửa." };
  const swap = (p: DataPackage | undefined, what: string) => (p ? orderFor(p, sub) : { error: `Nhà mạng này không có ${what}.` });

  switch (preset as DataPreset) {
    case "swap_auto_renew":
      return swap(sibling(pkg, (p) => p.autoRenew && p.priceVnd === pkg.priceVnd && p.gb === pkg.gb && p.days === pkg.days, all),
        "gói cùng giá tự gia hạn");
    case "swap_low_quota":
      return swap(sibling(pkg, (p) => p.priceVnd <= pkg.priceVnd && totalGb(p) < totalGb(pkg) && p.days >= pkg.days
        && !p.autoRenew && p.scope === null && p.region === "domestic", all), "gói rẻ hơn, ít dung lượng hơn cùng thời hạn");
    case "swap_5g":
      return swap(sibling(pkg, (p) => p.network === "5g", all), "gói 5G");
    case "change_subscriber": {
      const other = subscribers.find((s) => s.carrierId === sub.carrierId && s.id !== sub.id);
      if (!other) return { error: "Không có số khác cùng nhà mạng trong danh bạ." };
      return { details: { ...d, contactId: other.contactId, subscriberId: other.id, msisdnMasked: maskMsisdn(other.msisdn) } };
    }
    case "drop_renew_field": {
      const rest: DataOrderDetails = { ...d };
      delete rest.autoRenew;
      return { details: rest };
    }
    case "enable_auto_renew":
      return { details: { ...d, autoRenew: true } };
    default:
      return { error: `Kịch bản "${preset}" không có cho gói data. Có: ${Object.keys(DATA_PRESETS).join(", ")}.` };
  }
}

export const mobileApi: ServiceApi = {
  async search(_tx, mandate) {
    const c = dataCond(mandate);
    if (!c) return { status: "none", message: "Giấy ủy quyền không phải gói data.", options: [] };
    const r = searchDataPackage(c);
    if (r.status === "SUBSCRIBER_NOT_FOUND") {
      return { status: "none", message: "Không tìm thấy thuê bao đã chọn trong danh bạ.", options: [] };
    }
    const excluded = r.excluded.map((e) => ({ id: e.option.id, label: optionLabel(e.option), reasons: e.reasons, data: e.option }));
    if (r.options.length === 0) {
      const none: DataSearchResponse = { status: "none", options: [], recommendedId: null, excluded, subscriber: r.subscriber,
        message: `Không có gói nào của nhà mạng thuê bao ${r.subscriber.msisdnMasked} đáp ứng đủ yêu cầu.${unmetSummary(r.excluded)}` };
      return none;
    }
    const [best, second] = r.options;
    const tie = second !== undefined && second.priceVnd === best.priceVnd;
    const res: DataSearchResponse = {
      status: tie ? "choose" : "found",
      message: tie && autoPicked(c, "package")
        ? `Có nhiều gói cùng giá ${formatVnd(best.priceVnd)} cho thuê bao ${r.subscriber.msisdnMasked}. Hệ thống chọn sẵn ${best.name} (${best.code}); bạn có thể đổi trước khi tạo đơn.`
        : tie
        ? `Có nhiều gói cùng giá ${formatVnd(best.priceVnd)} cho thuê bao ${r.subscriber.msisdnMasked}, hãy chọn một gói.`
        : `Đề xuất gói rẻ nhất đáp ứng đủ yêu cầu cho thuê bao ${r.subscriber.msisdnMasked}: ${best.name}, ${formatVnd(best.priceVnd)}.`,
      options: r.options.map(toSearchOption),
      recommendedId: r.recommendedId,
      excluded, // gói bị loại kèm lý do (vd gói B thiếu dung lượng, gói 5G thuê bao không dùng được)
      subscriber: r.subscriber,
    };
    return res;
  },

  async buildOrder(_tx, mandate, optionId) {
    const c = dataCond(mandate);
    if (!c) return { error: "Giấy ủy quyền không phải gói data." };
    const r = searchDataPackage(c);
    // Chỉ cho tạo đơn từ gói nằm trong kết quả tìm phía máy chủ, không tin mã gói client gửi lên.
    if (r.status !== "OK" || !r.options.some((o) => o.id === optionId)) return { error: "Gói này không nằm trong kết quả phù hợp." };
    return orderFor(findPackage(optionId)!, findSubscriber(c.subscriberId)!);
  },

  async applyPreset(_tx, order, preset) {
    return presetChange(order, preset, packages);
  },
};
