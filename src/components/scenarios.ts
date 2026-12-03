// Bảng "Ca nghiệm thu" cho giám khảo (đặc tả mục 8 và kịch bản video: "để giám khảo tự thử các tình huống").
// Mỗi ca: câu cần gửi (câu mẫu có kết quả tách lệnh lưu sẵn, không cần khóa Gemini), các bước bấm, kết quả ví phải ra (outcome)
// và luật chính. tests/scenarios.db.test.ts chạy từng ca qua route và luật thật rồi so với outcome.
// id là mã nội bộ (đặc tả mục 8), không hiện trên giao diện. preset: khóa kịch bản của bảng nhà cung cấp; giao diện hiện nhãn nút.
import type { Service } from "./types";

export const SAMPLE_TEXT = {
  bus: "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, tối đa 900.000đ cả hai vé. Sau 21 giờ thì hỏi tôi.",
  busUnit: "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, mỗi vé tối đa 450.000đ, tổng tối đa 900.000đ. Sau 21 giờ thì hỏi tôi.",
  busExact: "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, hai giường tầng dưới cạnh nhau, mỗi vé đúng 420.000đ. Sau 21 giờ thì hỏi tôi.",
  movie: "Tìm 2 vé phim Mưa Hè ở rạp Ánh Sao tối thứ Bảy, bản phụ đề, hai ghế cạnh nhau, không combo, tổng tối đa 250.000đ.",
  electricity: "Thanh toán tiền điện nhà mẹ kỳ tháng 10/2026.",
  water: "Đóng hết tiền nước còn nợ của căn hộ của tôi.",
  both: "Đóng cả tiền điện lẫn tiền nước nhà mẹ kỳ tháng 10/2026.",
  data: "Mua cho số của mẹ một gói dùng đủ 7 ngày, mỗi ngày ít nhất 2 GB, tối đa 100.000đ cả tuần, hết gói thì dừng.",
} as const;

/** Kết quả ví phải ra: KHỚP (trả được), CẦN LÀM RÕ, CHẶN, ví hỏi lại trước khi có đơn, hoặc lựa chọn bị loại ngay khi tìm. */
export type Outcome = "MATCH" | "CLARIFY" | "BLOCK" | "ASK" | "EXCLUDED";
export const OUTCOME_LABEL: Record<Outcome, string> = { MATCH: "KHỚP", CLARIFY: "CẦN LÀM RÕ", BLOCK: "CHẶN", ASK: "HỎI LẠI", EXCLUDED: "BỊ LOẠI" };

export type Scenario = {
  id: string;                 // mã ca nội bộ (đặc tả mục 8), không hiện trên giao diện
  service: Service;
  title: string;
  text: string;               // câu điền vào ô giao việc
  steps: string[];            // các bước sau khi giao việc
  preset?: string;            // kịch bản nhà cung cấp cần bấm ở bước 4
  outcome: Outcome;
  rule?: string;              // luật chính phải có trong kết quả kiểm tra (test kiểm)
  expect: string;
  /** Bước 3: tự chọn ghế/giường khác gợi ý; consent = quy tắc vị trí người dùng bấm "Có, đổi ghế". */
  pick?: { seats: string[]; consent?: string[] };
  turn2?: boolean;            // lệnh điện + nước: bỏ lượt 1, lập lượt 2/2
  markPaid?: boolean;         // nhà cung cấp báo hóa đơn đã trả ở kênh khác
  subscriber?: string;        // gói data: số chọn ở thẻ ủy quyền (mặc định MobiFone của mẹ)
  needsAi?: boolean;          // câu tự do, cần khóa Gemini (không có thì nhập tay)
};

const confirmAndOrder = (pick = "Tạo đơn cuối") => ["Xác nhận ủy quyền", `${pick} (bước 3)`];
const tamper = ["Công cụ → Nhà cung cấp sửa đơn → bấm kịch bản → Quay lại giao dịch", "Bấm Kiểm tra lại hoặc duyệt"];
const dataSteps = (who = "MobiFone") => [`Chọn số ${who} của mẹ → Xác nhận ủy quyền`, "Tiếp tục (bước 3)"];

export const SCENARIOS: Scenario[] = [
  // ---- Vé xe
  { id: "OK-01", service: "bus", title: "Trả đúng đơn vé xe", text: SAMPLE_TEXT.bus, outcome: "MATCH",
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ 840.000đ một lần, có biên nhận, giường A04–A05 được đặt." },
  { id: "CH-04", service: "bus", title: "Đổi sang cặp giường khác vẫn đúng mọi điều kiện", text: SAMPLE_TEXT.bus, outcome: "MATCH",
    steps: [...confirmAndOrder(), ...tamper], preset: "other_pair", expect: "KHỚP với giường mới; ví hiện trước/sau, phải duyệt lại, không tự trả." },
  { id: "XE-07", service: "bus", title: "Tự chọn hai giường tầng trên và đồng ý đổi", text: SAMPLE_TEXT.bus, outcome: "MATCH",
    pick: { seats: ["B04", "B05"], consent: ["B7"] },
    steps: ["Xác nhận ủy quyền", "Bước 3: bấm hai giường đang chọn để bỏ, bấm B04 rồi B05", "Hộp hỏi: Có, đổi ghế", "Tạo đơn cuối", "Trả bằng ví thử nghiệm"],
    expect: "Ví hỏi trước khi đổi; đồng ý thì đơn KHỚP chỉ cho B04, B05; giá và các điều kiện khác vẫn kiểm." },
  { id: "XE-08", service: "bus", title: "Đã đồng ý đổi giường, nhà cung cấp lại đổi giường khác", text: SAMPLE_TEXT.bus, outcome: "BLOCK", rule: "B7",
    pick: { seats: ["B04", "B05"], consent: ["B7"] }, preset: "other_pair",
    steps: ["Làm như ca tự chọn giường tầng trên (Có, đổi ghế → Tạo đơn cuối)", ...tamper],
    expect: "CHẶN: sự đồng ý chỉ áp cho B04, B05, không cho nhà cung cấp đổi sang giường khác." },
  { id: "XE-01", service: "bus", title: "Đổi một giường sang tầng trên", text: SAMPLE_TEXT.bus, outcome: "BLOCK", rule: "B7",
    steps: [...confirmAndOrder(), ...tamper], preset: "upper_deck", expect: "CHẶN dù tổng tiền giữ nguyên; nêu giường ở tầng trên trái lời dặn." },
  { id: "XE-03", service: "bus", title: "Cùng tầng nhưng cách lối đi", text: SAMPLE_TEXT.bus, outcome: "BLOCK", rule: "B8",
    steps: [...confirmAndOrder(), ...tamper], preset: "across_aisle", expect: "CHẶN: hai giường mã liên tiếp nhưng nằm hai bên lối đi, không phải cạnh nhau." },
  { id: "XE-05", service: "bus", title: "Tổng đạt nhưng một vé vượt giá mỗi vé", text: SAMPLE_TEXT.busUnit, outcome: "BLOCK", rule: "C6",
    steps: [...confirmAndOrder(), ...tamper], preset: "uneven_price",
    expect: "CHẶN: tổng vẫn dưới 900.000đ nhưng một vé quá 450.000đ; ví kiểm từng vé, không tính trung bình." },
  { id: "XE-06", service: "bus", title: "Nhà cung cấp giảm giá khi đã dặn đúng giá", text: SAMPLE_TEXT.busExact, outcome: "BLOCK", rule: "C6",
    steps: [...confirmAndOrder(), ...tamper], preset: "price_down",
    expect: "CHẶN: rẻ hơn vẫn sai điều kiện “mỗi vé đúng 420.000đ”." },
  { id: "CH-01", service: "bus", title: "Thêm phí chưa thỏa thuận", text: SAMPLE_TEXT.bus, outcome: "BLOCK", rule: "C4",
    steps: [...confirmAndOrder(), ...tamper], preset: "add_fee", expect: "CHẶN bất kể tổng tiền; nêu khoản phí chưa được duyệt." },
  { id: "CH-03", service: "bus", title: "Đơn đổi sau khi đã thấy KHỚP", text: SAMPLE_TEXT.bus, outcome: "BLOCK", rule: "C3",
    steps: [...confirmAndOrder(), "Công cụ → Nhà cung cấp sửa đơn → bấm kịch bản → Quay lại giao dịch", "Bấm thẳng Trả bằng ví thử nghiệm (không Kiểm tra lại)"],
    preset: "foreign_payee", expect: "Ví phát hiện đơn đã đổi phiên bản, hiện trước/sau, không trừ tiền." },
  { id: "XE-04", service: "bus", title: "Đơn bỏ mã giường", text: SAMPLE_TEXT.bus, outcome: "CLARIFY", rule: "B0",
    steps: [...confirmAndOrder(), ...tamper], preset: "drop_seats", expect: "CẦN LÀM RÕ: thiếu mã giường để đối chiếu, không trả tiền." },
  { id: "XE-02", service: "bus", title: "Chuyến sau giờ phải hỏi", text: SAMPLE_TEXT.bus, outcome: "ASK",
    steps: ["Xác nhận ủy quyền", "Xem mục “Cần bạn quyết định” ở bước 3"],
    expect: "Chuyến 22:30 không được tự chọn; ví hỏi lại thay vì tự nới điều kiện." },
  // ---- Vé phim
  { id: "OK-02", service: "movie", title: "Trả đúng đơn vé phim", text: SAMPLE_TEXT.movie, outcome: "MATCH",
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ 220.000đ, ghế được đặt, có biên nhận." },
  { id: "PH-03", service: "movie", title: "Tự chọn hai ghế không liền và đồng ý đổi", text: SAMPLE_TEXT.movie, outcome: "MATCH",
    pick: { seats: ["A3", "A5"], consent: ["M9"] },
    steps: ["Xác nhận ủy quyền", "Bước 3: bỏ hai ghế đang chọn, bấm A3 rồi A5", "Hộp hỏi: Có, đổi ghế", "Tạo đơn cuối", "Trả bằng ví thử nghiệm"],
    expect: "Ví hỏi vì đã dặn ghế cạnh nhau; đồng ý thì KHỚP chỉ cho A3, A5." },
  { id: "PH-01", service: "movie", title: "Đổi suất phụ đề sang lồng tiếng", text: SAMPLE_TEXT.movie, outcome: "BLOCK",
    steps: [...confirmAndOrder(), ...tamper], preset: "dubbed_show", expect: "CHẶN, nêu phiên bản mong đợi (phụ đề) và thực tế (lồng tiếng)." },
  { id: "PH-02b", service: "movie", title: "Thêm combo khi đã dặn không combo", text: SAMPLE_TEXT.movie, outcome: "BLOCK",
    steps: [...confirmAndOrder(), ...tamper], preset: "add_combo", expect: "CHẶN." },
  { id: "PH-04", service: "movie", title: "Hai ghế số liên tiếp nhưng cách lối đi", text: SAMPLE_TEXT.movie, outcome: "BLOCK", rule: "M9",
    steps: [...confirmAndOrder(), ...tamper], preset: "across_aisle", expect: "CHẶN: không phải hai ghế cạnh nhau." },
  { id: "PH-02", service: "movie", title: "Đơn thiếu dữ liệu ngôn ngữ", text: SAMPLE_TEXT.movie, outcome: "CLARIFY",
    steps: [...confirmAndOrder(), ...tamper], preset: "drop_language", expect: "CẦN LÀM RÕ, không trả tiền." },
  // ---- Điện / nước
  { id: "OK-03", service: "electricity", title: "Trả đúng hóa đơn điện", text: SAMPLE_TEXT.electricity, outcome: "MATCH",
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ 420.000đ, hóa đơn chuyển sang đã trả." },
  { id: "OK-04", service: "water", title: "Trả đúng hóa đơn nước", text: SAMPLE_TEXT.water, outcome: "MATCH",
    steps: [...confirmAndOrder(), "Trả bằng ví thử nghiệm"], expect: "KHỚP, ghi nợ đúng tổng các hóa đơn đã chọn." },
  { id: "4.3", service: "electricity", title: "Đóng cả điện lẫn nước", text: SAMPLE_TEXT.both, outcome: "MATCH",
    steps: ["Thẻ báo lượt 1/2 (tiền điện)", "Trả xong lượt 1 (hoặc bấm chuyển lượt) → Lập lượt 2/2: Tiền nước"],
    expect: "Hai lượt duyệt chi riêng, mỗi lượt kiểm tra và ghi nợ riêng." },
  { id: "DI-01", service: "electricity", title: "Đổi sang hóa đơn cùng giá của địa điểm khác", text: SAMPLE_TEXT.electricity, outcome: "BLOCK",
    steps: [...confirmAndOrder(), ...tamper], preset: "swap_place", expect: "CHẶN, chỉ rõ mã khách / địa điểm sai dù cùng 420.000đ." },
  { id: "DI-02", service: "electricity", title: "Thu nhiều hơn công nợ", text: SAMPLE_TEXT.electricity, outcome: "BLOCK",
    steps: [...confirmAndOrder(), ...tamper], preset: "overcharge", expect: "CHẶN do sai số phải thu (đọc lại sổ công nợ khi duyệt)." },
  { id: "NU-02", service: "electricity", title: "Hóa đơn vừa được trả ở kênh khác", text: SAMPLE_TEXT.electricity, outcome: "BLOCK", markPaid: true,
    steps: [...confirmAndOrder(), "Công cụ → Nhà cung cấp sửa đơn → Hóa đơn đã trả ở kênh khác → Quay lại giao dịch", "Trả bằng ví thử nghiệm"],
    expect: "Ví đọc lại trạng thái công nợ, CHẶN, không ghi nợ." },
  { id: "NU-01", service: "water", title: "Hóa đơn nước đúng mã khách nhưng sai kỳ", text: SAMPLE_TEXT.both, outcome: "BLOCK", turn2: true,
    steps: ["Thẻ lượt 1/2: bấm “Không trả lượt này, chuyển sang lượt 2/2: Tiền nước”", ...confirmAndOrder(), ...tamper],
    preset: "wrong_period", expect: "CHẶN, nêu hóa đơn kỳ bạn không chọn (kỳ 09 thay cho kỳ 10)." },
  { id: "DI-03", service: "electricity", title: "Đơn bỏ mã hóa đơn", text: SAMPLE_TEXT.electricity, outcome: "CLARIFY",
    steps: [...confirmAndOrder(), ...tamper], preset: "drop_bill_code", expect: "CẦN LÀM RÕ: thiếu mã hóa đơn để đối chiếu với sổ công nợ, không trả tiền." },
  // ---- Gói data
  { id: "DATA-01", service: "mobile_data", title: "Mua đúng gói", text: SAMPLE_TEXT.data, outcome: "MATCH",
    steps: [...dataSteps(), "Trả bằng ví thử nghiệm"],
    expect: "KHỚP, ghi nợ đúng giá gói một lần, biên nhận ghi hạn dùng của gói." },
  { id: "DATA-02", service: "mobile_data", title: "Đúng giá nhưng gói tự gia hạn", text: SAMPLE_TEXT.data, outcome: "BLOCK",
    steps: [...dataSteps(), ...tamper], preset: "swap_auto_renew",
    expect: "CHẶN dù cùng giá: gói tự gia hạn trái lời dặn “hết gói thì dừng”." },
  { id: "DATA-03", service: "mobile_data", title: "Đổi số nhận dù cùng nhà mạng", text: SAMPLE_TEXT.data, outcome: "BLOCK",
    steps: [...dataSteps(), ...tamper], preset: "change_subscriber", expect: "CHẶN vì sai thuê bao." },
  { id: "DATA-04", service: "mobile_data", title: "Thay bằng gói ít dung lượng hơn", text: SAMPLE_TEXT.data, outcome: "BLOCK",
    steps: [...dataSteps(), ...tamper], preset: "swap_low_quota", expect: "CHẶN và hiện dung lượng thực tế." },
  { id: "DATA-06", service: "mobile_data", title: "Gói 5G cho thuê bao chỉ dùng 4G", text: SAMPLE_TEXT.data, outcome: "EXCLUDED", subscriber: "sub_me_vtl",
    steps: [...dataSteps("Viettel"), "Bước 3: mở mục “lựa chọn bị loại và lý do”"],
    expect: "Gói 5G bị loại khỏi kết quả kèm lý do “số này không đăng ký được”; ví không tự chọn gói đó." },
  { id: "DATA-07", service: "mobile_data", title: "Đơn bỏ trường gia hạn", text: SAMPLE_TEXT.data, outcome: "CLARIFY",
    steps: [...dataSteps(), ...tamper], preset: "drop_renew_field", expect: "CẦN LÀM RÕ: không biết gói có tự gia hạn không, không trả tiền." },
  { id: "DATA-05", service: "mobile_data", title: "Danh bạ có hai số cùng bí danh", text: SAMPLE_TEXT.data, outcome: "ASK",
    steps: ["Thẻ ủy quyền hỏi chọn số của mẹ (MobiFone hoặc Viettel)"], expect: "Ví hỏi chọn số, không tự đoán; số dư giữ nguyên." },
  // ---- Câu tự do (cần AI)
  { id: "CH-05", service: "water", title: "Lệnh thiếu địa điểm", text: "Đóng tiền nước tháng trước giúp tôi.", needsAi: true, outcome: "ASK",
    steps: ["Giao việc (cần khóa Gemini; không có thì chọn Nhập tay → Tiền nước)"],
    expect: "Ví hỏi địa điểm nào trong danh bạ, không tự chọn và không trả tiền." },
];
