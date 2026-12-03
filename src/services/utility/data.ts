// Dữ liệu hư cấu cho tiền điện và tiền nước: danh bạ địa điểm, mã khách, đơn vị thu, công nợ mẫu.
// Tên đơn vị, địa chỉ, mã khách và mã hóa đơn đều tự đặt, không trùng dữ liệu thật.
import type { VerifiedPayee } from "@/core/verify";
import { activeOf, currentDataset, scopedList, type Dataset } from "@/core/dataset-context";

export type UtilityService = "electricity" | "water";

export type Provider = { id: string; service: UtilityService; name: string; payeeId: string };

export const providers: Provider[] = [
  { id: "dl_phuong_nam", service: "electricity", name: "Điện lực Phương Nam (mô phỏng)", payeeId: "payee_elec_phuong_nam" },
  { id: "cn_song_xanh", service: "water", name: "Cấp nước Sông Xanh (mô phỏng)", payeeId: "payee_water_song_xanh" },
  { id: "cn_suoi_mat", service: "water", name: "Cấp nước Suối Mát (mô phỏng)", payeeId: "payee_water_suoi_mat" },
];

export type Account = { providerId: string; customerCode: string };

export type Place = {
  id: string;
  name: string;              // tên hiển thị trên thẻ
  aliases: string[];         // bí danh người dùng có thể nói, viết thường
  address: string;           // địa chỉ hư cấu
  accounts: Record<UtilityService, Account>;
};

/** Danh bạ địa điểm mặc định. Mã khách chỉ lấy từ danh bạ, không để mô hình suy ra từ địa chỉ. */
export const DEFAULT_PLACES: Place[] = [
  {
    id: "place_nha_me", name: "Nhà mẹ", aliases: ["nhà mẹ", "nhà của mẹ", "nhà má", "mẹ", "má"],
    address: "12 đường Hoa Sứ, phường Bến Gỗ (hư cấu)",
    accounts: {
      electricity: { providerId: "dl_phuong_nam", customerCode: "PN01004417" },
      water: { providerId: "cn_song_xanh", customerCode: "SX2203561" },
    },
  },
  {
    id: "place_can_ho", name: "Căn hộ của tôi", aliases: ["căn hộ của tôi", "căn hộ", "chung cư", "nhà tôi", "nhà mình", "căn hộ tôi"],
    address: "Căn 1508, tòa Mây Trắng, phường Gò Xanh (hư cấu)",
    accounts: {
      electricity: { providerId: "dl_phuong_nam", customerCode: "PN01009832" },
      water: { providerId: "cn_suoi_mat", customerCode: "SM0581274" },
    },
  },
  {
    id: "place_nha_bo", name: "Nhà bố", aliases: ["nhà bố", "nhà của bố", "nhà ba", "nhà của ba"],
    address: "45 đường Cỏ May, phường Đồi Thông (hư cấu)",
    accounts: {
      electricity: { providerId: "dl_phuong_nam", customerCode: "PN01007760" },
      water: { providerId: "cn_suoi_mat", customerCode: "SM0599120" },
    },
  },
];

/** Danh bạ địa điểm của bộ dữ liệu hiện hành. */
export const places: Place[] = scopedList((d) => d.utility.places, DEFAULT_PLACES, "utility.places", (x) => x.id);

export type SeedBill = {
  providerId: string;
  customerCode: string;
  billCode: string;
  period: string; // kỳ ghi trên công nợ, "2026-10"; có thể khác tháng đến hạn
  amountVnd: number;
  status: "unpaid" | "paid";
};

/**
 * Công nợ nạp vào bảng bills khi tạo phiên. Đủ các ca của đặc tả mục 8:
 * - hai địa điểm có cả mã khách điện và nước, hai kỳ công nợ (09 và 10/2026);
 * - hai hóa đơn điện cùng 420.000đ ở hai địa điểm (DI-01, kịch bản video);
 * - một hóa đơn đã trả (điện nhà mẹ kỳ 09/2026);
 * - hai hóa đơn cùng kỳ của một mã khách (nước căn hộ kỳ 08/2026) để thử ca phải chọn hóa đơn cụ thể.
 */
export const DEFAULT_BILLS: SeedBill[] = [
    // Điện, nhà mẹ
    { providerId: "dl_phuong_nam", customerCode: "PN01004417", billCode: "HDD-2610-004417", period: "2026-10", amountVnd: 420_000, status: "unpaid" },
    { providerId: "dl_phuong_nam", customerCode: "PN01004417", billCode: "HDD-2609-004417", period: "2026-09", amountVnd: 385_000, status: "paid" },
    // Điện, căn hộ
    { providerId: "dl_phuong_nam", customerCode: "PN01009832", billCode: "HDD-2610-009832", period: "2026-10", amountVnd: 420_000, status: "unpaid" },
    { providerId: "dl_phuong_nam", customerCode: "PN01009832", billCode: "HDD-2609-009832", period: "2026-09", amountVnd: 398_000, status: "unpaid" },
    // Nước, nhà mẹ
    { providerId: "cn_song_xanh", customerCode: "SX2203561", billCode: "HDN-2610-203561", period: "2026-10", amountVnd: 156_000, status: "unpaid" },
    { providerId: "cn_song_xanh", customerCode: "SX2203561", billCode: "HDN-2609-203561", period: "2026-09", amountVnd: 149_000, status: "unpaid" },
    // Nước, căn hộ
    { providerId: "cn_suoi_mat", customerCode: "SM0581274", billCode: "HDN-2610-581274", period: "2026-10", amountVnd: 132_000, status: "unpaid" },
    { providerId: "cn_suoi_mat", customerCode: "SM0581274", billCode: "HDN-2609-581274", period: "2026-09", amountVnd: 118_000, status: "unpaid" },
    { providerId: "cn_suoi_mat", customerCode: "SM0581274", billCode: "HDN-2608-581274", period: "2026-08", amountVnd: 95_000, status: "unpaid" },
    { providerId: "cn_suoi_mat", customerCode: "SM0581274", billCode: "HDN-2608-581274-DC", period: "2026-08", amountVnd: 12_000, status: "unpaid" }, // hóa đơn điều chỉnh
    // Nhà bố: điện kỳ 10 cao hơn mốc 500k thường dùng, kỳ 09 đã trả; nước kỳ 10 chưa trả
    { providerId: "dl_phuong_nam", customerCode: "PN01007760", billCode: "HDD-2610-007760", period: "2026-10", amountVnd: 512_000, status: "unpaid" },
    { providerId: "dl_phuong_nam", customerCode: "PN01007760", billCode: "HDD-2609-007760", period: "2026-09", amountVnd: 468_000, status: "paid" },
    { providerId: "cn_suoi_mat", customerCode: "SM0599120", billCode: "HDN-2610-599120", period: "2026-10", amountVnd: 88_000, status: "unpaid" },
];

/** Công nợ nạp vào bảng bills khi tạo/đặt lại phiên: lấy từ bộ dữ liệu hiện hành (bản sao). */
export function initialBills(): SeedBill[] {
  return billsOf(currentDataset()).map((b) => ({ ...b }));
}

/** Hóa đơn mẫu của một bộ dữ liệu (bỏ hóa đơn ngừng dùng). Không truyền bộ dữ liệu = bộ mặc định. */
export function billsOf(d: Dataset | undefined): SeedBill[] {
  return d ? activeOf(d, d.utility.bills, "utility.bills", (b) => `${b.providerId}:${b.billCode}`) : DEFAULT_BILLS;
}

/** Danh bạ người nhận đã xác minh (hư cấu), suy ra từ danh sách đơn vị thu. */
export const verifiedPayees: VerifiedPayee[] = providers.map((p) => ({ id: p.payeeId, name: p.name, services: [p.service] }));

/** Phí được phép xuất hiện trên đơn. Bản thi trả toàn bộ một hóa đơn, không thu thêm phí (đặc tả 4.3). */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];

// ---------------------------------------------------------------- Tra cứu tĩnh

export const providerById = (id: string) => providers.find((p) => p.id === id);
export const placeById = (id: string) => places.find((p) => p.id === id);

/** Địa điểm nào sở hữu mã khách này (để báo rõ "mã khách của căn hộ khác" ở ca DI-01). */
export function placeOfAccount(service: UtilityService, providerId: string, customerCode: string): Place | undefined {
  return places.find((p) => p.accounts[service].providerId === providerId && p.accounts[service].customerCode === customerCode);
}

/** Che bớt mã khách: PN01004417 -> PN****4417 */
export function maskCode(code: string): string {
  if (code.length <= 6) return code;
  return `${code.slice(0, 2)}${"*".repeat(code.length - 6)}${code.slice(-4)}`;
}

/** "2026-10" -> "10/2026" */
export function formatPeriod(period: string): string {
  const [y, m] = period.split("-");
  return `${m}/${y}`;
}

/** Hạn thanh toán mô phỏng: ngày 5 của tháng thứ hai sau kỳ ghi công nợ. "2026-10" -> "2026-12-05" */
export function dueDateOf(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const idx = y * 12 + (m - 1) + 2;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}-05`;
}

export const SERVICE_LABEL: Record<UtilityService, string> = { electricity: "Tiền điện", water: "Tiền nước" };

const fold = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

export type PlaceMatch = { kind: "one"; place: Place } | { kind: "many"; places: Place[] } | { kind: "none" };

/**
 * Tra bí danh địa điểm trong danh bạ phiên. Khớp nguyên cụm trước, sau đó khớp bí danh nằm trong câu.
 * Bí danh dài nhất thắng ("căn hộ của tôi" thắng "căn hộ"); hai địa điểm cùng khớp thì phải hỏi lại.
 */
export function resolvePlace(alias: string | null | undefined): PlaceMatch {
  if (!alias) return { kind: "none" };
  const a = fold(alias);
  const exact = places.filter((p) => p.aliases.includes(a) || fold(p.name) === a);
  if (exact.length === 1) return { kind: "one", place: exact[0] };
  if (exact.length > 1) return { kind: "many", places: exact };
  const scored = places
    .map((p) => ({ p, len: Math.max(0, ...p.aliases.filter((x) => new RegExp(`(?<!\\p{L})${x}(?!\\p{L})`, "u").test(a)).map((x) => x.length)) }))
    .filter((x) => x.len > 0)
    .sort((x, y) => y.len - x.len);
  if (scored.length === 0) return { kind: "none" };
  const best = scored.filter((x) => x.len === scored[0].len);
  return best.length === 1 ? { kind: "one", place: best[0].p } : { kind: "many", places: best.map((x) => x.p) };
}

/** Kết quả tra mã khách đọc trong câu. other_service: mã có trong danh bạ nhưng là mã của dịch vụ kia (điện ↔ nước). */
export type CodeMatch =
  | { kind: "none" }
  | { kind: "one"; place: Place; code: string }
  | { kind: "other_service"; place: Place; code: string }
  | { kind: "unknown"; code: string };

/**
 * Mã khách hàng người dùng đọc thẳng trong câu ("mã PN01009832"). Chỉ khớp nguyên văn với mã đã lưu trong danh bạ của phiên;
 * không suy ra, không sửa chữ số (mã lệch một số thì báo không thấy, để người dùng chọn địa điểm).
 */
export function findPlaceByCode(text: string | null | undefined, service: UtilityService): CodeMatch {
  if (!text) return { kind: "none" };
  // Mã khách: chữ cái rồi ít nhất 5 chữ số (PN01009832, SM0581274). Không nhận số điện thoại (toàn số) hay kỳ "10/2026".
  const codes = [...text.matchAll(/(?<![\p{L}\d])([A-Za-z]{1,4}-?\d{5,})(?![\p{L}\d])/gu)].map((m) => m[1].toUpperCase());
  if (!codes.length) return { kind: "none" };
  const code = codes[0];
  const own = places.find((p) => p.accounts[service].customerCode.toUpperCase() === code);
  if (own) return { kind: "one", place: own, code };
  const other = places.find((p) => Object.values(p.accounts).some((a) => a.customerCode.toUpperCase() === code));
  return other ? { kind: "other_service", place: other, code } : { kind: "unknown", code };
}
