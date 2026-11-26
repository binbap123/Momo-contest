// Danh mục gói data 4G/5G và danh bạ thuê bao (toàn bộ hư cấu: tên nhà mạng, mã gói, số thuê bao đều tự đặt).
// Danh mục cố định để trong file, không lưu database (hướng dẫn Bước 2).
import type { VerifiedPayee } from "@/core/verify";

export type Network = "4g" | "5g";
export type Allocation = "daily" | "total";
export type SubscriberType = "prepaid" | "postpaid";

export type Carrier = { id: string; name: string; payeeId: string };

export type DataPackage = {
  id: string;              // mã gói
  carrierId: string;
  name: string;
  termsVersion: string;    // phiên bản điều khoản; đổi điều khoản = đổi phiên bản
  priceVnd: number;        // giá trọn gói
  days: number;            // thời hạn
  allocation: Allocation;  // "daily" = gb mỗi ngày, "total" = gb dùng chung cả kỳ
  gb: number;
  network: Network;        // gói 5G chỉ dùng được với thuê bao hỗ trợ 5G
  scope: string | null;    // null = mọi ứng dụng; "video" = chỉ một ứng dụng xem video
  autoRenew: boolean;      // tự gia hạn khi hết kỳ
  eligibleTypes: readonly SubscriberType[];
};

export type Subscriber = {
  id: string;
  contactId: string;
  carrierId: string;
  msisdn: string;          // số hư cấu, chỉ dùng trong bản thử nghiệm
  type: SubscriberType;
  supports5g: boolean;
};

export type Contact = { id: string; name: string; aliases: readonly string[] };

export const carriers: Carrier[] = [
  { id: "may", name: "Nhà mạng Mây (hư cấu)", payeeId: "payee_mobile_may" },
  { id: "song_bac", name: "Nhà mạng Sóng Bạc (hư cấu)", payeeId: "payee_mobile_song_bac" },
];

/** 8 gói của 2 nhà mạng. A / B / C là ba gói trong bảng mục 4.4 của đặc tả. */
export const packages: DataPackage[] = [
  // A: đề xuất cho lệnh mẫu
  { id: "MAY_7N2G", carrierId: "may", name: "Mây Tuần 2GB/ngày", termsVersion: "2026.11-a",
    priceVnd: 89_000, days: 7, allocation: "daily", gb: 2, network: "4g", scope: null, autoRenew: false,
    eligibleTypes: ["prepaid", "postpaid"] },
  // B: rẻ hơn nhưng chỉ 7 GB cho cả 7 ngày -> không đủ 2 GB/ngày
  { id: "MAY_7N7G", carrierId: "may", name: "Mây Tuần 7GB", termsVersion: "2026.11-a",
    priceVnd: 69_000, days: 7, allocation: "total", gb: 7, network: "4g", scope: null, autoRenew: false,
    eligibleTypes: ["prepaid", "postpaid"] },
  // C: cùng giá và quyền lợi với A nhưng tự gia hạn
  { id: "MAY_7N2G_GH", carrierId: "may", name: "Mây Tuần 2GB/ngày (tự gia hạn)", termsVersion: "2026.11-r",
    priceVnd: 89_000, days: 7, allocation: "daily", gb: 2, network: "4g", scope: null, autoRenew: true,
    eligibleTypes: ["prepaid", "postpaid"] },
  { id: "MAY_5G7N3G", carrierId: "may", name: "Mây 5G Tuần 3GB/ngày", termsVersion: "2026.11-a",
    priceVnd: 99_000, days: 7, allocation: "daily", gb: 3, network: "5g", scope: null, autoRenew: false,
    eligibleTypes: ["prepaid", "postpaid"] },
  { id: "MAY_30N30G", carrierId: "may", name: "Mây Tháng 30GB", termsVersion: "2026.11-a",
    priceVnd: 120_000, days: 30, allocation: "total", gb: 30, network: "4g", scope: null, autoRenew: false,
    eligibleTypes: ["prepaid", "postpaid"] },
  { id: "MAY_VIDEO1N", carrierId: "may", name: "Mây Xem phim 1 ngày 5GB", termsVersion: "2026.11-a",
    priceVnd: 10_000, days: 1, allocation: "total", gb: 5, network: "4g", scope: "video", autoRenew: false,
    eligibleTypes: ["prepaid"] },
  { id: "SB_7N3G", carrierId: "song_bac", name: "Sóng Bạc Tuần 3GB/ngày", termsVersion: "v7",
    priceVnd: 95_000, days: 7, allocation: "daily", gb: 3, network: "4g", scope: null, autoRenew: false,
    eligibleTypes: ["prepaid", "postpaid"] },
  { id: "SB_5G7N4G", carrierId: "song_bac", name: "Sóng Bạc 5G Tuần 4GB/ngày", termsVersion: "v7",
    priceVnd: 99_000, days: 7, allocation: "daily", gb: 4, network: "5g", scope: null, autoRenew: false,
    eligibleTypes: ["postpaid"] },
];

/** Danh bạ thuê bao của phiên thử nghiệm. "Mẹ" có hai số (ca DATA-05). Số hư cấu đầu 0990 000. */
export const contacts: Contact[] = [
  { id: "contact_me", name: "Mẹ", aliases: ["mẹ", "má", "mẹ tôi", "số của mẹ"] },
  { id: "contact_bo", name: "Bố", aliases: ["bố", "ba", "bố tôi"] },
  { id: "contact_toi", name: "Tôi", aliases: ["tôi", "mình", "số của tôi", "số tôi"] },
];

export const subscribers: Subscriber[] = [
  // Mẹ: số Mây chỉ 4G, số Sóng Bạc trả trước có 5G (nhưng gói 5G của Sóng Bạc chỉ cho trả sau)
  { id: "sub_me_may", contactId: "contact_me", carrierId: "may", msisdn: "0990000101", type: "prepaid", supports5g: false },
  { id: "sub_me_sb", contactId: "contact_me", carrierId: "song_bac", msisdn: "0990000102", type: "prepaid", supports5g: true },
  // Bố: cùng nhà mạng Mây với số của mẹ (ca DATA-03 đổi số nhận dù cùng nhà mạng)
  { id: "sub_bo_may", contactId: "contact_bo", carrierId: "may", msisdn: "0990000201", type: "postpaid", supports5g: true },
  { id: "sub_toi_sb", contactId: "contact_toi", carrierId: "song_bac", msisdn: "0990000301", type: "postpaid", supports5g: true },
];

export const findPackage = (id: string) => packages.find((p) => p.id === id);
export const findSubscriber = (id: string) => subscribers.find((s) => s.id === id);
export const findCarrier = (id: string) => carriers.find((c) => c.id === id);

/** 0990000101 -> "0990 *** 101" */
export function maskMsisdn(msisdn: string): string {
  return `${msisdn.slice(0, 4)} *** ${msisdn.slice(-3)}`;
}

/** Tra bí danh trong danh bạ phiên ("mẹ", "số của mẹ"...). Không để LLM tự suy ra số thuê bao. */
export function findContactByAlias(alias: string): Contact | undefined {
  const full = alias.normalize("NFC").toLowerCase().trim();
  const short = full.replace(/^(cho\s+)?(số\s+)?(của\s+)?/, "").trim();
  return contacts.find((c) => c.aliases.includes(full) || c.aliases.includes(short));
}

export const subscribersOf = (contactId: string) => subscribers.filter((s) => s.contactId === contactId);

/** Mô tả quyền lợi để hiển thị: "2 GB/ngày trong 7 ngày" / "Tổng 7 GB trong 7 ngày". */
export function describeQuota(p: Pick<DataPackage, "allocation" | "gb" | "days">): string {
  return p.allocation === "daily" ? `${p.gb} GB/ngày trong ${p.days} ngày` : `Tổng ${p.gb} GB trong ${p.days} ngày`;
}

/** Danh bạ người nhận đã xác minh: nhà mạng bán gói là bên nhận tiền. */
export const verifiedPayees: VerifiedPayee[] = carriers.map((c) => ({ id: c.payeeId, name: c.name, services: ["mobile_data"] }));

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];
