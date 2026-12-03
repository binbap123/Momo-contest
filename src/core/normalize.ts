// Chuẩn hoá: LLM chỉ trả văn bản thô, code đổi ra giá trị (ngày theo giờ Việt Nam, tiền VND nguyên, khung giờ...).
import type { Service } from "./mandate";
import { contacts, findContactByAlias, subscribersOf, findCarrier, maskMsisdn } from "@/services/mobile/data";
import { findMsisdnIn } from "@/services/mobile/carriers";
import { places, resolvePlace, type Place } from "@/services/utility/data";
import { accentDateWords, deaccent } from "./text";
import { cities, meansAnyOperator, operators, resolveCity, resolveOperators } from "@/services/bus/data";
import { cinemas, findCinemaInText, findMovieInText, meansAnyCinema, movies, resolveCinema, resolveMovie } from "@/services/movie/data";
import { applyIntent, readPrices, type IntentReport, type IntentCheck } from "./intent";
import { PRICE_OPS, type PriceOp } from "./price";
import { AUTO_FIELDS, findArrivePhrase, readAutoPick } from "./autopick";
import type { AutoPick, AutoTarget } from "./mandate";
import { findPlaceByCode } from "@/services/utility/data";

export const VN_TZ = "Asia/Ho_Chi_Minh";

// ---------------------------------------------------------------- Tiền

// Sửa so với code mẫu: đặt "triệu" trước "tr" trong regex, nếu không "tr" khớp trước và "1 triệu rưỡi" mất phần "rưỡi".
// Thêm dạng gõ không dấu ("600 nghin", "1 trieu") vì người dùng hay gõ không dấu.
const UNIT: Record<string, number> = { k: 1e3, "nghìn": 1e3, "ngàn": 1e3, nghin: 1e3, ngan: 1e3, tr: 1e6, "triệu": 1e6, trieu: 1e6, "củ": 1e6 };

export function parseVnd(text: string): number | null {
  const s = text.normalize("NFC").toLowerCase().replace(/đồng|vnđ|vnd|đ/g, " ").trim();
  const m = s.match(/(\d+(?:[.,]\d+)*)\s*(triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k|củ)?\s?(\d{1,3}(?![\d.,]))?\s*(rưỡi|ruoi)?/);
  if (!m) return null;
  const digits = m[1].replace(/[.,](?=\d{3}(\D|$))/g, "").replace(",", "."); // 900.000 -> 900000; 1,5 -> 1.5
  const unit = m[2] ? UNIT[m[2]] : 1;
  let n = parseFloat(digits) * unit;
  if (m[2] && m[3]) n += (Number(m[3]) / 10 ** m[3].length) * unit;           // "1tr5", "1 triệu 2" = 1.200.000, "1 triệu 25" = 1.250.000
  if (m[4]) n += 0.5 * unit;                                                    // "1 triệu rưỡi"
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** Cách so của một cụm giá ("dưới 500k" -> lt, "đúng 500k" -> eq, "không dưới 500k" -> gte), đọc bằng cùng bộ đọc với câu gốc
 * (core/intent.ts). Cụm không có từ so sánh hoặc chỉ "tầm/khoảng" trả "lte" kèm stated = false để nơi gọi tô vàng / hỏi lại. */
export function readPriceOp(text: string): { op: PriceOp; stated: boolean } {
  const r = readPrices(text);
  const it = r.kind === "read" && r.items.length === 1 ? r.items[0] : undefined;
  const op = it && "op" in it.cond && it.cond.op !== "range" ? it.cond.op : undefined;
  return op && it?.stated ? { op, stated: true } : { op: "lte", stated: false };
}

export function parseBudgetOp(text: string): PriceOp {
  return readPriceOp(text).op;
}

/**
 * Phép so sánh ngân sách. Đọc từ budget_text; nếu LLM bỏ mất từ so sánh ("300 nghìn" thay vì "dưới 300 nghìn")
 * thì tìm trong câu gốc từ so sánh đứng ngay trước đúng số tiền đó. Không xét "dưới" lẻ ("tầng dưới") để tránh nhầm.
 */
export function budgetOp(budgetText: string | null | undefined, userText?: string): PriceOp {
  const own = readPriceOp(budgetText ?? "");
  if (own.stated || !userText) return own.op;
  const amount = budgetText ? parseVnd(budgetText) : null;
  const r = readPrices(userText);
  const it = r.kind === "read" ? r.items.find((x) => x.stated && "op" in x.cond && x.cond.op !== "range"
    && (amount === null || (x.cond as { amountVnd: number }).amountVnd === amount)) : undefined;
  return it && "op" in it.cond && it.cond.op !== "range" ? it.cond.op : "lte";
}

/** Điều kiện giá có cấu trúc của AI -> trường trên giấy ủy quyền (budget / unitPrice / pendingPrice). Phần tử hỏng thì bỏ;
 * core/intent.ts đối chiếu lại với câu gốc nên AI đọc sai cũng không thành điều kiện. */
export function aiPrices(list: AiPrice[] | null | undefined, service: Service, quantity: number | null | undefined) {
  const out: { budget?: unknown; unitPrice?: unknown; pendingPrice?: unknown } = {};
  const ticket = service === "bus" || service === "movie";
  const int = (n: number | null | undefined) => typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
  for (const p of list ?? []) {
    let cond: Record<string, unknown> | null = null;
    if (p.op === "range") {
      const lo = int(p.min_vnd), hi = int(p.max_vnd);
      if (lo && hi) cond = { op: "range", min: { amountVnd: lo, inclusive: p.min_inclusive ?? true }, max: { amountVnd: hi, inclusive: p.max_inclusive ?? true } };
    } else if (int(p.amount_vnd)) {
      cond = p.op === "approx" ? { amountVnd: int(p.amount_vnd) } : (PRICE_OPS as readonly string[]).includes(p.op) ? { op: p.op, amountVnd: int(p.amount_vnd) } : null;
    }
    if (!cond) continue;
    const capOnly = cond.op === "lt" || cond.op === "lte" || cond.op === undefined;
    const field = !ticket ? (p.scope === "unit" ? null : "budget")
      : quantity === 1 || p.scope === "total" ? "budget" : p.scope === "unit" ? "unitPrice" : capOnly ? "budget" : "pendingPrice";
    if (field && out[field] === undefined) out[field] = cond;
  }
  return Object.keys(out).length ? out : null;
}

/** 900000 -> "900.000đ" */
export function formatVnd(n: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(n)}đ`;
}

// ---------------------------------------------------------------- Ngày

/** Ngày hiện tại theo giờ Việt Nam, dạng YYYY-MM-DD. */
export function todayVN(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: VN_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Chủ nhật ... 6 = thứ Bảy */
function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

// Không dùng \b: \b của JS chỉ hiểu chữ ASCII nên hỏng với "thứ tư".
const END = "(?![\\p{L}\\p{N}])";
const WEEKDAYS: [RegExp, number][] = ([
  ["chủ nhật|(?<![\\p{L}])cn", 0],
  ["thứ (hai|2)", 1],
  ["thứ (ba|3)", 2],
  ["thứ (tư|4)", 3],
  ["thứ (năm|5)", 4],
  ["thứ (sáu|6)", 5],
  ["thứ (bảy|7)", 6],
] as const).map(([src, d]) => [new RegExp(`(?:${src})${END}`, "u"), d]);

export type DateResult = { date: string | null; ambiguous: boolean };

/** Đổi cụm ngày tiếng Việt ra YYYY-MM-DD, tính từ thời điểm gửi lệnh theo giờ Việt Nam. */
export function resolveDate(text: string | null | undefined, now: Date): DateResult {
  if (!text) return { date: null, ambiguous: false };
  const s = text.normalize("NFC").toLowerCase();
  const today = todayVN(now);

  if (/cuối tuần|tuần này|dịp|hôm nào/.test(s) && !WEEKDAYS.some(([re]) => re.test(s))) {
    return { date: null, ambiguous: true };
  }

  const dm = s.match(/(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*(\d{4}))?/) ??
    s.match(/ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s+năm\s+(\d{4}))?/);
  if (dm) {
    const [d, mo] = [Number(dm[1]), Number(dm[2])];
    let y = dm[3] ? Number(dm[3]) : Number(today.slice(0, 4));
    let candidate = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (!dm[3] && candidate < today) { y += 1; candidate = `${y}-${candidate.slice(5)}`; }
    const check = new Date(`${candidate}T00:00:00Z`);
    if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== candidate) return { date: null, ambiguous: true };
    return { date: candidate, ambiguous: false };
  }

  if (/hôm nay|(?<!\p{L})nay(?!\p{L})/u.test(s)) return { date: today, ambiguous: false };
  if (/ngày kia|(?<!\p{L})mốt(?!\p{L})/u.test(s)) return { date: addDays(today, 2), ambiguous: false };
  if (/ngày mai|(?<!\p{L})mai(?!\p{L})/u.test(s)) return { date: addDays(today, 1), ambiguous: false };

  const wd = WEEKDAYS.find(([re]) => re.test(s));
  if (wd) {
    const target = wd[1];
    const nextWeek = /tuần sau|tuần tới/.test(s);
    if (nextWeek) {
      // tuần bắt đầu từ thứ Hai
      const sinceMonday = (weekday(today) + 6) % 7;
      const nextMonday = addDays(today, 7 - sinceMonday);
      return { date: addDays(nextMonday, (target + 6) % 7), ambiguous: false };
    }
    return { date: addDays(today, (target - weekday(today) + 7) % 7), ambiguous: false };
  }

  return { date: null, ambiguous: true };
}

// ---------------------------------------------------------------- Giờ

export type TimeRange = { from: string; to: string; assumed: boolean };

const PARTS_OF_DAY: [RegExp, string, string, boolean][] = [
  // [mẫu, từ, đến, giờ < 12 cần cộng 12]
  [/sáng/, "05:00", "10:59", false],
  [/trưa/, "11:00", "12:59", false],
  [/chiều/, "13:00", "17:59", true],
  [/tối|đêm/, "18:00", "23:59", true],
];

function hhmm(h: number, m: number): string | null {
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const TIME_TOKEN = /(\d{1,2})\s*(?:h|giờ|:)\s*(\d{2})?/g;

/** Đổi cụm giờ ("tối", "sau 19h", "từ 18h đến 21h30", "19:30") ra khung giờ HH:MM. */
export function parseTimeRange(text: string | null | undefined): TimeRange | null {
  if (!text) return null;
  const s = text.normalize("NFC").toLowerCase();
  const part = PARTS_OF_DAY.find(([re]) => re.test(s));
  const times = [...s.matchAll(TIME_TOKEN)].map((m) => {
    let h = Number(m[1]);
    if (part?.[3] && h < 12) h += 12; // "9 giờ tối" = 21:00
    return hhmm(h, Number(m[2] ?? 0));
  }).filter((t): t is string => t !== null);

  if (times.length >= 2) return { from: times[0], to: times[1], assumed: false };
  if (times.length === 1) {
    if (/sau|từ|muộn hơn/.test(s)) return { from: times[0], to: "23:59", assumed: false };
    if (/trước|không quá|muộn nhất/.test(s)) return { from: part ? part[1] : "00:00", to: times[0], assumed: false };
    return { from: times[0], to: times[0], assumed: false };
  }
  if (part) return { from: part[1], to: part[2], assumed: true }; // hiển thị khoảng đã hiểu để người dùng kiểm tra
  return null;
}

/**
 * Lời dặn "phải hỏi" trong câu gốc, dùng khi LLM bỏ sót escalate_text: "Sau 21 giờ thì hỏi tôi", "quá 21h thì hỏi lại mình".
 * Phải có giờ và chữ "hỏi"/"báo" trong cùng một vế (không qua dấu phẩy), để "sau 20h, tối đa 500k" không bị hiểu nhầm.
 */
export function findEscalate(text: string | null | undefined): string | null {
  if (!text) return null;
  // Bắt buộc có đơn vị giờ (h / giờ / :) ngay sau số, để "thứ Sáu 27/11" (bỏ dấu là "sau 27") không bị hiểu nhầm.
  const re = /(sau|muon hon|tre hon|qua)\s*\d{1,2}\s*(?:h|gio|:)\s*\d{0,2}[^,.;!?]*?(?:hoi|bao)\b/;
  const m = deaccent(text).match(re);
  if (!m) return null;
  return accentDateWords(m[0]); // "sau 21 gio thi hoi" -> "sau 21 giờ thi hoi" để đọc được giờ
}

/** "Sau 21 giờ thì hỏi tôi" -> ["after:21:00"]; cụm khác giữ nguyên để hiển thị và hỏi lại. */
export function parseEscalate(text: string | null | undefined): string[] {
  if (!text) return [];
  const r = parseTimeRange(text);
  if (r && /(^|\s)(sau|muon hon|tre hon|qua)\s/.test(` ${deaccent(text)} `)) return [`after:${r.from}`];
  return [text.trim()];
}

// ---------------------------------------------------------------- Vị trí ghế / giường

const ZONE_WORDS: { zone: "front" | "middle" | "back"; bus: RegExp; movie: RegExp; busAscii: RegExp; movieAscii: RegExp }[] = [
  { zone: "front", bus: /đầu xe|phía trước|hàng đầu|gần tài xế|gần cửa lên/, movie: /hàng đầu|hàng trước|phía trước|gần màn hình/,
    busAscii: /dau xe|hang dau|gan tai xe/, movieAscii: /hang dau|hang truoc|gan man hinh/ },
  { zone: "middle", bus: /giữa xe|khoảng giữa/, movie: /hàng giữa|giữa rạp|giữa phòng|chính giữa|trung tâm/,
    busAscii: /giua xe/, movieAscii: /hang giua|giua rap|giua phong|chinh giua/ },
  { zone: "back", bus: /cuối xe|phía sau|hàng cuối|đuôi xe/, movie: /hàng cuối|hàng sau|phía sau|cuối rạp|cuối phòng/,
    busAscii: /cuoi xe|hang cuoi|duoi xe/, movieAscii: /hang cuoi|hang sau|cuoi rap|cuoi phong/ },
];

/** Lời dặn vị trí máy chưa kiểm được: giữ nguyên để giấy ủy quyền hỏi lại thay vì bỏ qua. */
const UNSUPPORTED_SEAT = /(gần|xa|cạnh|tránh)\s+(nhà vệ sinh|wc|toilet|cửa thoát hiểm|lối thoát|loa|máy lạnh|điều hòa|cầu thang|ổ cắm)|ghế đôi|sweetbox|vip|góc|cửa thoát|ổ cắm|sạc/;

/**
 * Đọc lời dặn vị trí trong seat_text: khu vực (đầu / giữa / cuối), với xe thêm cạnh cửa sổ / cạnh lối đi.
 * Cụm vị trí máy không kiểm được thì đưa vào seatNote (thẻ ủy quyền và bộ kiểm tra sẽ hỏi lại).
 */
export function parseSeatPrefs(text: string | null | undefined, service: "bus" | "movie"): {
  zone?: "front" | "middle" | "back"; position?: "window" | "aisle"; seatNote?: string;
} {
  const s = (text ?? "").normalize("NFC").toLowerCase();
  if (!s) return {};
  const out: ReturnType<typeof parseSeatPrefs> = {};
  const a = deaccent(s); // câu gõ không dấu
  const zone = ZONE_WORDS.find((z) => (service === "bus" ? z.bus : z.movie).test(s) || (service === "bus" ? z.busAscii : z.movieAscii).test(a));
  if (zone) out.zone = zone.zone;
  if (service === "bus") {
    if (/cua so/.test(a)) out.position = "window";
    else if (/(canh|gan|sat) loi di/.test(a)) out.position = "aisle";
  }
  const unsupported = s.match(UNSUPPORTED_SEAT) ?? (service === "movie" && s.match(/(cạnh|gần|sát) lối đi|cửa sổ/));
  if (unsupported) out.seatNote = unsupported[0];
  return out;
}

// ---------------------------------------------------------------- Kỳ hóa đơn

/** "tháng 10/2026", "10/2026", "tháng 10 năm 2026", "tháng trước", "tháng này" -> "2026-10" */
export function parsePeriod(text: string | null | undefined, now: Date): string | null {
  if (!text) return null;
  const s = deaccent(text); // đọc cả câu gõ không dấu: "thang truoc", "thang 10 nam 2026"
  const [cy, cm] = todayVN(now).split("-").map(Number);
  const fmt = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  if (/thang nay/.test(s)) return fmt(cy, cm);
  if (/thang truoc/.test(s)) return cm === 1 ? fmt(cy - 1, 12) : fmt(cy, cm - 1);
  const m = s.match(/(?:thang\s*)?(\d{1,2})\s*(?:\/|-|nam)\s*(\d{4})/) ?? s.match(/thang\s*(\d{1,2})\b/);
  if (!m) return null;
  const month = Number(m[1]);
  if (month < 1 || month > 12) return null;
  const year = m[2] ? Number(m[2]) : month > cm ? cy - 1 : cy; // không ghi năm: kỳ gần nhất đã qua
  return fmt(year, month);
}

// ---------------------------------------------------------------- Gói data

export function parseDataNeed(text: string | null | undefined): {
  gb: number | null; days: number | null; allocation: "daily" | "total" | null;
} {
  if (!text) return { gb: null, days: null, allocation: null };
  const s = deaccent(text); // đọc cả câu gõ không dấu: "2gb moi ngay trong 7 ngay"
  const gbm = s.match(/(\d+(?:[.,]\d+)?)\s*gb/);
  const dm = s.match(/(\d+)\s*ngay/) ?? (/(1|mot)\s*tuan|ca tuan/.test(s) ? ["", "7"] : null);
  const allocation = /moi ngay|\/\s*ngay|mot ngay|hang ngay/.test(s) ? "daily"
    : /tong|ca ky|toan ky|cho ca|dung chung/.test(s) ? "total" : null;
  return { gb: gbm ? Number(gbm[1].replace(",", ".")) : null, days: dm ? Number(dm[1]) : null, allocation };
}

// ---------------------------------------------------------------- Gộp kết quả tách lệnh

/** Đầu ra thô của Gemini (xem ParseSchema trong core/llm.ts). */
export type ParsedRaw = {
  service: Service | "unknown";
  origin?: string | null; destination?: string | null; date_text?: string | null; time_text?: string | null;
  quantity?: number | null;
  budget_text?: string | null; budget_vnd_guess?: number | null;
  seat_text?: string | null; movie_text?: string | null; cinema_text?: string | null;
  operator_text?: string | null; format_text?: string | null;
  language_text?: string | null; combo_text?: string | null;
  place_alias?: string | null; period_text?: string | null;
  contact_alias?: string | null; data_text?: string | null; renew_text?: string | null;
  escalate_text?: string | null;
  missing: string[];
  /** Thái độ với việc để ví chọn thay (xem core/autopick.ts). Đầu ra cũ / câu mẫu lưu sẵn không có trường này. */
  auto_pick?: { target: string; stance: string; evidence?: string | null }[] | null;
  genre_text?: string | null; prefer_text?: string | null; arrive_text?: string | null;
  /** Điều kiện giá có cấu trúc (core/parseSchema.ts). Đầu ra cũ / câu mẫu không có thì đọc từ budget_text. */
  price_conditions?: AiPrice[] | null;
};
export type AiPrice = { scope: string; op: string; amount_vnd?: number | null; min_vnd?: number | null; min_inclusive?: boolean | null;
  max_vnd?: number | null; max_inclusive?: boolean | null; evidence?: string | null };

export type Draft = {
  service: Service | null;
  conditions: Record<string, unknown>;
  missing: string[];      // trường thiếu hoặc mơ hồ, cần hỏi lại
  assumptions: string[];  // trường code tự hiểu, tô vàng trên thẻ để người dùng kiểm tra
  choices?: Record<string, { id: string; label: string }[]>; // trường mơ hồ -> danh sách để người dùng chọn
  /** Lệnh có nhiều dịch vụ (đặc tả 4.3: "đóng cả điện lẫn nước" -> mời tạo hai lượt duyệt chi riêng).
   * Thẻ này lập cho dịch vụ đầu; followUp là lượt còn lại. service null = dịch vụ khác loại, người dùng giao việc riêng. */
  followUp?: FollowUp;
  /** Kết quả đối chiếu với câu gốc (core/intent.ts): câu hỏi làm rõ, hiệu chỉnh, mặc định. Không nằm trong conditions. */
  intent?: IntentReport;
  /** Trường lấy theo mặc định của ví vì người dùng không dặn (vd khung giờ cả ngày): hiện là mặc định, không tô "AI tự hiểu". */
  defaults?: string[];
  /** Điện/nước: cách chọn sẵn hóa đơn. one = người dùng cho ví chọn một kỳ ("kỳ nào cũng được"); all = nói rõ trả hết các kỳ còn nợ. */
  billPick?: "one" | "all";
  /** Câu hỏi làm rõ và kết quả đọc quyền tự chọn (core/autopick.ts), gộp vào báo cáo đối chiếu ở applyIntent. */
  auto?: { clarify: Record<string, { question: string }>; checks: IntentCheck[] };
};

/** pick: cách chọn kỳ của lượt đầu ("one" = ví chọn một kỳ, "all" = trả hết), lượt sau dùng lại; không có thì nhiều kỳ phải hỏi. */
export type FollowUp = { service: "electricity" | "water"; placeId?: string; period?: string | null; pick?: "one" | "all" } | { service: null };

const MULTI_KEYS = new Set(["multiple_services", "multi_service", "services"]);

/** Câu lệnh nhắc tới tiền điện / tiền nước (đọc không dấu; "điện thoại" không tính là tiền điện).
 * Chỉ dùng khi lệnh đã là điện/nước hoặc chưa rõ dịch vụ, nên "nước" ở đây là tiền nước. */
export function mentionsUtility(text: string | null | undefined): { electricity: boolean; water: boolean } {
  const a = deaccent(text ?? "");
  return { electricity: /\bdien\b(?!\s*(thoai|may|tu))/.test(a), water: /\bnuoc\b/.test(a) };
}

/**
 * Tìm bí danh địa điểm đã lưu trong câu gốc (dự phòng khi Gemini bỏ sót place_alias). Bí danh dài nhất thắng; hai nơi cùng khớp thì hỏi.
 * Câu gõ không dấu chỉ so với bí danh từ hai chữ trở lên ("nha me", "can ho") để "me", "ma" không khớp nhầm "mã", "mà".
 */
export function findPlaceInText(text: string | null | undefined): ReturnType<typeof resolvePlace> {
  if (!text) return { kind: "none" };
  const plain = text.normalize("NFC").toLowerCase(), bare = deaccent(text);
  const has = (hay: string, x: string) => new RegExp(`(?<![\\p{L}\\d])${x}(?![\\p{L}\\d])`, "u").test(hay);
  const scored = places.map((p) => ({ p, alias: p.aliases
    .filter((x) => has(plain, x) || (x.includes(" ") && has(bare, deaccent(x)))).sort((a, b) => b.length - a.length)[0] ?? "" }))
    .filter((x) => x.alias).sort((a, b) => b.alias.length - a.alias.length);
  if (!scored.length) return { kind: "none" };
  // Bí danh dài chỉ thắng khi chứa bí danh ngắn của nơi kia (cùng một cụm chữ). Câu nhắc hai nơi riêng biệt thì phải hỏi.
  const top = deaccent(scored[0].alias);
  const rivals = scored.slice(1).filter((x) => !top.includes(deaccent(x.alias)));
  return rivals.length === 0 ? { kind: "one", place: scored[0].p } : { kind: "many", places: [scored[0].p, ...rivals.map((x) => x.p)] };
}

/**
 * Người nhận data nói trong câu gốc (dự phòng khi Gemini để trống contact_alias): cụm "cho [số] [của] <bí danh>" ("cho số tôi",
 * "cho mình", "cho bo") hoặc số điện thoại đọc thẳng. Chỉ nhận bí danh đứng sau "cho" để "giúp tôi" không bị hiểu là mua cho tôi.
 */
export function findContactInText(text: string | null | undefined) {
  if (!text) return undefined;
  const s = deaccent(text);
  const aliases = contacts.flatMap((c) => c.aliases.map((a) => ({ c, a: deaccent(a) }))).sort((x, y) => y.a.length - x.a.length);
  const hit = aliases.find(({ a }) => new RegExp(`(?:^|\\s)cho\\s+(?:so\\s+)?(?:cua\\s+)?${a}(?![\\p{L}\\d])`, "u").test(s));
  if (hit) return hit.c;
  const msisdn = findMsisdnIn(text);
  return msisdn ? findContactByAlias(msisdn) : undefined;
}

/** Danh bạ chỉ có đúng một địa điểm có mã khách cho dịch vụ này -> địa điểm đó (người dùng chỉ lưu một nhà), ngược lại null.
 * Lấy từ danh bạ chứ không để AI suy ra; vẫn tô vàng "AI tự hiểu" để người dùng kiểm tra trước khi xác nhận. */
export function solePlaceFor(service: "electricity" | "water", list: Pick<Place, "id" | "accounts">[] = places) {
  const xs = list.filter((p) => p.accounts[service]);
  return xs.length === 1 ? xs[0] : null;
}

/** Gộp đầu ra thô của LLM thành điều kiện ứng viên. Zod kiểm tra lại ở route.
 * Bí danh (địa điểm, liên hệ, phim, rạp, thành phố) tra trong danh mục của từng dịch vụ qua services/*. */
const ADJACENT = /canh nhau|lien nhau|ke nhau|sat nhau|ngoi chung|gan nhau/;

/** Buổi trong ngày có trong một cụm ("tối thứ Bảy" -> "tối"), để ghép với giờ cụ thể ("tối … sau 8h" = 20:00). */
function part(text: string | null | undefined): string {
  const m = deaccent(text ?? "").match(/\b(sang|trua|chieu|toi|dem)\b(?!\s*da)/);
  return m ? accentDateWords(m[1]) : "";
}

/**
 * Giờ cụ thể nói rõ trong câu gốc: "sau 20h", "từ 18h đến 21h", "trước 22 giờ". Bỏ qua cụm là lời dặn phải hỏi
 * ("sau 21 giờ thì hỏi tôi") vì đó không phải khung giờ.
 */
export function findTimePhrase(text: string | null | undefined): string | null {
  if (!text) return null;
  const a = deaccent(text);
  const re = /(sau|tu|truoc|khong qua|muon nhat)\s*\d{1,2}\s*(?:h|gio|:)\s*\d{0,2}(?:\s*(?:den|toi|-)\s*\d{1,2}\s*(?:h|gio|:)?\s*\d{0,2})?/g;
  for (const m of a.matchAll(re)) {
    const clause = a.slice(m.index!).split(/[,.;!?]/)[0];
    if (/\b(hoi|bao)\b/.test(clause)) continue; // lời dặn phải hỏi, không phải khung giờ
    if (/(?:den|toi|ve|co mat)(?:\s+noi)?\s*$/.test(a.slice(Math.max(0, m.index! - 14), m.index!))) continue; // "đến trước 8 giờ": giờ đến, không phải giờ khởi hành
    return accentDateWords(m[0]);
  }
  return null;
}

/** Buổi đi liền ngày trong câu gốc: "chiều thứ Bảy", "tối mai", "sáng chủ nhật" -> "chiều" (không nhầm "tối đa"). */
function partNearDate(text: string | null | undefined): string {
  const m = deaccent(text ?? "").match(/\b(sang|trua|chieu|toi|dem)\s+(nay|mai|thu|chu nhat|ngay|cuoi tuan)\b/);
  return m ? accentDateWords(m[1]) : "";
}

/**
 * Đầu ra AI -> bản nháp giấy ủy quyền. Có câu gốc thì đối chiếu thêm ý nghĩa (core/intent.ts): ngân sách, tuyến xe,
 * ghế cạnh nhau, combo, gia hạn. intent: false chỉ dùng để đo so với trước khi có bước đối chiếu (bộ đánh giá).
 */
export function normalizeParsed(raw: ParsedRaw, ctx: { now: Date; text?: string; intent?: boolean }): Draft {
  const draft = normalizeRaw(raw, ctx);
  return ctx.text?.trim() && ctx.intent !== false ? applyIntent(draft, ctx.text) : draft;
}

function normalizeRaw(raw: ParsedRaw, ctx: { now: Date; text?: string }): Draft {
  const missing: string[] = [];
  const assumptions: string[] = [];
  const choices: NonNullable<Draft["choices"]> = {};
  const both = mentionsUtility(ctx.text);
  if (raw.service === "unknown" && both.electricity && both.water) raw = { ...raw, service: "electricity" };
  if (raw.service === "unknown") return { service: null, conditions: {}, missing: ["service"], assumptions };
  const service = raw.service;
  const c: Record<string, unknown> = { service };
  const defaults: string[] = [];
  const auto = readAutoPick(ctx.text ?? "", service, raw);
  const picks: AutoPick[] = [];
  const autoClarify: Record<string, { question: string }> = {};
  const autoChecks: IntentCheck[] = [];
  let billPick: Draft["billPick"];
  /** Cấp quyền tự chọn một mục, chỉ khi có căn cứ trong câu gốc. */
  const grant = (field: AutoTarget, evidence: string) => {
    if (!picks.some((p) => p.field === field)) picks.push({ field, source: "text", evidence });
    autoChecks.push({ field: `autoPick.${field}`, status: "verified", value: true, evidence: { text: evidence, start: -1, end: -1 } });
  };
  const AUTO_LABEL: Record<AutoTarget, string> = { operator: "nhà xe", movie: "phim", cinema: "rạp", package: "gói", period: "kỳ hóa đơn" };
  /** Hỏi khi chưa đủ căn cứ để giao quyền (câu hỏi, chỉ xin gợi ý, AI nói cho chọn nhưng câu không có). */
  const askAuto = (key: string, field: AutoTarget) => {
    const q = auto.questions.find((x) => x.target === field || x.target === null);
    const sug = auto.suggest.find((x) => x.target === field || x.target === null);
    const unv = auto.unverified.find((x) => x.target === field);
    if (q) autoClarify[key] = { question: `“${q.evidence}” là câu hỏi: chọn ${AUTO_LABEL[field]}, hoặc chọn “Hệ thống tự chọn” nếu muốn ví chọn thay` };
    else if (sug) autoClarify[key] = { question: `Bạn đang hỏi gợi ý ${AUTO_LABEL[field]}: chọn một ${AUTO_LABEL[field]} bên dưới, hoặc chọn “Hệ thống tự chọn”` };
    else if (unv) autoClarify[key] = { question: `Bạn có muốn hệ thống tự chọn ${AUTO_LABEL[field]} không? Chọn ${AUTO_LABEL[field]} hoặc chọn “Hệ thống tự chọn”` };
    else if (auto.forbid) autoClarify[key] = { question: `Bạn dặn tự chọn (“${auto.forbid.evidence}”): chọn ${AUTO_LABEL[field]}` };
    for (const x of [q, sug, unv].filter(Boolean)) {
      autoChecks.push({ field: `autoPick.${field}`, status: "clarify", note: x === q ? "question" : x === sug ? "suggest_only" : "unverified" });
    }
  };
  // Giao chung ("bạn chọn giúp tôi"): dịch vụ chỉ có một mục tự chọn được thì là mục đó; phim/rạp thì xét sau khi biết mục nào còn thiếu.
  const fields = AUTO_FIELDS[service];
  const generic = auto.generic && !auto.forbid ? auto.generic : undefined;
  const has = (field: AutoTarget) => !!auto.picks[field] || (!!generic && fields.length === 1 && fields[0] === field);
  const evidenceOf = (field: AutoTarget) => auto.picks[field]?.evidence ?? generic?.evidence ?? "";
  if (auto.prefer && !auto.forbid && service !== "electricity" && service !== "water") {
    c.prefer = auto.prefer.value;
    autoChecks.push({ field: "prefer", status: "verified", value: auto.prefer.value, evidence: { text: auto.prefer.evidence, start: -1, end: -1 } });
  }

  // Điều kiện giá: ưu tiên bản có cấu trúc của AI, không có thì đọc budget_text như trước. intent.ts đối chiếu lại với câu gốc.
  const parsed = raw.budget_text ? parseVnd(raw.budget_text) : null;
  const amountVnd = parsed ?? raw.budget_vnd_guess ?? null;
  const isBill = service === "electricity" || service === "water"; // hóa đơn: số tiền = tổng hóa đơn đã chọn, hạn mức không bắt buộc
  const structured = aiPrices(raw.price_conditions, service, raw.quantity);
  if (structured) Object.assign(c, structured);
  else if (amountVnd === null) { if (!isBill) missing.push("budget"); }
  else {
    if (parsed === null) assumptions.push("budget.amountVnd");
    c.budget = { op: budgetOp(raw.budget_text, ctx.text), amountVnd };
  }
  c.escalateIf = parseEscalate(raw.escalate_text || findEscalate(ctx.text));

  const dateAndTime = (fromKey: string, toKey: string, opts: { rejectPast?: boolean } = {}) => {
    // LLM đôi khi chép "tối thứ Bảy" vào time_text và để date_text null: thử lấy ngày từ time_text.
    let d = resolveDate(raw.date_text, ctx.now);
    if (!d.date && !raw.date_text && raw.time_text) {
      const fromTime = resolveDate(raw.time_text, ctx.now);
      if (fromTime.date) d = fromTime;
    }
    // Câu gõ không dấu ("toi thu bay"): thử lại sau khi thêm dấu cho các từ ngày giờ.
    const dateSrc = raw.date_text ?? raw.time_text;
    if (!d.date && dateSrc) { // "cuối tuần" thêm dấu xong vẫn mơ hồ nên vẫn hỏi lại
      const retry = resolveDate(accentDateWords(dateSrc), ctx.now);
      if (retry.date) d = retry;
    }
    // Ngày đã qua (vd "25/11/2026" khi hôm nay là 30/11): không nhận, hỏi lại ngày thay vì để bước tìm bán vé ngày cũ.
    if (d.date && opts.rejectPast && d.date < todayVN(ctx.now)) {
      missing.push("date");
      choices.date = [{ id: todayVN(ctx.now), label: `Hôm nay (${todayVN(ctx.now).split("-").reverse().join("/")})` }];
    } else if (d.date) c.date = d.date;
    else missing.push("date");
    const timeSrc = raw.time_text ?? raw.date_text;
    let t = parseTimeRange(timeSrc) ?? (timeSrc ? parseTimeRange(accentDateWords(timeSrc)) : null);
    // LLM có lúc bỏ sót giờ cụ thể trong câu ("tối thứ Bảy, …, sau 20h" chỉ còn "tối"): giờ nói rõ trong câu gốc thắng buổi đoán.
    const explicit = findTimePhrase(ctx.text);
    if (explicit && (!t || t.assumed)) {
      const r = parseTimeRange(`${part(timeSrc)} ${explicit}`.trim());
      if (r) t = r;
    }
    // Không có giờ nào: tìm buổi đi liền ngày trong câu gốc ("chiều thứ Bảy", "tối mai").
    if (!t) t = parseTimeRange(partNearDate(ctx.text));
    if (t) { c[fromKey] = t.from; c[toKey] = t.to; if (t.assumed) assumptions.push(fromKey, toKey); }
    else {
      // Không dặn giờ: tìm cả ngày. "Giờ nào cũng được" là người dùng nói rõ; không nói gì thì là mặc định của ví (không phải "AI tự hiểu").
      c[fromKey] = "00:00"; c[toKey] = "23:59";
      if (!/(gio|suat|chuyen) (nao|gi) cung (duoc|dc|ok)|bat ky gio|ca ngay|luc nao cung (duoc|dc)/.test(deaccent(ctx.text ?? ""))) defaults.push(fromKey, toKey);
    }
  };
  const seatText = deaccent(raw.seat_text ?? ""); // so không dấu: "giuong tang duoi canh nhau" 

  switch (service) {
    case "bus": {
      // Bí danh thành phố tra trong danh mục ("Sài Gòn" -> "TP.HCM"). Không nhận ra thì hỏi lại kèm danh sách,
      // không để chuỗi lạ đi tới bước tìm rồi mới báo "không có chuyến".
      for (const [key, text] of [["origin", raw.origin], ["destination", raw.destination]] as const) {
        const city = resolveCity(text);
        if (city) {
          c[key] = city.name;
          if (text!.trim() !== city.name) assumptions.push(key); // tô vàng: code đã đổi bí danh
        } else {
          missing.push(key);
          choices[key] = cities.map((x) => ({ id: x.name, label: x.name }));
        }
      }
      // "đến trước 8 giờ" là giờ đến (B17), không phải giờ khởi hành: AI có lúc chép vào time_text.
      if (auto.arriveBy) {
        c.arriveBy = auto.arriveBy.time;
        if (raw.time_text && findArrivePhrase(raw.time_text)) raw = { ...raw, time_text: null };
        autoChecks.push({ field: "arriveBy", status: "verified", value: auto.arriveBy.time, evidence: { text: auto.arriveBy.evidence, start: -1, end: -1 } });
      }
      dateAndTime("departFrom", "departTo", { rejectPast: true });
      if (raw.quantity) c.quantity = raw.quantity; else missing.push("quantity");
      c.seatsAdjacent = ADJACENT.test(seatText);
      c.deck = /tang duoi/.test(seatText) ? "lower" : /tang tren/.test(seatText) ? "upper" : "any";
      // Nhà xe đã dặn (đặc tả 4.1). Không nói = mọi nhà xe. Có tên lạ thì hỏi lại kèm danh sách, không bỏ qua âm thầm.
      c.operatorIds = null;
      const opText = raw.operator_text && !meansAnyOperator(raw.operator_text) && !has("operator") ? raw.operator_text : null;
      if (opText && /(?<![a-z])(tru|khong|tranh|ne|ngoai)(?![a-z])/.test(deaccent(opText))) {
        // "Trừ nhà xe X": ví chưa hỗ trợ loại trừ nhà xe. Không hiểu ngược thành "chỉ nhà xe X"; hỏi chọn các nhà xe được phép.
        missing.push("operatorIds");
        choices.operatorIds = operators.map((o) => ({ id: o.id, label: o.name }));
        autoClarify.operatorIds = { question: `“${raw.operator_text}”: ví chưa hỗ trợ loại trừ nhà xe. Chọn các nhà xe được phép` };
      } else if (opText) {
        const ops = resolveOperators(opText);
        if (ops.ids.length) c.operatorIds = ops.ids;
        if (ops.unknown.length || !ops.ids.length) {
          missing.push("operatorIds");
          choices.operatorIds = operators.map((o) => ({ id: o.id, label: o.name }));
        }
      } else if (has("operator") || meansAnyOperator(raw.operator_text)) {
        grant("operator", evidenceOf("operator") || raw.operator_text!);
      } else defaults.push("operatorIds"); // không dặn nhà xe: tìm mọi nhà xe (mặc định của ví, không phải người dùng giao quyền)
      Object.assign(c, parseSeatPrefs(raw.seat_text, "bus"));
      break;
    }
    case "movie": {
      // Phim và rạp tra trong danh mục ("Mưa Hè" -> mua_he, "Ánh Sao" -> anh_sao). Không nhận ra thì hỏi lại kèm danh sách.
      // Phim: chỉ định cụ thể (tên có trong danh mục) thắng; không có tên mà người dùng giao ví chọn thì movieId = null kèm quyền tự chọn;
      // còn lại là chưa cung cấp (hỏi). "Mua hai vé xem phim" không có nghĩa là phim nào cũng được.
      const movie = resolveMovie(raw.movie_text) ?? findMovieInText(ctx.text);
      const cinema = resolveCinema(raw.cinema_text) ?? (raw.cinema_text ? undefined : findCinemaInText(ctx.text));
      const anyCinema = meansAnyCinema(raw.cinema_text) || (!raw.cinema_text && meansAnyCinema(ctx.text));
      // Giao chung: mục nào còn thiếu thì là mục đó; thiếu cả phim lẫn rạp thì hỏi lại thay vì tự mở rộng cả hai.
      const movieOpen = !movie && !auto.picks.movie, cinemaOpen = !cinema && !anyCinema && !auto.picks.cinema;
      const genericTo: AutoTarget | null = generic ? (movieOpen && !cinemaOpen ? "movie" : cinemaOpen && !movieOpen ? "cinema" : null) : null;
      if (generic && movieOpen && cinemaOpen) {
        autoClarify.movieId = { question: `“${generic.evidence}”: muốn hệ thống tự chọn phim, rạp hay cả hai? Chọn “Hệ thống tự chọn” ở mục tương ứng` };
      }
      if (movie) { c.movieId = movie.id; if (!resolveMovie(raw.movie_text)) assumptions.push("movieId"); }
      else if (auto.picks.movie || genericTo === "movie") {
        c.movieId = null;
        grant("movie", auto.picks.movie?.evidence ?? generic!.evidence);
        choices.movieId = movies.map((m) => ({ id: m.id, label: m.name })); // vẫn cho đổi sang một phim cụ thể
      } else {
        missing.push("movieId"); choices.movieId = movies.map((m) => ({ id: m.id, label: m.name }));
        askAuto("movieId", "movie");
      }
      // Phạm vi thể loại khi chưa chỉ định phim cụ thể ("chọn giúp phim hoạt hình", "trừ phim kinh dị").
      if (!movie && (auto.genres.include.length || auto.genres.exclude.length)) {
        if (auto.genres.include.length) c.genres = auto.genres.include;
        if (auto.genres.exclude.length) c.excludeGenres = auto.genres.exclude;
        autoChecks.push({ field: "genres", status: "verified", value: auto.genres, evidence: { text: auto.genres.evidence ?? "", start: -1, end: -1 } });
      }
      // Phạm vi rạp (đặc tả 4.2): một rạp cụ thể, hoặc "mọi rạp" = null. Không nói rạp thì hỏi, không tự mở rộng.
      if (cinema) { c.cinemaIds = [cinema.id]; if (!raw.cinema_text) assumptions.push("cinemaIds"); }
      else if (anyCinema || auto.picks.cinema || genericTo === "cinema") {
        c.cinemaIds = null;
        if (auto.picks.cinema || genericTo === "cinema") grant("cinema", auto.picks.cinema?.evidence ?? generic!.evidence);
      } else {
        missing.push("cinemaIds"); choices.cinemaIds = cinemas.map((x) => ({ id: x.id, label: x.name }));
        askAuto("cinemaIds", "cinema");
      }
      dateAndTime("timeFrom", "timeTo", { rejectPast: true });
      if (raw.quantity) c.quantity = raw.quantity; else missing.push("quantity");
      // LLM có lúc đặt "phụ đề" vào format_text hoặc bỏ trống: xét lần lượt language_text, format_text, rồi câu gốc.
      const langOf = (x: string | null | undefined) => {
        const v = deaccent(x ?? "");
        return /phu de|vietsub/.test(v) ? "subtitled" : /long tieng|thuyet minh/.test(v) ? "dubbed" : null;
      };
      c.language = langOf(raw.language_text) ?? langOf(raw.format_text) ?? langOf(ctx.text) ?? "any";
      c.seatsAdjacent = ADJACENT.test(seatText);
      // So theo từ: "bo" không được khớp trong chữ "combo" của câu "có combo cũng được".
      c.noCombo = /(^|\s)(khong|khoi|bo|mien)(\s|$)/.test(` ${deaccent(raw.combo_text ?? "")} `);
      const fmt = (raw.format_text ?? "").toUpperCase();
      if (/3D|3 D/.test(fmt)) c.format = "3D"; else if (/2D|2 D/.test(fmt)) c.format = "2D";
      Object.assign(c, parseSeatPrefs(raw.seat_text, "movie"));
      break;
    }
    case "electricity":
    case "water": {
      // Bí danh địa điểm tra trong danh bạ phiên; mã khách lấy từ danh bạ, không để LLM suy ra.
      // Không nói địa điểm hoặc bí danh khớp nhiều nơi -> hỏi lại kèm danh sách địa điểm đã lưu (CH-05).
      // Gemini có lúc đặt "mẹ" vào contact_alias (ô của gói data) và để trống place_alias: thử contact_alias, rồi tìm bí danh
      // trong câu gốc (kể cả gõ không dấu). Chỉ là dự phòng; bí danh vẫn phải có trong danh bạ.
      // Mã khách đọc thẳng trong câu ("mã PN01009832"): chỉ nhận khi đúng mã của dịch vụ này trong danh bạ phiên, không đoán.
      const byCode = findPlaceByCode(ctx.text, service);
      let match = byCode.kind === "one" ? { kind: "one" as const, place: byCode.place } : resolvePlace(raw.place_alias);
      if (byCode.kind === "other_service" || byCode.kind === "unknown") {
        match = { kind: "none" };
        autoClarify.placeId = { question: byCode.kind === "unknown"
          ? `Không thấy mã khách ${byCode.code} trong danh bạ ${service === "electricity" ? "điện" : "nước"}: chọn địa điểm đã lưu`
          : `Mã ${byCode.code} là mã khách ${service === "electricity" ? "nước" : "điện"} của ${byCode.place.name}, không phải mã ${service === "electricity" ? "điện" : "nước"}: chọn địa điểm` };
      }
      if (match.kind === "none" && byCode.kind === "none") match = resolvePlace(raw.contact_alias);
      if (match.kind === "none" && byCode.kind === "none") match = findPlaceInText(ctx.text);
      // Câu nhắc hai nơi ("nhà mẹ với căn hộ") mà Gemini chỉ lấy một: mỗi giấy ủy quyền một địa điểm, nên hỏi lại.
      else if (match.kind === "one" && byCode.kind !== "one") {
        const inText = findPlaceInText(ctx.text);
        if (inText.kind === "many") match = inText;
      }
      // Câu không nhắc địa điểm mà danh bạ chỉ có một nơi cho dịch vụ này: điền nơi đó, đánh dấu để kiểm tra lại.
      const sole = match.kind === "none" && byCode.kind === "none" ? solePlaceFor(service) : null;
      if (match.kind === "one") c.placeId = match.place.id;
      else if (sole) { c.placeId = sole.id; assumptions.push("placeId"); }
      else {
        missing.push("placeId");
        choices.placeId = (match.kind === "many" ? match.places : places).map((p) => ({ id: p.id, label: `${p.name} · ${p.address}` }));
      }
      // Kỳ chỉ dùng để chọn sẵn hóa đơn; không nói kỳ thì chọn sẵn mọi hóa đơn còn nợ (route parse điền billCodes).
      c.period = parsePeriod(raw.period_text, ctx.now) ?? (raw.period_text ? null : parsePeriod(ctx.text, ctx.now));
      // Chọn sẵn hóa đơn ở route parse: "kỳ nào cũng được" = ví chọn MỘT kỳ (không phải trả hết); "trả hết các kỳ còn nợ" = tất cả.
      if (!c.period && has("period")) { billPick = "one"; grant("period", evidenceOf("period")); }
      else if (!c.period && /(?<![a-z])(het|tat ca|toan bo|moi)\s+(cac\s+)?(hoa don|tien (dien|nuoc)|ky|khoan)/.test(deaccent(ctx.text ?? ""))) billPick = "all";
      else if (!c.period) askAuto("billCodes", "period");
      break;
    }
    case "mobile_data": {
      // Tra bí danh trong danh bạ thuê bao của phiên; không để LLM suy ra số. Hai số cùng bí danh -> hỏi chọn (ca DATA-05).
      const contact = (raw.contact_alias ? findContactByAlias(raw.contact_alias) : undefined) ?? findContactInText(ctx.text);
      if (!contact) missing.push("contactId");
      else {
        c.contactId = contact.id;
        const subs = subscribersOf(contact.id);
        // Số đọc thẳng trong câu: đúng thuê bao có số đó (không hỏi chọn giữa hai số của cùng người). Không tự đổi số hay nhà mạng.
        const said = findMsisdnIn(ctx.text ?? "") ?? (raw.contact_alias ? findMsisdnIn(raw.contact_alias) : null);
        const exact = said ? subs.find((x) => x.msisdn === said) : undefined;
        if (exact) { c.subscriberId = exact.id; if (exact.id.startsWith("tel:")) assumptions.push("subscriberId"); }
        else if (subs.length === 1) c.subscriberId = subs[0].id;
        else {
          missing.push("subscriberId");
          choices.subscriberId = subs.map((s) => ({ id: s.id,
            label: `${contact.name}: ${findCarrier(s.carrierId)?.name ?? s.carrierId}, số ${maskMsisdn(s.msisdn)}` }));
        }
      }
      // Gemini có lúc chỉ chép một phần vào data_text ("5GB") và để "30 ngày, tổng cả kỳ" ngoài: đọc thêm câu gốc cho phần còn thiếu.
      const own = parseDataNeed(raw.data_text), whole = parseDataNeed(ctx.text);
      const need = { gb: own.gb ?? whole.gb, days: own.days ?? whole.days, allocation: own.allocation ?? whole.allocation };
      if (has("package")) {
        // Giao ví chọn gói: điều kiện nào người dùng nói thì giữ; điều kiện không nói thì không bắt điền (null = không yêu cầu).
        grant("package", evidenceOf("package"));
        c.gb = need.gb; c.days = need.days;
        if (need.allocation) c.allocation = need.allocation;
        else if (need.gb !== null && need.days !== null) missing.push("allocation"); // vẫn hỏi "2 GB mỗi ngày hay cả kỳ?" khi ảnh hưởng việc chọn
        else if (need.gb !== null) { c.allocation = "total"; assumptions.push("allocation"); } // "ít nhất 5GB", không nói ngày: hiểu là tổng dung lượng gói
        else c.allocation = null;
      } else {
        if (need.gb !== null) c.gb = need.gb; else missing.push("gb");
        if (need.days !== null) c.days = need.days; else missing.push("days");
        if (need.allocation) c.allocation = need.allocation; else missing.push("allocation"); // "2 GB mỗi ngày hay cả kỳ?"
        if (need.gb === null || need.days === null) askAuto("gb", "package");
      }
      // Loại mạng: ô data trước, không có thì câu gốc ("gói 4G"). Nói cả 4G lẫn 5G thì mạng nào cũng được.
      const netOf = (x: string | null | undefined) => {
        // "4G"/"5G" đứng riêng thành từ; "5GB" là dung lượng, không phải mạng 5G.
        const t = (x ?? "").toLowerCase(), g4 = /(?<![\p{L}\d.,])4g(?![\p{L}\d])/u.test(t), g5 = /(?<![\p{L}\d.,])5g(?![\p{L}\d])/u.test(t);
        return g4 && g5 ? "any" : g5 ? "5g" : g4 ? "4g" : null;
      };
      c.network = netOf(raw.data_text) ?? netOf(ctx.text) ?? "any";
      const renew = (raw.renew_text ?? "").toLowerCase();
      if (/không gia hạn|dừng|một lần|1 lần/.test(renew) || !renew) {
        c.autoRenew = false;
        if (!renew) assumptions.push("autoRenew");
      } else missing.push("autoRenew"); // bản thi chỉ mua một lần: hỏi người dùng có muốn mua một lần không
      c.scope = null;
      break;
    }
  }

  // LLM có thể ghi "date"/"date_text" vào missing dù code đã tự tính được ngày: bỏ các mục mà điều kiện đã có giá trị.
  const resolved = (x: string) => {
    const key = ({ date_text: "date", budget_text: "budget", operator: "operatorIds", operator_text: "operatorIds", nha_xe: "operatorIds",
      movie: "movieId", movie_text: "movieId", phim: "movieId", cinema: "cinemaIds", cinema_text: "cinemaIds", rap: "cinemaIds",
      origin_text: "origin", destination_text: "destination" } as Record<string, string>)[x] ?? x;
    return key in c && c[key] !== undefined;
  };
  // Hóa đơn: ngân sách và kỳ không bắt buộc, bỏ nếu LLM vẫn ghi vào missing.
  const llmMissing = raw.missing.filter((x) => !resolved(x) && !MULTI_KEYS.has(x)
    && !(isBill && (x === "budget" || x === "budget_text" || x === "period" || x === "period_text")));

  // Nhiều dịch vụ: không hỏi lại (không có trường nào để điền), mà mời lập lượt thứ hai sau lượt này.
  // Điện + nước: lượt sau dùng cùng địa điểm và kỳ. Gemini báo bằng "multiple_services"; câu gốc là dự phòng khi Gemini bỏ sót.
  let followUp: FollowUp | undefined;
  const other = service === "electricity" ? "water" : service === "water" ? "electricity" : null;
  if (other && both[other]) {
    followUp = { service: other, ...(typeof c.placeId === "string" ? { placeId: c.placeId } : {}), period: (c.period as string | null) ?? null,
      ...(billPick ? { pick: billPick } : {}) };
  } else if (raw.missing.some((x) => MULTI_KEYS.has(x))) followUp = { service: null };

  if (picks.length) c.autoPick = picks;
  // Mục đã được giao tự chọn thì không còn "thiếu" dù AI có ghi vào missing.
  const autoKeys = new Set(picks.flatMap((p) => ({ movie: ["movieId", "movie", "movie_text", "phim"], cinema: ["cinemaIds", "cinema", "cinema_text", "rap"],
    operator: ["operatorIds", "operator", "operator_text"], package: ["gb", "days", "package", "data_text", "packageId"], period: ["period", "period_text"] })[p.field]));
  return { service, conditions: c, missing: [...new Set([...llmMissing, ...missing])].filter((x) => !autoKeys.has(x)), assumptions,
    ...(Object.keys(choices).length ? { choices } : {}), ...(followUp ? { followUp } : {}),
    ...(defaults.length ? { defaults } : {}), ...(billPick ? { billPick } : {}),
    ...(Object.keys(autoClarify).length || autoChecks.length ? { auto: { clarify: autoClarify, checks: autoChecks } } : {}) };
}
