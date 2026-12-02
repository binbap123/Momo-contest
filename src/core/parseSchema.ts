// Hợp đồng đầu ra của bước tách lệnh, viết một lần ở dạng trung lập rồi sinh ra:
// - schema kiểu SDK Gemini (ParseSchema, giữ nguyên như trước),
// - JSON Schema cho Groq (strict: mọi trường bắt buộc, trường trống là null; best-effort: chỉ service và missing bắt buộc),
// - bộ kiểm tra Zod chạy trên mọi kết quả trả về (JSON đọc được chưa chắc đúng hợp đồng).
// Bỏ trống một trường hay trả null đều cho cùng kết quả: normalizeParsed chỉ dùng `??` và kiểm tra truthy.
import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import type { ParsedRaw } from "./normalize";

export const SERVICE_VALUES = ["bus", "movie", "electricity", "water", "mobile_data", "unknown"] as const;

type FieldSpec =
  | { kind: "enum"; values: readonly string[]; nullable: false; description?: string }
  | { kind: "string" | "integer"; nullable: true; description?: string }
  | { kind: "string_array"; nullable: false; description?: string };

const text = (description?: string): FieldSpec => ({ kind: "string", nullable: true, ...(description ? { description } : {}) });

/** Thứ tự và mô tả trường giữ nguyên như ParseSchema cũ (mô tả là một phần của lời dặn cho model). */
export const PARSE_FIELDS: Record<keyof ParsedRaw, FieldSpec> = {
  service: { kind: "enum", values: SERVICE_VALUES, nullable: false },
  origin: text(), destination: text(),
  date_text: text("Cụm chỉ NGÀY, kể cả thứ trong tuần: \"thứ Bảy\", \"tối thứ Sáu\", \"mai\", \"25/12\". Có thứ hoặc ngày thì không để null."),
  time_text: text("Cụm chỉ GIỜ hoặc buổi: \"tối\", \"sau 19h\", \"từ 18h đến 21h\". Không chứa thứ trong tuần."),
  quantity: { kind: "integer", nullable: true },
  budget_text: text("Chép NGUYÊN cụm ngân sách KÈM từ so sánh: \"dưới 300 nghìn\", \"tối đa 900k\", \"không quá 1 triệu\". Không bỏ chữ \"dưới\"/\"tối đa\"."),
  budget_vnd_guess: { kind: "integer", nullable: true },
  seat_text: text("Mọi lời dặn về ghế/giường: tầng, cạnh nhau, vị trí (\"cạnh cửa sổ\", \"cuối xe\", \"hàng giữa\", \"gần nhà vệ sinh\"...)."),
  operator_text: text("Nhà xe người dùng chọn hoặc cho phép, chép nguyên: \"xe Gió Cao Nguyên\", \"Biển Xanh hoặc Gió Cao Nguyên\"."),
  format_text: text("Định dạng suất chiếu người dùng dặn: \"2D\", \"3D\"."),
  movie_text: text(),
  cinema_text: text("Rạp người dùng chọn, chép nguyên; nói \"rạp nào cũng được\" thì chép đúng cụm đó."),
  language_text: text(), combo_text: text(),
  place_alias: text("Tiền điện/nước: địa điểm đã lưu, chép nguyên cụm (vd 'nhà mẹ', 'căn hộ của tôi')"), period_text: text(),
  contact_alias: text(), data_text: text(), renew_text: text(),
  escalate_text: text("Điều người dùng dặn phải hỏi lại trước khi chọn, chép nguyên: \"Sau 21 giờ thì hỏi tôi\", \"quá 22h thì báo mình\"."),
  missing: { kind: "string_array", nullable: false },
};

export const PARSE_REQUIRED = ["service", "missing"] as const;

// ---------------------------------------------------------------- Gemini

function geminiField(f: FieldSpec): Schema {
  const d = f.description ? { description: f.description } : {};
  switch (f.kind) {
    case "enum": return { type: Type.STRING, enum: [...f.values], ...d };
    case "string": return { type: Type.STRING, nullable: true, ...d };
    case "integer": return { type: Type.INTEGER, nullable: true, ...d };
    case "string_array": return { type: Type.ARRAY, items: { type: Type.STRING }, ...d };
  }
}

/** Schema đầu ra cho Gemini: một object phẳng dùng cho mọi dịch vụ, trường nào không có thì null. */
export const ParseSchema: Schema = {
  type: Type.OBJECT,
  properties: Object.fromEntries(Object.entries(PARSE_FIELDS).map(([k, f]) => [k, geminiField(f)])),
  required: [...PARSE_REQUIRED],
};

// ---------------------------------------------------------------- JSON Schema (Groq)

type JsonSchema = Record<string, unknown>;

function jsonField(f: FieldSpec): JsonSchema {
  const d = f.description ? { description: f.description } : {};
  switch (f.kind) {
    case "enum": return { type: "string", enum: [...f.values], ...d };
    case "string": return { type: ["string", "null"], ...d };
    case "integer": return { type: ["integer", "null"], ...d };
    case "string_array": return { type: "array", items: { type: "string" }, ...d };
  }
}

/**
 * strict: chế độ strict của Groq đòi mọi trường nằm trong `required` và `additionalProperties: false`;
 * trường tùy chọn vẫn có thể null nên ý nghĩa không đổi (model chỉ phải ghi rõ null thay vì bỏ trống).
 * Không strict (best-effort, JSON Object mode): giữ đúng required như Gemini.
 */
export function parseJsonSchema({ strict }: { strict: boolean }): JsonSchema {
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(PARSE_FIELDS).map(([k, f]) => [k, jsonField(f)])),
    required: strict ? Object.keys(PARSE_FIELDS) : [...PARSE_REQUIRED],
    additionalProperties: false,
  };
}

// ---------------------------------------------------------------- Kiểm tra lúc chạy

function zodField(f: FieldSpec) {
  switch (f.kind) {
    case "enum": return z.enum(f.values as [string, ...string[]]);
    case "string": return z.string().nullable().optional();
    case "integer": return z.number().int().nullable().optional();
    case "string_array": return z.array(z.string());
  }
}

/** Trường lạ bị bỏ (không tới được normalizeParsed); sai kiểu, thiếu service/missing hay service ngoài danh sách thì lỗi. */
export const ParsedRawSchema = z.object(Object.fromEntries(Object.entries(PARSE_FIELDS).map(([k, f]) => [k, zodField(f)])));

export class InvalidOutputError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "InvalidOutputError";
  }
}

/** Đọc chuỗi JSON model trả về và kiểm tra theo hợp đồng. Không ép kiểu, không tự điền giá trị. */
export function readParsedRaw(textOut: string | null | undefined): ParsedRaw {
  let data: unknown;
  try { data = JSON.parse(textOut ?? ""); } catch (e) { throw new InvalidOutputError("JSON không đọc được", { cause: e }); }
  const r = ParsedRawSchema.safeParse(data);
  if (!r.success) {
    const where = [...new Set(r.error.issues.map((i) => i.path.join(".") || "(gốc)"))].slice(0, 5).join(", ");
    throw new InvalidOutputError(`JSON sai hợp đồng ở: ${where}`, { cause: r.error });
  }
  return r.data as ParsedRaw;
}
