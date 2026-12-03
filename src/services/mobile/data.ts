// Danh mục gói data 4G/5G theo nhà mạng và danh bạ thuê bao. Mã gói, giá và số thuê bao là dữ liệu mô phỏng.
// Danh mục cố định để trong file, không lưu database (hướng dẫn Bước 2).
import type { VerifiedPayee } from "@/core/verify";
import { CARRIERS, detectCarrier, findMsisdnIn, formatMsisdn, normalizeMsisdn } from "./carriers";
import { scopedList } from "@/core/dataset-context";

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
const mbf = (p: PkgInput) => pkg("MBF", "mobifone", "2026.11", p);
const vtl = (p: PkgInput) => pkg("VTL", "viettel", "2026.11", p);
const vnp = (p: PkgInput) => pkg("VNP", "vinaphone", "2026.11", p);
const TV = "Kèm gói xem truyền hình";
const SMS_RENEW = "Đăng ký qua tin nhắn: tự động gia hạn khi hết chu kỳ nếu tài khoản chính đủ tiền.";

/**
 * Danh mục gói data thật của từng nhà mạng (mã gói, dung lượng, thời hạn, giá), chép tay ngày 29/11/2026 từ:
 * - Ảnh chụp màn "Nạp data" của ví (MobiFone: 2H1, 1D7, 1D, MGPVMB1, MGPSMB1, 3D, MGPVMB3, MGPSMB3)
 * - Bảng gói data MobiFone của cổng nạp AppotaPay (docs.appotapay.com/en/mobile-topup/telcos/mobifoneData)
 * - Blog momo.vn về gói 4G MobiFone 1 ngày / tuần, Viettel 5K 1 ngày, VinaPhone 1 ngày / tuần / tổng hợp
 * - Sforum (cellphones.com.vn) gói Viettel 3 ngày
 * Không có API công khai để lấy gói trực tiếp, nên danh mục để tĩnh trong file; nhà mạng đổi giá thì sửa ở đây.
 * Gói mua qua ví không tự gia hạn; bản "đăng ký qua tin nhắn" của gói MFB30 tự gia hạn (dùng cho ca DATA-02).
 * Thuê bao, số điện thoại và việc kích hoạt gói vẫn là mô phỏng.
 */
export const DEFAULT_PACKAGES: DataPackage[] = [
  // ---- MobiFone
  mbf({ code: "2H1", name: "Gói 2 giờ 500MB", priceVnd: 2_500, days: 0, hours: 2, gb: 0.5, hot: true }),
  mbf({ code: "1D7", name: "Gói ngày 2GB", priceVnd: 8_800, days: 1, gb: 2 }),
  mbf({ code: "D10", name: "Gói ngày 8GB", priceVnd: 10_000, days: 1, gb: 8 }),
  mbf({ code: "1D", name: "Gói ngày 6GB", priceVnd: 12_500, days: 1, gb: 6 }),
  mbf({ code: "MGPVMB1", name: "Gói ngày 2GB kèm truyền hình", priceVnd: 13_800, days: 1, gb: 2, perk: TV }),
  mbf({ code: "MGPSMB1", name: "Gói ngày 2GB kèm truyền hình", priceVnd: 16_800, days: 1, gb: 2, perk: TV }),
  mbf({ code: "TIK", name: "TikTok không giới hạn 1 ngày", priceVnd: 10_000, days: 1, gb: 0, scope: "TikTok" }),
  mbf({ code: "YTB", name: "YouTube không giới hạn 1 ngày", priceVnd: 10_000, days: 1, gb: 0, scope: "YouTube" }),
  mbf({ code: "3D", name: "Gói 3 ngày 3GB", priceVnd: 19_000, days: 3, gb: 3 }),
  mbf({ code: "MGPVMB3", name: "Gói 3 ngày 3GB kèm truyền hình", priceVnd: 29_000, days: 3, gb: 3, perk: TV }),
  mbf({ code: "MGPSMB3", name: "Gói 3 ngày 3GB kèm truyền hình", priceVnd: 39_000, days: 3, gb: 3, perk: TV }),
  // B: cùng giá A nhưng chỉ 1 GB/ngày -> không đủ 2 GB/ngày (ca DATA-04)
  mbf({ code: "D30", name: "Gói tuần 1GB/ngày", priceVnd: 30_000, days: 7, allocation: "daily", gb: 1 }),
  // A: đề xuất cho lệnh mẫu (rẻ nhất đủ 2 GB/ngày trong 7 ngày)
  mbf({ code: "MFB30", name: "Gói tuần 30GB", priceVnd: 30_000, days: 7, gb: 30, hot: true }),
  // C: cùng gói và giá với A nhưng đăng ký qua tin nhắn nên tự gia hạn (ca DATA-02)
  { ...mbf({ code: "MFB30", name: "Gói tuần 30GB (đăng ký qua tin nhắn)", priceVnd: 30_000, days: 7, gb: 30,
    autoRenew: true, termsVersion: "2026.11-sms", note: SMS_RENEW }), id: "MBF_MFB30_GH" },
  mbf({ code: "7D", name: "Gói tuần 12GB", priceVnd: 37_500, days: 7, gb: 12 }),
  mbf({ code: "7CD", name: "Gói tuần 8GB/ngày kèm gọi", priceVnd: 70_000, days: 7, allocation: "daily", gb: 8,
    perk: "Gọi nội mạng 10 phút/cuộc, 5 phút ngoại mạng/ngày" }),
  mbf({ code: "MoMo4", name: "Gói tháng 1GB/ngày", priceVnd: 80_000, days: 30, allocation: "daily", gb: 1, perk: "Miễn phí data ứng dụng MoMo" }),
  mbf({ code: "MoMo5", name: "Gói tháng 1,5GB/ngày", priceVnd: 100_000, days: 30, allocation: "daily", gb: 1.5, perk: "Miễn phí data ứng dụng MoMo" }),
  mbf({ code: "AD4", name: "Gói tháng 8GB", priceVnd: 105_000, days: 30, gb: 8 }),
  mbf({ code: "AD5C", name: "Gói tháng 20GB", priceVnd: 150_000, days: 30, gb: 20 }),
  mbf({ code: "MBGK", name: "Hàn Quốc 10 ngày 20GB", priceVnd: 200_000, days: 10, gb: 20, region: "international",
    note: "Chuyển vùng tại Hàn Quốc; không dùng trong nước." }),
  mbf({ code: "MBRAS", name: "Đông Nam Á 15 ngày 5GB", priceVnd: 250_000, days: 15, gb: 5, region: "international",
    note: "Chuyển vùng các nước ASEAN; không dùng trong nước." }),
  mbf({ code: "MBGJ", name: "Nhật Bản 10 ngày 10GB", priceVnd: 500_000, days: 10, gb: 10, region: "international",
    note: "Chuyển vùng tại Nhật Bản; không dùng trong nước." }),

  // ---- Viettel
  vtl({ code: "ST5K", name: "Gói ngày 500MB", priceVnd: 5_000, days: 1, gb: 0.5, hot: true }),
  vtl({ code: "MI5D", name: "Gói ngày 500MB", priceVnd: 5_000, days: 1, gb: 0.5 }),
  vtl({ code: "MI5K", name: "Gói ngày 200MB", priceVnd: 5_000, days: 1, gb: 0.2, eligibleTypes: ["prepaid"],
    note: "Chỉ dành cho thuê bao trả trước." }),
  vtl({ code: "ST15K", name: "Gói 3 ngày 3GB", priceVnd: 15_000, days: 3, gb: 3, hot: true }),
  // Cùng gói và giá ST15K nhưng đăng ký qua tin nhắn nên tự gia hạn (lưu được; bị chặn khi người dùng không muốn tự gia hạn)
  { ...vtl({ code: "ST15K", name: "Gói 3 ngày 3GB (đăng ký qua tin nhắn)", priceVnd: 15_000, days: 3, gb: 3,
    autoRenew: true, termsVersion: "2026.11-sms", note: SMS_RENEW }), id: "VTL_ST15K_GH" },
  vtl({ code: "5G20", name: "Gói 5G 3 ngày 6GB", priceVnd: 20_000, days: 3, gb: 6, network: "5g",
    note: "Cần máy hỗ trợ 5G và vùng phủ sóng 5G." }),
  vtl({ code: "3N", name: "Gói 3 ngày 5GB/ngày kèm gọi", priceVnd: 30_000, days: 3, allocation: "daily", gb: 5,
    perk: "Xem TV360, gọi nội mạng 10 phút/cuộc" }),
  vtl({ code: "5G30", name: "Gói 5G 3 ngày 7GB/ngày", priceVnd: 30_000, days: 3, allocation: "daily", gb: 7, network: "5g",
    note: "Cần máy hỗ trợ 5G và vùng phủ sóng 5G." }),

  // ---- VinaPhone
  vnp({ code: "VD2", name: "Gói ngày 500MB kèm gọi", priceVnd: 2_000, days: 1, gb: 0.5, perk: "10 phút gọi nội mạng" }),
  vnp({ code: "TK1", name: "TikTok không giới hạn 1 ngày", priceVnd: 3_000, days: 1, gb: 0, scope: "TikTok" }),
  vnp({ code: "D5", name: "Gói ngày 1GB", priceVnd: 5_000, days: 1, gb: 1 }),
  vnp({ code: "D7", name: "Gói ngày 1,2GB", priceVnd: 7_000, days: 1, gb: 1.2 }),
  vnp({ code: "D2", name: "Gói ngày 2GB", priceVnd: 10_000, days: 1, gb: 2, hot: true }),
  vnp({ code: "VOCUC", name: "Gói ngày 5GB kèm gọi", priceVnd: 10_000, days: 1, gb: 5, perk: "Gọi nội mạng 20 phút/cuộc, tài khoản ON Plus" }),
  vnp({ code: "FIM10", name: "Gói ngày 1GB kèm Galaxy Play", priceVnd: 10_000, days: 1, gb: 1, perk: "Miễn phí data Galaxy Play" }),
  vnp({ code: "D15", name: "Gói ngày 5GB", priceVnd: 15_000, days: 1, gb: 5 }),
  vnp({ code: "D3", name: "Gói 3 ngày 3GB", priceVnd: 15_000, days: 3, gb: 3 }),
  vnp({ code: "DT20", name: "Gói tuần 1GB", priceVnd: 20_000, days: 7, gb: 1, eligibleTypes: ["prepaid"], note: "Chỉ dành cho thuê bao trả trước." }),
  vnp({ code: "DT30", name: "Gói tuần 1GB/ngày", priceVnd: 30_000, days: 7, allocation: "daily", gb: 1 }),
  vnp({ code: "VD100", name: "Gói tuần 3GB/ngày kèm gọi", priceVnd: 100_000, days: 7, allocation: "daily", gb: 3,
    eligibleTypes: ["prepaid"], perk: "20 phút gọi, 100 SMS nội mạng", note: "Chỉ dành cho thuê bao trả trước." }),
  vnp({ code: "DT70", name: "Gói tháng 10GB", priceVnd: 70_000, days: 30, gb: 10 }),
  vnp({ code: "DT90", name: "Gói tháng 15GB", priceVnd: 90_000, days: 30, gb: 15 }),
  vnp({ code: "VD90", name: "Gói tháng 1GB/ngày kèm gọi", priceVnd: 90_000, days: 30, allocation: "daily", gb: 1, perk: "Gọi nội mạng 10 phút/cuộc" }),
  vnp({ code: "BIG90", name: "Gói tháng 1GB/ngày kèm MyTV", priceVnd: 90_000, days: 30, allocation: "daily", gb: 1, perk: "Miễn phí data MyTV" }),
  vnp({ code: "DT120", name: "Gói tháng 20GB", priceVnd: 120_000, days: 30, gb: 20 }),
  vnp({ code: "VD150", name: "Gói tháng 2GB/ngày kèm gọi", priceVnd: 150_000, days: 30, allocation: "daily", gb: 2, perk: "Gọi nội mạng 10 phút/cuộc" }),
];

/** Gói data của bộ dữ liệu hiện hành. */
export const packages: DataPackage[] = scopedList((d) => d.mobile.packages, DEFAULT_PACKAGES, "mobile.packages", (x) => x.id);

/** Danh bạ thuê bao mặc định. "Mẹ" có hai số (ca DATA-05). Số mô phỏng, đuôi 000xxx. */
export const DEFAULT_CONTACTS: Contact[] = [
  { id: "contact_me", name: "Mẹ", aliases: ["mẹ", "má", "mẹ tôi", "số của mẹ"] },
  { id: "contact_bo", name: "Bố", aliases: ["bố", "ba", "bố tôi"] },
  { id: "contact_toi", name: "Tôi", aliases: ["tôi", "mình", "số của tôi", "số tôi"] },
  { id: "contact_em", name: "Em gái", aliases: ["em gái", "em", "số của em", "số em gái"] },
];

export const DEFAULT_SUBSCRIBERS: Subscriber[] = [
  // Mẹ: hai số đều chỉ 4G (ca DATA-06: gói 5G Viettel đưa vào đơn của số Viettel của mẹ)
  { id: "sub_me_mbf", contactId: "contact_me", carrierId: "mobifone", msisdn: "0900000101", type: "prepaid", supports5g: false },
  { id: "sub_me_vtl", contactId: "contact_me", carrierId: "viettel", msisdn: "0960000102", type: "prepaid", supports5g: false },
  // Bố: cùng nhà mạng MobiFone với số của mẹ (ca DATA-03 đổi số nhận dù cùng nhà mạng)
  { id: "sub_bo_mbf", contactId: "contact_bo", carrierId: "mobifone", msisdn: "0900000201", type: "postpaid", supports5g: true },
  { id: "sub_toi_vtl", contactId: "contact_toi", carrierId: "viettel", msisdn: "0970000301", type: "postpaid", supports5g: true },
  // Em gái: VinaPhone trả trước, hỗ trợ 5G (gói VinaPhone; gói chỉ cho trả trước)
  { id: "sub_em_vnp", contactId: "contact_em", carrierId: "vinaphone", msisdn: "0910000401", type: "prepaid", supports5g: true },
];

/** Danh bạ và thuê bao của bộ dữ liệu hiện hành. */
export const contacts: Contact[] = scopedList((d) => d.mobile.contacts, DEFAULT_CONTACTS, "mobile.contacts", (x) => x.id);
export const subscribers: Subscriber[] = scopedList((d) => d.mobile.subscribers, DEFAULT_SUBSCRIBERS, "mobile.subscribers", (x) => x.id);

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
  // Người dùng đọc thẳng số điện thoại: số có trong danh bạ thuê bao thì theo danh bạ (nhà mạng, loại thuê bao đã lưu).
  // Số ngoài danh bạ: nhà mạng chỉ đoán theo đầu số (có thể sai nếu chuyển mạng giữ số), thẻ ủy quyền tô vàng để kiểm tra.
  const msisdn = findMsisdnIn(alias);
  const listed = msisdn ? subscribers.find((s) => s.msisdn === msisdn) : undefined;
  if (listed) return contacts.find((c) => c.id === listed.contactId);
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
export function describeQuota(p: Pick<DataPackage, "allocation" | "gb" | "days"> & { hours?: number; scope?: string | null }): string {
  if (p.gb === 0 && p.scope) return `Không giới hạn ${p.scope} trong ${formatDuration(p)}`;
  return p.allocation === "daily" ? `${formatGb(p.gb)}/ngày trong ${formatDuration(p)}` : `Tổng ${formatGb(p.gb)} trong ${formatDuration(p)}`;
}

/** Nhóm hiển thị như màn nạp data: gói theo giờ, 1 ngày, 3 ngày, tuần, tháng. */
export type PackageGroup = "hour" | "day1" | "day3" | "week" | "long" | "month";
export const GROUP_LABEL: Record<PackageGroup, string> = {
  hour: "Gói theo giờ", day1: "Gói 1 ngày", day3: "Gói 3 ngày", week: "Gói 7 ngày", long: "Gói 10–15 ngày", month: "Gói 30 ngày",
};
export function groupOf(p: Pick<DataPackage, "days" | "hours">): PackageGroup {
  if (p.hours) return "hour";
  if (p.days <= 1) return "day1";
  if (p.days <= 3) return "day3";
  if (p.days <= 7) return "week";
  if (p.days < 30) return "long";
  return "month";
}

/** Danh bạ người nhận đã xác minh: nhà mạng bán gói là bên nhận tiền. */
export const verifiedPayees: VerifiedPayee[] = carriers.map((c) => ({ id: c.payeeId, name: c.name, services: ["mobile_data"] }));

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];
