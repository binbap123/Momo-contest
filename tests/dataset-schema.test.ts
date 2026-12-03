// Kiểm tra bộ dữ liệu mẫu (src/core/dataset-schema.ts): dữ liệu sai bị chặn đúng trường; dữ liệu hợp lệ nhưng không hợp
// một yêu cầu cụ thể (gói tự gia hạn, combo, ghế cách lối đi) vẫn lưu được.
import { describe, expect, it } from "vitest";
import { cloneDataset, DEFAULT_DATASET } from "@/core/dataset";
import { datasetRefs } from "@/core/dataset-refs";
import { DatasetSchema, ENTITIES, referencedBy, setPath, validateDataset, type Issue } from "@/core/dataset-schema";

const refs = datasetRefs();
const base = () => cloneDataset(DEFAULT_DATASET);
const paths = (xs: Issue[]) => xs.map((x) => x.path);

describe("bộ dữ liệu mặc định", () => {
  it("hợp lệ với danh mục cố định của hệ thống", () => {
    expect(validateDataset(DEFAULT_DATASET, refs)).toEqual([]);
  });
  it("mỗi danh sách có mô tả trường cho biểu mẫu", () => {
    expect(ENTITIES.map((e) => e.key).sort()).toEqual(["bus.cities", "bus.trips", "mobile.contacts", "mobile.packages", "mobile.subscribers",
      "movie.combos", "movie.movies", "movie.shows", "utility.bills", "utility.places"]);
  });
});

describe("dữ liệu không hợp lệ bị chặn đúng trường", () => {
  it.each([
    ["giá âm", (d: ReturnType<typeof base>) => { d.bus.trips[0].priceVnd.lower = -1; }, "bus.trips.0.priceVnd.lower"],
    ["giá không nguyên đồng", (d: ReturnType<typeof base>) => { d.movie.shows[0].priceVnd = 1000.5; }, "movie.shows.0.priceVnd"],
    ["giá NaN", (d: ReturnType<typeof base>) => { d.movie.combos[0].priceVnd = Number.NaN; }, "movie.combos.0.priceVnd"],
    ["giờ sai", (d: ReturnType<typeof base>) => { d.bus.trips[0].departAt = "25:00"; }, "bus.trips.0.departAt"],
    ["kỳ sai", (d: ReturnType<typeof base>) => { d.utility.bills[0].period = "2026-13"; }, "utility.bills.0.period"],
    ["thiếu tên", (d: ReturnType<typeof base>) => { d.movie.movies[0].name = ""; }, "movie.movies.0.name"],
    ["enum sai", (d: ReturnType<typeof base>) => { (d.movie.shows[0] as { language: string }).language = "muted"; }, "movie.shows.0.language"],
  ])("%s", (_, mutate, path) => {
    const d = base(); mutate(d);
    expect(paths(validateDataset(d, refs))).toContain(path);
  });

  it("trùng mã", () => {
    const d = base(); d.bus.trips.push({ ...d.bus.trips[0] });
    expect(validateDataset(d, refs)).toContainEqual({ path: `bus.trips.${d.bus.trips.length - 1}.id`, message: "Trùng mã với bản ghi số 1" });
  });

  it("tham chiếu không tồn tại: thành phố, nhà xe, phim, rạp, đơn vị thu, liên hệ", () => {
    const d = base();
    d.bus.trips[0].origin = "khong_co"; d.bus.trips[1].operatorId = "op_la";
    d.movie.shows[0].movieId = "phim_la"; d.movie.combos[0].cinemaId = "rap_la";
    d.utility.bills[0].customerCode = "XX000000"; d.mobile.subscribers[0].contactId = "ai_do";
    expect(paths(validateDataset(d, refs))).toEqual(expect.arrayContaining(["bus.trips.0.origin", "bus.trips.1.operatorId",
      "movie.shows.0.movieId", "movie.combos.0.cinemaId", "utility.bills.0.customerCode", "mobile.subscribers.0.contactId"]));
  });

  it("ghế/giường phải thuộc đúng sơ đồ và không trùng", () => {
    const d = base(); d.bus.trips[0].sold = ["A01", "A01", "Z99"]; d.movie.shows[0].sold = ["Q1"];
    const msg = validateDataset(d, refs);
    expect(msg).toContainEqual({ path: "bus.trips.0.sold", message: "Giường không có trong sơ đồ: Z99" });
    expect(msg).toContainEqual({ path: "bus.trips.0.sold", message: "Trùng mã giường" });
    expect(msg).toContainEqual({ path: "movie.shows.0.sold", message: "Ghế không có trong phòng: Q1" });
  });

  it("quan hệ nghiệp vụ: điểm đến khác điểm đi, đơn vị điện/nước, đầu số đúng nhà mạng, gói theo giờ", () => {
    const d = base();
    d.bus.trips[0].destination = d.bus.trips[0].origin;
    d.utility.places[0].accounts.electricity.providerId = "cn_song_xanh";
    d.mobile.subscribers[0].msisdn = "0970000999"; // đầu 097 là Viettel, thuê bao ghi MobiFone
    d.mobile.packages[0].hours = undefined; // gói 0 ngày (2H1) mất số giờ
    expect(paths(validateDataset(d, refs))).toEqual(expect.arrayContaining(["bus.trips.0.destination",
      "utility.places.0.accounts.electricity.providerId", "mobile.subscribers.0.msisdn", "mobile.packages.0.hours"]));
  });

  it("ngừng dùng thành phố còn chuyến đang dùng: báo lỗi; ngừng dùng cả chuyến thì hợp lệ", () => {
    const d = base(); d.disabled = ["bus.cities:dalat"];
    expect(paths(validateDataset(d, refs))).toContain("bus.cities.1.id");
    d.disabled.push(...d.bus.trips.map((t) => `bus.trips:${t.id}`));
    expect(validateDataset(d, refs)).toEqual([]);
  });
});

describe("hợp lệ nhưng không hợp một yêu cầu cụ thể: vẫn lưu được", () => {
  it("gói tự gia hạn, combo 0đ, chuyến chỉ còn giường cách lối đi", () => {
    const d = base();
    d.mobile.packages.push({ ...d.mobile.packages.find((p) => p.id === "MBF_MFB30")!, id: "MBF_MFB30_GH2", autoRenew: true });
    d.movie.combos.push({ id: "as_free_2", cinemaId: "anh_sao", name: "Nước miễn phí", priceVnd: 0 });
    d.bus.trips[1].sold = d.bus.trips[1].sold.concat(["A04"]);
    expect(validateDataset(d, refs)).toEqual([]);
  });
});

describe("tiện ích", () => {
  it("bản ghi đang được tham chiếu (chặn xoá, gợi ý ngừng dùng)", () => {
    expect(referencedBy(DEFAULT_DATASET, "bus.cities", "dalat").length).toBeGreaterThan(0);
    expect(referencedBy(DEFAULT_DATASET, "utility.places", "place_nha_me").length).toBeGreaterThan(0);
    expect(referencedBy(DEFAULT_DATASET, "movie.movies", "khong_co")).toEqual([]);
  });
  it("setPath không sửa bản gốc", () => {
    const o = { a: { b: 1 } };
    expect(setPath(o, "a.b", 2)).toEqual({ a: { b: 2 } });
    expect(o.a.b).toBe(1);
  });
  it("lược bỏ trường lạ khi chuẩn hoá", () => {
    const d = base() as unknown as Record<string, unknown>;
    (d.bus as Record<string, unknown>).extra = 1;
    expect("extra" in (DatasetSchema.parse(d).bus as object)).toBe(false);
  });
});
