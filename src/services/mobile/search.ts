// Tìm gói data theo giấy ủy quyền đã xác nhận. Hàm so khớp gói dùng chung cho tìm gói và bộ kiểm tra (rules.ts),
// để "gói bị loại khi tìm" và "gói bị chặn ở đơn cuối" luôn cùng một lý do (ca DATA-04, DATA-06).
import type { z } from "zod";
import type { DataCond } from "@/core/mandate";
import { formatVnd } from "@/core/normalize";
import {
  packages, findSubscriber, findCarrier, maskMsisdn, describeQuota,
  type DataPackage, type Subscriber,
} from "./data";

export type DataConditions = z.infer<typeof DataCond>;

/** Một điểm gói không khớp yêu cầu. rule là mã quy tắc dùng lại trong rules.ts. */
export type Mismatch = { rule: string; field: string; expected: string; actual: string; reason: string };

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const NET = { "4g": "4G", "5g": "5G" } as const;

/** Thuê bao có đủ điều kiện đăng ký gói theo danh mục không: đúng nhà mạng, có 5G nếu là gói 5G, đúng loại thuê bao. */
export function eligibilityMismatches(pkg: DataPackage, sub: Subscriber): Mismatch[] {
  const out: Mismatch[] = [];
  if (pkg.carrierId !== sub.carrierId) {
    out.push({ rule: "D4", field: "package.carrier", expected: findCarrier(sub.carrierId)?.name ?? sub.carrierId,
      actual: findCarrier(pkg.carrierId)?.name ?? pkg.carrierId,
      reason: `Gói ${pkg.id} thuộc nhà mạng khác với thuê bao ${maskMsisdn(sub.msisdn)}.` });
  }
  if (pkg.network === "5g" && !sub.supports5g) {
    out.push({ rule: "D4", field: "package.network", expected: "thuê bao hỗ trợ 5G", actual: "thuê bao chỉ dùng 4G",
      reason: `Thuê bao ${maskMsisdn(sub.msisdn)} không đủ điều kiện dùng gói 5G ${pkg.id}.` });
  }
  if (!pkg.eligibleTypes.includes(sub.type)) {
    const t = (x: string) => (x === "prepaid" ? "trả trước" : "trả sau");
    out.push({ rule: "D4", field: "package.eligibleTypes", expected: pkg.eligibleTypes.map(t).join(", "), actual: t(sub.type),
      reason: `Gói ${pkg.id} chỉ dành cho thuê bao ${pkg.eligibleTypes.map(t).join(", ")}.` });
  }
  return out;
}

/** Dung lượng cả kỳ của gói (GB). */
const totalGb = (p: Pick<DataPackage, "allocation" | "gb" | "days">) => (p.allocation === "daily" ? p.gb * p.days : p.gb);

/** Gói có đáp ứng nhu cầu đã xác nhận không: dung lượng, thời hạn, loại mạng, phạm vi. Không xét giá và gia hạn. */
export function needMismatches(pkg: DataPackage, cond: DataConditions): Mismatch[] {
  const out: Mismatch[] = [];
  const need = cond.allocation === "daily" ? `${cond.gb} GB/ngày trong ${cond.days} ngày` : `Tổng ${cond.gb} GB trong ${cond.days} ngày`;
  // "Mỗi ngày ít nhất X GB": gói theo ngày cần >= X GB/ngày; gói toàn kỳ cần đủ X GB cho từng ngày của thời gian cần dùng.
  const enough = cond.allocation === "daily"
    ? (pkg.allocation === "daily" ? pkg.gb >= cond.gb : pkg.gb >= cond.gb * cond.days)
    : totalGb(pkg) >= cond.gb;
  if (!enough) {
    out.push({ rule: "D5", field: "package.quota", expected: need, actual: describeQuota(pkg),
      reason: `Gói ${pkg.id} chỉ có ${lowerFirst(describeQuota(pkg))}, không đủ ${lowerFirst(need)}.` });
  }
  if (pkg.days < cond.days) {
    out.push({ rule: "D6", field: "package.days", expected: `≥ ${cond.days} ngày`, actual: `${pkg.days} ngày`,
      reason: `Gói ${pkg.id} chỉ dùng được ${pkg.days} ngày, cần ${cond.days} ngày.` });
  }
  if (cond.network !== "any" && pkg.network !== cond.network) {
    out.push({ rule: "D7", field: "package.network", expected: NET[cond.network], actual: NET[pkg.network],
      reason: `Bạn yêu cầu gói ${NET[cond.network]}, gói ${pkg.id} là gói ${NET[pkg.network]}.` });
  }
  if (pkg.scope !== null && pkg.scope !== cond.scope) {
    out.push({ rule: "D8", field: "package.scope", expected: cond.scope ?? "mọi ứng dụng", actual: `chỉ ${pkg.scope}`,
      reason: `Gói ${pkg.id} chỉ dùng cho ${pkg.scope}, không khớp mục đích đã xác nhận.` });
  }
  return out;
}

export function budgetMismatch(priceVnd: number, cond: DataConditions): Mismatch | null {
  const b = cond.budget;
  const ok = b.op === "lte" ? priceVnd <= b.amountVnd : priceVnd < b.amountVnd;
  return ok ? null : { rule: "C2", field: "package.price", expected: `${b.op === "lte" ? "≤" : "<"} ${formatVnd(b.amountVnd)}`,
    actual: formatVnd(priceVnd), reason: `Giá ${formatVnd(priceVnd)} vượt ngân sách.` };
}

export function renewMismatch(autoRenew: boolean): Mismatch | null {
  return autoRenew ? { rule: "D9", field: "package.autoRenew", expected: "mua một lần, hết gói thì dừng", actual: "tự gia hạn",
    reason: "Gói tự gia hạn trái với lời dặn mua một lần." } : null;
}

export type PackageOption = {
  id: string; name: string; carrierId: string; carrierName: string; termsVersion: string;
  priceVnd: number; quota: string; days: number; allocation: DataPackage["allocation"]; gb: number;
  network: DataPackage["network"]; scope: string | null; autoRenew: boolean;
};

export type DataSearchResult =
  | { status: "OK"; subscriber: { id: string; carrierId: string; msisdnMasked: string };
      recommendedId: string | null; options: PackageOption[]; excluded: { option: PackageOption; reasons: Mismatch[] }[] }
  | { status: "SUBSCRIBER_NOT_FOUND"; subscriberId: string };

export function toOption(p: DataPackage): PackageOption {
  return { id: p.id, name: p.name, carrierId: p.carrierId, carrierName: findCarrier(p.carrierId)?.name ?? p.carrierId,
    termsVersion: p.termsVersion, priceVnd: p.priceVnd, quota: describeQuota(p), days: p.days, allocation: p.allocation,
    gb: p.gb, network: p.network, scope: p.scope, autoRenew: p.autoRenew };
}

/** Lọc danh mục: chỉ gói của nhà mạng thuê bao, thuê bao đủ điều kiện, đủ nhu cầu, trong ngân sách, mua một lần.
 * Sắp theo giá tăng dần; đề xuất gói rẻ nhất. Gói bị loại trả kèm lý do để giao diện cho xem. */
export function searchDataPackage(cond: DataConditions): DataSearchResult {
  const sub = findSubscriber(cond.subscriberId);
  if (!sub || sub.contactId !== cond.contactId) return { status: "SUBSCRIBER_NOT_FOUND", subscriberId: cond.subscriberId };

  const options: PackageOption[] = [];
  const excluded: { option: PackageOption; reasons: Mismatch[] }[] = [];
  for (const p of packages) {
    if (p.carrierId !== sub.carrierId) continue; // gói của nhà mạng khác không liên quan đến thuê bao này
    const reasons = [
      ...eligibilityMismatches(p, sub),
      ...needMismatches(p, cond),
      ...[budgetMismatch(p.priceVnd, cond), renewMismatch(p.autoRenew)].filter((m): m is Mismatch => m !== null),
    ];
    if (reasons.length) excluded.push({ option: toOption(p), reasons });
    else options.push(toOption(p));
  }
  options.sort((a, b) => a.priceVnd - b.priceVnd || a.id.localeCompare(b.id));
  return {
    status: "OK",
    subscriber: { id: sub.id, carrierId: sub.carrierId, msisdnMasked: maskMsisdn(sub.msisdn) },
    recommendedId: options[0]?.id ?? null,
    options, excluded,
  };
}
