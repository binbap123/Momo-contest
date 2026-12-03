// Câu trả lời bổ sung trên thẻ ủy quyền ("Ừ, bạn chọn đi", "Cái nào rẻ hơn thì lấy", "Đều được", "thứ Bảy, rạp Ánh Sao").
// Câu trả lời ngắn phụ thuộc ngữ cảnh: đối tượng là mục ví đang hỏi trên thẻ. Chỉ giao quyền khi xác định được đúng một mục;
// không rõ thì hỏi gọn, không mở rộng quyền sang mục khác. Câu có thông tin mới thì tách lệnh (AI) riêng câu trả lời rồi chỉ
// cập nhật đúng các trường câu đó nói tới, giữ mọi điều kiện cũ, và báo rõ điều kiện nào bị thay.
import { AUTO_FIELDS, foldColloquial, readAutoPick, type Prefer } from "./autopick";
import { Conditions, type AutoPick, type AutoTarget, type Service } from "./mandate";
import type { Draft, ParsedRaw } from "./normalize";

/** Trường trên thẻ ứng với mục tự chọn (để biết mục nào đang chờ người dùng trả lời). */
export const AUTO_KEYS: Record<AutoTarget, string[]> = {
  movie: ["movieId"], cinema: ["cinemaIds"], operator: ["operatorIds"], package: ["gb", "days", "allocation"], period: ["billCodes"],
};
const LABEL: Record<AutoTarget, string> = { movie: "phim", cinema: "rạp", operator: "nhà xe", package: "gói", period: "kỳ hóa đơn" };
/** Trường bắt buộc mà ví không bao giờ tự chọn: nhắc người dùng nhập thay vì giao quyền. */
const NEVER: Record<string, string> = {
  origin: "điểm đi", destination: "điểm đến", date: "ngày", quantity: "số vé", budget: "ngân sách", placeId: "địa điểm",
  contactId: "người nhận", subscriberId: "số thuê bao", service: "dịch vụ",
};

export type ReplyContext = {
  service: Service;
  conditions: Record<string, unknown>;
  /** Trường đang thiếu trên thẻ (sau khi người dùng sửa tay). */
  missing: string[];
  /** Mục ví vừa mời "để hệ thống tự chọn" (câu hỏi có gợi ý này), nếu có. */
  offered?: AutoTarget[];
};

export type ReplyOutcome =
  | { kind: "delegate"; fields: AutoTarget[]; prefer?: Prefer; evidence: string }
  | { kind: "ask"; question: string }
  | { kind: "info" };

const AGREE = /^(u|uh|um|uhm|vang|da|ok|duoc|dong y|co|chuan|dung roi|duoc do|ok luon|duoc luon|nhat tri)(\s+(ban|em|nha|nhe|a|luon|di|vay|the))*$/;
const DELEGATE_SHORT = /(?<![a-z0-9])(ban chon|chon giup|chon ho|chon dum|chon gium|tuy ban|tuy em|tuy vi|ban quyet dinh|de ban chon|deu duoc|sao cung duoc|cai nao cung duoc|gi cung duoc|nao cung duoc|cung duoc|lay cai (re|re nhat|som nhat|nao re)|cai nao (re|re hon|re nhat|som hon|som nhat|muon nhat)( hon)?( thi)? lay|chon cai (re|re nhat|som nhat))(?![a-z0-9])/;
const FILLER = /(?<![a-z0-9])(u|uh|ok|vang|da|thi|di|nha|nhe|a|luon|vay|the|ban|em|minh|toi|giup|ho|dum|gium|cho|cai|nao|cung|duoc|deu|sao|gi|tuy|chon|quyet dinh|de|lay|re|hon|nhat|som|muon|phim|rap|nha xe|xe|goi|ky|hoa don)(?![a-z0-9])/g;

/** Mục tự chọn đang chờ trả lời: thuộc dịch vụ và trường tương ứng còn thiếu. */
export function pendingAuto(ctx: ReplyContext): AutoTarget[] {
  return AUTO_FIELDS[ctx.service].filter((k) => AUTO_KEYS[k].some((key) => ctx.missing.includes(key)));
}

/**
 * Hiểu câu trả lời ngắn mà không gọi AI. "info": câu có nội dung khác (ngày, rạp, số tiền...) cần tách lệnh.
 * Không đoán: "ừ" chỉ là đồng ý khi ví vừa mời tự chọn đúng một mục; "bạn chọn đi" khi đang chờ nhiều mục thì hỏi mục nào.
 */
export function resolveReply(reply: string, ctx: ReplyContext): ReplyOutcome {
  const f = foldColloquial(reply).s.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const read = readAutoPick(reply, ctx.service);
  const pending = pendingAuto(ctx);
  if (read.forbid) return { kind: "ask", question: "Bạn muốn tự chọn: hãy chọn trực tiếp trên thẻ, ví không chọn thay." };
  if (read.questions.length || /\?\s*$/.test(reply.trim())) {
    return { kind: "ask", question: "Đây là câu hỏi, ví chưa coi là đồng ý. Muốn ví chọn thay thì trả lời “bạn chọn đi”, hoặc chọn trực tiếp trên thẻ." };
  }
  const named = (Object.keys(read.picks) as AutoTarget[]).filter((k) => AUTO_FIELDS[ctx.service].includes(k));
  const rest = f.replace(FILLER, " ").replace(/\s+/g, " ").trim();
  const short = rest.length === 0;
  const prefer = read.prefer?.value;
  if (named.length) return short ? { kind: "delegate", fields: named, prefer, evidence: reply.trim() } : { kind: "info" };

  const agree = AGREE.test(f);
  const delegate = DELEGATE_SHORT.test(f) || !!read.generic || (!!prefer && short);
  if (!agree && !delegate) return { kind: "info" };
  if (!short && !agree) return { kind: "info" };

  // "Ừ"/"ok" trả lời lời mời tự chọn của ví (một mục duy nhất); không có lời mời thì không biết đồng ý điều gì.
  const targets = agree && !delegate ? (ctx.offered ?? []).filter((k) => pending.includes(k)) : pending;
  if (targets.length === 1) return { kind: "delegate", fields: targets, prefer, evidence: reply.trim() };
  if (targets.length > 1) {
    return { kind: "ask", question: `Hệ thống tự chọn mục nào: ${targets.map((k) => LABEL[k]).join(", ")}? Trả lời vd “${LABEL[targets[0]]} thì tùy bạn”, hoặc chọn trên thẻ.` };
  }
  // "Ừ" trơn mà ví không vừa mời tự chọn mục nào: không đoán là đồng ý điều gì.
  if (agree && !delegate) return { kind: "ask", question: "Chưa rõ bạn đồng ý với điều gì. Hãy nói rõ mục muốn ví chọn thay, vd “phim nào cũng được”, hoặc chọn trên thẻ." };
  const never = ctx.missing.map((k) => NEVER[k.split(".")[0]]).filter(Boolean);
  if (never.length) return { kind: "ask", question: `Ví không tự chọn ${[...new Set(never)].join(", ")}. Hãy nhập trên thẻ hoặc trả lời, vd “thứ Bảy”.` };
  return { kind: "ask", question: agree ? "Chưa rõ bạn đồng ý với điều gì. Hãy nói rõ mục muốn ví chọn thay, vd “phim nào cũng được”." : "Không còn mục nào đang chờ để ví chọn thay." };
}

/** Áp quyền tự chọn vào điều kiện hiện tại: chỉ mục được giao; các điều kiện khác giữ nguyên. */
export function applyDelegation(c: Record<string, unknown>, fields: AutoTarget[], evidence: string, prefer?: Prefer): Record<string, unknown> {
  const out: Record<string, unknown> = { ...c };
  const picks = [...((c.autoPick as AutoPick[] | undefined) ?? [])].filter((p) => !fields.includes(p.field));
  for (const field of fields) {
    picks.push({ field, source: "reply", evidence: evidence.slice(0, 200) });
    if (field === "movie") out.movieId = null;
    if (field === "cinema") out.cinemaIds = null;
    if (field === "operator") out.operatorIds = null;
    if (field === "package") {
      for (const k of ["gb", "days"] as const) if (typeof out[k] !== "number") out[k] = null;
      if (out.allocation === undefined) out.allocation = typeof out.gb === "number" ? "total" : null;
    }
    // period: ví chọn một hóa đơn ở route (cần tra công nợ), ở đây chỉ ghi quyền.
  }
  out.autoPick = picks;
  if (prefer && c.service !== "electricity" && c.service !== "water") out.prefer = prefer;
  return out;
}

/** Trường thô của AI -> trường trên thẻ mà câu trả lời đã nói tới. Trường AI để trống thì không đụng tới điều kiện cũ. */
const RAW_TO_KEYS: Partial<Record<keyof ParsedRaw, string[]>> = {
  origin: ["origin"], destination: ["destination"], date_text: ["date"], quantity: ["quantity"],
  budget_text: ["budget"], budget_vnd_guess: ["budget"], seat_text: ["seatsAdjacent", "deck", "zone", "position", "seatNote"],
  operator_text: ["operatorIds"], format_text: ["format"], movie_text: ["movieId"], cinema_text: ["cinemaIds"], language_text: ["language"],
  combo_text: ["noCombo"], place_alias: ["placeId"], period_text: ["period"], contact_alias: ["contactId", "subscriberId"],
  data_text: ["gb", "days", "allocation"], renew_text: ["autoRenew"], escalate_text: ["escalateIf"], arrive_text: ["arriveBy"],
  genre_text: ["genres", "excludeGenres"], prefer_text: ["prefer"],
};
const TIME_KEYS: Record<string, [string, string]> = { bus: ["departFrom", "departTo"], movie: ["timeFrom", "timeTo"] };

export type Replaced = { field: string; from: unknown; to: unknown };

/**
 * Gộp bản nháp tách từ câu trả lời vào điều kiện hiện tại: chỉ trường câu trả lời nói tới (theo trường thô AI điền) và đã chuẩn hoá được.
 * Trường bị thay được ghi lại để báo người dùng; quyền tự chọn của một mục bị bỏ khi người dùng chỉ định cụ thể mục đó.
 */
export function mergeReply(prev: Record<string, unknown>, raw: ParsedRaw, next: Draft): { conditions: Record<string, unknown>; replaced: Replaced[]; touched: string[] } {
  const keys = new Set<string>();
  for (const [rk, list] of Object.entries(RAW_TO_KEYS)) {
    const v = raw[rk as keyof ParsedRaw];
    if (v !== null && v !== undefined && v !== "") list!.forEach((k) => keys.add(k));
  }
  const tk = TIME_KEYS[String(prev.service)];
  if (tk && raw.time_text) tk.forEach((k) => keys.add(k));
  const nc = next.conditions;
  const out: Record<string, unknown> = { ...prev };
  const replaced: Replaced[] = [];
  const touched: string[] = [];
  for (const k of keys) {
    if (!(k in nc) || nc[k] === undefined) continue;
    const before = prev[k];
    if (JSON.stringify(before) !== JSON.stringify(nc[k])) {
      if (before !== undefined && before !== null) replaced.push({ field: k, from: before, to: nc[k] });
      out[k] = nc[k];
    }
    touched.push(k);
  }
  // Quyền tự chọn mới trong câu trả lời ("phim thì tùy bạn") cộng vào; chỉ định cụ thể thì bỏ quyền của mục đó.
  const prevPicks = (prev.autoPick as AutoPick[] | undefined) ?? [];
  const newPicks = ((nc.autoPick as AutoPick[] | undefined) ?? []).map((p) => ({ ...p, source: "reply" as const }));
  const specific: Partial<Record<AutoTarget, boolean>> = {
    movie: typeof out.movieId === "string" && touched.includes("movieId"),
    cinema: Array.isArray(out.cinemaIds) && touched.includes("cinemaIds"),
    operator: Array.isArray(out.operatorIds) && touched.includes("operatorIds"),
  };
  const picks = [...prevPicks.filter((p) => !specific[p.field] && !newPicks.some((n) => n.field === p.field)), ...newPicks];
  for (const p of newPicks) {
    if (p.field === "movie") out.movieId = null;
    if (p.field === "cinema") out.cinemaIds = null;
  }
  if (picks.length) out.autoPick = picks; else delete out.autoPick;
  return { conditions: out, replaced, touched };
}

/** Trường còn thiếu sau khi gộp: theo Zod của giấy ủy quyền (đúng như lúc xác nhận). */
export function missingAfter(c: Record<string, unknown>): string[] {
  const r = Conditions.safeParse(c);
  return r.success ? [] : [...new Set(r.error.issues.map((i) => String(i.path[0] ?? "service")))];
}
