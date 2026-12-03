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
  | { kind: "string" | "integer" | "boolean"; nullable: true; description?: string }
  | { kind: "string_array"; nullable: false; description?: string }
  /** Mảng object phẳng, mọi thuộc tính bắt buộc (strict của Groq đòi vậy); trường thiếu trong đầu ra cũ = mảng rỗng. */
  | { kind: "object_array"; nullable: false; optional: true; description?: string;
      props: Record<string, { kind: "enum"; values: readonly string[]; description?: string }
        | { kind: "string" | "integer" | "boolean"; nullable: true; description?: string }> };

export const AUTO_PICK_TARGETS = ["operator", "movie", "cinema", "package", "period", "any"] as const;
export const AUTO_PICK_STANCES = ["delegate", "suggest", "forbid"] as const;
export const PRICE_SCOPES = ["unit", "total", "unknown"] as const;
export const PRICE_OPS_AI = ["lt", "lte", "gt", "gte", "eq", "range", "approx"] as const;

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
  auto_pick: { kind: "object_array", nullable: false, optional: true,
    description: "Thái độ của người dùng với việc để ví chọn thay từng mục. Chỉ ghi khi câu có nói; không có thì mảng rỗng.",
    props: {
      target: { kind: "enum", values: AUTO_PICK_TARGETS, description: "operator=nhà xe, movie=phim, cinema=rạp, package=gói data, period=kỳ hóa đơn, any=nói chung không rõ mục" },
      stance: { kind: "enum", values: AUTO_PICK_STANCES, description: "delegate=cho ví chọn thay; suggest=chỉ hỏi gợi ý, chưa giao quyền; forbid=cấm ví chọn hộ" },
      evidence: { kind: "string", nullable: true, description: "Chép NGUYÊN đoạn câu người dùng thể hiện thái độ đó" },
    } },
  genre_text: text("Vé phim: thể loại người dùng muốn hoặc loại trừ, chép nguyên: \"phim hoạt hình\", \"trừ phim kinh dị\"."),
  prefer_text: text("Ưu tiên khi chọn (không phải điều kiện bắt buộc), chép nguyên: \"rẻ nhất\", \"suất sớm nhất\", \"ưu tiên rẻ\"."),
  arrive_text: text("Vé xe: giờ phải đến nơi, chép nguyên: \"đến trước 8 giờ\". Không phải giờ khởi hành."),
  price_conditions: { kind: "object_array", nullable: false, optional: true,
    description: "Mọi điều kiện giá người dùng nói, mỗi điều kiện một phần tử. Không nói giá thì mảng rỗng. Không đoán cách so.",
    props: {
      scope: { kind: "enum", values: PRICE_SCOPES, description: "unit=giá mỗi vé; total=tổng tiền cả đơn, giá gói data hoặc tổng hóa đơn; unknown=không nói rõ" },
      op: { kind: "enum", values: PRICE_OPS_AI, description: "lt=dưới; lte=tối đa/không quá; gt=trên/hơn; gte=tối thiểu/ít nhất/không dưới; eq=đúng giá; range=khoảng (từ A đến B); approx=tầm/khoảng một mức" },
      amount_vnd: { kind: "integer", nullable: true, description: "Số tiền VND của lt/lte/gt/gte/eq/approx; null với range" },
      min_vnd: { kind: "integer", nullable: true, description: "range: đầu dưới (VND)" },
      min_inclusive: { kind: "boolean", nullable: true, description: "range: đầu dưới có gồm chính nó không (\"từ\", \"không dưới\" = true; \"trên\" = false)" },
      max_vnd: { kind: "integer", nullable: true, description: "range: đầu trên (VND)" },
      max_inclusive: { kind: "boolean", nullable: true, description: "range: đầu trên có gồm chính nó không (\"đến\", \"tối đa\" = true; \"dưới\" = false)" },
      evidence: { kind: "string", nullable: true, description: "Chép NGUYÊN cụm giá trong câu" },
    } },
};

export const PARSE_REQUIRED = ["service", "missing"] as const;

// ---------------------------------------------------------------- Gemini

function geminiField(f: FieldSpec): Schema {
  const d = f.description ? { description: f.description } : {};
  switch (f.kind) {
    case "enum": return { type: Type.STRING, enum: [...f.values], ...d };
    case "string": return { type: Type.STRING, nullable: true, ...d };
    case "integer": return { type: Type.INTEGER, nullable: true, ...d };
    case "boolean": return { type: Type.BOOLEAN, nullable: true, ...d };
    case "string_array": return { type: Type.ARRAY, items: { type: Type.STRING }, ...d };
    case "object_array": return { type: Type.ARRAY, ...d, items: { type: Type.OBJECT,
      properties: Object.fromEntries(Object.entries(f.props).map(([k, p]) => [k, geminiField({ ...p, nullable: p.kind !== "enum" } as FieldSpec)])),
      required: Object.keys(f.props) } };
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
    case "boolean": return { type: ["boolean", "null"], ...d };
    case "string_array": return { type: "array", items: { type: "string" }, ...d };
    case "object_array": return { type: "array", ...d, items: { type: "object",
      properties: Object.fromEntries(Object.entries(f.props).map(([k, p]) => [k, jsonField({ ...p, nullable: p.kind !== "enum" } as FieldSpec)])),
      required: Object.keys(f.props), additionalProperties: false } };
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

function zodField(f: FieldSpec): z.ZodType {
  switch (f.kind) {
    case "enum": return z.enum(f.values as [string, ...string[]]);
    case "string": return z.string().nullable().optional();
    case "integer": return z.number().int().nullable().optional();
    case "boolean": return z.boolean().nullable().optional();
    case "string_array": return z.array(z.string());
    // Mục lạ (target/stance ngoài danh sách) làm hỏng cả mảng thì bỏ cả mảng thay vì báo lỗi hợp đồng:
    // thiếu thông tin tự chọn chỉ làm ví hỏi lại, không nguy hiểm; còn các trường chính vẫn kiểm chặt.
    // Điều kiện giá hỏng cũng chỉ làm ví đọc giá từ câu gốc (core/intent.ts), không tự đoán.
    case "object_array": return z.array(z.object(Object.fromEntries(Object.entries(f.props).map(([k, p]) => [k,
      p.kind === "enum" ? z.enum(p.values as [string, ...string[]]) : p.kind === "integer" ? z.number().int().nullable().optional()
        : p.kind === "boolean" ? z.boolean().nullable().optional() : z.string().nullable().optional()])))).nullable().optional().catch(undefined);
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
