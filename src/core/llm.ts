// Gọi Gemini, chỉ từ server. Gemini chỉ đọc câu tiếng Việt và trả JSON văn bản thô; code chuẩn hoá, Zod kiểm tra.
import { GoogleGenAI, Type, type Schema } from "@google/genai";

export class LlmUnavailableError extends Error {
  constructor(message = "Không gọi được Gemini (hết lượt hoặc lỗi kết nối). Bạn có thể nhập điều kiện bằng tay.", options?: ErrorOptions) {
    super(message, options);
    this.name = "LlmUnavailableError";
  }
}

// Sửa so với code mẫu: đọc key lúc gọi (không lúc import) để build không cần biến môi trường,
// và kiểu tham số là Schema của @google/genai thay vì `object` (responseSchema không nhận `object`).
export async function generateJson<T>(system: string, prompt: string, schema: Schema): Promise<T> {
  const keys = [process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEY_BACKUP].filter(Boolean) as string[];
  const model = process.env.GEMINI_MODEL;
  if (!keys.length || !model) throw new LlmUnavailableError("Chưa cấu hình GEMINI_API_KEY hoặc GEMINI_MODEL.");
  let lastErr: unknown;
  for (const apiKey of keys) {
    try {
      const ai = new GoogleGenAI({ apiKey });
      const res = await ai.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction: system, temperature: 0,
                  responseMimeType: "application/json", responseSchema: schema },
      });
      return JSON.parse(res.text ?? "") as T;
    } catch (e) { lastErr = e; }       // hết quota / lỗi -> thử key tiếp theo
  }
  throw new LlmUnavailableError(undefined, { cause: lastErr });
}

// ---------------------------------------------------------------- Tách lệnh

const str: Schema = { type: Type.STRING, nullable: true };

/** Schema đầu ra của bước tách lệnh: một object phẳng dùng cho mọi dịch vụ, trường nào không có thì null. */
export const ParseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    service: { type: Type.STRING, enum: ["bus", "movie", "electricity", "water", "mobile_data", "unknown"] },
    origin: str, destination: str,
    date_text: { ...str, description: "Cụm chỉ NGÀY, kể cả thứ trong tuần: \"thứ Bảy\", \"tối thứ Sáu\", \"mai\", \"25/12\". Có thứ hoặc ngày thì không để null." },
    time_text: { ...str, description: "Cụm chỉ GIỜ hoặc buổi: \"tối\", \"sau 19h\", \"từ 18h đến 21h\". Không chứa thứ trong tuần." },
    quantity: { type: Type.INTEGER, nullable: true },
    budget_text: { ...str, description: "Chép NGUYÊN cụm ngân sách KÈM từ so sánh: \"dưới 300 nghìn\", \"tối đa 900k\", \"không quá 1 triệu\". Không bỏ chữ \"dưới\"/\"tối đa\"." },
    budget_vnd_guess: { type: Type.INTEGER, nullable: true },
    seat_text: str, movie_text: str, cinema_text: str, language_text: str, combo_text: str,
    place_alias: str, period_text: str,
    contact_alias: str, data_text: str, renew_text: str,
    escalate_text: str,
    missing: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["service", "missing"],
};

export const PARSE_SYSTEM_PROMPT = `Bạn tách lệnh tiếng Việt thành JSON cho một ví điện tử. Dịch vụ: vé xe khách (bus), vé phim (movie),
tiền điện (electricity), tiền nước (water), gói data 4G/5G (mobile_data).
Quy tắc:
- Chép nguyên cụm từ người dùng nói vào trường *_text, không tự đổi ngày hay tính tiền.
- budget_text phải giữ cả từ so sánh đứng trước số tiền: "dưới 300 nghìn" (KHÔNG chỉ "300 nghìn"), "tối đa 900k", "không quá 1 triệu".
  "dưới" và "tối đa" khác nghĩa nên bỏ mất chữ này là sai.
- Ngày và giờ tách riêng: thứ trong tuần hoặc ngày ("thứ Bảy", "mai", "25/12") vào date_text; buổi hoặc giờ ("tối", "sau 19h") vào time_text.
  Câu "tối thứ Bảy" thì date_text = "tối thứ Bảy", time_text = "tối". Đã có thứ hoặc ngày thì không ghi "date" vào missing.
- Không đoán thông tin không có trong câu; để null.
- Liệt kê vào missing các thông tin bắt buộc còn thiếu hoặc mơ hồ (vd "cuối tuần" không rõ ngày).
- budget_vnd_guess là số tiền VND nếu người dùng nói bằng chữ.
- Nếu lệnh yêu cầu nhiều dịch vụ cùng lúc, chọn dịch vụ đầu tiên và ghi "multiple_services" vào missing.`;

// ---------------------------------------------------------------- Giới hạn lượt gọi

export const MAX_LLM_CALLS_PER_SESSION = 30;
const calls = new Map<string, number>();

/** Đếm lượt gọi mỗi phiên. TODO: bộ đếm trong bộ nhớ chỉ đúng trên một tiến trình; trên Vercel nên lưu vào database. */
export function takeLlmQuota(sessionId: string): boolean {
  const used = calls.get(sessionId) ?? 0;
  if (used >= MAX_LLM_CALLS_PER_SESSION) return false;
  calls.set(sessionId, used + 1);
  return true;
}
