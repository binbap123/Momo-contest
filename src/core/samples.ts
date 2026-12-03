// Câu mẫu (đặc tả mục 4 và 7.1): bốn nút trên giao diện (điện và nước gộp một nút) cùng hai câu điện, nước riêng kèm đầu ra tách lệnh lưu sẵn: bấm câu mẫu không tốn lượt gọi Gemini.
// Người dùng sửa câu thì không còn khớp nguyên văn, route parse gọi Gemini như lệnh mới.
import type { Service } from "./mandate";
import type { ParsedRaw } from "./normalize";

/** hidden: không hiện thành nút câu mẫu nhưng vẫn dùng đầu ra lưu sẵn khi người dùng gõ đúng nguyên văn. icon: ghi đè biểu tượng nút. */
export type Sample = { service: Service; label: string; text: string; raw: ParsedRaw; hidden?: boolean; icon?: string };

export const SAMPLES: Sample[] = [
  {
    service: "bus", label: "Vé xe",
    text: "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, tối đa 900.000đ cả hai vé. Sau 21 giờ thì hỏi tôi.",
    raw: { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "tối thứ Sáu", time_text: null, quantity: 2,
      budget_text: "tối đa 900.000đ", budget_vnd_guess: null, seat_text: "hai giường tầng dưới cạnh nhau",
      escalate_text: "Sau 21 giờ thì hỏi tôi", missing: [] },
  },
  // Ca nghiệm thu: điều kiện giá mỗi vé (đầu ra lưu sẵn, không hiện thành nút câu mẫu)
  {
    service: "bus", label: "Vé xe: mỗi vé và tổng", hidden: true,
    text: "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, mỗi vé tối đa 450.000đ, tổng tối đa 900.000đ. Sau 21 giờ thì hỏi tôi.",
    raw: { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "tối thứ Sáu", time_text: null, quantity: 2,
      budget_text: "mỗi vé tối đa 450.000đ, tổng tối đa 900.000đ", budget_vnd_guess: null, seat_text: "hai giường tầng dưới cạnh nhau",
      escalate_text: "Sau 21 giờ thì hỏi tôi", missing: [],
      price_conditions: [
        { scope: "unit", op: "lte", amount_vnd: 450_000, evidence: "mỗi vé tối đa 450.000đ" },
        { scope: "total", op: "lte", amount_vnd: 900_000, evidence: "tổng tối đa 900.000đ" },
      ] },
  },
  {
    service: "bus", label: "Vé xe: đúng giá mỗi vé", hidden: true,
    text: "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, mỗi vé đúng 420.000đ. Sau 21 giờ thì hỏi tôi.",
    raw: { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "tối thứ Sáu", time_text: null, quantity: 2,
      budget_text: "mỗi vé đúng 420.000đ", budget_vnd_guess: null, seat_text: "hai giường tầng dưới cạnh nhau",
      escalate_text: "Sau 21 giờ thì hỏi tôi", missing: [],
      price_conditions: [{ scope: "unit", op: "eq", amount_vnd: 420_000, evidence: "mỗi vé đúng 420.000đ" }] },
  },
  {
    // Một nút cho cả điện lẫn nước: lượt 1/2 tiền điện, lượt 2/2 tiền nước cùng địa điểm và kỳ (đặc tả 4.3).
    service: "electricity", label: "Tiền điện/nước", icon: "⚡💧",
    text: "Đóng cả tiền điện lẫn tiền nước nhà mẹ kỳ tháng 10/2026.",
    raw: { service: "electricity", place_alias: "nhà mẹ", period_text: "kỳ tháng 10/2026", budget_text: null, missing: ["multiple_services"] },
  },
  {
    service: "electricity", label: "Tiền điện", hidden: true,
    text: "Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026.",
    raw: { service: "electricity", place_alias: "nhà mẹ", period_text: "kỳ tháng 10/2026", budget_text: null, missing: [] },
  },
  {
    service: "water", label: "Tiền nước", hidden: true,
    text: "Đóng hết tiền nước còn nợ của căn hộ của tôi.",
    raw: { service: "water", place_alias: "căn hộ của tôi", period_text: null, budget_text: null, missing: [] },
  },
  {
    service: "movie", label: "Vé phim",
    text: "Tìm 2 vé phim Mưa Hè ở rạp Ánh Sao tối thứ Bảy, bản phụ đề, hai ghế cạnh nhau, không combo, tổng tối đa 250.000đ.",
    raw: { service: "movie", movie_text: "Mưa Hè", cinema_text: "Ánh Sao", date_text: "tối thứ Bảy", time_text: null, quantity: 2,
      language_text: "phụ đề", seat_text: "hai ghế cạnh nhau", combo_text: "không combo", budget_text: "tổng tối đa 250.000đ",
      budget_vnd_guess: null, missing: [] },
  },
  {
    service: "mobile_data", label: "Gói data",
    text: "Mua cho số của mẹ một gói dùng đủ 7 ngày, mỗi ngày ít nhất 2 GB, tối đa 100.000đ cả tuần, hết gói thì dừng.",
    raw: { service: "mobile_data", contact_alias: "số của mẹ", data_text: "đủ 7 ngày, mỗi ngày ít nhất 2 GB",
      budget_text: "tối đa 100.000đ", renew_text: "hết gói thì dừng", missing: [] },
  },
];

const fold = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** Câu gửi lên trùng nguyên văn câu mẫu (bỏ qua hoa thường, khoảng trắng) thì trả đầu ra lưu sẵn. */
export function cachedParse(text: string): ParsedRaw | null {
  const f = fold(text);
  return SAMPLES.find((s) => fold(s.text) === f)?.raw ?? null;
}
