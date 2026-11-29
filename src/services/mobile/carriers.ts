// Nhà mạng và đầu số. File thuần (không đụng database) để cả máy chủ lẫn giao diện cùng dùng một bảng nhận diện nhà mạng.
// Đầu số theo quy hoạch đầu số di động công khai; số thuê bao và bảng giá gói trong app là dữ liệu mô phỏng.

export type CarrierId = "viettel" | "mobifone" | "vinaphone" | "vietnamobile";

export type CarrierInfo = {
  id: CarrierId;
  name: string;          // tên hiển thị
  short: string;         // chữ trên ô logo
  color: string;         // màu chữ logo
  bg: string;            // màu nền ô logo
  prefixes: readonly string[]; // 3 số đầu của số 10 chữ số
};

export const CARRIERS: readonly CarrierInfo[] = [
  { id: "viettel", name: "Viettel", short: "viettel", color: "#ee0033", bg: "#fff1f3",
    prefixes: ["086", "096", "097", "098", "032", "033", "034", "035", "036", "037", "038", "039"] },
  { id: "mobifone", name: "MobiFone", short: "mobifone", color: "#0050a4", bg: "#eff6ff",
    prefixes: ["089", "090", "093", "070", "076", "077", "078", "079"] },
  { id: "vinaphone", name: "VinaPhone", short: "vinaphone", color: "#0072bc", bg: "#ecfeff",
    prefixes: ["088", "091", "094", "081", "082", "083", "084", "085"] },
  { id: "vietnamobile", name: "Vietnamobile", short: "vnmobile", color: "#f26f21", bg: "#fff7ed",
    prefixes: ["092", "052", "056", "058"] },
];

export const carrierInfo = (id: string) => CARRIERS.find((c) => c.id === id);

/** "+84 909 274 703", "84909274703", "0909.274.703" -> "0909274703". Không phải số di động 10 chữ số -> null. */
export function normalizeMsisdn(input: string): string | null {
  const digits = input.replace(/[\s.\-()]/g, "").replace(/^\+/, "");
  const local = digits.startsWith("84") && digits.length === 11 ? `0${digits.slice(2)}` : digits;
  return /^0\d{9}$/.test(local) ? local : null;
}

/** Nhận diện nhà mạng từ đầu số. Đầu số lạ -> undefined (không đoán). */
export function detectCarrier(input: string): CarrierInfo | undefined {
  const n = normalizeMsisdn(input);
  return n ? CARRIERS.find((c) => c.prefixes.includes(n.slice(0, 3))) : undefined;
}

/** Tìm số điện thoại trong một câu ("nạp cho số 0909 274 703"). */
export function findMsisdnIn(text: string): string | null {
  const m = text.match(/(\+?84|0)[\d\s.\-]{8,13}\d/);
  return m ? normalizeMsisdn(m[0]) : null;
}

/** "0909274703" -> "0909 274 703" */
export const formatMsisdn = (n: string) => `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`;
