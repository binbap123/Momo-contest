// Bộ đánh giá điều kiện giá cho model thật (Gemini/Groq): cách nói CHƯA dùng trong tests/price-language.test.ts hay lời dặn.
// Chạy bằng `pnpm eval:price` (tốn lượt gọi AI, cần khóa trong .env.local). Test tự động chỉ kiểm tra bộ câu viết đúng và hàm chấm
// (tests/eval-price.test.ts), KHÔNG gọi model. Tới nay CHƯA chạy với model thật.
//
// Mỗi câu ghi đáp án cho ba trường giá của giấy ủy quyền (chỉ các trường này được chấm):
// - budget (tổng đơn / giá gói / hạn mức), unitPrice (mỗi vé), pendingPrice (chưa rõ mỗi vé hay tổng).
// - Giá trị là PriceCond đầy đủ; { amountVnd } không có op = "tầm / chừng": giữ số, chưa có cách so; null = phải để trống.
//   Trường không ghi = cũng phải để trống.
// - ask: các trường giá ví phải hỏi lại (đúng tập này: hỏi thiếu hay hỏi thừa đều sai). Không ghi = không hỏi gì về giá.
import type { PriceCond } from "@/core/price";

export const PRICE_FIELDS = ["budget", "unitPrice", "pendingPrice"] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
export type PriceExpect = PriceCond | { amountVnd: number } | null;

export type PriceCase = {
  id: string; service: "bus" | "movie" | "electricity" | "water" | "mobile_data"; text: string;
  kind: "eq" | "lt" | "lte" | "gt" | "gte" | "range" | "approx" | "scope" | "plain" | "none" | "trap" | "clarify";
  expect: Partial<Record<PriceField, PriceExpect>>;
  ask?: PriceField[];
  note?: string;
};

const at = (op: "lt" | "lte" | "gt" | "gte" | "eq", amountVnd: number): PriceCond => ({ op, amountVnd });
const range = (min: number, minIn: boolean, max: number, maxIn: boolean): PriceCond =>
  ({ op: "range", min: { amountVnd: min, inclusive: minIn }, max: { amountVnd: max, inclusive: maxIn } });

export const PRICE_CASES: PriceCase[] = [
  // ---------------------------------------------------------------- Vé xe
  { id: "pc-b01", service: "bus", kind: "eq", text: "Đặt 2 giường đi Đà Lạt tối thứ Sáu, tổng cộng phải đúng 860 nghìn",
    expect: { budget: at("eq", 860_000) } },
  { id: "pc-b02", service: "bus", kind: "gte", text: "3 vé Sài Gòn - Đà Lạt chủ nhật, vé nào cũng phải từ 400 ngàn trở lên cho xe xịn",
    expect: { unitPrice: at("gte", 400_000) }, note: "“vé nào cũng” = mỗi vé" },
  { id: "pc-b03", service: "bus", kind: "lt", text: "2 vé đi Đà Lạt thứ Bảy, cả hai vé chưa tới 800k",
    expect: { budget: at("lt", 800_000) } },
  { id: "pc-b04", service: "bus", kind: "range", text: "2 vé Đà Lạt t7, mỗi vé hơn 350k mà không tới 450k",
    expect: { unitPrice: range(350_000, false, 450_000, false) } },
  { id: "pc-b05", service: "bus", kind: "approx", text: "Đặt 2 vé đi Đà Lạt tối thứ Bảy, tổng chừng 850 nghìn",
    expect: { budget: { amountVnd: 850_000 } }, ask: ["budget"], note: "ước chừng: không tự chọn ≤ hay =" },
  { id: "pc-b06", service: "bus", kind: "scope", text: "2 vé xe đi Đà Lạt thứ Bảy, giá đúng 420 nghìn",
    expect: { pendingPrice: at("eq", 420_000) }, ask: ["pendingPrice"] },
  { id: "pc-b07", service: "bus", kind: "trap", text: "2 giường tầng trên đi Đà Lạt thứ Bảy, không vượt quá 760 nghìn",
    expect: { budget: at("lte", 760_000) }, note: "“tầng trên” là vị trí" },
  { id: "pc-b08", service: "bus", kind: "none", text: "2 vé Sài Gòn đi Đà Lạt sáng thứ Bảy, giường dưới",
    expect: {}, ask: ["budget"], note: "không nói giá: hỏi, không tự đặt" },
  { id: "pc-b09", service: "bus", kind: "range", text: "Đi Đà Lạt thứ Bảy 2 người, tổng tiền trong khoảng 700 đến 900 nghìn",
    expect: { budget: range(700_000, true, 900_000, true) }, note: "“khoảng A đến B” là khoảng, không phải ước chừng" },
  { id: "pc-b10", service: "bus", kind: "plain", text: "2 vé Đà Lạt thứ Bảy, 900 nghìn",
    expect: { budget: at("lte", 900_000) }, note: "số trơn: ≤ kèm cờ vàng" },
  { id: "pc-b11", service: "bus", kind: "gt", text: "2 vé đi Đà Lạt t7 loại trên 400k một vé",
    expect: { unitPrice: at("gt", 400_000) } },
  { id: "pc-b12", service: "bus", kind: "scope", text: "2 vé đi Đà Lạt thứ Bảy, mỗi giường không dưới 400k nhưng tổng không quá 900k",
    expect: { unitPrice: at("gte", 400_000), budget: at("lte", 900_000) } },
  { id: "pc-b13", service: "bus", kind: "trap", text: "2 vé Đà Lạt thứ Bảy, đừng lấy vé dưới 400k mỗi vé",
    expect: { unitPrice: at("gte", 400_000) }, note: "phủ định “đừng lấy … dưới” = ≥" },

  // ---------------------------------------------------------------- Vé phim
  { id: "pc-m01", service: "movie", kind: "eq", text: "2 vé Mưa Hè tối thứ Bảy ở Ánh Sao, giá mỗi vé phải bằng đúng 110 nghìn",
    expect: { unitPrice: at("eq", 110_000) } },
  { id: "pc-m02", service: "movie", kind: "lte", text: "2 ve mua he toi t7 rap anh sao, tong khong vuot 250k",
    expect: { budget: at("lte", 250_000) } },
  { id: "pc-m03", service: "movie", kind: "gt", text: "2 vé Mưa Hè tối thứ Bảy rạp Ánh Sao, lấy suất trên 120 nghìn mỗi vé",
    expect: { unitPrice: at("gt", 120_000) } },
  { id: "pc-m04", service: "movie", kind: "range", text: "Hai vé Mưa Hè tối thứ Bảy Ánh Sao, tổng từ 200 nghìn trở lên nhưng dưới 300 nghìn",
    expect: { budget: range(200_000, true, 300_000, false) } },
  { id: "pc-m05", service: "movie", kind: "approx", text: "2 vé Mưa Hè tối thứ Bảy Ánh Sao, mỗi vé tầm 100 nghìn",
    expect: { unitPrice: { amountVnd: 100_000 } }, ask: ["unitPrice"] },
  { id: "pc-m06", service: "movie", kind: "eq", text: "1 vé Mưa Hè tối thứ Bảy rạp Ánh Sao, đúng 90k",
    expect: { budget: at("eq", 90_000) }, note: "1 vé: giá vé là tổng, không hỏi phạm vi" },
  { id: "pc-m07", service: "movie", kind: "lt", text: "2 vé Mưa Hè tối thứ Bảy Ánh Sao, tổng ít hơn 260 nghìn",
    expect: { budget: at("lt", 260_000) } },
  { id: "pc-m08", service: "movie", kind: "clarify", text: "2 vé Mưa Hè tối thứ Bảy Ánh Sao, 200k hay 250k gì cũng được",
    expect: {}, ask: ["budget"], note: "hai mức tiền: hỏi, không chọn hộ" },
  { id: "pc-m09", service: "movie", kind: "scope", text: "Lấy 3 vé Mưa Hè tối thứ Bảy Ánh Sao, không dưới 300 nghìn",
    expect: { pendingPrice: at("gte", 300_000) }, ask: ["pendingPrice"] },

  // ---------------------------------------------------------------- Gói data
  { id: "pc-d01", service: "mobile_data", kind: "gte", text: "Mua cho mẹ gói 30 ngày, giá gói ít nhất 100 ngàn để có nhiều data",
    expect: { budget: at("gte", 100_000) } },
  { id: "pc-d02", service: "mobile_data", kind: "range", text: "Mua cho mẹ gói tháng, giá từ 90 tới 120 nghìn",
    expect: { budget: range(90_000, true, 120_000, true) } },
  { id: "pc-d03", service: "mobile_data", kind: "eq", text: "mua goi 7 ngay cho me, gia goi dung 50k thoi nha",
    expect: { budget: at("eq", 50_000) } },
  { id: "pc-d04", service: "mobile_data", kind: "gt", text: "Mua cho mẹ gói data 30 ngày giá hơn 150k",
    expect: { budget: at("gt", 150_000) } },
  { id: "pc-d05", service: "mobile_data", kind: "trap", text: "Mua cho mẹ gói 7 ngày ít nhất 3GB mỗi ngày, không quá 80k",
    expect: { budget: at("lte", 80_000) }, note: "“ít nhất 3GB” là dung lượng" },

  // ---------------------------------------------------------------- Điện / nước (hạn mức tùy chọn, không đổi số tiền hóa đơn)
  { id: "pc-u01", service: "electricity", kind: "trap", text: "Trả tiền điện nhà mẹ kỳ này, nếu hóa đơn trên 600 nghìn thì đừng trả",
    expect: { budget: at("lte", 600_000) }, note: "“trên X thì đừng trả” = hạn mức ≤ X (khó: dễ đọc thành > X)" },
  { id: "pc-u02", service: "water", kind: "none", text: "Đóng tiền nước tháng này cho căn hộ của tôi",
    expect: {}, note: "không có hạn mức thì không hỏi" },
  { id: "pc-u03", service: "electricity", kind: "eq", text: "Trả tiền điện nhà mẹ, hóa đơn đúng 420 nghìn mới trả",
    expect: { budget: at("eq", 420_000) } },
  { id: "pc-u04", service: "water", kind: "lt", text: "dong tien nuoc can ho cua toi, duoi 300k thi tra",
    expect: { budget: at("lt", 300_000) } },

  // ---------------------------------------------------------------- Ký hiệu và số viết liền không đơn vị
  { id: "pc-s01", service: "electricity", kind: "eq", text: "Đóng điện nhà mẹ, tổng đúng 500000",
    expect: { budget: at("eq", 500_000) }, note: "lỗi gốc: từng bị bỏ mất điều kiện" },
  { id: "pc-s02", service: "electricity", kind: "eq", text: "Đóng điện nhà mẹ, tổng = 500k",
    expect: { budget: at("eq", 500_000) }, note: "lỗi gốc: “=” từng thành ≤" },
  { id: "pc-s03", service: "movie", kind: "scope", text: "2 vé Mưa Hè tối thứ Bảy Ánh Sao, mỗi vé <=125501, tổng <250000",
    expect: { unitPrice: at("lte", 125_501), budget: at("lt", 250_000) } },
  { id: "pc-s04", service: "bus", kind: "range", text: "2 vé Đà Lạt thứ Bảy, tổng >=800000 và <900000",
    expect: { budget: range(800_000, true, 900_000, false) } },
  { id: "pc-s05", service: "mobile_data", kind: "trap", text: "Mua gói >=5GB cho số 0900000101, giá <=70000",
    expect: { budget: at("lte", 70_000) }, note: "5GB là dung lượng, số điện thoại không phải giá" },
  { id: "pc-s06", service: "water", kind: "gte", text: "dong nuoc can ho cua toi ma KH SM0581274, tong>=100000",
    expect: { budget: at("gte", 100_000) }, note: "mã khách hàng giữ nguyên" },

  // ---------------------------------------------------------------- Nhóm nghìn bằng dấu cách, dấu hai chấm, khoảng có từ so sánh, phủ định
  { id: "pc-s07", service: "electricity", kind: "eq", text: "Đóng điện nhà mẹ, tổng đúng 500 000 đồng",
    expect: { budget: at("eq", 500_000) }, note: "lỗi gốc: số có dấu cách từng bị bỏ" },
  { id: "pc-s08", service: "electricity", kind: "eq", text: "Đóng điện nhà mẹ, tổng phải bằng: 500000 đồng",
    expect: { budget: at("eq", 500_000) }, note: "lỗi gốc: dấu hai chấm từng làm “bằng” thành ≤" },
  { id: "pc-s09", service: "electricity", kind: "range", text: "Đóng điện nhà mẹ, tổng từ 425000 đến dưới 500000",
    expect: { budget: range(425_000, true, 500_000, false) }, note: "lỗi gốc: từng mất cận dưới" },
  { id: "pc-s10", service: "electricity", kind: "gte", text: "Đóng điện nhà mẹ, tổng không được thấp hơn 500000",
    expect: { budget: at("gte", 500_000) }, note: "lỗi gốc: từng đảo thành <" },
  { id: "pc-s11", service: "bus", kind: "lte", text: "2 vé Đà Lạt thứ Bảy, mỗi vé không được vượt quá 450 000 đồng",
    expect: { unitPrice: at("lte", 450_000) } },
  { id: "pc-s12", service: "movie", kind: "range", text: "2 vé Mưa Hè tối thứ Bảy Ánh Sao, mỗi vé từ trên 90k đến 120k",
    expect: { unitPrice: range(90_000, false, 120_000, true) } },
];
