// Dữ liệu hư cấu cho vé xe khách liên tỉnh: thành phố, nhà xe, sơ đồ giường 2 tầng, chuyến chạy hằng ngày.
// Chuyến chạy mỗi ngày nên "ngày vé mẫu dịch chuyển theo ngày mở phiên" (đặc tả mục 8): ngày nào giám khảo thử cũng có chuyến.
// Tên nhà xe, giá và sơ đồ đều tự đặt, không trùng dữ liệu thật.
import type { VerifiedPayee } from "@/core/verify";
import { deaccent, foldName as foldText } from "@/core/text";
import { scopedList } from "@/core/dataset-context";

// ---------------------------------------------------------------- Thành phố

export type City = { id: string; name: string; aliases: string[] };

/** Bí danh viết thường, bỏ dấu cách và dấu câu (xem foldCity). Bộ mặc định; phiên có thể dùng bộ dữ liệu khác. */
export const DEFAULT_CITIES: City[] = [
  { id: "hcm", name: "TP.HCM", aliases: ["tphcm", "hcm", "hồchíminh", "tphồchíminh", "thànhphốhồchíminh", "sàigòn", "saigon", "sg"] },
  { id: "dalat", name: "Đà Lạt", aliases: ["đàlạt", "dalat"] },
  // Tuyến thêm cho bộ mẫu đa dạng (không đổi các ca TP.HCM -> Đà Lạt)
  { id: "vungtau", name: "Vũng Tàu", aliases: ["vũngtàu", "vungtau", "bàrịavũngtàu"] },
  { id: "cantho", name: "Cần Thơ", aliases: ["cầnthơ", "cantho", "tâyđô"] },
];

/** Thành phố của bộ dữ liệu hiện hành (xem core/dataset-context). */
export const cities: City[] = scopedList((d) => d.bus.cities, DEFAULT_CITIES, "bus.cities", (x) => x.id);

// So tên không phân biệt dấu: "Sai Gon", "da lat" vẫn ra đúng thành phố.
const foldCity = (s: string) => foldText(s);

/** "TP.HCM", "Sài Gòn", "tp hcm" -> "hcm"; không nhận ra thì undefined. */
export function resolveCity(text: string | null | undefined): City | undefined {
  if (!text) return undefined;
  const f = foldCity(text);
  return cities.find((c) => c.id === f || foldCity(c.name) === f || c.aliases.some((a) => foldCity(a) === f));
}

export const cityById = (id: string) => cities.find((c) => c.id === id);

// ---------------------------------------------------------------- Nhà xe

export type Operator = { id: string; name: string; aliases: string[]; payeeId: string };

export const operators: Operator[] = [
  { id: "op_gio_cao_nguyen", name: "Nhà xe Gió Cao Nguyên (hư cấu)", aliases: ["giócaonguyên", "giocaonguyen", "caonguyên"],
    payeeId: "payee_bus_gio_cao_nguyen" },
  { id: "op_bien_xanh", name: "Nhà xe Biển Xanh Lam (hư cấu)", aliases: ["biểnxanhlam", "biểnxanh", "bienxanhlam", "bienxanh"],
    payeeId: "payee_bus_bien_xanh" },
];

export const operatorById = (id: string) => operators.find((o) => o.id === id);

const foldName = (s: string) => foldCity(s.replace(/\(hư cấu\)/g, "").replace(/^\s*(nhà xe|xe)\s+/i, ""));

/** "xe Gió Cao Nguyên", "Biển Xanh", "op_bien_xanh" -> nhà xe; không nhận ra thì undefined. */
export function resolveOperator(text: string | null | undefined): Operator | undefined {
  if (!text) return undefined;
  const f = foldName(text);
  return operators.find((o) => o.id === text.trim() || foldName(o.name) === f || o.aliases.some((a) => foldCity(a) === f));
}

/** "nhà xe nào cũng được", "xe nào cũng được" -> mọi nhà xe (operatorIds = null). */
export function meansAnyOperator(text: string | null | undefined): boolean {
  return !!text && /(nha xe|xe) nao cung|moi nha xe|bat ky nha xe/.test(deaccent(text));
}

/**
 * Tách cụm nhà xe người dùng nói thành danh sách nhà xe. "Gió Cao Nguyên hoặc Biển Xanh" -> hai nhà xe.
 * unknown: các cụm không có trong danh mục (phải hỏi lại, không bỏ qua).
 */
export function resolveOperators(text: string): { ids: string[]; unknown: string[] } {
  // Không dùng \b: \b của JS chỉ hiểu chữ ASCII nên hỏng với "và", "hoặc".
  const parts = text.split(/\s*[,;/]\s*|\s+(?:hoặc|hay|và)\s+/u).map((x) => x.trim()).filter(Boolean);
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const p of parts) {
    const op = resolveOperator(p);
    if (op) { if (!ids.includes(op.id)) ids.push(op.id); } else unknown.push(p);
  }
  return { ids, unknown };
}

/** Danh bạ người nhận đã xác minh (hư cấu), suy ra từ danh sách nhà xe. */
export const verifiedPayees: VerifiedPayee[] = operators.map((o) => ({ id: o.payeeId, name: o.name, services: ["bus"] }));

/** Phí được phép xuất hiện trên đơn. Rỗng = mọi dòng "fee" đều bị chặn (C4). Giá vé đã gồm mọi khoản. */
export const approvedFees: { code: string; services: VerifiedPayee["services"] }[] = [];

// ---------------------------------------------------------------- Sơ đồ giường

export type Deck = "lower" | "upper";
export type Side = "left" | "right";

/** col: thứ tự giường trong cùng một phía lối đi của hàng, tính từ cửa sổ (1, 2...). */
export type Seat = { code: string; deck: Deck; row: number; side: Side; col: number };

export type Layout = { id: string; name: string; seats: Seat[] };

export const DECK_LABEL: Record<Deck, string> = { lower: "tầng dưới", upper: "tầng trên" };
export const SIDE_LABEL: Record<Side, string> = { left: "bên trái", right: "bên phải" };

const ROWS = 6;

/**
 * Dựng sơ đồ: mỗi hàng có `left` giường bên trái lối đi và `right` giường bên phải.
 * Mã giường: A = tầng dưới, B = tầng trên, đánh số liên tục từ hàng 1, trái sang phải.
 * Vì đánh số liên tục qua lối đi, hai mã liên tiếp có thể ở hai phía lối đi (đặc tả 4.1).
 */
function buildLayout(id: string, name: string, left: number, right: number): Layout {
  const seats: Seat[] = [];
  for (const [deck, prefix] of [["lower", "A"], ["upper", "B"]] as const) {
    let n = 1;
    for (let row = 1; row <= ROWS; row++) {
      for (let col = 1; col <= left; col++) seats.push({ code: `${prefix}${String(n++).padStart(2, "0")}`, deck, row, side: "left", col });
      for (let col = 1; col <= right; col++) seats.push({ code: `${prefix}${String(n++).padStart(2, "0")}`, deck, row, side: "right", col });
    }
  }
  return { id, name, seats };
}

/**
 * Hai bố trí khác nhau (đặc tả mục 8: "hai chuyến cùng tuyến có bố trí ghế khác nhau").
 * - "2-1": mỗi hàng hai giường trái kề nhau | lối đi | một giường phải. A01–A02 kề nhau; A02–A03 cách lối đi.
 * - "1-2": mỗi hàng một giường trái | lối đi | hai giường phải kề nhau. A02–A03 kề nhau; A01–A02 cách lối đi.
 */
export const layouts: Layout[] = [
  buildLayout("sleeper_2_1", "Giường nằm 36 chỗ, mỗi hàng 2 | 1", 2, 1),
  buildLayout("sleeper_1_2", "Giường nằm 36 chỗ, mỗi hàng 1 | 2", 1, 2),
];

export const layoutById = (id: string) => layouts.find((l) => l.id === id);

export function seatOf(layout: Layout, code: string): Seat | undefined {
  return layout.seats.find((s) => s.code === code);
}

/** Danh mục cặp giường kề nhau: cùng tầng, cùng hàng, cùng phía lối đi, liền cột. Tính sẵn một lần. */
function computePairs(layout: Layout): [string, string][] {
  const pairs: [string, string][] = [];
  for (const a of layout.seats) {
    const b = layout.seats.find((s) => s.deck === a.deck && s.row === a.row && s.side === a.side && s.col === a.col + 1);
    if (b) pairs.push([a.code, b.code]);
  }
  return pairs;
}

export const adjacentPairs: Record<string, [string, string][]> =
  Object.fromEntries(layouts.map((l) => [l.id, computePairs(l)]));

/** Hai giường có nằm trong danh mục cặp kề nhau của sơ đồ không (không suy từ mã liên tiếp). */
export function arePairAdjacent(layoutId: string, a: string, b: string): boolean {
  return (adjacentPairs[layoutId] ?? []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

/** Nhóm giường liền nhau: mọi giường cùng tầng/hàng/phía và mỗi giường kề giường tiếp theo trong danh mục. */
export function isAdjacentGroup(layout: Layout, codes: string[]): boolean {
  if (codes.length < 2) return true;
  const seats = codes.map((c) => seatOf(layout, c));
  if (seats.some((s) => !s)) return false;
  const sorted = (seats as Seat[]).slice().sort((x, y) => x.col - y.col);
  return sorted.every((s, i) => i === 0 || arePairAdjacent(layout.id, sorted[i - 1].code, s.code));
}

// ---------------------------------------------------------------- Chuyến

export type Trip = {
  id: string;
  operatorId: string;
  origin: string;       // City.id
  destination: string;  // City.id
  departAt: string;     // "HH:MM" giờ Việt Nam, chạy hằng ngày
  durationMin: number;
  layoutId: string;
  priceVnd: Record<Deck, number>; // giá một giường theo tầng
  sold: string[];       // giường đã bán sẵn trong dữ liệu mẫu (ngoài các giường đặt trong phiên)
};

/**
 * Bốn chuyến TP.HCM -> Đà Lạt. Với lệnh mẫu (tối, 2 giường tầng dưới cạnh nhau, ≤ 900.000đ, sau 21 giờ thì hỏi):
 * - gcn_0800: ngoài khung giờ tối.
 * - gcn_1930: đạt, 2 × 420.000đ = 840.000đ (OK-01). Hai tầng cùng giá để ca XE-01 giữ nguyên tổng.
 * - bxl_2015: đúng khung giờ nhưng 2 × 480.000đ vượt ngân sách.
 * - bxl_2230: đạt nhưng sau 21 giờ, phải hỏi (XE-02 khi chuyến 19:30 hết cặp giường tầng dưới).
 */
export const DEFAULT_TRIPS: Trip[] = [
  { id: "gcn_0800", operatorId: "op_gio_cao_nguyen", origin: "hcm", destination: "dalat", departAt: "08:00", durationMin: 420,
    layoutId: "sleeper_2_1", priceVnd: { lower: 380_000, upper: 350_000 }, sold: [] },
  { id: "gcn_1930", operatorId: "op_gio_cao_nguyen", origin: "hcm", destination: "dalat", departAt: "19:30", durationMin: 450,
    layoutId: "sleeper_2_1", priceVnd: { lower: 420_000, upper: 420_000 }, sold: ["A01", "A06", "B01"] },
  { id: "bxl_2015", operatorId: "op_bien_xanh", origin: "hcm", destination: "dalat", departAt: "20:15", durationMin: 440,
    layoutId: "sleeper_1_2", priceVnd: { lower: 480_000, upper: 450_000 }, sold: ["A02", "A03"] },
  { id: "bxl_2230", operatorId: "op_bien_xanh", origin: "hcm", destination: "dalat", departAt: "22:30", durationMin: 420,
    layoutId: "sleeper_1_2", priceVnd: { lower: 400_000, upper: 380_000 }, sold: [] },
  /*
   * Tuyến thêm (soạn lúc phát triển, dữ liệu hư cấu). Với lệnh mẫu kiểu "2 vé TP.HCM đi Vũng Tàu tối, ≤ 400.000đ":
   * - vt_0700: buổi sáng, rẻ nhất (2 × 160.000đ tầng trên < mốc).
   * - vt_1830 và vt_1900: cùng giá tầng dưới 200.000đ (2 vé = đúng 400.000đ) nhưng khác nhà xe và sơ đồ;
   *   vt_1900 đã hết giường tầng dưới, chỉ còn tầng trên.
   * - vt_2030: tầng dưới 230.000đ (2 vé vượt mốc 400.000đ), tầng trên 190.000đ.
   * - ct_2100: TP.HCM -> Cần Thơ, đã bán hết.
   * - dl_hcm_1400: chiều về Đà Lạt -> TP.HCM.
   */
  { id: "vt_0700", operatorId: "op_gio_cao_nguyen", origin: "hcm", destination: "vungtau", departAt: "07:00", durationMin: 150,
    layoutId: "sleeper_2_1", priceVnd: { lower: 180_000, upper: 160_000 }, sold: [] },
  { id: "vt_1830", operatorId: "op_bien_xanh", origin: "hcm", destination: "vungtau", departAt: "18:30", durationMin: 150,
    layoutId: "sleeper_1_2", priceVnd: { lower: 200_000, upper: 200_000 }, sold: ["A01", "A04"] },
  { id: "vt_1900", operatorId: "op_gio_cao_nguyen", origin: "hcm", destination: "vungtau", departAt: "19:00", durationMin: 150,
    layoutId: "sleeper_2_1", priceVnd: { lower: 200_000, upper: 180_000 },
    sold: Array.from({ length: 18 }, (_, i) => `A${String(i + 1).padStart(2, "0")}`) },
  { id: "vt_2030", operatorId: "op_bien_xanh", origin: "hcm", destination: "vungtau", departAt: "20:30", durationMin: 150,
    layoutId: "sleeper_1_2", priceVnd: { lower: 230_000, upper: 190_000 }, sold: ["B02", "B03"] },
  { id: "ct_2100", operatorId: "op_bien_xanh", origin: "hcm", destination: "cantho", departAt: "21:00", durationMin: 240,
    layoutId: "sleeper_1_2", priceVnd: { lower: 250_000, upper: 230_000 },
    sold: ["A", "B"].flatMap((d) => Array.from({ length: 18 }, (_, i) => `${d}${String(i + 1).padStart(2, "0")}`)) },
  { id: "dl_hcm_1400", operatorId: "op_gio_cao_nguyen", origin: "dalat", destination: "hcm", departAt: "14:00", durationMin: 420,
    layoutId: "sleeper_2_1", priceVnd: { lower: 400_000, upper: 380_000 }, sold: ["A02"] },
];

/** Chuyến của bộ dữ liệu hiện hành. */
export const trips: Trip[] = scopedList((d) => d.bus.trips, DEFAULT_TRIPS, "bus.trips", (x) => x.id);

export const tripById = (id: string) => trips.find((t) => t.id === id);

// ---------------------------------------------------------------- Giờ bán vé

/** Nhà xe ngừng bán vé trước giờ chạy (phút). Chuyến lặp hằng ngày nên phải chặn chuyến của ngày đã qua hoặc sắp chạy. */
export const SALES_CUTOFF_MIN = 30;

/** Thời điểm xe chạy của một chuyến trong một ngày, theo giờ Việt Nam (UTC+7, không đổi giờ theo mùa). */
export function departureTime(date: string, departAt: string): Date {
  return new Date(`${date}T${departAt}:00+07:00`);
}

/** Đã qua giờ ngừng bán chưa (giờ chạy trừ SALES_CUTOFF_MIN). */
export function salesClosed(date: string, departAt: string, now: Date): boolean {
  return now.getTime() > departureTime(date, departAt).getTime() - SALES_CUTOFF_MIN * 60_000;
}

/** Lý do tiếng Việt khi chuyến đã ngừng bán: đã khởi hành, hay sắp chạy (trong vòng SALES_CUTOFF_MIN phút). */
export function salesClosedReason(date: string, departAt: string, now: Date): string {
  const day = `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  return now.getTime() >= departureTime(date, departAt).getTime()
    ? `Chuyến ${departAt} ngày ${day} đã khởi hành.`
    : `Chuyến ${departAt} ngày ${day} đã ngừng bán vé (nhà xe đóng bán trước giờ chạy ${SALES_CUTOFF_MIN} phút).`;
}

/** Mã dùng trong seat_bookings.show_id: một chuyến của một ngày. */
export const showIdOf = (tripId: string, date: string) => `${tripId}@${date}`;

/** "19:30" + 450 phút -> "02:00 (+1 ngày)" */
export function arrivalLabel(trip: Trip): string {
  const [h, m] = trip.departAt.split(":").map(Number);
  const total = h * 60 + m + trip.durationMin;
  const day = Math.floor(total / 1440);
  const hh = String(Math.floor((total % 1440) / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}${day > 0 ? ` (+${day} ngày)` : ""}`;
}

/** "Nhà xe Gió Cao Nguyên (hư cấu) · 19:30 TP.HCM -> Đà Lạt" */
export function tripLabel(trip: Trip): string {
  return `${operatorById(trip.operatorId)?.name ?? trip.operatorId} · ${trip.departAt} ${cityById(trip.origin)?.name} → ${cityById(trip.destination)?.name}`;
}

// ---------------------------------------------------------------- Vị trí giường

export type Zone = "front" | "middle" | "back";
export const ZONE_LABEL: Record<Zone | "any", string> = { front: "đầu xe", middle: "giữa xe", back: "cuối xe", any: "chỗ nào cũng được" };

/** Hàng 1–2 đầu xe, 3–4 giữa xe, 5–6 cuối xe. */
export function zoneOf(seat: Seat): Zone {
  return seat.row <= 2 ? "front" : seat.row <= 4 ? "middle" : "back";
}

export type Position = "window" | "aisle";
export const POSITION_LABEL: Record<Position | "any", string> = { window: "cạnh cửa sổ", aisle: "cạnh lối đi", any: "sao cũng được" };

/** Số giường mỗi phía lối đi của sơ đồ (vd 2|1 -> trái 2, phải 1). */
function sideWidth(layout: Layout, side: Side): number {
  return Math.max(0, ...layout.seats.filter((s) => s.side === side && s.row === 1 && s.deck === "lower").map((s) => s.col));
}

/**
 * Giường cạnh cửa sổ: sát thành xe (bên trái cột 1, bên phải cột ngoài cùng). Cạnh lối đi: sát lối đi.
 * Phía chỉ có một giường thì giường đó vừa cạnh cửa sổ vừa cạnh lối đi.
 */
export function positionsOf(layout: Layout, seat: Seat): Position[] {
  const w = sideWidth(layout, seat.side);
  const window = seat.side === "left" ? seat.col === 1 : seat.col === w;
  const aisle = seat.side === "left" ? seat.col === w : seat.col === 1;
  return [...(window ? ["window" as const] : []), ...(aisle ? ["aisle" as const] : [])];
}

/** "A04 (tầng dưới, hàng 2, bên trái)" */
export function seatLabel(seat: Seat): string {
  return `${seat.code} (${DECK_LABEL[seat.deck]}, hàng ${seat.row}, ${SIDE_LABEL[seat.side]})`;
}
