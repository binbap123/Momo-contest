// Kiểm tra ý nghĩa đầu ra AI bằng code (không gọi thêm AI): so điều kiện đã chuẩn hoá với câu gốc người dùng gõ.
// Chạy cuối normalizeParsed nên dùng chung cho Gemini, Groq và câu mẫu; nhập tay không có câu gốc nên không chạy.
//
// Mỗi trường được kiểm có một trạng thái:
//   verified     câu gốc nói rõ và khớp AI
//   corrected    câu gốc nói rõ, AI sai hoặc bỏ sót -> sửa theo câu gốc, báo ngắn trên thẻ, không hỏi lại
//   clarify      thiếu, mâu thuẫn, mơ hồ hoặc ví chưa hỗ trợ -> để trống trường (Zod ở route xác nhận buộc người dùng chốt) và hỏi đúng một câu
//   unverified   bộ kiểm tra không nhận ra cách nói -> giữ giá trị AI, tô vàng để người dùng kiểm tra; không xoá, không chặn
//   not_mentioned không thấy trong câu -> giữ chính sách hiện tại (mặc định của ví), không hỏi
// Đây là bước hiểu yêu cầu, không phải phán quyết thanh toán: KHỚP / CẦN LÀM RÕ / CHẶN ở bước đơn cuối giữ nguyên.
// Chỉ đọc câu gốc ở lúc tách lệnh; người dùng sửa trên thẻ thì giá trị đó thắng (route xác nhận không đọc lại câu gốc).
import { deaccent } from "./text";
import { formatVnd, parseVnd, type Draft } from "./normalize";
import { cities, resolveCity, type City } from "@/services/bus/data";
import { PriceCond, priceLabel, priceSentence, type PriceDraft, type PriceOp } from "./price";

export type IntentStatus = "verified" | "corrected" | "clarify" | "unverified" | "not_mentioned";
/** Đoạn câu gốc làm bằng chứng; start/end tính trên câu gốc (rawText), không phải chuỗi đã bỏ dấu. */
export type Evidence = { text: string; start: number; end: number };
export type IntentCheck = { field: string; status: IntentStatus; ai?: unknown; value?: unknown; evidence?: Evidence; note?: string };
export type Clarify = { question: string; suggest?: { label: string; value: unknown } };
export type IntentReport = {
  checks: IntentCheck[];
  /** Trường cần người dùng chốt -> câu hỏi (thay câu hỏi chung trên thẻ). */
  clarify: Record<string, Clarify>;
  /** Hiệu chỉnh chắc chắn theo câu gốc, hiện thành một thông báo ngắn. */
  corrections: { field: string; message: string }[];
  /** Trường lấy theo mặc định của ví vì người dùng không dặn (không ghi như thể người dùng đã nói). */
  defaults: string[];
};

// ---------------------------------------------------------------- Chuỗi bỏ dấu kèm vị trí trên câu gốc

type Folded = { s: string; map: number[] };

/** Bỏ dấu từng ký tự và nhớ vị trí gốc, để đoạn trích luôn cắt đúng trên câu người dùng gõ (kể cả chữ tổ hợp NFD). */
export function foldWithMap(text: string): Folded {
  let s = "";
  const map: number[] = [];
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    // "≠" tách NFD thành "=" + dấu gạch, bỏ dấu sẽ thành "=": đổi thành "!=" (ví không có toán tử "khác", sẽ hỏi lại).
    for (const c of ch === "≠" ? "!=" : ch === "⩽" ? "≤" : ch === "⩾" ? "≥" : deaccent(ch)) { s += c; map.push(i); }
    i += ch.length;
  }
  map.push(text.length);
  return { s, map };
}

const evidence = (text: string, f: Folded, start: number, end: number): Evidence => {
  const a = f.map[start], b = f.map[end];
  return { text: text.slice(a, b).trim(), start: a, end: b };
};

/** Ranh giới vế câu: dấu chấm/phẩy không nằm giữa hai chữ số (900.000, 1,5 triệu). */
function clauseOf(s: string, at: number): [number, number] {
  const isStop = (i: number) => (/[;!?\n]/.test(s[i]) && !(s[i] === "!" && s[i + 1] === "=")) ||(/[,.]/.test(s[i]) && !(/\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "")));
  let a = at; while (a > 0 && !isStop(a - 1)) a--;
  let b = at; while (b < s.length && !isStop(b)) b++;
  return [a, b];
}

const W = "(?<![a-z0-9])"; // đầu từ (chuỗi đã bỏ dấu)
const E = "(?![a-z0-9])";  // cuối từ

// ---------------------------------------------------------------- Điều kiện giá

// Từ so sánh (chuỗi đã bỏ dấu). Cụm dài đứng trước để "không dưới" không bị đọc thành "dưới" (regex lấy chỗ khớp sớm nhất bên trái).
const LT = "duoi|nho hon|it hon|thap hon|re hon|chua toi|chua den|khong toi|khong den|khong toi muc";
const LTE = "toi da|khong qua|khong vuot qua|khong vuot|khong hon|khong cao hon|khong lon hon|khong mac hon|khong tren|nhieu nhat|cao nhat|trong vong|max";
const GT = "tren|hon|cao hon|lon hon|mac hon|nhieu hon|vuot qua|vuot|qua";
const GTE = "toi thieu|it nhat|thap nhat|khong duoi|khong it hon|khong thap hon|khong nho hon|khong re hon|min";
const EQ = "dung gia|dung bang|dung|chinh xac|bang dung|bang|vua dung|vua";
const APPROX = "khoang|tam|tam tam|chung|xap xi|co le|hon kem|quanh|quanh quan|do";
const FILLER = "(?:\\s+(?:la|muc|o muc|gia|gia ve|muc gia|tong|tong cong|tong tien|ca hai ve|ca 2 ve|ca|cho|het|ngan sach|chi|tien|moi ve|1 ve|mot ve))*";
// Phủ định viết tắt khi chat: "k dưới", "ko quá", "hok hơn" = "không ...".
const NEG_SHORT = /^(?:ko|k|kh|hok|hong|hem) /;
const withShortNeg = (list: string) => list.replace(/khong /g, "(?:khong|ko|k|kh|hok|hong|hem) ");
// Ký hiệu, viết sát hay cách số: "<=" / ">=" là một toán tử (đứng trước "<" / ">"); "!=" (từ "≠") ví không biểu diễn được nên hỏi.
const SYM = "<=|>=|≤|≥|!=|<|>|=";
const SYM_OP: Record<string, PriceOp | "approx"> = { "<=": "lte", "≤": "lte", ">=": "gte", "≥": "gte", "<": "lt", ">": "gt", "=": "eq", "!=": "approx" };
// Dấu hai chấm giữa toán tử và số ("tổng phải bằng: 500000", "giá: <= 70k") không đổi nghĩa.
const OP_BEFORE = new RegExp(`(?:${W}(${[LT, LTE, GTE, EQ, APPROX, GT].map(withShortNeg).join("|")})|(${SYM}))${FILLER}\\s*:?\\s*$`);
// Phủ định đứng trước một từ so sánh: "không được thấp hơn", "đừng vượt quá", "chẳng được dưới", "không thể rẻ hơn", "cấm trên".
// Nghĩa là chiều ngược lại của từ so sánh, rõ như "không dưới" nên không tô vàng. "đừng" bỏ dấu trùng "đúng": xét chữ gốc.
const NEG_MODAL = /(?<![a-z0-9])(khong|ko|k|kh|hok|hong|chang|cha|dung|cam)\s+(?:(?:duoc phep|duoc|dc|the|nen|phai|bi|de)\s+){0,2}$/;
const OP_AFTER = /^\s*(tro xuong|do lai|tro lai|la toi da|la max|la cung|tro len|tro len tren|tro di|la it nhat|la toi thieu)(?![a-z0-9])/;
const AFTER_OP: Record<string, PriceOp> = { "tro xuong": "lte", "do lai": "lte", "tro lai": "lte", "la toi da": "lte", "la max": "lte", "la cung": "lte",
  "tro len": "gte", "tro len tren": "gte", "tro di": "gte", "la it nhat": "gte", "la toi thieu": "gte" };
// Vế từ chối: "đừng lấy / không mua vé dưới 400k" = chỉ nhận ≥ 400k; "trên 600k thì đừng trả / thì hỏi tôi" = chỉ trả ≤ 600k.
// Từ so sánh trong vế này nói điều người dùng KHÔNG muốn, nên điều kiện là chiều ngược lại (ví tô vàng và ghi rõ cách hiểu).
const REFUSE_BEFORE = /(?<![a-z0-9])(dung|khong|ko|k|chang|dung co|tranh)\s+(lay|mua|chon|dat|tra|nhan|dong|thanh toan|nap)(?:\s+[a-z0-9]+){0,3}\s*$/;
const REFUSE_AFTER = /^\s*(?:(?:moi|1|mot)\s+(?:ve|nguoi|ghe|giuong|thang|ky)\s*)?(?:thi|la)\s+(?:dung|khong|ko|k|thoi|bo|bo qua|khoi|huy|chang|hoi|phai hoi)(?![a-z0-9])/;
const INVERT: Record<PriceOp, PriceOp | "approx"> = { lt: "gte", lte: "gt", gt: "lte", gte: "lt", eq: "approx" };
/** "tầng trên/dưới", "giường dưới", "hàng trên", "phía trên": vị trí, không phải so sánh giá. */
const POSITION_BEFORE = /(?<![a-z0-9])(tang|giuong|hang|ghe|phia|ben|lau|day|o|nam|cho)\s*$/;
// "mỗi vé dưới 450k", "giá vé 150k", "vé nào cũng từ 400k" là giá từng vé; "1 vé" đứng trước là số lượng nên không tính.
const PER_BEFORE = /(?<![a-z0-9])((moi|tung)\s+(ve|nguoi|ghe|giuong|cho|suat|ngay)|(ve|ghe|giuong|suat)\s+nao\s+cung|gia\s+(moi\s+|1\s+|mot\s+)?(ve|ghe|giuong))(?![a-z0-9])[^]*$/;
const PER_AFTER = /^\s*(\/\s*(ve|nguoi|ghe|giuong|cho|ngay)|(moi|1|mot|tung)\s+(ve|nguoi|ghe|giuong|cho|ngay))(?![a-z0-9])/;
const TOTAL = /(?<![a-z0-9])(tong|ca hai|ca 2|tat ca|ca ve|ca don|cho ca|ca tuan|ca thang|ca ky|tron goi|gia goi|goi)(?![a-z0-9])/;
const CORRECTION = /(?<![a-z0-9])(a|a khong|a nham|nham|nham roi|sua lai|doi lai|thoi|khong phai|y la)(?![a-z0-9])/;
// Số tiền: có đơn vị (k, nghìn, triệu, đ...) hoặc có dấu chấm ngăn nghìn. Không nhận số vé, giờ, ngày, GB, số điện thoại, ngày tháng.
const AMOUNT = /(?<![a-z0-9.,/])(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(\s*(?:trieu|tr|nghin|ngan|k|cu)(?![a-z]))?((?:\s?\d{1,3})(?![\d.,/]|\s*(?:gb|ngay|gio|h|ve|nguoi|thang|tuan|lan|giuong|ghe)(?![a-z])))?(\s*ruoi)?(\s*(?:dong|vnd|d)(?![a-z]))?(?!\d)/g;
// Số viết liền không đơn vị (xem bareKind): đơn vị đứng sau cho biết không phải tiền; số định danh đứng sau "mã / số / SĐT…";
// từ chỉ tiền đứng ngay trước ("giá gói 70000", "tổng 500000") hoặc "/vé" đứng sau là căn cứ đây là tiền.
const BARE_UNIT_AFTER = /^\s*(?:(?:gb|mb|tb|g|ngay|gio|h|phut|p|giay|ve|nguoi|thang|tuan|nam|lan|giuong|ghe|tuoi|kg|km|m|m3|kwh|so|lit|suat|cai|chiec|phong|hang|tang|chuyen|ky|goi|sim|cuoc)(?![a-z0-9])|[%:]|\/(?!\s*(?:ve|nguoi|ghe|giuong|cho|suat|thang|ky|goi)(?![a-z0-9]))|[.,]\d)/;
const MONEY_AFTER = /^\s*(?:\/\s*(?:ve|nguoi|ghe|giuong|cho|suat|thang|ky|goi)|(?:moi|1|mot)\s+(?:ve|nguoi|ghe|giuong|suat))(?![a-z0-9])/;
const ID_BEFORE = /(?:(?<![a-z0-9])(?:ma|so|sdt|dt|kh|ma kh|ma khach|ma khach hang|ma hoa don|ma hd|so hd|so hoa don|thue bao|so thue bao|so may|stk|tai khoan|cccd|cmnd|hotline|zalo|so dien thoai|dien thoai|phong|ban|ghe|hang|chuyen|tuyen|so nha|hem|ngo|lop|id|nam|ngay|thang|ky)\s*[:#.]?\s*|\d\s*[:h/]\s*)$/;
const MONEY_BEFORE = /(?<![a-z0-9])(?:tong|tong tien|tong cong|gia|gia ve|gia goi|muc gia|so tien|tien|hoa don|ngan sach|han muc|chi phi|phi|tra|thanh toan|dong|nap|het)\s*[:]?\s*$/;
const MONEY_IN = /(?<![a-z0-9])(?:tong|tien|gia|hoa don|ngan sach|han muc|phi|thanh toan|tra|dong|vnd)(?![a-z0-9])/;
/** "100-150k", "100 đến 150 nghìn": số đầu mượn đơn vị của số sau. */
const SHARED_UNIT = /(?<![a-z0-9.,/])(\d+(?:[.,]\d+)?)\s*(?:-|–|den|toi)\s*(\d+(?:[.,]\d+)?)\s*(trieu|tr|nghin|ngan|k)(?![a-z])/g;
/** Nối hai số tiền thành khoảng: "từ A đến B", "A - B", "giữa A và B", "khoảng A đến B". */
const RANGE_GAP = /^\s*(?:-|–|den|toi|cho den|va)\s*$/;
const RANGE_LEAD = /(?<![a-z0-9])(tu|giua|trong khoang|khoang|tam|trong tam|tu khoang)\s*$/;
/** Câu có nói tiền bằng chữ ("năm trăm nghìn"): bộ kiểm tra không đọc được số, nên không kết luận AI bịa.
 * Không dùng "đồng"/"tiền" vì bỏ dấu trùng "đóng tiền điện"; "trăm" phải có số đứng trước để không nhầm "trạm xe". */
const MONEY_WORDS = /(?<![a-z0-9])(nghin|ngan|trieu|(mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s+tram)(?![a-z0-9])/;

/** "500 000 đồng", "1 250 000đ": nhóm nghìn ngăn bằng dấu cách. Chỉ nối khi có căn cứ là tiền (đơn vị đồng đứng sau, từ so sánh / từ chỉ
 * tiền đứng trước, "mỗi vé" đứng sau, nằm trong khoảng giá), nên "2 vé 150000 mỗi vé", "lúc 21 30", "số 0900 000 101" không bị gộp.
 * Nhóm đầu đứng ngay sau "mua / lấy / đặt" là số lượng ("mua 2 150 000đ mỗi vé"), không gộp vào số tiền. */
const SPACED = /(?<![\d.,])(\d{1,3})((?:[   ]\d{3})+)(?![\d.,]|[   ]\d)/g;
const QTY_VERB = /(?<![a-z0-9])(?:mua|lay|dat|can|chon|book)\s*$/;
function joinSpaced(f: Folded): Folded {
  let s = "", last = 0;
  const map: number[] = [];
  const keep = (a: number, b: number) => { s += f.s.slice(a, b); map.push(...f.map.slice(a, b)); };
  for (const m of f.s.matchAll(SPACED)) {
    let start = m.index!;
    const end = start + m[0].length;
    const before = f.s.slice(Math.max(0, start - 40), start), after = f.s.slice(end);
    const money = /^\s*(?:dong|vnd|d)(?![a-z])/.test(after) || MONEY_AFTER.test(after) || OP_BEFORE.test(before) || MONEY_BEFORE.test(before)
      || RANGE_LEAD.test(before) || /(?:-|–|(?<![a-z0-9])(?:den|toi))\s*$/.test(before);
    if (!money) continue;
    if (QTY_VERB.test(before) && m[2].length > 4) start += m[1].length + 1;
    keep(last, start);
    for (let i = start; i < end; i++) if (!/[   ]/.test(f.s[i])) { s += f.s[i]; map.push(f.map[i]); }
    last = end;
  }
  if (last === 0) return f;
  keep(last, f.s.length);
  map.push(f.map[f.s.length]);
  return { s, map };
}

const opOf = (raw: string): PriceOp | "approx" => {
  if (SYM_OP[raw]) return SYM_OP[raw];
  const word = raw.replace(NEG_SHORT, "khong ");
  const is = (list: string) => new RegExp(`^(${list})$`).test(word);
  return is(GTE) ? "gte" : is(LTE) ? "lte" : is(LT) ? "lt" : is(EQ) ? "eq" : is(APPROX) ? "approx" : "gt";
};

/** Một lần nhắc tiền: số tiền, từ so sánh (null = không nói), phạm vi (mỗi vé / tổng / chưa rõ) và vị trí trên câu. */
export type PriceMention = { amount: number; op: PriceOp | "approx" | null; scope: "unit" | "total" | null;
  start: number; end: number; phraseStart: number; phraseEnd: number; inverted?: boolean;
  /** Có căn cứ là tiền nhưng chưa chắc số ("giá 500" viết liền, quá nhỏ): ví giữ cách so và hỏi số tiền. */
  unsure?: boolean };

export function findPriceMentions(text: string): { mentions: PriceMention[]; ranges: { lo: PriceMention; hi: PriceMention; loIn: boolean; hiIn: boolean }[];
  folded: Folded; /** Số có trong câu mà ví biết chắc không phải tiền (mã khách hàng, số thuê bao, "5GB", "2 vé"). */ notMoney: Set<number> } {
  const raw = text.normalize("NFC");
  const f = joinSpaced(foldWithMap(raw));
  const s = f.s;
  const out: PriceMention[] = [];
  const scopeAt = (start: number, end: number): PriceMention["scope"] => {
    const [ca, cb] = clauseOf(s, start);
    const before = s.slice(Math.max(ca, start - 40), start), after = s.slice(end, cb);
    if (PER_BEFORE.test(before) || PER_AFTER.test(after)) return "unit";
    return TOTAL.test(s.slice(ca, cb)) ? "total" : null;
  };
  /** Từ so sánh đứng ngay trước vị trí start (cùng vế câu), đã loại "tầng dưới / giường trên". */
  const opBefore = (start: number) => {
    const [ca] = clauseOf(s, start);
    const before = s.slice(Math.max(ca, start - 40), start);
    const ob = before.match(OP_BEFORE);
    if (!ob) return null;
    const word = ob[1] ?? ob[2];
    // "giường tầng dưới 450k": "dưới" chỉ vị trí, không phải so sánh.
    if (/^(tren|duoi)$/.test(word) && POSITION_BEFORE.test(before.slice(0, ob.index!))) return null;
    // "không được thấp hơn 500k" = ≥ 500k: phủ định nằm ngay trước từ so sánh (không phải "đúng" bị bỏ dấu thành "dung").
    const neg = before.slice(0, ob.index!).match(NEG_MODAL);
    const at = (i: number) => start - before.length + i;
    if (neg && !(neg[1] === "dung" && !/^đừng/i.test(raw.slice(f.map[at(neg.index!)], f.map[at(neg.index! + 4)])))) {
      return { word, index: neg.index!, before, negated: true };
    }
    return { word, index: ob.index!, before, negated: false };
  };
  const push = (amount: number, start: number, end: number, unsure = false) => {
    const [, cb] = clauseOf(s, start);
    const after = s.slice(end, cb);
    const found = opBefore(start);
    const before = found?.before ?? "";
    const ob = found ? { 1: found.word, index: found.index } : null;
    const oa = after.match(OP_AFTER);
    let op = ob ? opOf(ob[1]) : oa ? AFTER_OP[oa[1]] : null;
    if (found?.negated && op && op !== "approx") op = INVERT[op];
    let phraseStart = ob ? start - before.length + ob.index! : start, phraseEnd = oa ? end + oa[0].length : end;
    let inverted = false;
    if (op && op !== "approx") {
      const rb = ob ? before.slice(0, ob.index!).match(REFUSE_BEFORE) : null;
      const ra = after.slice(oa ? oa[0].length : 0).match(REFUSE_AFTER);
      if (rb || ra) {
        op = INVERT[op]; // "đúng 400k thì đừng lấy": không biểu diễn được "≠", để thiếu cách so cho người dùng chọn
        inverted = op !== "approx";
        if (rb) phraseStart = start - before.length + rb.index!;
        if (ra) phraseEnd = end + (oa ? oa[0].length : 0) + ra[0].length;
      }
    }
    out.push({ amount, op, scope: scopeAt(start, end), start, end, phraseStart, phraseEnd, ...(inverted ? { inverted } : {}),
      ...(unsure ? { unsure } : {}) });
  };
  /** Số viết liền không đơn vị ("500000", "125500"): là tiền khi có căn cứ trong câu, không dựa riêng vào số chữ số.
   * Trả "money" (nhận), "unsure" (có căn cứ là tiền nhưng số quá nhỏ, vd "giá 500": hỏi lại) hoặc null (không phải tiền). */
  const bareKind = (digits: string, start: number, end: number, prevEnd: number | null): "money" | "unsure" | "not" | null => {
    const [ca, cb] = clauseOf(s, start);
    const before = s.slice(Math.max(ca, start - 40), start), after = s.slice(end, cb);
    if ((BARE_UNIT_AFTER.test(after) && !MONEY_AFTER.test(after)) || ID_BEFORE.test(before)) return "not"; // 5GB, 2 vé, 21 giờ, 27/11; mã khách, số thuê bao
    if (/^0\d{5,}/.test(digits)) return "not";                               // số điện thoại, mã có số 0 đứng đầu
    const amount = Number(digits);
    const byOp = !!opBefore(start) || OP_AFTER.test(after), byKey = MONEY_BEFORE.test(before) || MONEY_AFTER.test(after);
    // Khoảng không đơn vị: "từ 100000 đến 150000", "100000-150000", "từ 425000 (trở lên) đến dưới 500000" (vế đầu cần vế sau, vế sau
    // nối với vế đầu đã nhận). "tổng từ 425000" bỏ lửng vẫn là tiền (câu có từ chỉ tiền); bộ đọc sẽ báo khoảng chưa trọn.
    const moneyClause = MONEY_IN.test(s.slice(ca, cb));
    const byRange = ((RANGE_LEAD.test(before) || moneyClause) && /^\s*(?:(?:tro len|tro di)\s+)?(?:-|–|den|toi|cho den)(?:\s*[^\s\d]+){0,3}?\s*\d/.test(after))
      || (RANGE_LEAD.test(before) && moneyClause);
    const joined = prevEnd !== null && RANGE_GAP.test(s.slice(prevEnd, start));
    if (!byOp && !byKey && !byRange && !joined) return null;
    if (amount >= 1000) return "money";
    return (byOp || byKey) && MONEY_IN.test(s.slice(ca, cb)) ? "unsure" : null;
  };
  const sharedSpans: [number, number][] = [];
  for (const m of s.matchAll(SHARED_UNIT)) {
    const unit = m[3];
    const a = parseVnd(`${m[1]} ${unit}`), b = parseVnd(`${m[2]} ${unit}`);
    if (!a || !b) continue;
    const start = m.index!, firstEnd = start + m[1].length, secondStart = start + m[0].indexOf(m[2], m[1].length);
    push(a, start, firstEnd);
    push(b, secondStart, start + m[0].length);
    sharedSpans.push([start, start + m[0].length]);
  }
  let prevBare: number | null = null;
  const notMoney = new Set<number>();
  for (const m of s.matchAll(AMOUNT)) {
    const [, digits, unit, , , curRaw] = m;
    let whole = m[0];
    const start = m.index!;
    // Bỏ dấu thì "đóng" (đóng tiền) trùng "đồng" (đơn vị): "2026 đóng tiền điện" không phải 2.026 đồng.
    const cur = curRaw && /^\s*dong$/.test(curRaw) && /^\s*đóng/i.test(raw.slice(f.map[start + whole.length - curRaw.length], f.map[start + whole.length]))
      ? undefined : curRaw;
    if (curRaw && !cur) whole = whole.slice(0, whole.length - curRaw.length);
    const end = start + whole.trimEnd().length;
    if (sharedSpans.some(([a, b]) => start >= a && start < b)) continue;
    const sep = /\d[.,]\d{3}(?!\d)/.test(digits);
    if (!unit && !cur && !sep) {
      // Không đơn vị: "2 vé", "21 giờ", "7 ngày", "2026" bị loại; "tổng đúng 500000", "giá <=70000" là tiền.
      if (!/^\d+$/.test(digits)) continue;
      const bareEnd = start + digits.length;
      const kind = bareKind(digits, start, bareEnd, prevBare);
      if (kind === "not") notMoney.add(Number(digits));
      if (!kind || kind === "not") continue;
      prevBare = bareEnd;
      push(Number(digits), start, bareEnd, kind === "unsure");
      continue;
    }
    if (/^0\d{8,}/.test(digits.replace(/[.,]/g, ""))) { notMoney.add(Number(digits.replace(/[.,]/g, ""))); continue; } // số điện thoại
    const amount = parseVnd(s.slice(start, end));
    if (!amount || (!unit && amount < 1000)) continue;
    push(amount, start, end);
  }
  out.sort((a, b) => a.start - b.start);
  // Khoảng: hai số liền nhau nối bằng "đến/-/và", có "từ/giữa/khoảng" đứng trước hoặc dùng gạch nối / "đến".
  // Mỗi đầu giữ từ so sánh của nó: "từ 425k đến dưới 500k" = [425k, 500k); "từ trên 400k tới 500k" = (400k, 500k].
  // Đầu dưới chỉ nhận >, ≥ (hoặc không có), đầu trên chỉ nhận <, ≤: "từ dưới 400k đến 500k" không phải khoảng, để bộ đọc hỏi.
  const ranges: { lo: PriceMention; hi: PriceMention; loIn: boolean; hiIn: boolean }[] = [];
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i], b = out[i + 1];
    const gap = s.slice(Math.max(a.end, a.phraseEnd), b.phraseStart);
    if (!RANGE_GAP.test(gap) || !(b.op === null || b.op === "approx" || b.op === "lt" || b.op === "lte")) continue;
    if (!(a.op === null || a.op === "approx" || a.op === "gt" || a.op === "gte") || a.inverted || b.inverted) continue;
    const lead = s.slice(Math.max(0, a.phraseStart - 20), a.phraseStart);
    const led = RANGE_LEAD.test(lead) || a.op === "approx";
    if (!led && !/^\s*(?:-|–|den|toi|cho den)\s*$/.test(gap)) continue; // "100k và 200k" không có "từ/giữa" thì không phải khoảng
    const m = lead.match(RANGE_LEAD);
    a.phraseStart = m ? a.phraseStart - (lead.length - m.index!) : a.phraseStart;
    ranges.push({ lo: a, hi: b, loIn: a.op !== "gt", hiIn: b.op !== "lt" });
    a.op = null; b.op = null;
    b.scope = a.scope = a.scope ?? b.scope;
    i++;
  }
  return { mentions: out, ranges, folded: f, notMoney };
}

/** Điều kiện giá đọc được: cond đủ (op + số) hoặc chỉ có số khi "tầm/khoảng" (chưa có cách so, thẻ hỏi). */
/** inverted: đọc từ vế từ chối ("đừng lấy vé dưới 400k" -> ≥ 400k), ví tô vàng để người dùng xem lại. */
/** unsure: có căn cứ là tiền nhưng chưa chắc số ("giá 500"): ví giữ cách so, để trống số tiền và hỏi. */
/** partial: vế giá còn phần bộ đọc chưa giải thích được (khoảng bỏ lửng "từ 425k", số tiền thừa cùng vế, phủ định hay ngoại lệ chưa hiểu):
 *  không coi phần đọc được là toàn bộ yêu cầu; ev là cả vế câu để nêu lại cho người dùng. */
export type PriceRead = { cond: PriceCond | { amountVnd: number }; scope: "unit" | "total" | null; stated: boolean; approx: boolean; ev: Evidence;
  inverted?: boolean; unsure?: boolean; partial?: Evidence };
export type PriceVerdict =
  | { kind: "none"; moneyWords: boolean }
  | { kind: "read"; items: PriceRead[]; /** Mức người dùng tự rút lại ("900k, à không, tối đa 800k"). */ retracted?: number[] }
  | { kind: "clarify"; reason: "multiple"; ev: Evidence; amounts: number[] };

/** Đọc mọi điều kiện giá trong câu gốc: toán tử, khoảng, phạm vi (mỗi vé / tổng). singleUnit: mua đúng một phần thì giá mỗi vé là tổng.
 * Không bao giờ tự đoán toán tử: số trơn để stated = false (ví hỏi lại hoặc tô vàng), "tầm/khoảng" để thiếu toán tử. */
export function readPrices(text: string, opts: { singleUnit?: boolean } = {}): PriceVerdict {
  const found = findPriceMentions(text);
  const folded = found.folded;
  const raw = text.normalize("NFC");
  const ev = (a: number, b: number) => evidence(raw, folded, a, b);
  let mentions = found.mentions;
  if (!mentions.length) return { kind: "none", moneyWords: MONEY_WORDS.test(folded.s) };
  // Câu sửa ý: có từ đính chính giữa hai mức -> bỏ các mức trước.
  for (let i = mentions.length - 1; i > 0; i--) {
    if (CORRECTION.test(folded.s.slice(mentions[i - 1].end, mentions[i].phraseStart))) { mentions = mentions.slice(i); break; }
  }
  const retracted = found.mentions.filter((m) => !mentions.includes(m)).map((m) => m.amount);
  const live = new Set(mentions);
  if (opts.singleUnit) for (const m of mentions) if (m.scope === "unit") m.scope = "total";
  type Item = PriceRead & { at: number; ps: number };
  const items: Item[] = [];
  const used = new Set<PriceMention>();
  for (const r of found.ranges) {
    if (!live.has(r.lo) || !live.has(r.hi)) continue;
    used.add(r.lo); used.add(r.hi);
    items.push({ cond: { op: "range", min: { amountVnd: r.lo.amount, inclusive: r.loIn }, max: { amountVnd: r.hi.amount, inclusive: r.hiIn } },
      scope: opts.singleUnit && r.lo.scope === "unit" ? "total" : r.lo.scope, stated: true, approx: false, ev: ev(r.lo.phraseStart, r.hi.phraseEnd), at: r.lo.start,
      ps: r.lo.phraseStart });
  }
  const rest = mentions.filter((m) => !used.has(m));
  // Cùng phạm vi: một vế dưới (>, ≥) và một vế trên (<, ≤) thành khoảng ("trên 100k nhưng dưới 150k", "không dưới 100k, không quá 150k").
  const lower = rest.filter((m) => m.op === "gt" || m.op === "gte"), upper = rest.filter((m) => m.op === "lt" || m.op === "lte");
  // Hai vế sát nhau ("mỗi vé trên 400k nhưng dưới 460k"): vế thiếu phạm vi lấy phạm vi của vế kia.
  const near = (a: PriceMention, b: PriceMention) => {
    const [x, y] = a.start < b.start ? [a, b] : [b, a];
    return /^[\s,]*(?:nhung|va|ma|con|,)?[\s,]*(?:phai\s+)?$/.test(folded.s.slice(x.end, y.phraseStart));
  };
  for (const lo of lower) {
    const hi = upper.find((u) => !used.has(u) && (u.scope === lo.scope || ((u.scope === null || lo.scope === null) && near(lo, u))));
    if (!hi || used.has(lo)) continue;
    lo.scope = hi.scope = lo.scope ?? hi.scope;
    used.add(lo); used.add(hi);
    const [a, b] = lo.start < hi.start ? [lo, hi] : [hi, lo];
    items.push({ cond: { op: "range", min: { amountVnd: lo.amount, inclusive: lo.op === "gte" }, max: { amountVnd: hi.amount, inclusive: hi.op === "lte" } },
      scope: lo.scope, stated: true, approx: false, ev: ev(a.phraseStart, b.phraseEnd), at: a.start, ps: a.phraseStart,
      ...(lo.inverted || hi.inverted ? { inverted: true } : {}),
      ...(lo.unsure || hi.unsure ? { unsure: true } : {}) });
  }
  for (const m of rest) {
    if (used.has(m)) continue;
    items.push({ cond: m.op && m.op !== "approx" ? { op: m.op, amountVnd: m.amount } : { amountVnd: m.amount }, scope: m.scope,
      stated: m.op !== null && m.op !== "approx", approx: m.op === "approx", ev: ev(m.phraseStart, m.phraseEnd), at: m.start, ps: m.phraseStart,
      ...(m.inverted ? { inverted: true } : {}), ...(m.unsure ? { unsure: true } : {}) });
  }
  items.sort((a, b) => a.at - b.at);
  // Nhiều mức: mức có từ so sánh là điều kiện; mức trơn còn lại là giá tham khảo ("vé 450k, tối đa 900k cho cả hai").
  // Mức "tầm/khoảng" đi cùng một điều kiện có từ so sánh cũng chỉ là giá tham khảo ("giá tầm 400k một vé, tổng tối đa 800k").
  let keep = items.some((x) => x.stated) ? items.filter((x) => x.stated) : items.some((x) => x.approx) ? items.filter((x) => x.approx) : items;
  keep = [...new Map(keep.map((x) => [`${x.scope}|${JSON.stringify(x.cond)}`, x])).values()];
  // Phần chưa giải thích được trong vế giá (xem PriceRead.partial). Chỉ xét trong cùng vế câu để "vé 450k, tối đa 900k cho cả hai"
  // (giá tham khảo ở vế khác) vẫn đọc như trước.
  const s = folded.s;
  const isOpen = (y: Item) => !("op" in y.cond) && !y.approx && RANGE_OPEN.test(s.slice(Math.max(clauseOf(s, y.at)[0], y.ps - 12), y.ps));
  for (const x of keep) {
    const [ca, cb] = clauseOf(s, x.at);
    const sameClause = (y: Item) => y.at >= ca && y.at < cb;
    const fits = (y: Item) => y.scope === x.scope || y.scope === null || x.scope === null;
    // Mức bị bỏ: cùng vế câu, hoặc là đầu "từ X" bỏ lửng ở bất kỳ đâu (không bao giờ là giá tham khảo).
    const left = items.filter((y) => !keep.includes(y) && !y.approx && fits(y) && (sameClause(y) || isOpen(y))
      && !keep.some((k) => JSON.stringify(k.cond) === JSON.stringify(y.cond)));
    const neg = NEG_LEFT.test(s.slice(Math.max(ca, x.ps - 30), x.ps));
    const except = EXCEPTION.test(s.slice(ca, cb));
    if (isOpen(x) || left.length || neg || except) {
      const spans = [x, ...left].map((y) => clauseOf(s, y.at));
      x.partial = ev(Math.min(...spans.map((p) => p[0])), Math.max(...spans.map((p) => p[1])));
    }
  }
  // Một mức chưa rõ phạm vi đi cùng một mức đã rõ: mức còn lại là phạm vi kia ("2 vé đúng 150k, tổng tối đa 300k").
  const nulls = keep.filter((x) => x.scope === null);
  if (keep.length === 2 && nulls.length === 1) {
    const other = keep.find((x) => x.scope !== null)!;
    nulls[0].scope = other.scope === "unit" ? "total" : opts.singleUnit ? "total" : "unit";
  }
  const byScope = new Map<string, Item[]>();
  for (const x of keep) byScope.set(String(x.scope), [...(byScope.get(String(x.scope)) ?? []), x]);
  for (const list of byScope.values()) {
    if (list.length > 1) {
      const amounts = list.flatMap((x) => "op" in x.cond && x.cond.op === "range" ? [x.cond.min.amountVnd, x.cond.max.amountVnd] : [(x.cond as { amountVnd: number }).amountVnd]);
      return { kind: "clarify", reason: "multiple", ev: list[0].ev, amounts };
    }
  }
  return { kind: "read", items: keep.map((x) => ({ cond: x.cond, scope: x.scope, stated: x.stated, approx: x.approx, ev: x.ev,
    ...(x.inverted ? { inverted: true } : {}), ...(x.unsure ? { unsure: true } : {}), ...(x.partial ? { partial: x.partial } : {}) })),
    ...(retracted.length ? { retracted } : {}) };
}

/** "từ 425k" / "giữa 400k" bỏ lửng: mới có một đầu của khoảng. */
const RANGE_OPEN = /(?<![a-z0-9])(?:tu|giua)\s*$/;
/** Phủ định còn sót ngay trước cụm giá (chưa được đọc thành từ so sánh hay vế từ chối): "không phải tầm…", "chưa chắc dưới…". */
const NEG_LEFT = /(?<![a-z0-9])(?:khong|ko|chang|cam|chua|tru)(?:\s+[a-z0-9]+)?\s*$/;
/** Ngoại lệ, lựa chọn khác trong cùng vế giá: "dưới 300k hoặc trên 500k", "tối đa 500k trừ khi…". */
const EXCEPTION = /(?<![a-z0-9])(?:hoac|tru khi|ngoai tru|tru phi|tru truong hop|neu khong|ngoai le|ke ca khi)(?![a-z0-9])/;

/** Từ so sánh đứng trước cụm tiền bằng chữ đầu tiên ("tối đa năm trăm nghìn" -> lte); không có thì undefined. */
function opBeforeMoneyWords(text: string): PriceOp | "approx" | undefined {
  const s = foldWithMap(text.normalize("NFC")).s;
  const m = MONEY_WORDS.exec(s);
  if (!m) return undefined;
  // Lùi về đầu cụm số bằng chữ ("năm trăm nghìn"), rồi xét từ so sánh ngay trước đó trong cùng vế câu.
  let at = m.index;
  const head = s.slice(0, at).match(/(?:(?:mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi|tram|linh|le|\d+)\s+)+$/);
  if (head) at -= head[0].length;
  const [ca] = clauseOf(s, at);
  const ob = s.slice(Math.max(ca, at - 40), at).match(OP_BEFORE);
  return ob ? opOf(ob[1] ?? ob[2]) : undefined;
}

// ---------------------------------------------------------------- Tuyến xe

type CityMention = { city: City; start: number; end: number; role: "origin" | "destination" | null; negated: boolean };

const ROLE_ORIGIN = new Set(["tu"]);
// "về" chỉ nhận khi có dấu: bỏ dấu thì trùng "vé" ("2 vé TP.HCM - Đà Lạt"). "ra/lên/xuống/vào" chỉ nhận sau "đi".
const ROLE_DEST = new Set(["di", "den", "toi"]);
const ROLE_DEST_AFTER_DI = new Set(["ve", "ra", "vao", "len", "xuong"]);
const NEGATION = /(?<![a-z0-9])(khong|chang|dung|tru|khong phai|thay vi|khong muon)(?![a-z0-9])/;
const MULTI_LEG = /(?<![a-z0-9])(trung chuyen|noi chuyen|doi xe|khu hoi|ca di lan ve|ca di va ve|roi ve lai|chieu ve|roi di tiep|di tiep)(?![a-z0-9])/;

/** Tìm tên thành phố trong câu bằng bộ tra bí danh của dịch vụ vé xe, kèm vai trò (từ X = điểm đi, đi/đến Y = điểm đến). */
export function findCityMentions(text: string): { mentions: CityMention[]; multiLeg: boolean } {
  const t = text.normalize("NFC");
  const toks = [...t.matchAll(/[\p{L}\p{N}]+(?:\.[\p{L}\p{N}]+)*/gu)].map((m) => ({ w: m[0], f: deaccent(m[0]), start: m.index!, end: m.index! + m[0].length }));
  const mentions: CityMention[] = [];
  for (let i = 0; i < toks.length; i++) {
    let hit: { city: City; j: number } | null = null;
    for (let j = Math.min(toks.length - 1, i + 4); j >= i; j--) {
      const city = resolveCity(t.slice(toks[i].start, toks[j].end));
      if (city) { hit = { city, j }; break; }
    }
    if (!hit) continue;
    const prev = toks[i - 1]?.f, prev2 = toks[i - 2]?.f, prevRaw = toks[i - 1]?.w.toLowerCase().normalize("NFC");
    const back = toks.slice(Math.max(0, i - 3), i).map((x) => x.f).join(" ");
    let role: CityMention["role"] = null;
    if (prev && ROLE_ORIGIN.has(prev)) role = "origin";
    else if (prev && (ROLE_DEST.has(prev) || prevRaw === "về" || (ROLE_DEST_AFTER_DI.has(prev) && prev2 === "di"))) role = "destination";
    // Tên trong vế phủ định ("không đi Nha Trang", "trừ Đà Lạt") không phải tuyến người dùng chọn.
    mentions.push({ city: hit.city, start: toks[i].start, end: toks[hit.j].end, role, negated: NEGATION.test(back) });
    i = hit.j;
  }
  // "X đi Y", "X - Y", "X → Y": thành phố đứng trước, không có vai trò, nối với thành phố sau bằng mũi tên hoặc "đi/đến".
  for (let k = 0; k + 1 < mentions.length; k++) {
    const a = mentions[k], b = mentions[k + 1];
    const gap = deaccent(t.slice(a.end, b.start)).trim();
    if (a.role === null && /^(di|den|toi|ve|ra|->|→|-|–|—)$/.test(gap)) { a.role = "origin"; if (b.role === null) b.role = "destination"; }
  }
  return { mentions, multiLeg: MULTI_LEG.test(deaccent(t)) };
}

// ---------------------------------------------------------------- Ghế cạnh nhau, combo, gia hạn

type Tri = { kind: "require" | "not_required" | "forbid" | "unclear" | "unsupported" | "none"; ev?: Evidence };

function findIn(text: string, re: RegExp): Evidence | undefined {
  const f = foldWithMap(text.normalize("NFC"));
  const m = f.s.match(re);
  return m ? evidence(text.normalize("NFC"), f, m.index!, m.index! + m[0].length) : undefined;
}

// "ngồi chung một hàng/xe" là cùng hàng, cùng chuyến, không phải cạnh nhau.
const ADJ = "ngoi canh nhau|ngoi sat nhau|ngoi gan nhau|canh nhau|lien nhau|ke nhau|sat nhau|sat ben nhau|ke ben nhau|ngoi canh|ngoi chung(?!\\s+(?:mot\\s+|1\\s+)?(?:hang|day|tang|xe|phong|rap|chuyen|suat))|gan nhau|lien ke";
/**
 * Ghế/giường cạnh nhau. Xét từ phủ định đứng trước (tối đa vài từ, cùng vế câu) và đuôi "cũng được":
 *  "cạnh nhau" -> bắt buộc; "không cần / không bắt buộc / không phải (ngồi) cạnh nhau", "... cũng được" -> không bắt buộc;
 *  "không / đừng (xếp) cạnh nhau", "ngồi riêng" -> yêu cầu KHÔNG kề nhau (ví chưa hỗ trợ, hỏi lại);
 *  "đừng xếp xa nhau" (phủ định kép) -> hỏi gọn. "Cùng hàng", "cùng tầng", "cạnh cửa sổ" không phải cạnh nhau.
 */
export function readAdjacent(text: string): Tri {
  const t = text.normalize("NFC"), f = foldWithMap(t), s = f.s;
  const unclear = s.match(/(?<![a-z0-9])(dung|khong|tranh)\s+(xep\s+|de\s+|ngoi\s+)?([a-z0-9]+\s+){0,2}(xa nhau|cach xa|tach xa)(?![a-z0-9])/);
  if (unclear) return { kind: "unclear", ev: evidence(t, f, unclear.index!, unclear.index! + unclear[0].length) };
  for (const m of s.matchAll(new RegExp(`${W}(${ADJ})${E}`, "g"))) {
    const at = m.index!, endAt = at + m[0].length;
    const [ca, cb] = clauseOf(s, at);
    // Tối đa 4 từ đứng ngay trước, lấy đúng đoạn trong chuỗi để vị trí trích không lệch.
    const pre = s.slice(ca, at).trimEnd();
    const wm = pre.match(/(?:\S+\s+){0,3}\S+$/);
    const words = wm ? wm[0] : "";
    const wordsStart = ca + (wm ? wm.index! : pre.length);
    const neg = words.match(/(?<![a-z0-9])(khong|dung|chang|khoi)(?:\s+(can|bat buoc|nhat thiet|phai|muon|duoc))?(?:\s+[a-z0-9]+){0,2}$/);
    const tail = s.slice(endAt, cb);
    const okAfter = /^\s*(thi\s+)?(cung duoc|cung ok|cung khong sao|hay khong cung duoc|hay khong cung|hay khong deu duoc)/.test(tail);
    // "cạnh nhau nếu được", "… là tốt nhất": mong muốn, chưa rõ có bắt buộc không -> hỏi gọn.
    const wish = /^\s*(thi\s+)?(neu duoc|neu co the|neu con|cang tot|la tot nhat|thi tot|thi hay|duoc thi tot)/.test(tail);
    const from = neg ? wordsStart + neg.index! : at;
    const ev = evidence(t, f, Math.max(ca, from), endAt);
    if (neg) {
      const soft = neg[2] && neg[2] !== "muon" && neg[2] !== "duoc";
      return soft || okAfter ? { kind: "not_required", ev } : { kind: "unsupported", ev };
    }
    return okAfter ? { kind: "not_required", ev } : wish ? { kind: "unclear", ev } : { kind: "require", ev };
  }
  const sep = s.match(/(?<![a-z0-9])(ngoi rieng|tach rieng|ngoi xa nhau|ngoi cach nhau|cach xa nhau|xa nhau)(\s+(thi\s+)?(cung duoc|cung ok|cung khong sao))?(?![a-z0-9])/);
  if (sep) return { kind: sep[2] ? "not_required" : "unsupported", ev: evidence(t, f, sep.index!, sep.index! + sep[0].length) };
  return { kind: "none" };
}

/** Combo khi mua vé phim. */
export function readCombo(text: string): Tri {
  const allow = findIn(text, new RegExp(`${W}(co combo cung duoc|combo cung duoc|co hay khong (co )?combo cung duoc|khong bat buoc (co |mua |lay )?combo|khong can bo combo|combo (thi )?tuy|kem combo cung duoc)${E}`));
  if (allow) return { kind: "not_required", ev: allow };
  const exception = findIn(text, new RegExp(`${W}(khong|dung|khoi|bo)\\s+(lay |mua |them |kem )?combo[^.;!?]{0,25}(tru khi|neu|tru)${E}`));
  if (exception) return { kind: "unsupported", ev: exception };
  const no = findIn(text, new RegExp(`${W}((khong|dung|khoi|bo|mien)\\s+(can\\s+)?(lay\\s+|mua\\s+|them\\s+|kem\\s+|an\\s+)?(combo|bap nuoc|bap|nuoc ngot|do an)|(combo|bap nuoc)\\s+(thi\\s+)?(khong can|khoi|thoi|khong lay|khong mua)|chi (mua|lay|dat) ve( thoi)?|(mua|lay) ve thoi|chi ve thoi)${E}`));
  if (no) return { kind: "forbid", ev: no };
  const buy = findIn(text, new RegExp(`${W}((mua|lay|them|kem|dat)\\s+(them\\s+)?((1|mot|hai|2)\\s+)?(combo|bap nuoc|bap)|co combo)${E}`));
  if (buy) return { kind: "unsupported", ev: buy };
  return findIn(text, new RegExp(`${W}(combo|bap nuoc)${E}`)) ? { kind: "unclear", ev: findIn(text, new RegExp(`${W}(combo|bap nuoc)${E}`)) } : { kind: "none" };
}

/** Gia hạn gói data. "dùng 7 ngày" chỉ là thời hạn. */
export function readRenew(text: string): Tri {
  const conditional = findIn(text, new RegExp(`${W}(chi gia han neu|gia han (thi |phai )?hoi|hoi (toi |minh |em )?truoc khi gia han|neu gia han thi hoi)${E}`));
  if (conditional) return { kind: "unsupported", ev: conditional };
  const allow = findIn(text, new RegExp(`${W}(khong can tat (tu dong |tu )?gia han|gia han cung duoc|tu gia han cung duoc)${E}`));
  if (allow) return { kind: "unsupported", ev: allow };
  const no = findIn(text, new RegExp(`${W}((khong|dung|chua|tat|khoi)\\s+(tu dong\\s+|tu\\s+)?(gia han|dang ky lai|mua lai|renew)|mua (mot|1) lan|het (goi |data )?(thi )?(dung|thoi|ngung|nghi)|dung khi het)${E}`));
  if (no) return { kind: "forbid", ev: no };
  const yes = findIn(text, new RegExp(`${W}(tu (dong )?gia han|gia han tu dong|het (goi )?(thi )?tu (mua|dang ky) (tiep|lai)|tu dong mua lai|gia han (moi|hang) (thang|tuan))${E}`));
  if (yes) return { kind: "require", ev: yes };
  return { kind: "none" };
}

// ---------------------------------------------------------------- Áp vào bản nháp

const MISSING_ALIASES: Record<string, string[]> = {
  budget: ["budget", "budget_text", "budget.amountVnd", "budget.op", "unitPrice", "pendingPrice"], origin: ["origin", "origin_text"], destination: ["destination", "destination_text"],
  seatsAdjacent: ["seatsAdjacent"], noCombo: ["noCombo", "combo", "combo_text"], autoRenew: ["autoRenew", "renew", "renew_text"],
};

/** Cách hiểu của AI có giữ nguyên phần ví đọc chắc không: cùng cận (số, chiều, gồm biên hay không); số trơn / "từ X" thì AI phải dùng X
 *  làm đầu dưới hoặc mức "=". Dùng để quyết định có đề xuất cách hiểu của AI khi ví chỉ đọc được một phần. */
function compatible(code: PriceRead["cond"], ai: PriceCond): boolean {
  type B = { a: number; inc: boolean } | undefined;
  const ends = (c: PriceCond): { lo: B; hi: B } => c.op === "range"
    ? { lo: { a: c.min.amountVnd, inc: c.min.inclusive }, hi: { a: c.max.amountVnd, inc: c.max.inclusive } }
    : { lo: c.op === "gt" || c.op === "gte" || c.op === "eq" ? { a: c.amountVnd, inc: c.op !== "gt" } : undefined,
        hi: c.op === "lt" || c.op === "lte" || c.op === "eq" ? { a: c.amountVnd, inc: c.op !== "lt" } : undefined };
  const same = (x: B, y: B) => !x || (!!y && x.a === y.a && x.inc === y.inc);
  if (!("op" in code)) { const e = ends(ai); return e.lo?.a === code.amountVnd; }
  if (code.op !== "range" && code.op === "eq") return ai.op === "eq" && ai.amountVnd === code.amountVnd;
  const c = ends(code as PriceCond), a = ends(ai);
  return same(c.lo, a.lo) && same(c.hi, a.hi);
}

export function applyIntent(draft: Draft, text: string): Draft & { intent: IntentReport } {
  const c = { ...draft.conditions };
  const service = draft.service;
  const report: IntentReport = { checks: [], clarify: {}, corrections: [], defaults: [] };
  const missing = new Set(draft.missing), assumptions = new Set(draft.assumptions);
  const choices = { ...(draft.choices ?? {}) };
  const settled = (field: string) => { for (const k of MISSING_ALIASES[field] ?? [field]) missing.delete(k); };
  const unassume = (field: string) => { for (const k of [...assumptions]) if (k === field || k.startsWith(`${field}.`)) assumptions.delete(k); };
  const ask = (field: string, cl: Clarify) => { settled(field); missing.add(field); report.clarify[field] = cl; };
  const check = (x: IntentCheck) => report.checks.push(x);
  if (!service) return { ...draft, intent: report };

  // ---- Điều kiện giá (core/price.ts). Xe/phim: tổng đơn (budget) và/hoặc mỗi vé (unitPrice); data: giá gói; điện/nước: hạn mức tùy chọn.
  // Câu gốc là căn cứ: AI đọc khác thì sửa theo câu và báo ngắn. Không bao giờ tự đoán toán tử: "tầm/khoảng" để trống cách so và hỏi;
  // "đúng / không dưới / trên / khoảng giá" cho nhiều vé mà không nói mỗi vé hay tổng thì hỏi (pendingPrice).
  const isBill = service === "electricity" || service === "water";
  const ticket = service === "bus" || service === "movie";
  const qty = typeof c.quantity === "number" ? c.quantity : undefined;
  const PRICE_FIELDS = ["budget", "unitPrice", "pendingPrice"] as const;
  type PriceField = (typeof PRICE_FIELDS)[number];
  const ai: Partial<Record<PriceField, unknown>> = Object.fromEntries(PRICE_FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));
  const fieldName = (k: PriceField) => k === "unitPrice" ? "Giá mỗi vé" : k === "pendingPrice" ? "Giá"
    : service === "mobile_data" ? "Giá gói" : isBill ? "Hạn mức" : "Ngân sách";
  const show = (v: unknown) => {
    const x = v as { op?: string; amountVnd?: number } | undefined;
    if (!x) return "trống";
    const ok = PriceCond.safeParse(x);
    return ok.success ? priceLabel(ok.data) : x.amountVnd ? `${formatVnd(x.amountVnd)} (chưa rõ cách so)` : "chưa đủ";
  };
  /** Điều kiện chưa đọc chắc: giữ cách so đã hiểu, bỏ số tiền, để Zod chặn xác nhận tới khi người dùng chốt trên thẻ. */
  const opOnly = (v: unknown): Record<string, unknown> => {
    const x = v as { op?: string; min?: { inclusive?: boolean }; max?: { inclusive?: boolean } } | undefined;
    if (!x?.op) return {};
    return x.op === "range" ? { op: "range", min: { inclusive: x.min?.inclusive ?? true }, max: { inclusive: x.max?.inclusive ?? true } } : { op: x.op };
  };
  /** Số tiền AI đọc có xuất hiện nguyên văn trong câu không ("500000", "500.000", "500,000"), kể cả ở chỗ bộ đọc chưa nhận là tiền. */
  const amountsOf = (v: unknown): number[] => {
    const x = v as { amountVnd?: number; min?: { amountVnd?: number }; max?: { amountVnd?: number } } | undefined;
    return [x?.amountVnd, x?.min?.amountVnd, x?.max?.amountVnd].filter((n): n is number => typeof n === "number");
  };
  const inText = (n: number) => {
    const plain = String(n), grouped = plain.replace(/\B(?=(\d{3})+(?!\d))/g, "[.,\\s]");
    return new RegExp(`(?<![\\d.,])(?:${plain}|${grouped})(?!\\d)`).test(text);
  };
  const pv = readPrices(text, { singleUnit: ticket && qty === 1 });
  /** Số tiền ví đã đọc được trong câu (kể cả mức tham khảo bị bỏ). */
  // Số tiền ví dùng trong cách đọc của mình, cộng số ví biết chắc không phải tiền (mã khách hàng, số thuê bao...: AI lấy nhầm thì
  // vẫn sửa như trước). AI dùng một số có trong câu ngoài tập này (kể cả mức ví đọc thấy rồi bỏ) là dấu hiệu ví đọc thiếu.
  const scan = findPriceMentions(text);
  const readAmounts = new Set([...(pv.kind === "read" ? [...pv.items.flatMap((it) => amountsOf(it.cond)), ...(pv.retracted ?? [])] : []), ...scan.notMoney]);
  /** Số tiền có trong câu: viết nguyên số, hoặc là một mức ví đã thấy ("450k", "1 triệu 2"). */
  const inSentence = (n: number) => inText(n) || scan.mentions.some((m) => m.amount === n);
  /** Số có trong câu mà bộ đọc không nhận ra là tiền (cũng không biết chắc là số khác): dấu hiệu ví đọc thiếu một vế. */
  const unseen = (n: number) => inText(n) && !scan.mentions.some((m) => m.amount === n) && !scan.notMoney.has(n);
  /** Tên đại lượng trong câu đề xuất: "425.000đ ≤ tổng < 500.000đ". */
  const noun = (k: PriceField) => k === "unitPrice" ? "mỗi vé" : k === "pendingPrice" ? "giá"
    : service === "mobile_data" ? "giá gói" : isBill ? "tổng hóa đơn" : "tổng";
  /** Vế chưa trọn mà chưa có đề xuất đáng tin: giữ phần chắc chắn ("từ 425k" -> khoảng có đầu dưới 425k, đầu trên để trống),
   *  còn lại chỉ giữ cách so; luôn chưa đủ để xác nhận. */
  const partialDraft = (it: PriceRead): PriceDraft => {
    if (!("op" in it.cond)) return { op: "range", min: { amountVnd: it.cond.amountVnd, inclusive: true }, max: { inclusive: true } };
    return opOnly(it.cond) as PriceDraft;
  };
  const dropAll = () => { for (const k of PRICE_FIELDS) delete c[k]; unassume("budget"); unassume("unitPrice"); unassume("pendingPrice"); };
  if (pv.kind === "read") {
    const next: Partial<Record<PriceField, { item: PriceRead; value: PriceRead["cond"] }>> = {};
    let perUnitAsk: PriceRead | null = null;
    for (const it of pv.items) {
      const op = "op" in it.cond ? it.cond.op : null;
      const field: PriceField | null = !ticket ? (it.scope === "unit" ? null : "budget")
        : qty === 1 || it.scope === "total" ? "budget"
        : it.scope === "unit" ? "unitPrice"
        // Chưa rõ phạm vi, nhiều vé: "tối đa / dưới / số trơn" là tổng đơn như trước; "đúng / trên / không dưới / khoảng" thì hỏi.
        : !it.stated || op === "lt" || op === "lte" ? "budget" : "pendingPrice";
      if (!field) { perUnitAsk = it; continue; }
      // Số trơn ("900k"): mặc định ≤ nhưng tô vàng để người dùng xem lại, không coi như đã hiểu cách so.
      next[field] = { item: it, value: it.unsure ? opOnly(it.cond) as PriceRead["cond"]
        : it.stated || it.approx ? it.cond : { op: "lte", amountVnd: (it.cond as { amountVnd: number }).amountVnd } };
    }
    settled("budget"); // trước các câu hỏi bên dưới (ask đặt lại trường cần hỏi vào missing)
    for (const k of PRICE_FIELDS) {
      const want = next[k];
      unassume(k);
      if (!want) {
        const aiValid = PriceCond.safeParse(ai[k]);
        if (aiValid.success && amountsOf(aiValid.data).some((n) => inSentence(n) && !readAmounts.has(n))) {
          // AI đọc một điều kiện từ số tiền có trong câu mà ví không dùng: không âm thầm bỏ, hỏi kèm cách hiểu của AI.
          c[k] = opOnly(aiValid.data);
          unassume(k);
          ask(k, { question: `Ví chưa đọc chắc ${fieldName(k).toLowerCase()} trong câu (AI đọc: ${priceSentence(aiValid.data, noun(k))}): kiểm tra rồi chọn`,
            ...(k !== "pendingPrice" ? { suggest: { label: `Dùng ${priceSentence(aiValid.data, noun(k))}`, value: aiValid.data } } : {}) });
          check({ field: k, status: "clarify", ai: ai[k], value: c[k], note: "ai_extra" });
          continue;
        }
        if (ai[k] !== undefined) {
          delete c[k];
          check({ field: k, status: "corrected", ai: ai[k], value: undefined, note: "AI đặt sai phạm vi giá" });
          report.corrections.push({ field: k, message: `Bỏ ${fieldName(k).toLowerCase()} ${show(ai[k])} (câu không nói vậy)` });
        }
        continue;
      }
      const { item, value } = want;
      // AI dùng một số có trong câu mà bộ đọc không nhận ra là tiền: phần ví đọc được có thể chỉ là một vế. Không ghi đè cách hiểu của AI
      // bằng một vế. Số ví đã thấy và có lý do bỏ (giá tham khảo, mức người dùng rút lại) thì vẫn sửa theo câu như trước.
      const aiValid = PriceCond.safeParse(ai[k]);
      const aiExtra = aiValid.success && JSON.stringify(aiValid.data) !== JSON.stringify(value) && amountsOf(aiValid.data).some(unseen);
      if ((item.partial || aiExtra) && !item.unsure) {
        // Vế giá chưa đọc trọn: chưa chốt. Đề xuất cách hiểu của AI khi khớp phần ví đọc được và số có trong câu; không thì để người dùng
        // nhập phần còn thiếu. Trường để ở dạng chưa đủ (giữ cách so / cận đã biết, bỏ số) để route xác nhận chặn tới khi người dùng chốt.
        const ev = item.partial ?? item.ev;
        const proposal = aiValid.success && amountsOf(aiValid.data).every(inSentence) && compatible(item.cond, aiValid.data) ? aiValid.data : null;
        c[k] = proposal ? opOnly(proposal) : partialDraft(item);
        unassume(k);
        ask(k, proposal
          ? { question: `“${ev.text}”: ví chưa đọc trọn điều kiện giá. Cách hiểu đề xuất ${priceSentence(proposal, noun(k))}: bấm dùng nếu đúng, hoặc sửa tại ô`,
            suggest: { label: `Dùng ${priceSentence(proposal, noun(k))}`, value: proposal } }
          : { question: `“${ev.text}”: ví chưa đọc trọn điều kiện giá. Nhập đủ điều kiện (cách so, số tiền, các cận) tại ô` });
        check({ field: k, status: "clarify", ai: ai[k], value: c[k], evidence: ev, note: "partial" });
        continue;
      }
      const same = ai[k] !== undefined && JSON.stringify(ai[k]) === JSON.stringify(value);
      c[k] = value;
      if (same) check({ field: k, status: item.stated ? "verified" : "unverified", ai: ai[k], value, evidence: item.ev });
      else if (item.unsure) check({ field: k, status: "clarify", ai: ai[k], value, evidence: item.ev, note: "amount_unsure" });
      else {
        check({ field: k, status: "corrected", ai: ai[k], value, evidence: item.ev });
        report.corrections.push({ field: k, message: `${fieldName(k)} “${item.ev.text}”: ${show(value)}${ai[k] !== undefined ? ` (AI: ${show(ai[k])})` : ""}` });
      }
      if ((!item.stated && !item.approx) || item.inverted) assumptions.add(k);
      if (item.inverted && same) report.corrections.push({ field: k, message: `${fieldName(k)} “${item.ev.text}”: hiểu là ${show(value)}` });
      if (item.unsure) {
        // "giá 500": có căn cứ là tiền nhưng số quá nhỏ để chắc (thiếu "k / nghìn"?). Giữ cách so, hỏi số tiền; gợi ý theo AI hoặc × 1.000.
        const raw = (item.cond as { amountVnd: number }).amountVnd;
        const guess = ai[k] !== undefined && PriceCond.safeParse(ai[k]).success ? ai[k] as PriceCond
          : "op" in item.cond && item.cond.op !== "range" ? { op: item.cond.op, amountVnd: raw * 1000 } : null;
        ask(k, { question: `“${item.ev.text}”: chưa rõ số tiền (thiếu đơn vị?). Nhập số tiền đầy đủ`,
          ...(guess ? { suggest: { label: `Dùng ${priceLabel(guess)}`, value: guess } } : {}) });
      } else if (item.approx) {
        const amount = (value as { amountVnd: number }).amountVnd;
        ask(k, { question: `“${item.ev.text}” là giá ước chừng: chọn cách so (<, ≤, =, ≥, >)`,
          suggest: { label: `Dùng ≤ ${formatVnd(amount)}`, value: { op: "lte", amountVnd: amount } } });
      } else if (k === "pendingPrice") {
        ask("pendingPrice", { question: `“${item.ev.text}”: áp cho mỗi vé hay tổng tiền?` });
      }
    }
    if (perUnitAsk) {
      if (!c.budget) {
        ask("budget", { question: `“${perUnitAsk.ev.text}” là giá từng phần: nhập ${isBill ? "hạn mức tổng" : "giá gói"}` });
      }
      check({ field: "budget", status: "clarify", evidence: perUnitAsk.ev, note: "per_unit" });
    }
  } else if (pv.kind === "clarify") {
    dropAll();
    if (isBill) c.budget = { op: (ai.budget as { op?: PriceOp } | undefined)?.op ?? "lte" } as never; // giữ hạn mức đã bật nhưng chưa có số
    ask("budget", { question: `Nhiều mức tiền (${pv.amounts.map(formatVnd).join(", ")}): chọn điều kiện giá` });
    check({ field: "budget", status: "clarify", evidence: pv.ev, note: pv.reason });
  } else if (Object.keys(ai).length) {
    const seen = (Object.keys(ai) as PriceField[]).some((k) => amountsOf(ai[k]).some(inText));
    // Tiền bằng chữ ("tối đa năm trăm nghìn"): bộ đọc không đọc được số. Cách so AI đọc khớp từ so sánh trong câu (hoặc câu không có
    // từ so sánh và AI dùng ≤ như quy ước số trơn) thì giữ như trước, tô vàng; điện/nước thì vẫn hỏi vì hạn mức là tùy chọn.
    const wordOp = pv.moneyWords ? opBeforeMoneyWords(text) : undefined;
    const agrees = (v: unknown) => {
      const op = (v as { op?: string } | undefined)?.op;
      return PriceCond.safeParse(v).success && (wordOp ? op === wordOp : op === "lte");
    };
    if (pv.moneyWords && !seen && !isBill && (Object.keys(ai) as PriceField[]).every((k) => k !== "pendingPrice" && agrees(ai[k]))) {
      for (const k of Object.keys(ai) as PriceField[]) { check({ field: k, status: "unverified", ai: ai[k], value: ai[k] }); assumptions.add(k); }
    } else if (pv.moneyWords || seen) {
      // Câu có nói tiền (bằng chữ, hoặc số AI đọc có trong câu) nhưng bộ đọc chưa chắc cách so / số / phạm vi: không âm thầm bỏ,
      // không tự đặt ≤. Giữ cách so AI đọc, để trống số tiền (chưa xác nhận được), gợi ý đúng điều kiện AI đọc để bấm một lần.
      for (const k of Object.keys(ai) as PriceField[]) {
        const valid = PriceCond.safeParse(ai[k]);
        c[k] = opOnly(ai[k]);
        unassume(k);
        ask(k, { question: `Chưa đọc chắc điều kiện giá trong câu${valid.success ? ` (AI đọc: ${priceLabel(valid.data)})` : ""}: kiểm tra rồi chọn`,
          ...(valid.success && k !== "pendingPrice" ? { suggest: { label: `Dùng ${priceLabel(valid.data)}`, value: valid.data } } : {}) });
        check({ field: k, status: "clarify", ai: ai[k], value: c[k], note: "ai_unverified" });
      }
    } else {
      // Câu không có số tiền hay từ chỉ tiền nào: AI tự thêm. Không coi là lời dặn.
      dropAll();
      for (const k of Object.keys(ai) as PriceField[]) {
        check({ field: k, status: "corrected", ai: ai[k], value: undefined, note: "AI tự thêm điều kiện giá" });
        report.corrections.push({ field: k, message: `Bỏ ${fieldName(k).toLowerCase()} ${show(ai[k])} AI tự thêm` });
      }
      if (!isBill) missing.add("budget");
    }
  } else if (pv.moneyWords && isBill) {
    // Điện/nước: câu có nói tiền bằng chữ mà AI không đọc ra hạn mức. Không coi là "không đặt điều kiện": hỏi trước khi xác nhận.
    c.budget = {};
    ask("budget", { question: "Câu có nói số tiền nhưng chưa đọc được điều kiện: nhập hạn mức tại ô (muốn bỏ thì sửa câu rồi Phân tích lại)" });
    check({ field: "budget", status: "clarify", note: "money_words" });
  } else check({ field: "budget", status: "not_mentioned" });

  // ---- Tuyến xe
  if (service === "bus") {
    const { mentions, multiLeg } = findCityMentions(text);
    const live = mentions.filter((m) => !m.negated);
    const pick = (role: "origin" | "destination") => [...new Map(live.filter((m) => m.role === role).map((m) => [m.city.id, m])).values()];
    const cityChoices = cities.map((x) => ({ id: x.name, label: x.name }));
    if (multiLeg) {
      for (const key of ["origin", "destination"] as const) unassume(key);
      delete c.destination; choices.destination = cityChoices;
      ask("destination", { question: "Nhiều chặng (khứ hồi, trung chuyển): chọn một chặng" });
      check({ field: "route", status: "clarify", note: "multi_leg" });
    } else {
      for (const key of ["origin", "destination"] as const) {
        const found = pick(key);
        const aiCity = typeof c[key] === "string" ? (c[key] as string) : undefined;
        const label = key === "origin" ? "Điểm đi" : "Điểm đến";
        if (found.length > 1) {
          delete c[key]; unassume(key); choices[key] = cityChoices;
          ask(key, { question: `Nhiều ${key === "origin" ? "điểm đi" : "điểm đến"} (${found.map((m) => m.city.name).join(", ")}): chọn một` });
          check({ field: key, status: "clarify", ai: aiCity, note: "conflict" });
        } else if (found.length === 1) {
          const m = found[0], ev = { text: text.normalize("NFC").slice(m.start, m.end), start: m.start, end: m.end };
          if (aiCity === m.city.name) check({ field: key, status: "verified", ai: aiCity, value: aiCity, evidence: ev });
          else {
            c[key] = m.city.name;
            check({ field: key, status: "corrected", ai: aiCity, value: m.city.name, evidence: ev });
            report.corrections.push({ field: key, message: `${label}: ${m.city.name}${aiCity ? ` (AI: ${aiCity})` : ""}` });
          }
          settled(key); unassume(key);
        } else if (aiCity) {
          const named = live.some((x) => x.city.name === aiCity);
          if (named) { check({ field: key, status: "unverified", ai: aiCity, value: aiCity }); assumptions.add(key); }
          else {
            // Thành phố AI điền không có trong câu (hoặc chỉ nằm trong vế phủ định): không đoán, hỏi lại.
            delete c[key]; unassume(key); choices[key] = cityChoices; missing.add(key);
            check({ field: key, status: "corrected", ai: aiCity, value: undefined, note: "không có trong lời dặn" });
            report.corrections.push({ field: key, message: `Bỏ ${label.toLowerCase()} “${aiCity}” AI tự điền` });
          }
        } else check({ field: key, status: "not_mentioned" });
      }
      if (typeof c.origin === "string" && c.origin === c.destination) {
        delete c.origin; unassume("origin"); choices.origin = cityChoices;
        ask("origin", { question: "Điểm đi trùng điểm đến: chọn điểm đi" });
      }
    }
  }

  // ---- Ghế/giường cạnh nhau (vé xe, vé phim)
  if (service === "bus" || service === "movie") {
    const a = readAdjacent(text);
    const aiAdj = c.seatsAdjacent as boolean | undefined;
    const noun = service === "bus" ? "giường" : "ghế";
    if (a.kind === "require" || a.kind === "not_required") {
      const v = a.kind === "require";
      if (aiAdj === v) check({ field: "seatsAdjacent", status: "verified", ai: aiAdj, value: v, evidence: a.ev });
      else {
        c.seatsAdjacent = v;
        check({ field: "seatsAdjacent", status: "corrected", ai: aiAdj, value: v, evidence: a.ev });
        report.corrections.push({ field: "seatsAdjacent", message: v ? `${noun[0].toUpperCase() + noun.slice(1)} cạnh nhau (“${a.ev!.text}”)` : `Không bắt buộc ${noun} cạnh nhau (“${a.ev!.text}”)` });
      }
      settled("seatsAdjacent"); unassume("seatsAdjacent");
    } else if (a.kind === "unsupported" || a.kind === "unclear") {
      delete c.seatsAdjacent; unassume("seatsAdjacent");
      ask("seatsAdjacent", { question: a.kind === "unsupported"
        ? `“${a.ev!.text}”: ví chưa hỗ trợ ${noun} không cạnh nhau. Chọn có hoặc không bắt buộc cạnh nhau`
        : `“${a.ev!.text}”: có bắt buộc ${noun} cạnh nhau không?` });
      check({ field: "seatsAdjacent", status: "clarify", ai: aiAdj, evidence: a.ev, note: a.kind });
    } else if (aiAdj === true) {
      // Không nhận ra lời dặn cạnh nhau trong câu: có thể là cách nói lạ, giữ giá trị AI nhưng tô vàng để kiểm tra.
      check({ field: "seatsAdjacent", status: "unverified", ai: aiAdj, value: aiAdj }); assumptions.add("seatsAdjacent");
    } else check({ field: "seatsAdjacent", status: "not_mentioned" });
  }

  // ---- Combo (vé phim)
  if (service === "movie") {
    const k = readCombo(text);
    const aiNo = c.noCombo as boolean | undefined;
    if (k.kind === "forbid" || k.kind === "not_required") {
      const v = k.kind === "forbid";
      if (aiNo === v) check({ field: "noCombo", status: "verified", ai: aiNo, value: v, evidence: k.ev });
      else {
        c.noCombo = v;
        check({ field: "noCombo", status: "corrected", ai: aiNo, value: v, evidence: k.ev });
        report.corrections.push({ field: "noCombo", message: v ? `Không mua combo (“${k.ev!.text}”)` : `Không cấm combo (“${k.ev!.text}”)` });
      }
      settled("noCombo"); unassume("noCombo");
    } else if (k.kind === "unsupported" || k.kind === "unclear") {
      delete c.noCombo; unassume("noCombo");
      ask("noCombo", { question: k.kind === "unsupported"
        ? `“${k.ev!.text}”: ví chỉ mua vé, chưa mua kèm combo. Chọn có cấm combo không`
        : `“${k.ev!.text}”: có cấm combo không?` });
      check({ field: "noCombo", status: "clarify", ai: aiNo, evidence: k.ev, note: k.kind });
    } else if (aiNo === true) { check({ field: "noCombo", status: "unverified", ai: aiNo, value: aiNo }); assumptions.add("noCombo"); }
    else check({ field: "noCombo", status: "not_mentioned" });
  }

  // ---- Gia hạn (gói data). Ví chỉ mua một lần (autoRenew luôn false khi xác nhận).
  if (service === "mobile_data") {
    const r = readRenew(text);
    const aiRenew = c.autoRenew as boolean | undefined;
    if (r.kind === "forbid") {
      if (aiRenew === false) check({ field: "autoRenew", status: "verified", ai: aiRenew, value: false, evidence: r.ev });
      else {
        c.autoRenew = false;
        check({ field: "autoRenew", status: "corrected", ai: aiRenew, value: false, evidence: r.ev });
        report.corrections.push({ field: "autoRenew", message: `Mua một lần, không tự gia hạn (“${r.ev!.text}”)` });
      }
      settled("autoRenew"); unassume("autoRenew");
    } else if (r.kind === "require" || r.kind === "unsupported") {
      delete c.autoRenew; unassume("autoRenew");
      ask("autoRenew", { question: `“${r.ev!.text}”: ví chỉ mua một lần, không tự gia hạn. Đồng ý?` });
      check({ field: "autoRenew", status: "clarify", ai: aiRenew, evidence: r.ev, note: r.kind });
    } else {
      // Không dặn: mặc định của ví là mua một lần. Hiện rõ là mặc định, không ghi như lời người dùng, không hỏi.
      c.autoRenew = false;
      settled("autoRenew"); unassume("autoRenew");
      report.defaults.push("autoRenew");
      check({ field: "autoRenew", status: "not_mentioned", ai: aiRenew, value: false, note: "mặc định mua một lần" });
    }
  }

  // Quyền tự chọn (core/autopick.ts, đọc ở normalizeRaw): câu hỏi làm rõ và bằng chứng; mặc định của ví (không phải lời người dùng).
  for (const [k, cl] of Object.entries(draft.auto?.clarify ?? {})) report.clarify[k] ??= cl;
  report.checks.push(...(draft.auto?.checks ?? []));
  for (const k of draft.defaults ?? []) if (!report.defaults.includes(k)) report.defaults.push(k);

  return { ...draft, conditions: c, missing: [...missing], assumptions: [...assumptions],
    ...(Object.keys(choices).length ? { choices } : {}), intent: report };
}
