// Gọi Gemini, chỉ từ server. Gemini chỉ đọc câu tiếng Việt và trả JSON văn bản thô; code chuẩn hoá, Zod kiểm tra.
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from "@google/genai";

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
  // Model dự phòng khi model chính quá tải (503) hoặc quá chậm (504).
  const fallback = process.env.GEMINI_MODEL_FALLBACK ?? DEFAULT_FALLBACK_MODEL;
  const models = fallback && fallback !== model ? [model, fallback] : [model];
  let lastErr: unknown;
  let lastModel = model;
  for (const m of models) {
    for (const [i, apiKey] of keys.entries()) {
      try {
        // Không để SDK tự thử lại (mặc định 5 lần, chờ tới 60 giây mỗi lần): lỗi phải hiện ra nhanh để chuyển key / nhập tay.
        const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 20_000, retryOptions: { attempts: 1 } } });
        const res = await ai.models.generateContent({
          model: m,
          contents: prompt,
          // Tách lệnh là việc đơn giản: suy nghĩ ở mức LOW (gemini-3.8-flash không nhận MINIMAL), nếu không model mất hơn 25 giây và bị 504.
          config: { systemInstruction: system, temperature: 0, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                    responseMimeType: "application/json", responseSchema: schema },
        });
        return JSON.parse(res.text ?? "") as T;
      } catch (e) {                    // hết quota / lỗi -> thử key tiếp theo, rồi model dự phòng
        lastErr = e;
        lastModel = m;
        console.error(`[gemini] key #${i + 1}, model ${m}:`, e instanceof Error ? e.message : e);
      }
    }
  }
  throw new LlmUnavailableError(describeLlmError(lastErr, lastModel), { cause: lastErr });
}

export const DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite";

/** Nói rõ lý do Gemini lỗi để người chạy demo biết cần sửa gì (key, model hay hết lượt). */
export function describeLlmError(e: unknown, model: string): string {
  const status = typeof e === "object" && e !== null && "status" in e ? Number((e as { status: unknown }).status) : NaN;
  const tail = " Bạn có thể nhập điều kiện bằng tay.";
  if (status === 429) return "Gemini báo hết lượt gọi (429). Thử lại sau ít phút hoặc đổi API key." + tail;
  if (status === 404) return `Gemini không tìm thấy model "${model}" (404). Kiểm tra biến GEMINI_MODEL.` + tail;
  if (status === 400 || status === 401 || status === 403) return `Gemini từ chối API key hoặc yêu cầu (${status}). Kiểm tra GEMINI_API_KEY.` + tail;
  if (status >= 500) return `Máy chủ Gemini đang lỗi (${status}). Thử lại sau.` + tail;
  if (e instanceof Error && (e.name === "AbortError" || /abort|timed? ?out/i.test(e.message))) return "Gemini trả lời quá chậm (quá 20 giây)." + tail;
  if (e instanceof SyntaxError) return "Gemini trả về dữ liệu không đọc được." + tail;
  return "Không gọi được Gemini (lỗi kết nối)." + tail;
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
    seat_text: { ...str, description: "Mọi lời dặn về ghế/giường: tầng, cạnh nhau, vị trí (\"cạnh cửa sổ\", \"cuối xe\", \"hàng giữa\", \"gần nhà vệ sinh\"...)." },
    operator_text: { ...str, description: "Nhà xe người dùng chọn hoặc cho phép, chép nguyên: \"xe Gió Cao Nguyên\", \"Biển Xanh hoặc Gió Cao Nguyên\"." },
    format_text: { ...str, description: "Định dạng suất chiếu người dùng dặn: \"2D\", \"3D\"." },
    movie_text: str,
    cinema_text: { ...str, description: "Rạp người dùng chọn, chép nguyên; nói \"rạp nào cũng được\" thì chép đúng cụm đó." },
    language_text: str, combo_text: str,
    place_alias: { ...str, description: "Tiền điện/nước: địa điểm đã lưu, chép nguyên cụm (vd 'nhà mẹ', 'căn hộ của tôi')" }, period_text: str,
    contact_alias: str, data_text: str, renew_text: str,
    escalate_text: { ...str, description: "Điều người dùng dặn phải hỏi lại trước khi chọn, chép nguyên: \"Sau 21 giờ thì hỏi tôi\", \"quá 22h thì báo mình\"." },
    missing: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["service", "missing"],
};

export const PARSE_SYSTEM_PROMPT = `Bạn tách lệnh tiếng Việt thành JSON cho một ví điện tử. Dịch vụ: vé xe khách (bus), vé phim (movie),
tiền điện (electricity), tiền nước (water), gói data 4G/5G (mobile_data).
Quy tắc:
- Chép nguyên cụm từ người dùng nói vào trường *_text, không tự đổi ngày hay tính tiền.
  Câu gõ không dấu thì chép đúng như vậy, KHÔNG tự thêm dấu hay sửa chữ ("mua he" giữ là "mua he").
- Lời dặn kiểu "sau 21 giờ thì hỏi tôi" là escalate_text, không phải khung giờ; đừng bỏ sót.
- budget_text phải giữ cả từ so sánh đứng trước số tiền: "dưới 300 nghìn" (KHÔNG chỉ "300 nghìn"), "tối đa 900k", "không quá 1 triệu".
  "dưới" và "tối đa" khác nghĩa nên bỏ mất chữ này là sai.
- Ngày và giờ tách riêng: thứ trong tuần hoặc ngày ("thứ Bảy", "mai", "25/12") vào date_text; buổi hoặc giờ ("tối", "sau 19h") vào time_text.
  Câu "tối thứ Bảy" thì date_text = "tối thứ Bảy", time_text = "tối". Đã có thứ hoặc ngày thì không ghi "date" vào missing.
- Vé xe: tên nhà xe người dùng chọn chép vào operator_text. Vé phim: "2D"/"3D" chép vào format_text.
- Mọi lời dặn về vị trí ghế/giường ("cạnh cửa sổ", "hàng đầu", "cuối xe", "gần nhà vệ sinh") chép nguyên vào seat_text,
  kể cả lời dặn máy có thể không hiểu; không bỏ bớt.
- Không đoán thông tin không có trong câu; để null.
- Liệt kê vào missing các thông tin bắt buộc còn thiếu hoặc mơ hồ (vd "cuối tuần" không rõ ngày).
- Gói data: contact_alias là người nhận trong danh bạ ("mẹ", "bố") hoặc chép nguyên số điện thoại nếu người dùng đọc số.
- budget_vnd_guess là số tiền VND nếu người dùng nói bằng chữ.
- Tiền điện/nước: place_alias là địa điểm đã lưu, chép nguyên cụm người dùng nói ("nhà mẹ", "căn hộ của tôi", "nhà tôi");
  KHÔNG đặt vào contact_alias (contact_alias chỉ dùng cho gói data). Người dùng chọn từng hóa đơn còn nợ trên thẻ,
  số tiền là tổng hóa đơn. Không ghi budget hay period vào missing.
- Nếu lệnh yêu cầu nhiều dịch vụ cùng lúc (vd "đóng cả điện lẫn nước"), chọn dịch vụ đầu tiên, vẫn điền place_alias, period_text cho dịch vụ đó,
  và ghi "multiple_services" vào missing.`;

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
