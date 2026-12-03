import { z } from "zod";
import { PriceCond } from "./price";

// Điều kiện giá (core/price.ts): <, ≤, >, ≥, = hoặc khoảng. Giấy ủy quyền cũ chỉ có "lte" (tối đa) / "lt" (dưới) vẫn hợp lệ, giữ nghĩa.
// budget: tổng tiền của đơn (sau phí, combo); với gói data là giá gói; với điện/nước là hạn mức tổng các hóa đơn (tùy chọn).
export const Budget = PriceCond;
export type Budget = PriceCond;

// Quyền tự chọn (đặc tả mở rộng): trường người dùng giao cho ví chọn thay, kèm nguồn và căn cứ.
// - "text": câu gốc nói rõ (evidence là đoạn trích đúng câu người dùng gõ);
// - "card": người dùng tự chọn "Hệ thống tự chọn" trên thẻ (không có đoạn trích);
// - "reply": câu trả lời bổ sung của luồng nhiều lượt đã bỏ; chỉ giữ để giấy ủy quyền cũ trong database vẫn đọc được.
// Ví không tự thêm mục nào khi không có một trong ba nguồn trên. Quyền tự chọn KHÔNG phải quyền tự thanh toán:
// đơn cuối luôn có suất/chuyến/gói/hóa đơn cụ thể và người dùng vẫn duyệt từng đơn.
export const AUTO_TARGETS = ["operator", "movie", "cinema", "package", "period"] as const;
export type AutoTarget = (typeof AUTO_TARGETS)[number];
export const AutoPick = z.object({
  field: z.enum(AUTO_TARGETS),
  source: z.enum(["text", "reply", "card"]),
  evidence: z.string().max(200).optional(),
});
export type AutoPick = z.infer<typeof AutoPick>;
/** Ưu tiên khi xếp hạng phương án (không phải điều kiện bắt buộc): "ưu tiên rẻ" không thành mức ngân sách. */
export const Prefer = z.enum(["cheapest", "earliest", "latest"]);

// pendingPrice: câu có điều kiện giá nhưng chưa rõ áp cho mỗi vé hay tổng tiền ("2 vé đúng 150k"); thẻ hỏi, chưa xác nhận được.
const base = { budget: Budget, escalateIf: z.array(z.string()).default([]),
  autoPick: z.array(AutoPick).optional(), prefer: Prefer.optional(), pendingPrice: PriceCond.optional() };
// Vé xe, vé phim: giá mỗi vé (từng vé phải đạt, không lấy trung bình) và/hoặc tổng đơn; cần ít nhất một trong hai.
const ticketPrice = { budget: Budget.optional(), unitPrice: PriceCond.optional() };
const time = z.string().regex(/^\d{2}:\d{2}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Vị trí ghế/giường người dùng dặn (đặc tả 4.1: "tầng và vị trí nếu người dùng có dặn"). Đều tùy chọn: bỏ trống = sao cũng được,
// và giấy ủy quyền cũ trong database (chưa có các trường này) vẫn đọc được.
export const SeatZone = z.enum(["front", "middle", "back", "any"]);          // khu đầu / giữa / cuối xe hoặc phòng chiếu
export const seatNote = z.string().trim().min(1).nullable().optional();     // yêu cầu vị trí máy chưa kiểm được -> CẦN LÀM RÕ

export const BusCond = z.object({ service: z.literal("bus"), ...base, ...ticketPrice,
  origin: z.string(), destination: z.string(), date, departFrom: time, departTo: time,
  quantity: z.number().int().min(1).max(6),
  seatsAdjacent: z.boolean(), deck: z.enum(["lower", "upper", "any"]),
  operatorIds: z.array(z.string()).nullable().default(null), // bổ sung theo đặc tả 4.1; null = mọi nhà xe
  arriveBy: time.optional(),                                   // "đến trước 8 giờ": giờ đến muộn nhất (sáng hôm sau với chuyến đêm)
  zone: SeatZone.optional(),                                   // đầu / giữa / cuối xe
  position: z.enum(["window", "aisle", "any"]).optional(),     // cạnh cửa sổ / cạnh lối đi
  seatNote });

export const MovieCond = z.object({ service: z.literal("movie"), ...base, ...ticketPrice,
  // movieId null = hệ thống tự chọn phim (chỉ hợp lệ khi autoPick có "movie"); thiếu hẳn = chưa cung cấp (bản nháp).
  movieId: z.string().nullable(), cinemaIds: z.array(z.string()).nullable(), // null = mọi rạp đã cho phép
  genres: z.array(z.string().min(1)).optional(),               // chỉ chọn trong các thể loại này ("chọn giúp phim hoạt hình")
  excludeGenres: z.array(z.string().min(1)).optional(),        // loại trừ ("phim nào cũng được, trừ phim kinh dị")
  date, timeFrom: time, timeTo: time, quantity: z.number().int().min(1).max(8),
  language: z.enum(["subtitled", "dubbed", "any"]), seatsAdjacent: z.boolean(), noCombo: z.boolean(),
  format: z.enum(["2D", "3D", "any"]).optional(),             // định dạng suất chiếu
  zone: SeatZone.optional(),                                   // hàng đầu / giữa / cuối phòng chiếu
  seatNote });

// Điện/nước: người dùng chọn từng hóa đơn còn nợ của địa điểm (như MoMo), số tiền = tổng các hóa đơn đã chọn.
// Ngân sách không bắt buộc (hạn mức tổng tùy chọn). period chỉ là gợi ý từ câu lệnh để chọn sẵn hóa đơn, không dùng để kiểm tra.
const utility = { ...base, budget: Budget.optional(), placeId: z.string(),
  period: z.string().regex(/^\d{4}-\d{2}$/).nullable().default(null),
  billCodes: z.array(z.string().min(1)).min(1) };
export const ElecCond = z.object({ service: z.literal("electricity"), ...utility });
export const WaterCond = z.object({ service: z.literal("water"), ...utility });

export const DataCond = z.object({ service: z.literal("mobile_data"), ...base,
  // days/allocation/gb null = người dùng không yêu cầu và đã giao ví tự chọn gói (autoPick "package").
  contactId: z.string(), subscriberId: z.string(), days: z.number().int().positive().nullable(),
  allocation: z.enum(["daily", "total"]).nullable(), gb: z.number().positive().nullable(),
  network: z.enum(["4g", "5g", "any"]), autoRenew: z.literal(false), // bản thi chỉ mua một lần
  scope: z.string().nullable().default(null) }); // bổ sung theo đặc tả 4.4: phạm vi truy cập; null = mọi ứng dụng

/** Trường đang được tự chọn. */
export const autoPicked = (c: { autoPick?: AutoPick[] }, field: AutoTarget) => !!c.autoPick?.some((a) => a.field === field);

/** Giá trị "tự chọn" (null) chỉ hợp lệ khi có quyền tự chọn tương ứng: không để null vừa là "thiếu" vừa là "tự chọn". */
export const Conditions = z.discriminatedUnion("service", [BusCond, MovieCond, ElecCond, WaterCond, DataCond]).superRefine((c, ctx) => {
  if (c.pendingPrice) ctx.addIssue({ code: "custom", path: ["pendingPrice"], message: "Chọn giá này áp cho mỗi vé hay tổng tiền" });
  if ((c.service === "bus" || c.service === "movie") && !c.budget && !c.unitPrice && !c.pendingPrice) {
    ctx.addIssue({ code: "custom", path: ["budget"], message: "Nhập giá mỗi vé hoặc tổng tiền" });
  }
  if (c.service === "movie" && c.movieId === null && !autoPicked(c, "movie")) {
    ctx.addIssue({ code: "custom", path: ["movieId"], message: "Chọn phim hoặc chọn \"Hệ thống tự chọn\"" });
  }
  if (c.service === "mobile_data" && !autoPicked(c, "package")) {
    for (const k of ["gb", "days", "allocation"] as const) {
      if (c[k] === null) ctx.addIssue({ code: "custom", path: [k], message: "Nhập nhu cầu hoặc chọn \"Hệ thống tự chọn gói\"" });
    }
  }
  if (c.service === "mobile_data" && c.gb !== null && c.days !== null && c.allocation === null) {
    ctx.addIssue({ code: "custom", path: ["allocation"], message: "Chọn dung lượng mỗi ngày hay cả kỳ" });
  }
});
export type Conditions = z.infer<typeof Conditions>;
export type Service = Conditions["service"];
export const SERVICES = ["bus", "movie", "electricity", "water", "mobile_data"] as const satisfies readonly Service[];

/** So hai bộ điều kiện theo giá trị, không phụ thuộc thứ tự khóa (bỏ qua khóa undefined). */
export function sameConditions(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown => Array.isArray(v) ? v.map(norm)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort()
      .map((k) => [k, norm((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}
