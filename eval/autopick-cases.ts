// Bộ đánh giá ngữ nghĩa "tự chọn phương án" cho model thật (Gemini/Groq): cách nói CHƯA dùng khi viết lời dặn hay test
// (tests/autopick.test.ts dùng câu khác). Chạy bằng `pnpm eval:autopick` (tốn lượt gọi AI, cần khóa trong .env.local).
// Test tự động chỉ kiểm tra bộ câu viết đúng và hàm chấm (tests/eval-autopick.test.ts), KHÔNG gọi model.
//
// Mỗi câu ghi:
// - picks: mục ví được tự chọn sau khi chuẩn hoá (đúng tập này, không thừa không thiếu). [] = không giao quyền gì.
// - expect: giá trị vài trường của giấy ủy quyền (vd thể loại, ưu tiên, giờ đến). undefined trong expect = trường phải để trống.
// - expectMissing: trường ví phải hỏi lại (không được tự điền).
// - billPick: điện/nước, cách chọn kỳ ("one" = một kỳ, "all" = trả hết, null = không nói, nhiều kỳ thì hỏi).
import type { AutoTarget } from "@/core/mandate";

export type AutopickCase = {
  id: string; service: "bus" | "movie" | "electricity" | "water" | "mobile_data"; text: string;
  kind: "delegate" | "specified" | "suggest" | "not_provided" | "forbid" | "question" | "scope";
  picks: AutoTarget[];
  expect?: Record<string, unknown>;
  expectMissing?: string[];
  billPick?: "one" | "all" | null;
  note?: string;
};

export const AUTOPICK_CASES: AutopickCase[] = [
  // ---------------------------------------------------------------- Vé phim
  { id: "ap-m01", service: "movie", kind: "delegate", text: "Lấy 2 vé tối thứ Bảy ở rạp Ánh Sao, xem gì cũng được, dưới 250k",
    picks: ["movie"], expect: { movieId: null, cinemaIds: ["anh_sao"], quantity: 2 } },
  { id: "ap-m02", service: "movie", kind: "scope", text: "Phim thì em cứ quyết, miễn đừng phim ma, 2 vé tối mai rạp Trăng Ngàn, tối đa 300 nghìn",
    picks: ["movie"], expect: { movieId: null, excludeGenres: ["kinh dị"] }, note: "“phim ma” = kinh dị" },
  { id: "ap-m03", service: "movie", kind: "suggest", text: "Mai đi xem phim với bạn, có gợi ý phim nào không?",
    picks: [], expectMissing: ["movieId"] },
  { id: "ap-m04", service: "movie", kind: "not_provided", text: "Đặt 2 vé phim tối mai ở Ánh Sao, phim nào thì tôi chưa nghĩ ra",
    picks: [], expectMissing: ["movieId"], note: "chưa nghĩ ra không phải giao quyền" },
  { id: "ap-m05", service: "movie", kind: "question", text: "Xem phim gì cũng được hả? Vậy 2 vé tối mai rạp Ánh Sao",
    picks: [], expectMissing: ["movieId"] },
  { id: "ap-m06", service: "movie", kind: "scope", text: "Chọn đại một phim hoạt hình cho bé, 3 vé sáng chủ nhật rạp Ánh Sao, dưới 400 nghìn",
    picks: ["movie"], expect: { genres: ["hoạt hình"], quantity: 3 } },
  { id: "ap-m07", service: "movie", kind: "delegate", text: "phim j cung dc mien la 2D, 2 ve toi mai, duoi 300k",
    picks: ["movie"], expect: { format: "2D" }, expectMissing: ["cinemaIds"] },
  { id: "ap-m08", service: "movie", kind: "specified", text: "2 vé Gió Bấc tối mai rạp Trăng Ngàn, đừng chọn phim khác cho tôi, tối đa 300k",
    picks: [], expect: { movieId: "gio_bac" } },
  { id: "ap-m09", service: "movie", kind: "delegate", text: "Rạp nào cũng được, phim nào cũng được, 2 vé tối mai, không quá 250k",
    picks: ["cinema", "movie"], expect: { movieId: null, cinemaIds: null } },
  { id: "ap-m10", service: "movie", kind: "forbid", text: "Mua 2 vé xem phim tối mai ở Ánh Sao, nhưng phim để tôi tự chọn nhé",
    picks: [], expectMissing: ["movieId"] },

  // ---------------------------------------------------------------- Vé xe
  { id: "ap-b01", service: "bus", kind: "delegate", text: "Đặt 1 vé Sài Gòn lên Đà Lạt sáng mai, xe hãng nào cũng ok, dưới 400k",
    picks: ["operator"], expect: { operatorIds: null, quantity: 1 } },
  { id: "ap-b02", service: "bus", kind: "delegate", text: "Tôi không quan trọng nhà xe, 2 vé HCM đi Vũng Tàu thứ 7, tối đa 500 nghìn",
    picks: ["operator"] },
  { id: "ap-b03", service: "bus", kind: "question", text: "Nhà xe nào cũng được hả em? 2 vé đi Đà Lạt tối mai từ TP.HCM",
    picks: [] },
  { id: "ap-b04", service: "bus", kind: "delegate", text: "2 vé đi Đà Lạt tối mai, chọn nhà xe giúp anh nhé, dưới 900k",
    picks: ["operator"], expectMissing: ["origin"], note: "không đoán điểm đi" },
  { id: "ap-b05", service: "bus", kind: "delegate", text: "Xe nào rẻ nhất thì lấy, 1 vé Cần Thơ về Sài Gòn chủ nhật",
    picks: ["operator"], expect: { prefer: "cheapest", budget: undefined }, note: "ưu tiên rẻ không phải ngân sách" },
  { id: "ap-b06", service: "bus", kind: "delegate", text: "Đi Đà Lạt từ Sài Gòn ngày mai, đến nơi trước 6 giờ sáng là được, nhà xe tùy em, 1 vé",
    picks: ["operator"], expect: { arriveBy: "06:00" } },
  { id: "ap-b07", service: "bus", kind: "forbid", text: "2 vé TP.HCM đi Đà Lạt tối mai, đừng chọn nhà xe hộ tôi",
    picks: [] },
  { id: "ap-b08", service: "bus", kind: "delegate", text: "bat ky nha xe nao cung dc, 2 ve hcm di vung tau mai, duoi 400k",
    picks: ["operator"] },
  { id: "ap-b09", service: "bus", kind: "not_provided", text: "2 vé TP.HCM đi Đà Lạt tối mai, tối đa 900 nghìn",
    picks: [], expect: { operatorIds: null }, note: "không nói nhà xe = mặc định mọi nhà xe, không phải giao quyền" },

  // ---------------------------------------------------------------- Gói data
  { id: "ap-d01", service: "mobile_data", kind: "delegate", text: "Nạp data cho mẹ, gói nào ổn thì lấy, không gia hạn, dưới 50 nghìn",
    picks: ["package"], expectMissing: ["subscriberId"], note: "mẹ có hai số: hỏi số, không tự chọn số" },
  { id: "ap-d02", service: "mobile_data", kind: "delegate", text: "Mua cho em gái gói 3GB nào cũng được, dưới 30 nghìn",
    picks: ["package"], expect: { gb: 3 } },
  { id: "ap-d03", service: "mobile_data", kind: "suggest", text: "Có gói data nào rẻ cho số của tôi không?",
    picks: [] },
  { id: "ap-d04", service: "mobile_data", kind: "delegate", text: "Gói data cho tôi thì tùy bạn, miễn đủ 2GB mỗi ngày trong 7 ngày",
    picks: ["package"], expect: { gb: 2, days: 7, allocation: "daily" } },
  { id: "ap-d05", service: "mobile_data", kind: "delegate", text: "mua goi data cho so 0912345678 goi nao cung dc duoi 20k",
    picks: ["package"], expect: { subscriberId: "tel:0912345678" } },

  // ---------------------------------------------------------------- Điện / nước
  { id: "ap-u01", service: "water", kind: "delegate", text: "Trả giúp hóa đơn nước căn hộ của tôi, tháng nào trước cũng được",
    picks: ["period"], billPick: "one" },
  { id: "ap-u02", service: "electricity", kind: "not_provided", text: "Thanh toán hết tiền điện nhà mẹ còn nợ",
    picks: [], billPick: "all" },
  { id: "ap-u03", service: "electricity", kind: "not_provided", text: "Đóng tiền điện căn hộ của tôi",
    picks: [], billPick: null },
  { id: "ap-u04", service: "electricity", kind: "delegate", text: "Đóng tiền điện mã PN01009833, kỳ nào cũng được",
    picks: ["period"], expect: { placeId: undefined }, expectMissing: ["placeId"], note: "mã lệch một số: không sửa, hỏi" },
  { id: "ap-u05", service: "water", kind: "question", text: "Đóng tiền nước nhà mẹ, kỳ nào cũng được à?",
    picks: [], billPick: null },
];
