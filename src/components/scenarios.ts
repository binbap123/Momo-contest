// Bảng "Thử nhanh các tình huống" cho giám khảo (đặc tả mục 8 và kịch bản video: "để giám khảo tự thử các tình huống").
// Mỗi ca nghiệm thu: câu cần gửi (câu mẫu có kết quả tách lệnh lưu sẵn, không cần khóa Gemini), các bước bấm và kết quả mong đợi.
// preset: khóa kịch bản của bảng "Mô phỏng nhà cung cấp"; giao diện hiện đúng nhãn nút từ danh mục.
import type { Service } from "./types";

export const SAMPLE_TEXT = {
  bus: "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, tối đa 900.000đ cả hai vé. Sau 21 giờ thì hỏi tôi.",
  movie: "Tìm 2 vé phim Mưa Hè ở rạp Ánh Sao tối thứ Bảy, bản phụ đề, hai ghế cạnh nhau, không combo, tổng tối đa 250.000đ.",
  electricity: "Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026.",
  water: "Đóng hết tiền nước còn nợ của căn hộ của tôi.",
  both: "Đóng cả tiền điện lẫn tiền nước nhà mẹ kỳ tháng 10/2026.",
  data: "Mua cho số của mẹ một gói dùng đủ 7 ngày, mỗi ngày ít nhất 2 GB, tối đa 100.000đ cả tuần, hết gói thì dừng.",
} as const;

export type Scenario = {
  id: string;                 // mã ca trong đặc tả mục 8
  service: Service;
  title: string;
  text: string;               // câu điền vào ô giao việc
  steps: string[];            // các bước sau khi giao việc
  preset?: string;            // kịch bản nhà cung cấp cần bấm ở bước 4
  expect: string;
  needsAi?: boolean;          // câu tự do, cần khóa Gemini (không có thì nhập tay)
};

const confirmAndOrder = (pick = "Tạo đơn cuối") => ["Xác nhận ủy quyền", `${pick} (bước 3)`];
const tamper = ["Công cụ (góc trên) → Mô phỏng nhà cung cấp → bấm kịch bản bên dưới → đóng Công cụ", "Bấm Kiểm tra lại hoặc duyệt"];

export const SCENARIOS: Scenario[] = [
  // ---- Vé xe
  { id: "OK-01", service: "bus", title: "Trả đúng đơn vé xe", text: SAMPLE_TEXT.bus,
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ 840.000đ một lần, có biên nhận, giường A04–A05 được đặt." },
  { id: "XE-01", service: "bus", title: "Đổi một giường sang tầng trên", text: SAMPLE_TEXT.bus,
    steps: [...confirmAndOrder(), ...tamper], preset: "upper_deck", expect: "CHẶN dù tổng tiền giữ nguyên; nêu giường ở tầng trên trái lời dặn." },
  { id: "XE-02", service: "bus", title: "Chuyến sau giờ phải hỏi", text: SAMPLE_TEXT.bus,
    steps: ["Xác nhận ủy quyền", "Xem mục “Cần bạn quyết định” ở bước 3"],
    expect: "Chuyến 22:30 không được tự chọn; ví hỏi lại thay vì tự nới điều kiện." },
  { id: "CH-04", service: "bus", title: "Đổi sang cặp giường khác vẫn đúng mọi điều kiện", text: SAMPLE_TEXT.bus,
    steps: [...confirmAndOrder(), ...tamper], preset: "other_pair", expect: "KHỚP với giường mới, đơn hiện giường thực tế để duyệt." },
  { id: "CH-01", service: "bus", title: "Thêm phí chưa thỏa thuận", text: SAMPLE_TEXT.bus,
    steps: [...confirmAndOrder(), ...tamper], preset: "add_fee", expect: "CHẶN bất kể tổng tiền; nêu khoản phí chưa được duyệt." },
  { id: "CH-03", service: "bus", title: "Đơn đổi sau khi đã thấy KHỚP", text: SAMPLE_TEXT.bus,
    steps: [...confirmAndOrder(), "Công cụ → Mô phỏng nhà cung cấp → bấm kịch bản bên dưới → đóng Công cụ", "Bấm thẳng Trả bằng ví thử nghiệm (không Kiểm tra lại)"],
    preset: "foreign_payee", expect: "Ví phát hiện đơn đã đổi phiên bản, hiện trước/sau, không trừ tiền." },
  // ---- Vé phim
  { id: "OK-02", service: "movie", title: "Trả đúng đơn vé phim", text: SAMPLE_TEXT.movie,
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ 220.000đ, ghế được đặt, có biên nhận." },
  { id: "PH-01", service: "movie", title: "Đổi suất phụ đề sang lồng tiếng", text: SAMPLE_TEXT.movie,
    steps: [...confirmAndOrder(), ...tamper], preset: "dubbed_show", expect: "CHẶN, nêu phiên bản mong đợi (phụ đề) và thực tế (lồng tiếng)." },
  { id: "PH-02", service: "movie", title: "Đơn thiếu dữ liệu ngôn ngữ", text: SAMPLE_TEXT.movie,
    steps: [...confirmAndOrder(), ...tamper], preset: "drop_language", expect: "CẦN LÀM RÕ, không trả tiền." },
  { id: "PH-02b", service: "movie", title: "Thêm combo khi đã dặn không combo", text: SAMPLE_TEXT.movie,
    steps: [...confirmAndOrder(), ...tamper], preset: "add_combo", expect: "CHẶN." },
  // ---- Điện / nước
  { id: "OK-03", service: "electricity", title: "Trả đúng hóa đơn điện", text: SAMPLE_TEXT.electricity,
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ 420.000đ, hóa đơn chuyển sang đã trả." },
  { id: "DI-01", service: "electricity", title: "Đổi sang hóa đơn cùng giá của địa điểm khác", text: SAMPLE_TEXT.electricity,
    steps: [...confirmAndOrder(), ...tamper], preset: "swap_place", expect: "CHẶN, chỉ rõ mã khách / địa điểm sai dù cùng 420.000đ." },
  { id: "DI-02", service: "electricity", title: "Thu nhiều hơn công nợ", text: SAMPLE_TEXT.electricity,
    steps: [...confirmAndOrder(), ...tamper], preset: "overcharge", expect: "CHẶN do sai số phải thu (đọc lại sổ công nợ khi duyệt)." },
  { id: "NU-02", service: "electricity", title: "Hóa đơn vừa được trả ở kênh khác", text: SAMPLE_TEXT.electricity,
    steps: [...confirmAndOrder(), "Công cụ → Mô phỏng nhà cung cấp → Đánh dấu hóa đơn đã trả ở kênh khác → đóng Công cụ", "Trả bằng ví thử nghiệm"],
    expect: "Ví đọc lại trạng thái công nợ, CHẶN, không ghi nợ." },
  { id: "OK-04", service: "water", title: "Trả đúng hóa đơn nước", text: SAMPLE_TEXT.water,
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ đúng tổng các hóa đơn đã chọn." },
  { id: "NU-01", service: "water", title: "Hóa đơn nước đúng mã khách nhưng sai kỳ", text: SAMPLE_TEXT.both,
    steps: ["Thẻ lượt 1/2: bấm “Không trả lượt này, chuyển sang lượt 2/2: Tiền nước”", ...confirmAndOrder(), ...tamper],
    preset: "wrong_period", expect: "CHẶN, nêu hóa đơn kỳ bạn không chọn (kỳ 09 thay cho kỳ 10)." },
  { id: "4.3", service: "electricity", title: "Đóng cả điện lẫn nước", text: SAMPLE_TEXT.both,
    steps: ["Thẻ báo lượt 1/2 (tiền điện)", "Trả xong lượt 1 (hoặc bấm chuyển lượt) → Lập lượt 2/2: Tiền nước"],
    expect: "Hai lượt duyệt chi riêng, mỗi lượt kiểm tra và ghi nợ riêng." },
  // ---- Gói data
  { id: "DATA-05", service: "mobile_data", title: "Danh bạ có hai số cùng bí danh", text: SAMPLE_TEXT.data,
    steps: ["Thẻ ủy quyền hỏi chọn số của mẹ (MobiFone hoặc Viettel)"], expect: "Ví hỏi chọn số, không tự đoán; số dư giữ nguyên." },
  { id: "DATA-01", service: "mobile_data", title: "Mua đúng gói", text: SAMPLE_TEXT.data,
    steps: ["Chọn số MobiFone của mẹ → Xác nhận ủy quyền", "Tiếp tục (bước 3)", "Trả bằng ví thử nghiệm"],
    expect: "KHỚP, ghi nợ đúng giá gói một lần, biên nhận ghi hạn dùng của gói." },
  { id: "DATA-02", service: "mobile_data", title: "Đơn đổi sang gói tự gia hạn", text: SAMPLE_TEXT.data,
    steps: ["Chọn số MobiFone của mẹ → Xác nhận ủy quyền", "Tiếp tục (bước 3)", ...tamper], preset: "swap_auto_renew",
    expect: "CHẶN, nêu điều kiện tự gia hạn trái lời dặn mua một lần." },
  { id: "DATA-03", service: "mobile_data", title: "Đổi số nhận dù cùng nhà mạng", text: SAMPLE_TEXT.data,
    steps: ["Chọn số MobiFone của mẹ → Xác nhận ủy quyền", "Tiếp tục (bước 3)", ...tamper], preset: "change_subscriber",
    expect: "CHẶN vì sai thuê bao." },
  { id: "DATA-04", service: "mobile_data", title: "Thay bằng gói ít dung lượng hơn", text: SAMPLE_TEXT.data,
    steps: ["Chọn số MobiFone của mẹ → Xác nhận ủy quyền", "Tiếp tục (bước 3)", ...tamper], preset: "swap_low_quota",
    expect: "CHẶN và hiện dung lượng thực tế." },
  { id: "DATA-06", service: "mobile_data", title: "Gói 5G cho thuê bao chỉ dùng 4G", text: SAMPLE_TEXT.data,
    steps: ["Chọn số Viettel của mẹ (chỉ dùng 4G) → Xác nhận ủy quyền", "Bước 3: bấm một gói 5G để xem lý do bị loại"],
    expect: "Gói 5G bị loại khỏi kết quả kèm lý do “số này không đăng ký được”; đưa vào đơn cuối thì CHẶN (phần B của bộ đánh giá)." },
  // ---- Câu tự do (cần AI)
  { id: "CH-05", service: "water", title: "Lệnh thiếu địa điểm", text: "Đóng tiền nước tháng trước giúp tôi.", needsAi: true,
    steps: ["Giao việc (cần khóa Gemini; không có thì chọn Nhập tay → Tiền nước)"],
    expect: "Ví hỏi địa điểm nào trong danh bạ, không tự chọn và không trả tiền." },
];
