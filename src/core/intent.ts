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
    for (const c of deaccent(ch)) { s += c; map.push(i); }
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
  const isStop = (i: number) => /[;!?\n]/.test(s[i]) || (/[,.]/.test(s[i]) && !(/\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "")));
  let a = at; while (a > 0 && !isStop(a - 1)) a--;
  let b = at; while (b < s.length && !isStop(b)) b++;
  return [a, b];
}

const W = "(?<![a-z0-9])"; // đầu từ (chuỗi đã bỏ dấu)
const E = "(?![a-z0-9])";  // cuối từ

// ---------------------------------------------------------------- Ngân sách

const LT = "duoi|nho hon|it hon|thap hon|chua toi|chua den|khong toi|khong den";
const LTE = "toi da|khong qua|khong vuot qua|khong hon|khong cao hon|nhieu nhat|cao nhat|trong vong|max";
const APPROX = "khoang|tam|tam tam|chung|xap xi|co le|hon kem|quanh";
const ABOVE = "tren|hon|it nhat|toi thieu";
const FILLER = "(?:\\s+(?:la|muc|o muc|gia|muc gia|tong|tong cong|ca hai ve|ca 2 ve|ca|cho|het|ngan sach|chi))*";
const OP_BEFORE = new RegExp(`${W}(${LT}|${LTE}|${APPROX}|${ABOVE})${FILLER}\\s*$`);
const OP_AFTER = /^\s*(tro xuong|do lai|tro lai|la toi da|la max|tro len|tro len tren)(?![a-z0-9])/;
// "mỗi vé dưới 450k" là giá từng vé; "1 vé" đứng trước là số lượng nên không tính.
const PER_BEFORE = /(?<![a-z0-9])(moi|tung)\s+(ve|nguoi|ghe|giuong|cho|suat|ngay)(?![a-z0-9])[^]*$/;
const PER_AFTER = /^\s*(\/\s*(ve|nguoi|ghe|giuong|cho|ngay)|(moi|1|mot|tung)\s+(ve|nguoi|ghe|giuong|cho|ngay))(?![a-z0-9])/;
const TOTAL = /(?<![a-z0-9])(tong|ca hai|ca 2|tat ca|ca ve|ca don|cho ca|ca tuan|ca thang|ca ky|tron goi)(?![a-z0-9])/;
const CORRECTION = /(?<![a-z0-9])(a|a khong|a nham|nham|nham roi|sua lai|doi lai|thoi|khong phai|y la)(?![a-z0-9])/;
// Số tiền: có đơn vị (k, nghìn, triệu, đ...) hoặc có dấu chấm ngăn nghìn. Không nhận số vé, giờ, ngày, GB, số điện thoại, ngày tháng.
const AMOUNT = /(?<![a-z0-9.,/])(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(\s*(?:trieu|tr|nghin|ngan|k|cu)(?![a-z]))?((?:\s?\d{1,3})(?![\d.,/]|\s*(?:gb|ngay|gio|h|ve|nguoi|thang|tuan|lan|giuong|ghe)(?![a-z])))?(\s*ruoi)?(\s*(?:dong|vnd|d)(?![a-z]))?(?!\d)/g;
/** Câu có nói tiền bằng chữ ("năm trăm nghìn"): bộ kiểm tra không đọc được số, nên không kết luận AI bịa.
 * Không dùng "đồng"/"tiền" vì bỏ dấu trùng "đóng tiền điện"; "trăm" phải có số đứng trước để không nhầm "trạm xe". */
const MONEY_WORDS = /(?<![a-z0-9])(nghin|ngan|trieu|(mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s+tram)(?![a-z0-9])/;

type Money = { amount: number; op: "lt" | "lte" | "approx" | "above" | null; perUnit: boolean; total: boolean; start: number; end: number; phraseStart: number; phraseEnd: number };

export function findBudgetMentions(text: string): { mentions: Money[]; folded: Folded } {
  const f = foldWithMap(text.normalize("NFC"));
  const s = f.s;
  const out: Money[] = [];
  for (const m of s.matchAll(AMOUNT)) {
    const [whole, digits, unit, tail, , cur] = m;
    const start = m.index!, end = start + whole.trimEnd().length;
    const sep = /\d[.,]\d{3}(?!\d)/.test(digits);
    if (!unit && !cur && !sep) continue;                        // "2 vé", "21 giờ", "7 ngày", "2026"
    if (/^0\d{8,}/.test(digits.replace(/[.,]/g, ""))) continue;  // số điện thoại
    const amount = parseVnd(s.slice(start, end));
    if (!amount || (!unit && amount < 1000)) continue;
    const [ca, cb] = clauseOf(s, start);
    const before = s.slice(Math.max(ca, start - 40), start), after = s.slice(end, cb);
    const ob = before.match(OP_BEFORE), oa = after.match(OP_AFTER);
    const word = ob?.[1] ?? oa?.[1] ?? null;
    const op = !word ? null
      : new RegExp(`^(${APPROX})$`).test(word) ? "approx"
      : new RegExp(`^(${ABOVE}|tro len|tro len tren)$`).test(word) ? "above"
      : new RegExp(`^(${LT})$`).test(word) ? "lt" : "lte";
    const total = TOTAL.test(s.slice(ca, cb));
    const perUnit = !total && (PER_BEFORE.test(s.slice(Math.max(ca, start - 25), start)) || PER_AFTER.test(after));
    const phraseStart = ob ? start - before.length + ob.index! : start;
    const phraseEnd = oa ? end + oa[0].length : end;
    void tail;
    out.push({ amount, op, perUnit, total, start, end, phraseStart, phraseEnd });
  }
  return { mentions: out, folded: f };
}

type BudgetVerdict =
  | { kind: "none"; moneyWords: boolean }
  | { kind: "one"; op: "lt" | "lte" | null; amount: number; ev: Evidence }
  | { kind: "clarify"; reason: "approx" | "per_unit" | "multiple" | "above"; ev: Evidence; amount?: number; amounts?: number[] };

/** Đọc ngân sách tổng trong câu gốc. Câu sửa ý ("900k, à tối đa 800k") lấy mức sau. */
export function readBudget(text: string, opts: { singleUnit?: boolean } = {}): BudgetVerdict {
  const found = findBudgetMentions(text);
  const folded = found.folded;
  // Mua đúng một vé/một phần: giá mỗi vé cũng là ngân sách cả đơn.
  const mentions = opts.singleUnit ? found.mentions.map((m) => ({ ...m, perUnit: false })) : found.mentions;
  const ev = (m: Money) => evidence(text.normalize("NFC"), folded, m.phraseStart, m.phraseEnd);
  if (!mentions.length) return { kind: "none", moneyWords: MONEY_WORDS.test(folded.s) };
  // Câu sửa ý: có từ đính chính giữa hai mức -> bỏ các mức trước.
  let live = mentions;
  for (let i = mentions.length - 1; i > 0; i--) {
    if (CORRECTION.test(folded.s.slice(mentions[i - 1].end, mentions[i].phraseStart))) { live = mentions.slice(i); break; }
  }
  const perUnit = live.filter((m) => m.perUnit), totals = live.filter((m) => !m.perUnit);
  if (!totals.length && perUnit.length) return { kind: "clarify", reason: "per_unit", ev: ev(perUnit[0]), amount: perUnit[0].amount };
  let distinct = [...new Map(totals.map((m) => [`${m.op}|${m.amount}`, m])).values()];
  // Nhiều mức tiền: mức có từ so sánh hoặc chữ "tổng/cả hai" là ngân sách; mức trơn còn lại là giá tham khảo ("vé 450k, tối đa 900k cho cả hai").
  const explicit = distinct.filter((m) => m.op === "lt" || m.op === "lte" || m.total);
  if (distinct.length > 1 && explicit.length === 1 && distinct.every((m) => m === explicit[0] || m.op === null)) distinct = explicit;
  if (distinct.length > 1) return { kind: "clarify", reason: "multiple", ev: ev(distinct[0]), amounts: distinct.map((m) => m.amount) };
  const m = distinct[0];
  if (m.op === "approx") return { kind: "clarify", reason: "approx", ev: ev(m), amount: m.amount };
  if (m.op === "above") return { kind: "clarify", reason: "above", ev: ev(m), amount: m.amount };
  return { kind: "one", op: m.op, amount: m.amount, ev: ev(m) };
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

const BUDGET_TEXT = (op: "lt" | "lte" | null | undefined, amount: number) => `${op === "lt" ? "dưới" : "tối đa"} ${formatVnd(amount)}`;
const MISSING_ALIASES: Record<string, string[]> = {
  budget: ["budget", "budget_text", "budget.amountVnd", "budget.op"], origin: ["origin", "origin_text"], destination: ["destination", "destination_text"],
  seatsAdjacent: ["seatsAdjacent"], noCombo: ["noCombo", "combo", "combo_text"], autoRenew: ["autoRenew", "renew", "renew_text"],
};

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

  // ---- Ngân sách (mọi dịch vụ; điện/nước là hạn mức tùy chọn)
  const isBill = service === "electricity" || service === "water";
  const ai = c.budget as { op: "lt" | "lte"; amountVnd: number } | undefined;
  const b = readBudget(text, { singleUnit: c.quantity === 1 });
  if (b.kind === "one") {
    const op = b.op ?? ai?.op ?? "lte";
    const same = ai && ai.amountVnd === b.amount && ai.op === op;
    if (same) { check({ field: "budget", status: b.op ? "verified" : "unverified", ai, value: ai, evidence: b.ev }); unassume("budget"); if (!b.op) assumptions.add("budget"); }
    else {
      c.budget = { op, amountVnd: b.amount };
      check({ field: "budget", status: "corrected", ai, value: c.budget, evidence: b.ev });
      report.corrections.push({ field: "budget", message: `Ngân sách theo lời dặn “${b.ev.text}”: ${BUDGET_TEXT(op, b.amount)}${ai ? ` (AI hiểu: ${BUDGET_TEXT(ai.op, ai.amountVnd)})` : ""}.` });
      unassume("budget");
      if (!b.op) assumptions.add("budget"); // câu chỉ nói số tiền, không nói "dưới"/"tối đa": cách tính là mặc định, cần xem lại
    }
    settled("budget");
  } else if (b.kind === "clarify") {
    const amount = b.amount ?? b.amounts?.[0];
    const q = b.reason === "approx"
      ? `Bạn nói “${b.ev.text}”. Ví cần một mức trần rõ ràng: chọn “tối đa” hoặc “dưới” và số tiền.`
      : b.reason === "per_unit"
        ? `Bạn nói “${b.ev.text}” cho từng vé/từng phần. Ví chỉ đặt được ngân sách cho cả đơn: tổng tối đa bao nhiêu?`
        : b.reason === "above"
          ? `Bạn nói “${b.ev.text}”. Ví cần mức chi tối đa cho cả đơn: tối đa bao nhiêu?`
          : `Câu lệnh có nhiều mức tiền (${(b.amounts ?? []).map(formatVnd).join(", ")}). Ngân sách cho cả đơn là bao nhiêu?`;
    if (isBill) c.budget = { op: ai?.op ?? "lte" }; // giữ hạn mức đã bật nhưng chưa có số: phải điền hoặc tắt hẳn mới xác nhận được
    else delete c.budget;
    unassume("budget");
    ask("budget", { question: q, ...(b.reason === "approx" && amount ? { suggest: { label: `Dùng tối đa ${formatVnd(amount)}`, value: { op: "lte", amountVnd: amount } } } : {}) });
    check({ field: "budget", status: "clarify", ai, evidence: b.ev, note: b.reason });
  } else if (ai) {
    if (b.moneyWords) { check({ field: "budget", status: "unverified", ai, value: ai }); assumptions.add("budget"); }
    else {
      // Câu không có số tiền hay từ chỉ tiền nào: AI tự thêm. Không coi là lời dặn.
      delete c.budget;
      unassume("budget");
      check({ field: "budget", status: "corrected", ai, value: undefined, note: "AI tự thêm ngân sách" });
      report.corrections.push({ field: "budget", message: `Bỏ ngân sách ${BUDGET_TEXT(ai.op, ai.amountVnd)} AI tự thêm: lời dặn không nói số tiền.` });
      if (!isBill) missing.add("budget");
    }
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
      ask("destination", { question: "Câu lệnh có nhiều chặng (trung chuyển, khứ hồi). Ví đặt mỗi lần một chặng: bạn đi từ đâu đến đâu?" });
      check({ field: "route", status: "clarify", note: "multi_leg" });
    } else {
      for (const key of ["origin", "destination"] as const) {
        const found = pick(key);
        const aiCity = typeof c[key] === "string" ? (c[key] as string) : undefined;
        const label = key === "origin" ? "Điểm đi" : "Điểm đến";
        if (found.length > 1) {
          delete c[key]; unassume(key); choices[key] = cityChoices;
          ask(key, { question: `Câu lệnh nhắc nhiều ${key === "origin" ? "điểm đi" : "điểm đến"} (${found.map((m) => m.city.name).join(", ")}). Bạn chọn một.` });
          check({ field: key, status: "clarify", ai: aiCity, note: "conflict" });
        } else if (found.length === 1) {
          const m = found[0], ev = { text: text.normalize("NFC").slice(m.start, m.end), start: m.start, end: m.end };
          if (aiCity === m.city.name) check({ field: key, status: "verified", ai: aiCity, value: aiCity, evidence: ev });
          else {
            c[key] = m.city.name;
            check({ field: key, status: "corrected", ai: aiCity, value: m.city.name, evidence: ev });
            report.corrections.push({ field: key, message: `${label} theo lời dặn: ${m.city.name}${aiCity ? ` (AI hiểu: ${aiCity})` : ""}.` });
          }
          settled(key); unassume(key);
        } else if (aiCity) {
          const named = live.some((x) => x.city.name === aiCity);
          if (named) { check({ field: key, status: "unverified", ai: aiCity, value: aiCity }); assumptions.add(key); }
          else {
            // Thành phố AI điền không có trong câu (hoặc chỉ nằm trong vế phủ định): không đoán, hỏi lại.
            delete c[key]; unassume(key); choices[key] = cityChoices; missing.add(key);
            check({ field: key, status: "corrected", ai: aiCity, value: undefined, note: "không có trong lời dặn" });
            report.corrections.push({ field: key, message: `Bỏ ${label.toLowerCase()} “${aiCity}” AI tự điền: lời dặn không nói ${label.toLowerCase()}.` });
          }
        } else check({ field: key, status: "not_mentioned" });
      }
      if (typeof c.origin === "string" && c.origin === c.destination) {
        delete c.origin; unassume("origin"); choices.origin = cityChoices;
        ask("origin", { question: "Điểm đi và điểm đến trùng nhau. Bạn đi từ đâu?" });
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
        report.corrections.push({ field: "seatsAdjacent", message: v ? `Các ${noun} phải cạnh nhau (lời dặn “${a.ev!.text}”).` : `Không bắt buộc ${noun} cạnh nhau (lời dặn “${a.ev!.text}”).` });
      }
      settled("seatsAdjacent"); unassume("seatsAdjacent");
    } else if (a.kind === "unsupported" || a.kind === "unclear") {
      delete c.seatsAdjacent; unassume("seatsAdjacent");
      ask("seatsAdjacent", { question: a.kind === "unsupported"
        ? `Bạn dặn “${a.ev!.text}”. Ví chưa đặt được yêu cầu ${noun} không cạnh nhau: chọn “bắt buộc cạnh nhau” hoặc “không bắt buộc”.`
        : `Bạn dặn “${a.ev!.text}”. Các ${noun} có bắt buộc cạnh nhau không?` });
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
        report.corrections.push({ field: "noCombo", message: v ? `Không mua combo (lời dặn “${k.ev!.text}”).` : `Không cấm combo (lời dặn “${k.ev!.text}”).` });
      }
      settled("noCombo"); unassume("noCombo");
    } else if (k.kind === "unsupported" || k.kind === "unclear") {
      delete c.noCombo; unassume("noCombo");
      ask("noCombo", { question: k.kind === "unsupported"
        ? `Bạn dặn “${k.ev!.text}”. Ví chỉ mua vé, chưa mua kèm combo hay xét ngoại lệ: bạn đồng ý chỉ mua vé, không combo?`
        : `Bạn nhắc “${k.ev!.text}”. Có cấm combo trên đơn không?` });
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
        report.corrections.push({ field: "autoRenew", message: `Mua một lần, không tự gia hạn (lời dặn “${r.ev!.text}”).` });
      }
      settled("autoRenew"); unassume("autoRenew");
    } else if (r.kind === "require" || r.kind === "unsupported") {
      delete c.autoRenew; unassume("autoRenew");
      ask("autoRenew", { question: `Bạn dặn “${r.ev!.text}”. Bản thử nghiệm chỉ mua một lần, không tự gia hạn: bạn có muốn mua một lần không?` });
      check({ field: "autoRenew", status: "clarify", ai: aiRenew, evidence: r.ev, note: r.kind });
    } else {
      // Không dặn: mặc định của ví là mua một lần. Hiện rõ là mặc định, không ghi như lời người dùng, không hỏi.
      c.autoRenew = false;
      settled("autoRenew"); unassume("autoRenew");
      report.defaults.push("autoRenew");
      check({ field: "autoRenew", status: "not_mentioned", ai: aiRenew, value: false, note: "mặc định mua một lần" });
    }
  }

  return { ...draft, conditions: c, missing: [...missing], assumptions: [...assumptions],
    ...(Object.keys(choices).length ? { choices } : {}), intent: report };
}
