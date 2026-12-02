// Tìm gói data theo giấy ủy quyền đã xác nhận. Hàm so khớp gói dùng chung cho tìm gói và bộ kiểm tra (rules.ts),
// để "gói bị loại khi tìm" và "gói bị chặn ở đơn cuối" luôn cùng một lý do (ca DATA-04, DATA-06).
import type { z } from "zod";
import type { DataCond } from "@/core/mandate";
import { formatVnd } from "@/core/normalize";
import { budgetFit, type Fit } from "@/core/fits";
import {
  packages, findSubscriber, findCarrier, maskMsisdn, describeQuota, formatDuration, groupOf, GROUP_LABEL,
  type DataPackage, type Subscriber, type PackageGroup,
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
      reason: `Gói ${pkg.code} thuộc nhà mạng khác với thuê bao ${maskMsisdn(sub.msisdn)}.` });
  }
  if (pkg.network === "5g" && !sub.supports5g) {
    out.push({ rule: "D4", field: "package.network", expected: "thuê bao hỗ trợ 5G", actual: "thuê bao chỉ dùng 4G",
      reason: `Thuê bao ${maskMsisdn(sub.msisdn)} không đủ điều kiện dùng gói 5G ${pkg.id}.` });
  }
  if (!pkg.eligibleTypes.includes(sub.type)) {
    const t = (x: string) => (x === "prepaid" ? "trả trước" : "trả sau");
    out.push({ rule: "D4", field: "package.eligibleTypes", expected: pkg.eligibleTypes.map(t).join(", "), actual: t(sub.type),
      reason: `Gói ${pkg.code} chỉ dành cho thuê bao ${pkg.eligibleTypes.map(t).join(", ")}.` });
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
      reason: `Gói ${pkg.code} chỉ có ${lowerFirst(describeQuota(pkg))}, không đủ ${lowerFirst(need)}.` });
  }
  if (pkg.days < cond.days) {
    out.push({ rule: "D6", field: "package.days", expected: `≥ ${cond.days} ngày`, actual: formatDuration(pkg),
      reason: `Gói ${pkg.code} chỉ dùng được ${formatDuration(pkg)}, cần ${cond.days} ngày.` });
  }
  if (cond.network !== "any" && pkg.network !== cond.network) {
    out.push({ rule: "D7", field: "package.network", expected: NET[cond.network], actual: NET[pkg.network],
      reason: `Bạn yêu cầu gói ${NET[cond.network]}, gói ${pkg.id} là gói ${NET[pkg.network]}.` });
  }
  if (pkg.scope !== null && pkg.scope !== cond.scope) {
    out.push({ rule: "D8", field: "package.scope", expected: cond.scope ?? "mọi ứng dụng", actual: `chỉ ${pkg.scope}`,
      reason: `Gói ${pkg.code} chỉ dùng cho ${pkg.scope}, không khớp mục đích đã xác nhận.` });
  }
  // Lời dặn không nói đi nước ngoài: gói chuyển vùng quốc tế không dùng được trong nước.
  if (pkg.region === "international") {
    out.push({ rule: "D8", field: "package.region", expected: "data trong nước", actual: "chuyển vùng quốc tế",
      reason: `Gói ${pkg.code} là data chuyển vùng quốc tế, không dùng được trong nước.` });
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
  id: string; code: string; name: string; carrierId: string; carrierName: string; termsVersion: string;
  priceVnd: number; quota: string; days: number; hours: number | null; duration: string; allocation: DataPackage["allocation"]; gb: number;
  network: DataPackage["network"]; scope: string | null; region: DataPackage["region"]; autoRenew: boolean;
  group: PackageGroup; groupLabel: string; hot: boolean; perk: string | null; note: string | null;
  /** Vì sao phù hợp (chỉ gói đạt đủ điều kiện): từng điều kiện đã dặn mà gói đạt (đặc tả 7.3). */
  fits?: Fit[];
};

/** Các điều kiện đã dặn mà gói đạt, ghi giá trị thực tế. */
function dataFits(p: DataPackage, cond: DataConditions, sub: Subscriber): Fit[] {
  const need = cond.allocation === "daily" ? `${cond.gb} GB/ngày` : `tổng ${cond.gb} GB`;
  return [
    { key: "carrier", label: "Nhà mạng", detail: `${findCarrier(p.carrierId)?.name ?? p.carrierId}, nhận diện từ đầu số ${maskMsisdn(sub.msisdn)}` },
    { key: "eligible", label: "Thuê bao", detail: `${sub.type === "postpaid" ? "Trả sau" : "Trả trước"}${p.network === "5g" ? ", hỗ trợ 5G" : ""}, đăng ký được gói này` },
    { key: "quota", label: "Dung lượng", detail: `${describeQuota(p)}, đủ ${need}` },
    { key: "days", label: "Thời hạn", detail: `${formatDuration(p)} ≥ ${cond.days} ngày cần dùng` },
    ...(cond.network !== "any" ? [{ key: "network", label: "Mạng", detail: `${NET[p.network]}, đúng yêu cầu` }] : []),
    { key: "renew", label: "Gia hạn", detail: "Mua một lần, hết gói thì dừng" },
    budgetFit(p.priceVnd, cond.budget),
  ];
}

export type DataSearchResult =
  | { status: "OK"; subscriber: { id: string; carrierId: string; carrierName: string; msisdnMasked: string };
      recommendedId: string | null; options: PackageOption[]; excluded: { option: PackageOption; reasons: Mismatch[] }[] }
  | { status: "SUBSCRIBER_NOT_FOUND"; subscriberId: string };

export function toOption(p: DataPackage): PackageOption {
  const group = groupOf(p);
  return { id: p.id, code: p.code, name: p.name, carrierId: p.carrierId, carrierName: findCarrier(p.carrierId)?.name ?? p.carrierId,
    termsVersion: p.termsVersion, priceVnd: p.priceVnd, quota: describeQuota(p), days: p.days, hours: p.hours ?? null,
    duration: formatDuration(p), allocation: p.allocation, gb: p.gb, network: p.network, scope: p.scope, region: p.region,
    autoRenew: p.autoRenew, group, groupLabel: GROUP_LABEL[group], hot: p.hot ?? false, perk: p.perk ?? null, note: p.note ?? null };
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
    else options.push({ ...toOption(p), fits: dataFits(p, cond, sub) });
  }
  options.sort((a, b) => a.priceVnd - b.priceVnd || a.id.localeCompare(b.id));
  return {
    status: "OK",
    subscriber: { id: sub.id, carrierId: sub.carrierId, carrierName: findCarrier(sub.carrierId)?.name ?? sub.carrierId,
      msisdnMasked: maskMsisdn(sub.msisdn) },
    recommendedId: options[0]?.id ?? null,
    options, excluded,
  };
}
