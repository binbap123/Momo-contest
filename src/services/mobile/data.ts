// Danh mục gói data 4G/5G theo nhà mạng và danh bạ thuê bao. Mã gói, giá và số thuê bao là dữ liệu mô phỏng.
// Danh mục cố định để trong file, không lưu database (hướng dẫn Bước 2).
import type { VerifiedPayee } from "@/core/verify";
import { CARRIERS, detectCarrier, findMsisdnIn, formatMsisdn, normalizeMsisdn } from "./carriers";

export type Network = "4g" | "5g";
export type Allocation = "daily" | "total";
export type SubscriberType = "prepaid" | "postpaid";
export type Region = "domestic" | "international";

export type Carrier = { id: string; name: string; payeeId: string };

export type DataPackage = {
  id: string;              // mã gói duy nhất trong danh mục (nhà mạng + mã)
  code: string;            // mã gói hiện trên thẻ, kiểu nhà mạng đặt (2H1, 1D7, 3D...)
  carrierId: string;
  name: string;
  termsVersion: string;    // phiên bản điều khoản; đổi điều khoản = đổi phiên bản
  priceVnd: number;        // giá trọn gói
  days: number;            // thời hạn tính theo ngày (gói theo giờ = 0)
  hours?: number;          // gói theo giờ: thời hạn tính theo giờ
  allocation: Allocation;  // "daily" = gb mỗi ngày, "total" = gb dùng chung cả kỳ
  gb: number;              // 0.5 = 500 MB
  network: Network;        // gói 5G chỉ dùng được với thuê bao hỗ trợ 5G
  scope: string | null;    // null = mọi ứng dụng; "video" = chỉ một ứng dụng xem video
  region: Region;          // data trong nước hay data chuyển vùng quốc tế
  autoRenew: boolean;      // tự gia hạn khi hết kỳ
  eligibleTypes: readonly SubscriberType[];
  hot?: boolean;           // gói bán chạy (nhãn "Hot")
  perk?: string;           // quyền lợi kèm theo, vd gói truyền hình
  note?: string;           // dòng mô tả thêm
};

export type Subscriber = {
  id: string;
  contactId: string;
  carrierId: string;
  msisdn: string;          // số mô phỏng, chỉ dùng trong bản thử nghiệm
  type: SubscriberType;
  supports5g: boolean;
};

export type Contact = { id: string; name: string; aliases: readonly string[] };

/** Nhà mạng bán gói là bên nhận tiền. Tên lấy từ bảng nhà mạng dùng chung với giao diện. */
export const carriers: Carrier[] = CARRIERS.map((c) => ({ id: c.id, name: c.name, payeeId: `payee_mobile_${c.id}` }));

const BOTH: readonly SubscriberType[] = ["prepaid", "postpaid"];
const NO_RENEW = "Không tự động gia hạn qua tài khoản chính.";
type PkgInput = Omit<DataPackage, "id" | "carrierId" | "termsVersion" | "network" | "scope" | "region" | "autoRenew" | "eligibleTypes" | "allocation">
  & Partial<Pick<DataPackage, "network" | "scope" | "region" | "autoRenew" | "eligibleTypes" | "allocation" | "termsVersion">>;

/** Dựng một gói với giá trị mặc định: 4G, mọi ứng dụng, trong nước, mua một lần, mọi loại thuê bao, dung lượng cả kỳ. */
function pkg(prefix: string, carrierId: string, terms: string, p: PkgInput): DataPackage {
  return { network: "4g", scope: null, region: "domestic", autoRenew: false, eligibleTypes: BOTH, allocation: "total",
    termsVersion: terms, note: p.autoRenew ? undefined : NO_RENEW, ...p, carrierId, id: `${prefix}_${p.code}` };
}
const mbf = (p: PkgInput) => pkg("MBF", "mobifone", "2026.11-a", p);
const vtl = (p: PkgInput) => pkg("VTL", "viettel", "v7", p);
const vnp = (p: PkgInput) => pkg("VNP", "vinaphone", "2026.3", p);
const vnm = (p: PkgInput) => pkg("VNM", "vietnamobile", "2026.1", p);
const TV = "Kèm gói xem truyền hình";

/**
 * Danh mục gói theo nhà mạng, dựng theo kiểu màn "Nạp data" của ví: gói theo giờ, 1 ngày, 3 ngày, tuần, tháng, quốc tế.
 * Giá và mã gói là dữ liệu mô phỏng cho bản thi, không phải bảng giá thật của nhà mạng.
 * A / B / C là ba gói trong bảng mục 4.4 của đặc tả (MobiFone, số của mẹ).
 */
export const packages: DataPackage[] = [
  // ---- MobiFone
  mbf({ code: "2H1", name: "Gói 2 giờ 500MB", priceVnd: 2_500, days: 0, hours: 2, gb: 0.5, hot: true }),
  mbf({ code: "1D7", name: "Gói ngày 2GB", priceVnd: 8_800, days: 1, gb: 2 }),
  mbf({ code: "1D", name: "Gói ngày 6GB", priceVnd: 12_500, days: 1, gb: 6 }),
  mbf({ code: "MGPVMB1", name: "Gói ngày 2GB kèm truyền hình", priceVnd: 13_800, days: 1, gb: 2, perk: TV }),
  mbf({ code: "MGPSMB1", name: "Gói ngày 2GB kèm truyền hình (gói lớn)", priceVnd: 16_800, days: 1, gb: 2, perk: TV }),
  mbf({ code: "3D", name: "Gói 3 ngày 3GB", priceVnd: 19_000, days: 3, gb: 3 }),
  mbf({ code: "MGPVMB3", name: "Gói 3 ngày 3GB kèm truyền hình", priceVnd: 29_000, days: 3, gb: 3, perk: TV }),
  mbf({ code: "MGPSMB3", name: "Gói 3 ngày 3GB kèm truyền hình (gói lớn)", priceVnd: 39_000, days: 3, gb: 3, perk: TV }),
  mbf({ code: "VD1", name: "Gói xem phim 1 ngày 5GB", priceVnd: 10_000, days: 1, gb: 5, scope: "video", eligibleTypes: ["prepaid"],
    note: "Chỉ dùng cho một ứng dụng xem video." }),
  // B: rẻ hơn A nhưng chỉ 7 GB cho cả 7 ngày -> không đủ 2 GB/ngày
  mbf({ code: "7D7", name: "Gói tuần 7GB", priceVnd: 69_000, days: 7, gb: 7 }),
  // A: đề xuất cho lệnh mẫu
  mbf({ code: "7D14", name: "Gói tuần 2GB/ngày", priceVnd: 89_000, days: 7, allocation: "daily", gb: 2, hot: true }),
  // C: cùng giá và quyền lợi với A nhưng tự gia hạn
  mbf({ code: "7D14GH", name: "Gói tuần 2GB/ngày (tự gia hạn)", priceVnd: 89_000, days: 7, allocation: "daily", gb: 2,
    autoRenew: true, termsVersion: "2026.11-r", note: "Tự động gia hạn khi hết chu kỳ." }),
  mbf({ code: "5G7D", name: "Gói 5G tuần 3GB/ngày", priceVnd: 99_000, days: 7, allocation: "daily", gb: 3, network: "5g" }),
  mbf({ code: "30D30", name: "Gói tháng 30GB", priceVnd: 120_000, days: 30, gb: 30 }),
  mbf({ code: "RQ1", name: "Chuyển vùng quốc tế 1 ngày 1GB", priceVnd: 150_000, days: 1, gb: 1, region: "international",
    note: "Dùng ở 40 nước châu Á; không dùng trong nước." }),
  mbf({ code: "RQ7", name: "Chuyển vùng quốc tế 7 ngày 5GB", priceVnd: 450_000, days: 7, gb: 5, region: "international",
    note: "Dùng ở 40 nước châu Á; không dùng trong nước." }),

  // ---- Viettel
  vtl({ code: "H3", name: "Gói 3 giờ 1GB", priceVnd: 3_000, days: 0, hours: 3, gb: 1, hot: true }),
  vtl({ code: "ST5K", name: "Gói ngày 1GB", priceVnd: 5_000, days: 1, gb: 1 }),
  vtl({ code: "ST10K", name: "Gói ngày 3GB", priceVnd: 10_000, days: 1, gb: 3 }),
  vtl({ code: "3ST15", name: "Gói 3 ngày 3GB", priceVnd: 15_000, days: 3, gb: 3 }),
  vtl({ code: "3ST30", name: "Gói 3 ngày 2GB/ngày", priceVnd: 30_000, days: 3, allocation: "daily", gb: 2 }),
  vtl({ code: "7ST3", name: "Gói tuần 3GB/ngày", priceVnd: 95_000, days: 7, allocation: "daily", gb: 3, hot: true }),
  vtl({ code: "5G7ST", name: "Gói 5G tuần 4GB/ngày", priceVnd: 99_000, days: 7, allocation: "daily", gb: 4, network: "5g",
    eligibleTypes: ["postpaid"], note: "Chỉ dành cho thuê bao trả sau." }),
  vtl({ code: "V120", name: "Gói tháng 1GB/ngày", priceVnd: 120_000, days: 30, allocation: "daily", gb: 1 }),
  vtl({ code: "DR1", name: "Chuyển vùng quốc tế 1 ngày 1GB", priceVnd: 160_000, days: 1, gb: 1, region: "international",
    note: "Dùng ở 50 nước; không dùng trong nước." }),

  // ---- VinaPhone
  vnp({ code: "2H", name: "Gói 2 giờ 1GB", priceVnd: 3_000, days: 0, hours: 2, gb: 1, hot: true }),
  vnp({ code: "D1", name: "Gói ngày 2GB", priceVnd: 9_000, days: 1, gb: 2 }),
  vnp({ code: "D2G", name: "Gói ngày 4GB", priceVnd: 12_000, days: 1, gb: 4 }),
  vnp({ code: "3D6", name: "Gói 3 ngày 6GB", priceVnd: 25_000, days: 3, gb: 6 }),
  vnp({ code: "W2", name: "Gói tuần 2GB/ngày", priceVnd: 85_000, days: 7, allocation: "daily", gb: 2 }),
  vnp({ code: "M60", name: "Gói tháng 2GB/ngày", priceVnd: 150_000, days: 30, allocation: "daily", gb: 2 }),
  vnp({ code: "QT1", name: "Chuyển vùng quốc tế 1 ngày 1GB", priceVnd: 150_000, days: 1, gb: 1, region: "international",
    note: "Dùng ở 30 nước; không dùng trong nước." }),

  // ---- Vietnamobile
  vnm({ code: "N1", name: "Gói ngày 3GB", priceVnd: 7_000, days: 1, gb: 3, hot: true }),
  vnm({ code: "N3", name: "Gói 3 ngày 6GB", priceVnd: 18_000, days: 3, gb: 6 }),
  vnm({ code: "T7", name: "Gói tuần 2GB/ngày", priceVnd: 70_000, days: 7, allocation: "daily", gb: 2 }),
];

/** Danh bạ thuê bao của phiên thử nghiệm. "Mẹ" có hai số (ca DATA-05). Số mô phỏng, đuôi 000xxx. */
export const contacts: Contact[] = [
  { id: "contact_me", name: "Mẹ", aliases: ["mẹ", "má", "mẹ tôi", "số của mẹ"] },
  { id: "contact_bo", name: "Bố", aliases: ["bố", "ba", "bố tôi"] },
  { id: "contact_toi", name: "Tôi", aliases: ["tôi", "mình", "số của tôi", "số tôi"] },
];

export const subscribers: Subscriber[] = [
  // Mẹ: số MobiFone chỉ 4G, số Viettel trả trước có 5G (nhưng gói 5G của Viettel chỉ cho trả sau)
  { id: "sub_me_mbf", contactId: "contact_me", carrierId: "mobifone", msisdn: "0900000101", type: "prepaid", supports5g: false },
  { id: "sub_me_vtl", contactId: "contact_me", carrierId: "viettel", msisdn: "0960000102", type: "prepaid", supports5g: true },
  // Bố: cùng nhà mạng MobiFone với số của mẹ (ca DATA-03 đổi số nhận dù cùng nhà mạng)
  { id: "sub_bo_mbf", contactId: "contact_bo", carrierId: "mobifone", msisdn: "0900000201", type: "postpaid", supports5g: true },
  { id: "sub_toi_vtl", contactId: "contact_toi", carrierId: "viettel", msisdn: "0970000301", type: "postpaid", supports5g: true },
];

/**
 * Số nhập tay (không có trong danh bạ): mã "tel:<số>". Nhà mạng nhận diện từ đầu số; không biết loại thuê bao
 * nên coi là trả trước, chỉ 4G (an toàn: không đề xuất gói 5G hay gói chỉ cho trả sau).
 */
const TEL = "tel:";
function typedSubscriber(id: string): Subscriber | undefined {
  if (!id.startsWith(TEL)) return undefined;
  const msisdn = normalizeMsisdn(id.slice(TEL.length));
  const carrier = msisdn ? detectCarrier(msisdn) : undefined;
  if (!msisdn || !carrier) return undefined;
  return { id: `${TEL}${msisdn}`, contactId: `${TEL}${msisdn}`, carrierId: carrier.id, msisdn, type: "prepaid", supports5g: false };
}
export const telId = (msisdn: string) => `${TEL}${msisdn}`;

export const findPackage = (id: string) => packages.find((p) => p.id === id);
export const findSubscriber = (id: string) => subscribers.find((s) => s.id === id) ?? typedSubscriber(id);
export const findCarrier = (id: string) => carriers.find((c) => c.id === id);

/** 0900000101 -> "0900 *** 101" */
export function maskMsisdn(msisdn: string): string {
  return `${msisdn.slice(0, 4)} *** ${msisdn.slice(-3)}`;
}

/** Tra bí danh trong danh bạ phiên ("mẹ", "số của mẹ"...). Không để LLM tự suy ra số thuê bao. */
export function findContactByAlias(alias: string): Contact | undefined {
  const full = alias.normalize("NFC").toLowerCase().trim();
  const short = full.replace(/^(cho\s+)?(số\s+)?(của\s+)?/, "").trim();
  const known = contacts.find((c) => c.aliases.includes(full) || c.aliases.includes(short));
  if (known) return known;
  // Người dùng đọc thẳng số điện thoại: nhận diện nhà mạng từ đầu số; đầu số lạ thì không nhận.
  const msisdn = findMsisdnIn(alias);
  const sub = msisdn ? typedSubscriber(telId(msisdn)) : undefined;
  return sub && { id: sub.contactId, name: `Số ${formatMsisdn(sub.msisdn)}`, aliases: [] };
}

export function subscribersOf(contactId: string): Subscriber[] {
  const typed = typedSubscriber(contactId);
  return typed ? [typed] : subscribers.filter((s) => s.contactId === contactId);
}

/** 0.5 -> "500 MB", 2 -> "2 GB" */
export const formatGb = (gb: number) => (gb < 1 ? `${Math.round(gb * 1000)} MB` : `${gb} GB`);
/** Thời hạn: "2 giờ" / "7 ngày". */
export const formatDuration = (p: Pick<DataPackage, "days" | "hours">) => (p.hours ? `${p.hours} giờ` : `${p.days} ngày`);

/** Mô tả quyền lợi để hiển thị: "2 GB/ngày trong 7 ngày" / "Tổng 7 GB trong 7 ngày" / "Tổng 500 MB trong 2 giờ". */
export function describeQuota(p: Pick<DataPackage, "allocation" | "gb" | "days"> & { hours?: number }): string {
  return p.allocation === "daily" ? `${formatGb(p.gb)}/ngày trong ${formatDuration(p)}` : `Tổng ${formatGb(p.gb)} trong ${formatDuration(p)}`;
}

/** Nhóm hiển thị như màn nạp data: gói theo giờ, 1 ngày, 3 ngày, tuần, tháng. */
export type PackageGroup = "hour" | "day1" | "day3" | "week" | "month";
export const GROUP_LABEL: Record<PackageGroup, string> = {
  hour: "Gói theo giờ", day1: "Gói 1 ngày", day3: "Gói 3 ngày", week: "Gói 7 ngày", month: "Gói tháng",
};
export function groupOf(p: Pick<DataPackage, "days" | "hours">): PackageGroup {
  if (p.hours) return "hour";
  if (p.days <= 1) return "day1";
  if (p.days <= 3) return "day3";
  if (p.days <= 7) return "week";
  return "month";
}

/** Danh bạ người nhận đã xác minh: nhà mạng bán gói là bên nhận tiền. */
export const verifiedPayees: VerifiedPayee[] = carriers.map((c) => ({ id: c.payeeId, name: c.name, services: ["mobile_data"] }));

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];
