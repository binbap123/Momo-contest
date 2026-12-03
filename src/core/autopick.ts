// Đọc quyền tự chọn trong câu tiếng Việt: người dùng chỉ định cụ thể, cho phép ví chọn thay, chỉ hỏi gợi ý,
// chưa nói gì, hay cấm ví chọn hộ. Không gọi thêm AI.
//
// Nguồn chính là đầu ra có cấu trúc của bước tách lệnh bằng AI (trường auto_pick: mục, thái độ, đoạn trích câu gốc),
// vì model hiểu được các cách nói chưa gặp ("bạn quyết định phim giúp mình"). Code KHÔNG tin mù quáng:
// - đoạn trích phải có thật trong câu gốc (so không dấu, bỏ khẩu ngữ), không có thì không cấp quyền mà hỏi lại;
// - vế câu là câu hỏi ("nhà xe nào cũng được à?") hay có lời cấm ("đừng chọn hộ tôi") thì không cấp quyền;
// - mục phải thuộc dịch vụ đang làm (quyền chọn phim không lan sang rạp, ngày, ngân sách...).
// Mẫu câu bằng code chỉ là lớp hỗ trợ cho các cách nói rõ ràng (khi AI bỏ sót, hoặc câu mẫu dùng kết quả lưu sẵn),
// không phải danh sách câu người dùng bắt buộc phải nói.
import type { AutoTarget, Service } from "./mandate";
import { deaccent } from "./text";

export type Stance = "delegate" | "suggest" | "forbid";
/** Một mục AI trả về. target "any": người dùng giao chung chung ("bạn chọn giúp tôi"), chưa rõ mục nào. */
export type RawAutoPick = { target: string; stance: string; evidence?: string | null };
export type RawAutoInput = { auto_pick?: RawAutoPick[] | null; prefer_text?: string | null; genre_text?: string | null; arrive_text?: string | null };

export type Prefer = "cheapest" | "earliest" | "latest";
export type AutoReading = {
  /** Mục được giao tự chọn, kèm đoạn trích đúng câu người dùng gõ. */
  picks: Partial<Record<AutoTarget, { evidence: string; via: "llm" | "code" | "both" }>>;
  /** Giao chung chung, chưa rõ mục ("bạn chọn giúp tôi", "đều được"). */
  generic?: { evidence: string };
  /** Chỉ hỏi gợi ý ("có phim gì hay?"): chưa giao quyền chọn. */
  suggest: { target: AutoTarget | null; evidence: string }[];
  /** Có vẻ cho phép nhưng là câu hỏi ("nhà xe nào cũng được à?"): không coi là đồng ý. */
  questions: { target: AutoTarget | null; evidence: string }[];
  /** Cấm ví chọn hộ ("đừng chọn hộ tôi", "để tôi tự chọn"). */
  forbid?: { evidence: string; target: AutoTarget | null };
  /** AI nói người dùng cho tự chọn nhưng không thấy căn cứ trong câu: không cấp quyền, hỏi lại. */
  unverified: { target: AutoTarget; evidence: string | null }[];
  prefer?: { value: Prefer; evidence: string };
  genres: { include: string[]; exclude: string[]; evidence?: string };
  /** "đến trước 8 giờ" (vé xe). */
  arriveBy?: { time: string; evidence: string };
};

/** Mục có thể giao tự chọn của từng dịch vụ. Điểm đi/đến, ngày, số vé, ngân sách, thuê bao, mã khách: không bao giờ tự chọn. */
export const AUTO_FIELDS: Record<Service, AutoTarget[]> = {
  bus: ["operator"], movie: ["movie", "cinema"], mobile_data: ["package"], electricity: ["period"], water: ["period"],
};

// ---------------------------------------------------------------- Chuỗi đã chuẩn hoá kèm vị trí trên câu gốc

/** Khẩu ngữ, viết tắt thường gặp -> dạng chuẩn (đã bỏ dấu). Chỉ thay nguyên từ. */
const COLLOQUIAL: Record<string, string> = {
  dc: "duoc", dk: "duoc", duowc: "duoc", duocj: "duoc", cx: "cung", cug: "cung", cungx: "cung", cunh: "cung", j: "gi", gj: "gi",
  ko: "khong", kh: "khong", khg: "khong", hong: "khong", hok: "khong", hem: "khong", k: "khong", kg: "khong",
  bn: "ban", mk: "minh", mik: "minh", mjk: "minh", tui: "toi", oke: "ok", okie: "ok", okay: "ok", oki: "ok",
  nhaxe: "nha xe", ki: "ky", nao: "nao", naoo: "nao", nàoo: "nao", phin: "phim", phym: "phim", goj: "goi",
  chonj: "chon", chn: "chon", giupp: "giup", hoj: "hoi",
};

type Tok = { orig: string; start: number; end: number };
export type Folded = { s: string; startOf: number[]; endOf: number[]; toks: Tok[]; tokAt: number[] };

/** Bỏ dấu, viết thường, chuẩn hoá khẩu ngữ từng từ; nhớ từ gốc của từng ký tự để cắt đoạn trích đúng trên câu người dùng gõ. */
export function foldColloquial(text: string): Folded {
  const t = text.normalize("NFC");
  let s = "";
  const startOf: number[] = [], endOf: number[] = [], tokAt: number[] = [];
  const toks: Tok[] = [];
  let lastWord = "";
  for (const m of t.matchAll(/[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu)) {
    const orig = m[0], start = m.index!, end = start + orig.length;
    const isWord = /[\p{L}\p{N}]/u.test(orig[0]);
    const f = deaccent(orig);
    // "k" ngay sau một con số ("200 k") là "nghìn", không phải "không".
    const afterNumber = /^\d+$/.test(lastWord) && (f === "k" || f === "kg");
    const out = isWord ? (afterNumber ? f : COLLOQUIAL[f] ?? f) : f.replace(/\s+/g, " ");
    if (isWord) lastWord = f;
    const idx = toks.length;
    toks.push({ orig, start, end });
    for (let i = 0; i < out.length; i++) { startOf.push(start); endOf.push(end); tokAt.push(idx); }
    s += out;
  }
  startOf.push(t.length); endOf.push(t.length);
  return { s, startOf, endOf, toks, tokAt };
}

/** Đoạn câu gốc ứng với [a, b) trên chuỗi đã chuẩn hoá. */
function cut(text: string, f: Folded, a: number, b: number): string {
  if (b <= a) return "";
  return text.normalize("NFC").slice(f.startOf[a], f.endOf[b - 1]).trim();
}

/** So không dấu, bỏ dấu câu và khẩu ngữ: đoạn trích AI đưa có nằm trong câu không (cho phép AI bỏ bớt dấu câu). */
function locate(f: Folded, evidence: string): [number, number] | null {
  const e = foldColloquial(evidence).s.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (e.length < 3) return null;
  // Dựng bản chỉ chữ/số/khoảng trắng của câu, nhớ vị trí trên chuỗi đã chuẩn hoá.
  let plain = "";
  const back: number[] = [];
  for (let i = 0; i < f.s.length; i++) {
    const ch = /[a-z0-9]/.test(f.s[i]) ? f.s[i] : " ";
    if (ch === " " && plain.endsWith(" ")) continue;
    plain += ch; back.push(i);
  }
  const at = plain.indexOf(e);
  if (at < 0) return null;
  return [back[at], back[at + e.length - 1] + 1];
}

/** Ranh giới vế câu (dấu chấm, phẩy, chấm phẩy, hỏi, than, xuống dòng; không cắt giữa hai chữ số). */
function clause(s: string, at: number, end: number): [number, number] {
  const stop = (i: number) => /[;!?\n]/.test(s[i]) || (/[,.]/.test(s[i]) && !(/\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "")));
  let a = at; while (a > 0 && !stop(a - 1)) a--;
  let b = end; while (b < s.length && !stop(b)) b++;
  return [a, b];
}

/** Từ hỏi đứng cuối vế (giữ dấu để phân biệt "à" hỏi với "ạ" lễ phép). */
const QUESTION_TAIL = /^(à|hả|hử|nhỉ|nhể|chứ|sao|không|ko|hông|chưa|hem|hok|ha|hen|ak|ah|á)$/iu;

/** Vế chứa [a, b) là câu hỏi: kết thúc bằng "?" hoặc từ cuối vế (sau đoạn khớp) là từ hỏi. */
function isQuestion(text: string, f: Folded, a: number, b: number): boolean {
  const [, cb] = clause(f.s, a, b);
  if (f.s[cb] === "?") return true;
  const lastTok = [...new Set(f.tokAt.slice(b, cb))].map((i) => f.toks[i]).filter((t) => /[\p{L}\p{N}]/u.test(t.orig)).pop();
  if (!lastTok) return false;
  // Chỉ xét từ hỏi đứng ngay sau đoạn khớp (tối đa một từ đệm như "thì", "hết"), để "... cũng được, không combo" không bị hiểu là hỏi.
  const between = f.s.slice(b, cb).trim().split(/\s+/).filter(Boolean);
  return between.length <= 2 && QUESTION_TAIL.test(lastTok.orig.normalize("NFC")) && !/^ạ$/u.test(lastTok.orig);
}

/** Phủ định ngay trước đoạn khớp ("không phải phim nào cũng được"). */
function negatedBefore(f: Folded, a: number): boolean {
  const [ca] = clause(f.s, a, a);
  const pre = f.s.slice(ca, a).trimEnd().split(/\s+/).slice(-3).join(" ");
  return /(^|\s)(khong phai|chua chac|dau phai|chang phai)$/.test(pre);
}

// ---------------------------------------------------------------- Mẫu câu hỗ trợ

const NOUN: Record<AutoTarget, string> = {
  operator: "nha xe|hang xe|xe",
  movie: "bo phim|phim",
  cinema: "rap phim|rap chieu|rap",
  package: "goi cuoc|goi data|goi mang|goi",
  period: "ky hoa don|hoa don|ky|thang",
};
const W = "(?<![a-z0-9])", E = "(?![a-z0-9])";
const OK = "(?:duoc|ok|on|xong)(?:\\s+(?:het|tat|ca))?";
const HELP = "(?:giup|ho|dum|gium|thay|cho)";
const ME = "(?:toi|minh|em|anh|chi|tao|con|chau)";
// "em" vừa là người dùng tự xưng vừa là cách gọi trợ lý: chỉ coi là "bạn" khi có từ nhờ (giúp/hộ...) đi kèm.
const YOU = "(?:ban|vi|he thong|ai|app|may|cau|bot|tro ly)";
const YOU_OR_EM = "(?:ban|em|vi|he thong|ai|app|may|cau|bot|tro ly)";
const PICK = "(?:chon|quyet dinh|lua chon|lua|lay|tim|chot|pick)";

/** Mẫu cho phép tự chọn một mục: X nào cũng được, bất kỳ X, không kén X, bạn chọn X giúp, chọn giúp X, X thì tùy bạn, cứ lấy X rẻ nhất. */
function delegatePatterns(n: string): RegExp[] {
  return [
    new RegExp(`${W}(?:${n})\\s+(?:nao|gi|sao)\\s+(?:cung|deu)\\s+${OK}${E}`, "g"),
    new RegExp(`${W}(?:bat ky|bat ki|bat cu|tuy y)\\s+(?:${n})${E}`, "g"),
    new RegExp(`${W}(?:khong|chang)\\s+(?:can|yeu cau|ken|quan trong|bat buoc|chi dinh|quan tam|ken chon|doi hoi)\\s+(?:gi\\s+)?(?:ve\\s+)?(?:${n})(?:\\s+(?:cu the|nao|gi|rieng))?${E}`, "g"),
    new RegExp(`${W}${YOU}\\s+(?:cu\\s+|tu\\s+)?${PICK}\\s+(?:${HELP}\\s+)?(?:${ME}\\s+)?(?:mot\\s+|1\\s+)?(?:${n})${E}`, "g"),
    new RegExp(`${W}${YOU_OR_EM}\\s+(?:cu\\s+)?${PICK}\\s+(?:${n})\\s+${HELP}${E}`, "g"),
    new RegExp(`${W}${PICK}\\s+${HELP}\\s+(?:${ME}\\s+)?(?:mot\\s+|1\\s+)?(?:${n})${E}`, "g"),
    new RegExp(`${W}${PICK}\\s+(?:mot\\s+|1\\s+)?(?:${n})\\s+${HELP}${E}`, "g"),
    new RegExp(`${W}(?:${n})\\s+(?:thi\\s+)?(?:tuy|de)\\s+${YOU}${E}`, "g"),
    new RegExp(`${W}(?:cu\\s+)?(?:lay|chon|mua)\\s+(?:${n})\\s+(?:nao\\s+)?(?:re nhat|re hon|som nhat|muon nhat|phu hop nhat|tot nhat)${E}`, "g"),
  ];
}

/** Giao chung, không nêu mục, trong câu lệnh đầu ("bạn chọn giúp tôi", "tùy bạn"). "Đều được", "sao cũng được" thường gắn với một
 * thuộc tính ("2D hay 3D đều được") nên chỉ hiểu là giao quyền khi trả lời một câu hỏi của ví (xem core/reply.ts). */
const GENERIC = new RegExp(`${W}(?:tuy ${YOU_OR_EM}(?:\\s+chon)?|${YOU}\\s+(?:cu\\s+)?(?:chon|quyet dinh)(?:\\s+${HELP})?(?:\\s+${ME})?(?:\\s+di)?|${YOU_OR_EM}\\s+(?:chon|quyet dinh)\\s+${HELP}(?:\\s+${ME})?|chon ${HELP} ${ME}|de ${YOU_OR_EM} (?:chon|quyet dinh))${E}`, "g");
/** Thuộc tính khác trong cùng vế: "giờ thì tùy bạn" là giao giờ, không phải giao mục chính. */
const OTHER_ATTR = /(?<![a-z0-9])(gio|tang|ghe|giuong|suat|cho ngoi|dinh dang|2d|3d|phu de|long tieng|combo|vi tri|hang ghe)(?![a-z0-9])/;

const SUGGEST = (n: string) => [
  new RegExp(`${W}(?:co|con|dang co)\\s+(?:${n})\\s+(?:gi|nao)(?:\\s+(?:hay|dang chieu|tot|re|moi|hot|phu hop))?${E}`, "g"),
  new RegExp(`${W}(?:goi y|de xuat|tu van|gioi thieu|recommend)\\s+(?:cho\\s+${ME}\\s+)?(?:mot\\s+|vai\\s+|it\\s+)?(?:${n})${E}`, "g"),
];

const FORBID = new RegExp(`${W}(?:(?:dung|khong duoc|dung co|cam|khong)\\s+(?:tu\\s+)?(?:chon|quyet dinh|lay|mua)\\s+${HELP}(?:\\s+${ME})?|de\\s+${ME}\\s+(?:tu\\s+)?(?:chon|quyet dinh)|${ME}\\s+(?:se\\s+|muon\\s+|can\\s+)?tu\\s+(?:chon|quyet dinh))${E}`, "g");

const PREFER: [RegExp, Prefer][] = [
  [new RegExp(`${W}(?:re nhat|re hon|gia (?:thap|re) nhat|tiet kiem nhat|uu tien re|cang re cang tot|gia tot nhat)${E}`), "cheapest"],
  [new RegExp(`${W}(?:som nhat|som hon|cang som cang tot|uu tien som|suat som|chuyen som nhat)${E}`), "earliest"],
  [new RegExp(`${W}(?:muon nhat|tre nhat|cang muon cang tot|uu tien muon)${E}`), "latest"],
];

/** Từ đồng nghĩa thể loại (đã bỏ dấu) -> thể loại chuẩn. Thể loại ngoài danh sách vẫn giữ nguyên chữ người dùng nói. */
const GENRE_SYNONYM: Record<string, string> = {
  ma: "kinh dị", "kinh di": "kinh dị", "phim ma": "kinh dị", horror: "kinh dị",
  "hoat hinh": "hoạt hình", anime: "hoạt hình", cartoon: "hoạt hình",
  "tinh cam": "tình cảm", "lang man": "tình cảm", "tinh yeu": "tình cảm",
  "hanh dong": "hành động", action: "hành động", "hai": "hài", "hai huoc": "hài", "gia dinh": "gia đình",
};
const GENRE_NEG = /(?<![a-z0-9])(tru|khong|chang|ne|tranh|khong phai|ngoai|dung|khong xem|khong thich|so)\s+(?:xem\s+|chon\s+|lay\s+|mua\s+)?(?:phim\s+|the loai\s+|loai\s+)?$/;

// ---------------------------------------------------------------- Đọc

function targetOf(x: string, service: Service): AutoTarget | "any" | null {
  const t = deaccent(x).trim();
  const map: Record<string, AutoTarget | "any"> = {
    operator: "operator", nha_xe: "operator", movie: "movie", phim: "movie", cinema: "cinema", rap: "cinema",
    package: "package", goi: "package", period: "period", ky: "period", bill: "period", any: "any", item: "any",
  };
  const v = map[t];
  if (!v) return null;
  return v === "any" || AUTO_FIELDS[service].includes(v) ? v : null;
}

/** Giờ "8 giờ", "20h30", "8 giờ tối" -> "HH:MM". */
function hhmmOf(s: string): string | null {
  const m = s.match(/(\d{1,2})\s*(?:h|gio|:)\s*(\d{2})?(?:\s*(sang|trua|chieu|toi|dem))?/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if ((m[3] === "chieu" || m[3] === "toi" || m[3] === "dem") && h < 12) h += 12;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

const ARRIVE = /(?<![a-z0-9])(?:den|toi|ve|co mat)(?:\s+(?:noi|dalat|da lat|ben|nha))?\s+(?:truoc|khong qua|cham nhat(?: la)?|muon nhat(?: la)?|kip)\s+\d{1,2}\s*(?:h|gio|:)\s*\d{0,2}(?:\s*(?:sang|trua|chieu|toi|dem))?/;

/** Cụm "đến trước 8 giờ" trong câu (để bước đọc giờ khởi hành không hiểu nhầm thành "khởi hành trước 8 giờ"). */
export function findArrivePhrase(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = foldColloquial(text).s.match(ARRIVE);
  return m ? m[0] : null;
}

export function readAutoPick(text: string, service: Service, raw: RawAutoInput = {}): AutoReading {
  const f = foldColloquial(text);
  const s = f.s;
  const fields = AUTO_FIELDS[service];
  const out: AutoReading = { picks: {}, suggest: [], questions: [], unverified: [], genres: { include: [], exclude: [] } };

  // Lời cấm áp cho cả câu (trừ khi đi kèm một mục cụ thể: "đừng chọn phim hộ tôi").
  const fb = s.match(FORBID);
  if (fb) {
    const at = s.indexOf(fb[0]);
    const tail = s.slice(at, at + fb[0].length + 12);
    const tgt = fields.find((k) => new RegExp(`${W}(?:${NOUN[k]})${E}`).test(tail)) ?? null;
    out.forbid = { evidence: cut(text, f, at, at + fb[0].length), target: tgt };
  }
  const forbidden = (k: AutoTarget) => !!out.forbid && (out.forbid.target === null || out.forbid.target === k);

  const accept = (k: AutoTarget, a: number, b: number, via: "llm" | "code") => {
    const evidence = cut(text, f, a, b);
    if (isQuestion(text, f, a, b)) { out.questions.push({ target: k, evidence }); return; }
    if (negatedBefore(f, a) || forbidden(k)) return;
    const prev = out.picks[k];
    out.picks[k] = prev ? { ...prev, via: prev.via === via ? via : "both" } : { evidence, via };
  };

  // 1) Đầu ra của AI: chỉ nhận khi đoạn trích có thật trong câu.
  for (const x of raw.auto_pick ?? []) {
    const k = targetOf(x.target ?? "", service);
    const stance = deaccent(x.stance ?? "").trim();
    if (!k) continue;
    const where = x.evidence ? locate(f, x.evidence) : null;
    if (stance === "forbid") {
      if (where) out.forbid ??= { evidence: cut(text, f, where[0], where[1]), target: k === "any" ? null : k };
      continue;
    }
    if (stance === "suggest") {
      if (where) out.suggest.push({ target: k === "any" ? null : k, evidence: cut(text, f, where[0], where[1]) });
      continue;
    }
    if (stance !== "delegate") continue;
    if (!where) { if (k !== "any") out.unverified.push({ target: k, evidence: x.evidence ?? null }); continue; }
    if (k === "any") {
      if (isQuestion(text, f, where[0], where[1])) out.questions.push({ target: null, evidence: cut(text, f, where[0], where[1]) });
      else if (!out.forbid && !negatedBefore(f, where[0])) out.generic ??= { evidence: cut(text, f, where[0], where[1]) };
      continue;
    }
    accept(k, where[0], where[1], "llm");
  }

  // 2) Mẫu câu rõ ràng (hỗ trợ khi AI bỏ sót, hoặc câu mẫu lưu sẵn).
  for (const k of fields) {
    for (const re of delegatePatterns(NOUN[k])) {
      for (const m of s.matchAll(re)) accept(k, m.index!, m.index! + m[0].length, "code");
    }
    for (const re of SUGGEST(NOUN[k])) {
      for (const m of s.matchAll(re)) {
        if (!out.picks[k]) out.suggest.push({ target: k, evidence: cut(text, f, m.index!, m.index! + m[0].length) });
      }
    }
  }
  if (!out.generic) {
    for (const m of s.matchAll(GENERIC)) {
      const a = m.index!, b = a + m[0].length;
      // Đã khớp một mục cụ thể ở cùng chỗ (vd "bạn chọn giúp phim") thì không tính là giao chung.
      const covered = Object.values(out.picks).some((p) => p && locate(f, p.evidence)?.[0] === a);
      if (covered) continue;
      const evidence = cut(text, f, a, b);
      // Vài từ ngay trước/sau ("giờ thì tùy bạn", "bạn chọn giúp giờ") nói thuộc tính khác thì không phải giao mục chính.
      const near = `${s.slice(Math.max(0, a - 16), a)} ${s.slice(b, b + 12)}`;
      if (OTHER_ATTR.test(near)) continue;
      if (isQuestion(text, f, a, b)) { out.questions.push({ target: null, evidence }); continue; }
      if (out.forbid || negatedBefore(f, a)) continue;
      out.generic = { evidence };
      break;
    }
  }
  // Mục đã được giao thì không còn là "chỉ hỏi gợi ý" hay "câu hỏi".
  out.suggest = out.suggest.filter((x) => !(x.target && out.picks[x.target]));
  out.questions = out.questions.filter((x) => !(x.target && out.picks[x.target]));

  // 3) Ưu tiên: phải có trong câu gốc (prefer_text của AI chỉ là gợi ý chỗ tìm).
  for (const [re, value] of PREFER) {
    const m = s.match(re);
    if (m) { out.prefer = { value, evidence: cut(text, f, m.index!, m.index! + m[0].length) }; break; }
  }

  // 4) Thể loại phim: từ genre_text của AI (đã kiểm có trong câu) và các thể loại có trong danh mục được nhắc trong câu.
  if (service === "movie") readGenres(text, f, raw.genre_text, out);

  // 5) Giờ đến (vé xe).
  if (service === "bus") {
    let hit: [number, number] | null = raw.arrive_text && /\d/.test(raw.arrive_text) ? locate(f, raw.arrive_text) : null;
    if (!hit) { const m = s.match(ARRIVE); if (m) hit = [m.index!, m.index! + m[0].length]; }
    const time = hit && hhmmOf(s.slice(hit[0], hit[1]));
    if (hit && time) out.arriveBy = { time, evidence: cut(text, f, hit[0], hit[1]) };
  }
  return out;
}

function readGenres(text: string, f: Folded, genreText: string | null | undefined, out: AutoReading) {
  const s = f.s;
  const seen = new Map<string, "include" | "exclude">();
  let first: [number, number] | null = null;
  const consider = (word: string, a: number, b: number) => {
    const key = word.trim();
    if (!key) return;
    const canon = GENRE_SYNONYM[key] ?? key;
    const [ca] = clause(s, a, a);
    const neg = GENRE_NEG.test(s.slice(Math.max(ca, a - 30), a));
    if (!seen.has(canon)) seen.set(canon, neg ? "exclude" : "include");
    first ??= [a, b];
  };
  // Thể loại có trong danh mục / từ đồng nghĩa, đứng sau "phim" hoặc "thể loại" (để "ma" trong "mã" không khớp nhầm).
  const names = [...new Set(Object.keys(GENRE_SYNONYM))].sort((a, b) => b.length - a.length).join("|");
  for (const m of s.matchAll(new RegExp(`${W}(?:phim|the loai|loai)\\s+(${names})${E}`, "g"))) {
    consider(m[1], m.index! + m[0].length - m[1].length, m.index! + m[0].length);
  }
  // genre_text của AI: thể loại ngoài danh sách đồng nghĩa ("phim hành động", "phim tài liệu") vẫn giữ, nếu có trong câu.
  if (genreText && locate(f, genreText)) {
    for (const part of foldColloquial(genreText).s.split(/,|;|\s+(?:va|hoac|hay|voi)\s+/)) {
      const w = part.replace(/(?<![a-z])(tru|khong|chang|ne|tranh|ngoai|dung|xem|phim|the loai|loai|nao|cung|duoc)(?![a-z])/g, " ").replace(/\s+/g, " ").trim();
      if (!w || w.split(" ").length > 3) continue;
      const at = s.indexOf(w);
      if (at >= 0) consider(w, at, at + w.length);
    }
  }
  for (const [g, kind] of seen) out.genres[kind].push(g);
  if (first) out.genres.evidence = cut(text, f, first[0], first[1]);
}
