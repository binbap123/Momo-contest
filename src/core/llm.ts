// Lời dặn tách lệnh và giới hạn lượt gọi AI của ứng dụng. Gọi model nằm ở core/aiParse.ts (Gemini, dự phòng Groq);
// hợp đồng đầu ra ở core/parseSchema.ts. Model chỉ đọc câu tiếng Việt và trả JSON văn bản thô; code chuẩn hoá, Zod kiểm tra.
export { ParseSchema } from "./parseSchema";
export { DEFAULT_FALLBACK_MODEL, LlmUnavailableError, describeLlmError, parseWithAi } from "./aiParse";

// ---------------------------------------------------------------- Tách lệnh

export const PARSE_SYSTEM_PROMPT = `Bạn tách lệnh tiếng Việt thành JSON cho một ví điện tử. Dịch vụ: vé xe khách (bus), vé phim (movie),
tiền điện (electricity), tiền nước (water), gói data 4G/5G (mobile_data).
Quy tắc:
- Chép nguyên cụm từ người dùng nói vào trường *_text, không tự đổi ngày hay tính tiền.
  Câu gõ không dấu thì chép đúng như vậy, KHÔNG tự thêm dấu hay sửa chữ ("mua he" giữ là "mua he").
- Lời dặn kiểu "sau 21 giờ thì hỏi tôi" là escalate_text, không phải khung giờ; đừng bỏ sót.
- budget_text phải giữ cả từ so sánh đứng trước số tiền: "dưới 300 nghìn" (KHÔNG chỉ "300 nghìn"), "tối đa 900k", "không quá 1 triệu".
  "dưới" và "tối đa" khác nghĩa nên bỏ mất chữ này là sai.
- price_conditions: mọi điều kiện giá, mỗi điều kiện một phần tử {scope, op, amount_vnd, min_vnd, min_inclusive, max_vnd, max_inclusive, evidence}.
  op: "dưới" = lt; "tối đa", "không quá" = lte; "trên", "hơn" = gt; "tối thiểu", "ít nhất", "không dưới" = gte (KHÔNG phải lt);
  "đúng giá", "đúng 150k" = eq; "từ 100k đến 150k" = range với hai đầu gồm biên; "trên 100k nhưng dưới 150k" = range với hai đầu không gồm biên;
  "tầm", "khoảng" một mức = approx (KHÔNG phải eq). Không rõ cách so thì KHÔNG tự chọn lte; để op theo đúng chữ người dùng.
  scope: "mỗi vé", "giá vé", "/vé" = unit; "tổng", "cả hai vé", giá gói data, tổng hóa đơn = total; không nói rõ = unknown.
  "tầng trên", "tầng dưới", "hàng trên" là vị trí ghế, không phải điều kiện giá. "200k" là tiền; "k gia hạn" không phải tiền.
  "tối thiểu 5GB" là dung lượng, không phải giá.
  Ký hiệu, viết cách hay sát số: "<" = lt, "<=" và "≤" = lte, ">" = gt, ">=" và "≥" = gte, "=" = eq ("tổng=150k", "tổng = 150.000đ",
  "tổng đúng 150000" là cùng một điều kiện eq 150000). "tổng >=100000 và <150000" = range, min gồm biên, max không gồm biên.
  Mỗi đầu khoảng giữ từ so sánh của nó: "từ 425000 đến dưới 500000" = range min 425000 gồm biên, max 500000 không gồm biên.
  Phủ định trước từ so sánh đảo chiều: "không được thấp hơn 500000" = gte 500000, "không được vượt quá 500k" = lte 500000.
  "500 000 đồng" (nhóm nghìn cách nhau bằng dấu cách) = 500000; dấu hai chấm sau từ so sánh ("phải bằng: 500000") không đổi nghĩa.
  Số viết liền không đơn vị là đồng khi đi cùng từ so sánh hoặc từ chỉ tiền ("tổng đúng 500000" = 500000đ, "giá <=70000" = 70000đ);
  amount_vnd là số nguyên đồng, giữ đúng từng đồng (125501 là 125501). Số điện thoại, mã khách hàng, số vé, giờ, ngày, GB không phải giá.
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
  và ghi "multiple_services" vào missing.
- auto_pick: người dùng có để ví chọn thay một mục không. Mỗi mục một phần tử {target, stance, evidence}; evidence chép NGUYÊN đoạn câu.
  delegate: cho ví chọn thay, nói theo bất kỳ cách nào ("phim nào cũng được", "bạn quyết định phim giúp mình", "không kén nhà xe",
  "cứ lấy gói rẻ nhất", "kỳ nào cũng được"). suggest: chỉ hỏi gợi ý, chưa giao quyền ("có phim gì hay?"). forbid: cấm chọn hộ ("đừng chọn hộ tôi").
  Câu hỏi ("nhà xe nào cũng được à?") KHÔNG phải delegate. Không nói gì về mục đó thì không thêm phần tử (KHÔNG mặc định là delegate).
  Cho chọn thay một mục không có nghĩa cho chọn mục khác: "phim nào cũng được" chỉ là movie, không phải rạp hay ngày.
  Mục được chọn thay thì để trống trường tên tương ứng (movie_text, operator_text...) và KHÔNG ghi mục đó vào missing.
- Không bao giờ đoán điểm đi/đến, ngày, số vé, ngân sách, số điện thoại, mã khách hàng.`;

// ---------------------------------------------------------------- Giới hạn lượt gọi

export const MAX_LLM_CALLS_PER_SESSION = 30;
const calls = new Map<string, number>();

/** Đếm lượt tách lệnh bằng AI mỗi phiên: một câu người dùng gửi là một lượt, dù chuỗi dự phòng gọi Gemini rồi Groq.
 * Hết lượt thì route trả lỗi trước khi gọi bất kỳ provider nào. TODO: bộ đếm trong bộ nhớ chỉ đúng trên một tiến trình; trên Vercel nên lưu vào database. */
export function takeLlmQuota(sessionId: string): boolean {
  const used = calls.get(sessionId) ?? 0;
  if (used >= MAX_LLM_CALLS_PER_SESSION) return false;
  calls.set(sessionId, used + 1);
  return true;
}
