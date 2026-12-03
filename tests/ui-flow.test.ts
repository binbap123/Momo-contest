// Trạng thái bốn bước và bản tóm tắt điều kiện trên giao diện (src/components/flow.ts, conditions.ts).
// Bảo đảm: không nhảy qua bước xác nhận, kết quả cũ không hiện như đã khớp điều kiện mới,
// và điều kiện người dùng đã nêu luôn có trong bản tóm tắt kể cả khi ô sửa nằm trong phần thu gọn.
import { describe, expect, it } from "vitest";
import { flowView, reachable, remainingLabel, validity, type FlowInput } from "@/components/flow";
import { OPTIONAL_KEYS, conditionSummary } from "@/components/conditions";
import type { Conditions } from "@/components/types";
import { budgetLabel } from "@/components/format";
import { OP_NAME, OP_SYMBOL } from "@/core/price";

const base: FlowInput = { hasDraft: false, confirmed: false, dirty: false, hasResults: false, hasOrder: false, paid: false };

describe("bốn bước của luồng", () => {
  it("chưa giao việc: chỉ bước 1 mở được", () => {
    const v = flowView(base);
    expect(v.current).toBe(1);
    expect([2, 3, 4].map((n) => reachable(v.states[n as 2 | 3 | 4]))).toEqual([false, false, false]);
  });

  it("có bản nháp chưa xác nhận: đang ở bước 2, chưa tới được bước 3 và 4", () => {
    const v = flowView({ ...base, hasDraft: true });
    expect(v.current).toBe(2);
    expect(v.states).toMatchObject({ 1: "done", 2: "active", 3: "todo", 4: "todo" });
    expect(v.note[2]).toBe("Chưa xác nhận");
  });

  it("đã xác nhận: sang bước 3; có đơn: sang bước 4; đã trả: bước 4 xong", () => {
    expect(flowView({ ...base, hasDraft: true, confirmed: true, hasResults: true }).current).toBe(3);
    const ordered = flowView({ ...base, hasDraft: true, confirmed: true, hasResults: true, hasOrder: true });
    expect(ordered.current).toBe(4);
    expect(ordered.states).toMatchObject({ 1: "done", 2: "done", 3: "done", 4: "active" });
    expect(flowView({ ...base, hasDraft: true, confirmed: true, hasResults: true, hasOrder: true, paid: true }).states[4]).toBe("done");
  });

  it("sửa điều kiện sau khi xác nhận: quay về bước 2, kết quả và đơn cũ bị đánh dấu cũ (không phải xong/đang làm)", () => {
    const v = flowView({ ...base, hasDraft: true, confirmed: true, dirty: true, hasResults: true, hasOrder: true });
    expect(v.current).toBe(2);
    expect(v.states[2]).toBe("active");
    expect(v.note[2]).toMatch(/cần xác nhận lại/);
    expect(v.states[3]).toBe("stale");
    expect(v.states[4]).toBe("stale");
  });
});

const catalog = {
  places: [{ id: "nha_me", label: "Nhà mẹ · 12 đường Hoa Sứ" }],
  subscribers: [{ id: "sub_me", contactId: "me", carrierId: "mobifone", label: "Mẹ: MobiFone, số 090***123" }],
  operators: [{ id: "op_gcn", label: "Nhà xe Gió Cao Nguyên" }, { id: "op_bxl", label: "Nhà xe Biển Xanh Lam" }],
  movies: [{ id: "mua_he", label: "Mưa Hè" }],
  cinemas: [{ id: "anh_sao", label: "Rạp Ánh Sao" }],
};
const values = (c: Conditions) => Object.fromEntries(conditionSummary(c, catalog).map((i) => [i.key, i.value]));

describe("bản tóm tắt điều kiện", () => {
  it("giữ phân biệt “tối đa” và “dưới”, hiện bằng ký hiệu", () => {
    expect(values({ service: "bus", budget: { op: "lte", amountVnd: 900_000 } }).budget).toBe("≤ 900.000đ");
    expect(values({ service: "bus", budget: { op: "lt", amountVnd: 900_000 } }).budget).toBe("< 900.000đ");
  });

  it("ký hiệu chỉ là cách hiển thị: không đổi lt thành lte, không đổi dữ liệu; đủ năm phép so và khoảng", () => {
    const c = { service: "bus", budget: { op: "lt", amountVnd: 900_000 } } as const;
    const before = JSON.stringify(c);
    expect(budgetLabel(c.budget)).toBe("< 900.000đ");
    expect(budgetLabel({ op: "lte", amountVnd: 1_500_000 })).toBe("≤ 1.500.000đ");
    expect(JSON.stringify(c)).toBe(before);
    expect(OP_SYMBOL).toEqual({ lt: "<", lte: "≤", gt: ">", gte: "≥", eq: "=" });
    expect(OP_NAME).toEqual({ lt: "dưới", lte: "tối đa", gt: "trên", gte: "tối thiểu", eq: "đúng" }); // tên đọc cho trình đọc màn hình
    expect(budgetLabel({ op: "range", min: { amountVnd: 100_000, inclusive: true }, max: { amountVnd: 150_000, inclusive: false } }))
      .toBe("≥ 100.000đ và < 150.000đ");
    expect(budgetLabel({ amountVnd: 150_000 })).toBeUndefined(); // "tầm 150k" chưa chọn cách so: không hiện như đã chốt
  });

  it("“tầng dưới” không phải phép so sánh tiền: giữ nguyên chữ", () => {
    expect(values({ service: "bus", deck: "lower" } as unknown as Conditions).deck).toBe("Tầng dưới");
  });

  it("vé xe: có tuyến, giờ, điều kiện phải hỏi; bỏ giá trị mặc định “sao cũng được”", () => {
    const v = values({ service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date: "2026-12-04", departFrom: "18:00", departTo: "23:59",
      quantity: 2, deck: "lower", seatsAdjacent: true, operatorIds: ["op_gcn"], escalateIf: ["after:21:00"] });
    expect(v).toMatchObject({ route: "TP.HCM → Đà Lạt", date: "Thứ Sáu, 04/12/2026", departFrom: "18:00–23:59", quantity: "2 vé",
      deck: "Tầng dưới", seatsAdjacent: "Các giường cạnh nhau", operatorIds: "Nhà xe Gió Cao Nguyên", escalateIf: "Sau 21:00 thì hỏi tôi" });
    const plain = values({ service: "bus", deck: "any", departFrom: "00:00", departTo: "23:59", operatorIds: null, seatsAdjacent: false });
    expect(plain).not.toHaveProperty("deck");
    expect(plain).not.toHaveProperty("departFrom");
    expect(plain).not.toHaveProperty("operatorIds");
    expect(plain).not.toHaveProperty("seatsAdjacent");
  });

  it("vé phim: phiên bản phụ đề, mọi rạp, không combo", () => {
    expect(values({ service: "movie", movieId: "mua_he", cinemaIds: null, language: "subtitled", noCombo: true, format: "2D" }))
      .toMatchObject({ movieId: "Mưa Hè", cinemaIds: "Mọi rạp trong danh mục", language: "Phụ đề", noCombo: "Không mua combo", format: "2D" });
    expect(values({ service: "movie", cinemaIds: ["anh_sao"] }).cinemaIds).toBe("Rạp Ánh Sao");
  });

  it("tự chọn: ghi “Hệ thống tự chọn” kèm phạm vi; không giao quyền thì không ghi", () => {
    const auto = (field: string) => [{ field, source: "text" }];
    expect(values({ service: "movie", movieId: null, autoPick: auto("movie"), genres: ["hoạt hình"], excludeGenres: ["kinh dị"] }).movieId)
      .toBe("Hệ thống tự chọn (chỉ phim hoạt hình; trừ kinh dị)");
    expect(values({ service: "movie", cinemaIds: null, autoPick: auto("cinema") }).cinemaIds).toBe("Hệ thống tự chọn (mọi rạp)");
    expect(values({ service: "bus", operatorIds: null, autoPick: auto("operator"), prefer: "cheapest", arriveBy: "06:00" }))
      .toMatchObject({ operatorIds: "Hệ thống tự chọn", prefer: "Rẻ nhất", arriveBy: "trước 06:00" });
    expect(values({ service: "bus", operatorIds: null }).operatorIds).toBeUndefined(); // mặc định của ví, không phải giao quyền
    expect(values({ service: "mobile_data", gb: null, autoPick: auto("package") }).package).toBe("Hệ thống tự chọn theo yêu cầu bên dưới");
    expect(values({ service: "water", period: null, autoPick: auto("period") }).period).toBe("Hệ thống chọn một kỳ");
  });

  it("điện/nước và gói data", () => {
    expect(values({ service: "electricity", placeId: "nha_me", billCodes: ["HDD-1", "HDD-2"], period: "2026-10" }))
      .toMatchObject({ placeId: "Nhà mẹ", billCodes: "2 hóa đơn (HDD-1, HDD-2)", period: "10/2026" });
    expect(values({ service: "mobile_data", subscriberId: "tel:0912345678", gb: 2, allocation: "daily", days: 7, autoRenew: false }))
      .toMatchObject({ subscriberId: "Số nhập tay 0912345678", gb: "2 GB mỗi ngày", days: "7 ngày", autoRenew: "Mua một lần, không tự gia hạn" });
  });

  it("mọi trường trong nhóm “Tùy chọn bổ sung” đều có mặt trong bản tóm tắt khi người dùng đã nêu", () => {
    const stated: Record<string, Conditions> = {
      bus: { service: "bus", deck: "upper", seatsAdjacent: true, zone: "front", position: "window", operatorIds: ["op_bxl"],
        seatNote: "gần cửa lên xuống", escalateIf: ["after:21:00"], arriveBy: "06:00", prefer: "cheapest" },
      movie: { service: "movie", format: "3D", zone: "middle", seatNote: "ghế đôi", seatsAdjacent: true, noCombo: true, prefer: "latest" },
      electricity: { service: "electricity", budget: { op: "lte", amountVnd: 600_000 } },
      water: { service: "water", budget: { op: "lte", amountVnd: 300_000 } },
      mobile_data: { service: "mobile_data", network: "5g" },
    };
    for (const [service, keys] of Object.entries(OPTIONAL_KEYS)) {
      const shown = conditionSummary(stated[service], catalog).map((i) => i.key);
      for (const k of keys) expect(shown, `${service}.${k}`).toContain(k);
    }
  });
});

describe("hạn hiệu lực giấy ủy quyền", () => {
  const exp = new Date("2026-12-01T10:00:00Z");
  const at = (min: number) => new Date(exp.getTime() - min * 60_000);
  it("còn bao lâu, sắp hết dưới 10 phút, đã hết", () => {
    expect(validity(exp, at(42))).toEqual({ expired: false, minutesLeft: 42, soon: false });
    expect(validity(exp, at(10)).soon).toBe(true);
    expect(validity(exp, at(0))).toMatchObject({ expired: true, minutesLeft: 0, soon: false });
    expect(validity(exp, at(-5)).expired).toBe(true);
  });
  it("nhãn đếm ngược", () => {
    expect(remainingLabel(validity(exp, at(42)))).toBe("còn 42 phút");
    expect(remainingLabel(validity(exp, at(65)))).toBe("còn 1 giờ 5 phút");
    expect(remainingLabel(validity(exp, at(60)))).toBe("còn 1 giờ");
    expect(remainingLabel(validity(exp, at(0.5)))).toBe("còn dưới 1 phút");
    expect(remainingLabel(validity(exp, at(-1)))).toBe("đã hết hạn");
  });
});
