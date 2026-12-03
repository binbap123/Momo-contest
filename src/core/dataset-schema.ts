// Mô tả và kiểm tra bộ dữ liệu mẫu (trang Thiết kế dữ liệu). Thuần: dùng chung ở máy chủ (chặn khi xuất bản)
// và giao diện (báo lỗi ngay tại trường). Không import danh mục chạy ở máy chủ: danh mục cố định của hệ thống
// (nhà xe, rạp, đơn vị thu, nhà mạng, mẫu sơ đồ ghế/phòng) được truyền vào qua DatasetRefs.
//
// Hai loại vấn đề khác nhau:
// - Dữ liệu KHÔNG hợp lệ (bị chặn khi xuất bản): sai kiểu, thiếu trường, tiền âm/không nguyên, trùng mã, tham chiếu không có,
//   giờ/kỳ sai, ghế không thuộc sơ đồ, số thuê bao không đúng nhà mạng...
// - Dữ liệu hợp lệ nhưng không hợp một yêu cầu cụ thể (gói tự gia hạn, combo, ghế cách lối đi...): vẫn lưu được;
//   bộ kiểm tra giao dịch quyết định khi có giấy ủy quyền.
import { z } from "zod";
import { detectCarrier } from "@/services/mobile/carriers";

export type DatasetRefs = {
  operators: { id: string; name: string }[];
  layouts: { id: string; name: string; seats: string[] }[];
  cinemas: { id: string; name: string }[];
  rooms: { id: string; name: string; seats: string[] }[];
  providers: { id: string; name: string; service: "electricity" | "water" }[];
  carriers: { id: string; name: string }[];
};

export type Issue = { path: string; message: string };

// ---------------------------------------------------------------- Mô tả trường (dùng cho biểu mẫu)

export type FieldKind = "id" | "text" | "aliases" | "int" | "money" | "number" | "time" | "period" | "bool" | "select" | "multi" | "seats";
/** Nguồn lựa chọn: danh mục cố định (refs) hoặc một danh sách khác trong bộ dữ liệu. */
export type OptionSource =
  | { ref: keyof DatasetRefs; filter?: (x: Record<string, unknown>, row: Record<string, unknown>) => boolean }
  | { list: EntityKey }
  | { values: [string, string][] };
export type FieldSpec = {
  key: string; label: string; kind: FieldKind; required?: boolean; options?: OptionSource;
  /** Ghế: lấy danh sách mã ghế từ sơ đồ/phòng theo trường này. */
  seatsFrom?: { field: string; ref: "layouts" | "rooms" };
  hint?: string; min?: number; max?: number; step?: number;
};

export type EntityKey =
  | "bus.cities" | "bus.trips" | "movie.movies" | "movie.shows" | "movie.combos"
  | "utility.places" | "utility.bills" | "mobile.packages" | "mobile.contacts" | "mobile.subscribers";

export type EntitySpec = {
  key: EntityKey; group: "bus" | "movie" | "utility" | "mobile"; label: string;
  /** Khoá của bản ghi (để nhân bản, ngừng dùng, kiểm tra tham chiếu). */
  idOf: (x: Record<string, unknown>) => string;
  /** Tóm tắt một dòng trong danh sách (ds: bộ dữ liệu, để hiện tên thay vì mã). */
  title: (x: Record<string, unknown>, ds?: unknown) => string;
  fields: FieldSpec[];
  /** Bản ghi mới khi bấm Thêm. */
  blank: () => Record<string, unknown>;
};

const LANG: [string, string][] = [["subtitled", "Phụ đề"], ["dubbed", "Lồng tiếng"]];
const FORMAT: [string, string][] = [["2D", "2D"], ["3D", "3D"]];
const STATUS: [string, string][] = [["unpaid", "Chưa thanh toán"], ["paid", "Đã thanh toán"]];
const ALLOC: [string, string][] = [["total", "Cả kỳ"], ["daily", "Mỗi ngày"]];
const NETWORK: [string, string][] = [["4g", "4G"], ["5g", "5G"]];
const REGION: [string, string][] = [["domestic", "Trong nước"], ["international", "Quốc tế"]];
const SUBTYPE: [string, string][] = [["prepaid", "Trả trước"], ["postpaid", "Trả sau"]];
const s = (v: unknown) => (typeof v === "string" ? v : "");
/** Tên của bản ghi id trong danh sách k của bộ dữ liệu (không có thì giữ mã). */
const nameIn = (ds: unknown, k: string, id: unknown) => {
  const v = k.split(".").reduce<unknown>((o, p) => (o && typeof o === "object" ? (o as Record<string, unknown>)[p] : undefined), ds);
  const hit = Array.isArray(v) ? (v as Record<string, unknown>[]).find((x) => x.id === id) : undefined;
  return hit && typeof hit.name === "string" ? hit.name : s(id);
};

export const ENTITIES: EntitySpec[] = [
  { key: "bus.cities", group: "bus", label: "Thành phố", idOf: (x) => s(x.id), title: (x) => s(x.name),
    blank: () => ({ id: "", name: "", aliases: [] }),
    fields: [
      { key: "id", label: "Mã", kind: "id", required: true },
      { key: "name", label: "Tên", kind: "text", required: true },
      { key: "aliases", label: "Bí danh", kind: "aliases", hint: "Cách gọi khác, phân cách bằng dấu phẩy" },
    ] },
  { key: "bus.trips", group: "bus", label: "Chuyến xe", idOf: (x) => s(x.id),
    title: (x, ds) => `${s(x.departAt)} ${nameIn(ds, "bus.cities", x.origin)} → ${nameIn(ds, "bus.cities", x.destination)} · ${s(x.id)}`,
    blank: () => ({ id: "", operatorId: "", origin: "", destination: "", departAt: "19:00", durationMin: 420, layoutId: "",
      priceVnd: { lower: 0, upper: 0 }, sold: [] }),
    fields: [
      { key: "id", label: "Mã chuyến", kind: "id", required: true },
      { key: "operatorId", label: "Nhà xe", kind: "select", required: true, options: { ref: "operators" } },
      { key: "origin", label: "Điểm đi", kind: "select", required: true, options: { list: "bus.cities" } },
      { key: "destination", label: "Điểm đến", kind: "select", required: true, options: { list: "bus.cities" } },
      { key: "departAt", label: "Giờ chạy (hằng ngày)", kind: "time", required: true },
      { key: "durationMin", label: "Thời gian đi (phút)", kind: "int", required: true, min: 1, max: 2880 },
      { key: "layoutId", label: "Sơ đồ giường", kind: "select", required: true, options: { ref: "layouts" } },
      { key: "priceVnd.lower", label: "Giá tầng dưới (đ)", kind: "money", required: true },
      { key: "priceVnd.upper", label: "Giá tầng trên (đ)", kind: "money", required: true },
      { key: "sold", label: "Giường đã bán", kind: "seats", seatsFrom: { field: "layoutId", ref: "layouts" } },
    ] },
  { key: "movie.movies", group: "movie", label: "Phim", idOf: (x) => s(x.id), title: (x) => s(x.name),
    blank: () => ({ id: "", name: "", aliases: [], genres: [], durationMin: 100 }),
    fields: [
      { key: "id", label: "Mã phim", kind: "id", required: true },
      { key: "name", label: "Tên phim", kind: "text", required: true },
      { key: "aliases", label: "Bí danh", kind: "aliases", hint: "Cách gọi khác, phân cách bằng dấu phẩy" },
      { key: "genres", label: "Thể loại", kind: "aliases", hint: "Vd: hoạt hình, kinh dị (dùng khi người dùng để ví tự chọn phim)" },
      { key: "durationMin", label: "Thời lượng (phút)", kind: "int", required: true, min: 1, max: 600 },
    ] },
  { key: "movie.shows", group: "movie", label: "Suất chiếu", idOf: (x) => s(x.id),
    title: (x, ds) => `${s(x.startAt)} · ${nameIn(ds, "movie.movies", x.movieId)} · ${s(x.cinemaId)} · ${s(x.id)}`,
    blank: () => ({ id: "", movieId: "", cinemaId: "", roomId: "", startAt: "19:00", language: "subtitled", format: "2D", priceVnd: 0, sold: [] }),
    fields: [
      { key: "id", label: "Mã suất", kind: "id", required: true },
      { key: "movieId", label: "Phim", kind: "select", required: true, options: { list: "movie.movies" } },
      { key: "cinemaId", label: "Rạp", kind: "select", required: true, options: { ref: "cinemas" } },
      { key: "roomId", label: "Phòng chiếu", kind: "select", required: true, options: { ref: "rooms" } },
      { key: "startAt", label: "Giờ chiếu (hằng ngày)", kind: "time", required: true },
      { key: "language", label: "Ngôn ngữ", kind: "select", required: true, options: { values: LANG } },
      { key: "format", label: "Định dạng", kind: "select", required: true, options: { values: FORMAT } },
      { key: "priceVnd", label: "Giá một ghế (đ)", kind: "money", required: true },
      { key: "sold", label: "Ghế đã bán", kind: "seats", seatsFrom: { field: "roomId", ref: "rooms" } },
    ] },
  { key: "movie.combos", group: "movie", label: "Combo", idOf: (x) => s(x.id), title: (x) => `${s(x.name)} · ${s(x.cinemaId)}`,
    blank: () => ({ id: "", cinemaId: "", name: "", priceVnd: 0 }),
    fields: [
      { key: "id", label: "Mã combo", kind: "id", required: true },
      { key: "cinemaId", label: "Rạp", kind: "select", required: true, options: { ref: "cinemas" } },
      { key: "name", label: "Tên combo", kind: "text", required: true },
      { key: "priceVnd", label: "Giá (đ)", kind: "money", required: true, hint: "0đ được phép" },
    ] },
  { key: "utility.places", group: "utility", label: "Địa điểm", idOf: (x) => s(x.id), title: (x) => s(x.name),
    blank: () => ({ id: "", name: "", aliases: [], address: "", accounts: { electricity: { providerId: "", customerCode: "" }, water: { providerId: "", customerCode: "" } } }),
    fields: [
      { key: "id", label: "Mã địa điểm", kind: "id", required: true },
      { key: "name", label: "Tên", kind: "text", required: true },
      { key: "aliases", label: "Bí danh", kind: "aliases", hint: "Viết thường, phân cách bằng dấu phẩy" },
      { key: "address", label: "Địa chỉ", kind: "text", required: true },
      { key: "accounts.electricity.providerId", label: "Đơn vị điện", kind: "select", required: true,
        options: { ref: "providers", filter: (p) => p.service === "electricity" } },
      { key: "accounts.electricity.customerCode", label: "Mã khách điện", kind: "text", required: true },
      { key: "accounts.water.providerId", label: "Đơn vị nước", kind: "select", required: true,
        options: { ref: "providers", filter: (p) => p.service === "water" } },
      { key: "accounts.water.customerCode", label: "Mã khách nước", kind: "text", required: true },
    ] },
  { key: "utility.bills", group: "utility", label: "Hóa đơn", idOf: (x) => `${s(x.providerId)}:${s(x.billCode)}`,
    title: (x) => `${s(x.billCode)} · ${s(x.period)} · ${s(x.status) === "paid" ? "đã trả" : "chưa trả"}`,
    blank: () => ({ providerId: "", customerCode: "", billCode: "", period: "", amountVnd: 0, status: "unpaid" }),
    fields: [
      { key: "providerId", label: "Đơn vị thu", kind: "select", required: true, options: { ref: "providers" } },
      { key: "customerCode", label: "Mã khách", kind: "text", required: true, hint: "Phải là mã khách của một địa điểm" },
      { key: "billCode", label: "Mã hóa đơn", kind: "text", required: true },
      { key: "period", label: "Kỳ (YYYY-MM)", kind: "period", required: true },
      { key: "amountVnd", label: "Số tiền (đ)", kind: "money", required: true },
      { key: "status", label: "Trạng thái", kind: "select", required: true, options: { values: STATUS } },
    ] },
  { key: "mobile.packages", group: "mobile", label: "Gói data", idOf: (x) => s(x.id),
    title: (x) => `${s(x.code)} · ${s(x.name)} · ${s(x.carrierId)}${x.autoRenew ? " · tự gia hạn" : ""}`,
    blank: () => ({ id: "", code: "", carrierId: "", name: "", termsVersion: "2026.11", priceVnd: 0, days: 7, allocation: "total", gb: 1,
      network: "4g", scope: null, region: "domestic", autoRenew: false, eligibleTypes: ["prepaid", "postpaid"] }),
    fields: [
      { key: "id", label: "Mã gói (duy nhất)", kind: "id", required: true },
      { key: "code", label: "Mã nhà mạng", kind: "text", required: true },
      { key: "carrierId", label: "Nhà mạng", kind: "select", required: true, options: { ref: "carriers" } },
      { key: "name", label: "Tên gói", kind: "text", required: true },
      { key: "priceVnd", label: "Giá (đ)", kind: "money", required: true },
      { key: "days", label: "Thời hạn (ngày)", kind: "int", required: true, min: 0, max: 365, hint: "0 nếu gói theo giờ" },
      { key: "hours", label: "Thời hạn (giờ)", kind: "int", min: 1, max: 72, hint: "Chỉ cho gói theo giờ" },
      { key: "gb", label: "Dung lượng (GB)", kind: "number", required: true, min: 0, step: 0.1, hint: "0 nếu không giới hạn một ứng dụng" },
      { key: "allocation", label: "Dung lượng tính theo", kind: "select", required: true, options: { values: ALLOC } },
      { key: "network", label: "Mạng", kind: "select", required: true, options: { values: NETWORK } },
      { key: "scope", label: "Chỉ một ứng dụng", kind: "text", hint: "Để trống = mọi ứng dụng" },
      { key: "region", label: "Phạm vi", kind: "select", required: true, options: { values: REGION } },
      { key: "autoRenew", label: "Tự gia hạn", kind: "bool" },
      { key: "eligibleTypes", label: "Loại thuê bao", kind: "multi", required: true, options: { values: SUBTYPE } },
      { key: "termsVersion", label: "Phiên bản điều khoản", kind: "text", required: true },
    ] },
  { key: "mobile.contacts", group: "mobile", label: "Danh bạ", idOf: (x) => s(x.id), title: (x) => s(x.name),
    blank: () => ({ id: "", name: "", aliases: [] }),
    fields: [
      { key: "id", label: "Mã liên hệ", kind: "id", required: true },
      { key: "name", label: "Tên", kind: "text", required: true },
      { key: "aliases", label: "Bí danh", kind: "aliases", hint: "Viết thường, phân cách bằng dấu phẩy" },
    ] },
  { key: "mobile.subscribers", group: "mobile", label: "Thuê bao", idOf: (x) => s(x.id),
    title: (x, ds) => `${s(x.msisdn)} · ${nameIn(ds, "mobile.contacts", x.contactId)} · ${s(x.carrierId)}`,
    blank: () => ({ id: "", contactId: "", carrierId: "", msisdn: "", type: "prepaid", supports5g: false }),
    fields: [
      { key: "id", label: "Mã thuê bao", kind: "id", required: true },
      { key: "contactId", label: "Người dùng", kind: "select", required: true, options: { list: "mobile.contacts" } },
      { key: "carrierId", label: "Nhà mạng", kind: "select", required: true, options: { ref: "carriers" } },
      { key: "msisdn", label: "Số điện thoại", kind: "text", required: true, hint: "10 số, đúng đầu số nhà mạng" },
      { key: "type", label: "Loại thuê bao", kind: "select", required: true, options: { values: SUBTYPE } },
      { key: "supports5g", label: "Hỗ trợ 5G", kind: "bool" },
    ] },
];

export const entitySpec = (k: EntityKey) => ENTITIES.find((e) => e.key === k)!;

/** Đọc / ghi theo đường dẫn "a.b.c". */
export function getPath(o: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o);
}
export function setPath<T extends Record<string, unknown>>(o: T, path: string, value: unknown): T {
  const keys = path.split(".");
  const out = structuredClone(o) as Record<string, unknown>;
  let cur = out;
  for (const k of keys.slice(0, -1)) { cur[k] = { ...((cur[k] as Record<string, unknown>) ?? {}) }; cur = cur[k] as Record<string, unknown>; }
  cur[keys[keys.length - 1]] = value;
  return out as T;
}
export function listOf(ds: unknown, k: EntityKey): Record<string, unknown>[] {
  const v = getPath(ds, k);
  return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
}

// ---------------------------------------------------------------- Kiểu (Zod)

const MAX_ITEMS = 500;
const ID = z.string().regex(/^[A-Za-z0-9_.-]{1,48}$/, "Chỉ chữ không dấu, số, _ . -; tối đa 48 ký tự");
const TEXT = z.string().trim().min(1, "Bắt buộc").max(120, "Tối đa 120 ký tự");
const ALIASES = z.array(z.string().trim().min(1).max(60)).max(20, "Tối đa 20 bí danh");
const MONEY = z.number({ error: "Phải là số" }).int("Số tiền phải là số nguyên đồng").min(0, "Không được âm").max(100_000_000, "Tối đa 100.000.000đ");
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ dạng HH:MM (00:00–23:59)");
const PERIOD = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Kỳ dạng YYYY-MM");
const SEATS = z.array(z.string().min(1).max(8)).max(200);
const list = <T extends z.ZodType>(t: T) => z.array(t).max(MAX_ITEMS, `Tối đa ${MAX_ITEMS} bản ghi`);

export const DatasetSchema = z.object({
  bus: z.object({
    cities: list(z.object({ id: ID, name: TEXT, aliases: ALIASES })),
    trips: list(z.object({ id: ID, operatorId: ID, origin: ID, destination: ID, departAt: TIME,
      durationMin: z.number().int().min(1, "Ít nhất 1 phút").max(2880), layoutId: ID,
      priceVnd: z.object({ lower: MONEY, upper: MONEY }), sold: SEATS })),
  }),
  movie: z.object({
    movies: list(z.object({ id: ID, name: TEXT, aliases: ALIASES, genres: z.array(z.string().trim().min(1).max(40)).max(10, "Tối đa 10 thể loại").optional(),
      durationMin: z.number().int().min(1).max(600) })),
    shows: list(z.object({ id: ID, movieId: ID, cinemaId: ID, roomId: ID, startAt: TIME,
      language: z.enum(["subtitled", "dubbed"]), format: z.enum(["2D", "3D"]), priceVnd: MONEY, sold: SEATS })),
    combos: list(z.object({ id: ID, cinemaId: ID, name: TEXT, priceVnd: MONEY })),
  }),
  utility: z.object({
    places: list(z.object({ id: ID, name: TEXT, aliases: ALIASES, address: TEXT,
      accounts: z.object({
        electricity: z.object({ providerId: ID, customerCode: z.string().trim().regex(/^[A-Za-z0-9-]{4,24}$/, "4–24 chữ/số") }),
        water: z.object({ providerId: ID, customerCode: z.string().trim().regex(/^[A-Za-z0-9-]{4,24}$/, "4–24 chữ/số") }),
      }) })),
    bills: list(z.object({ providerId: ID, customerCode: z.string().trim().min(1, "Bắt buộc"), billCode: z.string().trim().regex(/^[A-Za-z0-9_-]{3,40}$/, "3–40 chữ/số/_/-"),
      period: PERIOD, amountVnd: MONEY.min(1, "Số tiền phải lớn hơn 0"), status: z.enum(["unpaid", "paid"]) })),
  }),
  mobile: z.object({
    packages: list(z.object({ id: ID, code: z.string().trim().min(1).max(20), carrierId: ID, name: TEXT, termsVersion: z.string().trim().min(1).max(30),
      priceVnd: MONEY.min(1, "Giá phải lớn hơn 0"), days: z.number().int().min(0).max(365), hours: z.number().int().min(1).max(72).optional(),
      allocation: z.enum(["daily", "total"]), gb: z.number().min(0).max(1000), network: z.enum(["4g", "5g"]),
      scope: z.string().trim().min(1).max(40).nullable(), region: z.enum(["domestic", "international"]), autoRenew: z.boolean(),
      eligibleTypes: z.array(z.enum(["prepaid", "postpaid"])).min(1, "Chọn ít nhất một loại"),
      hot: z.boolean().optional(), perk: z.string().max(120).optional(), note: z.string().max(200).optional() })),
    contacts: list(z.object({ id: ID, name: TEXT, aliases: ALIASES })),
    subscribers: list(z.object({ id: ID, contactId: ID, carrierId: ID, msisdn: z.string().regex(/^0\d{9}$/, "10 số, bắt đầu bằng 0"),
      type: z.enum(["prepaid", "postpaid"]), supports5g: z.boolean() })),
  }),
  /** Bản ghi ngừng dùng ("bus.trips:gcn_0800"): còn trong bộ dữ liệu nhưng không hiện trong tìm kiếm, danh mục. */
  disabled: z.array(z.string().max(120)).max(MAX_ITEMS * 4).optional(),
});

// ---------------------------------------------------------------- Kiểm tra (kiểu + tham chiếu + nghiệp vụ)

export const disabledKey = (k: EntityKey, id: string) => `${k}:${id}`;

/** Lỗi theo đường dẫn trường ("bus.trips.3.priceVnd.lower"). Rỗng = xuất bản được. */
export function validateDataset(input: unknown, refs: DatasetRefs): Issue[] {
  const parsed = DatasetSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  }
  const d = parsed.data;
  const out: Issue[] = [];
  const add = (path: string, message: string) => out.push({ path, message });
  const off = new Set(d.disabled ?? []);
  const active = (k: EntityKey, id: string) => !off.has(disabledKey(k, id));

  // Mã duy nhất trong từng danh sách
  for (const e of ENTITIES) {
    const seen = new Map<string, number>();
    listOf(d, e.key).forEach((x, i) => {
      const id = e.idOf(x);
      if (seen.has(id)) add(`${e.key}.${i}.${e.key === "utility.bills" ? "billCode" : "id"}`, `Trùng mã với bản ghi số ${seen.get(id)! + 1}`);
      else seen.set(id, i);
    });
  }

  const ids = (k: EntityKey, onlyActive = true) => new Set(listOf(d, k).map((x) => entitySpec(k).idOf(x)).filter((id) => !onlyActive || active(k, id)));
  const refIds = (k: keyof DatasetRefs) => new Set(refs[k].map((x) => x.id));
  const cities = ids("bus.cities"), movies = ids("movie.movies"), contacts = ids("mobile.contacts");
  const ops = refIds("operators"), cins = refIds("cinemas"), carriers = refIds("carriers");
  const seatsOf = (k: "layouts" | "rooms", id: string) => new Set(refs[k].find((x) => x.id === id)?.seats ?? []);

  d.bus.trips.forEach((t, i) => {
    const p = `bus.trips.${i}`;
    if (!active("bus.trips", t.id)) return;
    if (!ops.has(t.operatorId)) add(`${p}.operatorId`, "Nhà xe không có trong danh mục");
    if (!cities.has(t.origin)) add(`${p}.origin`, "Thành phố không có (hoặc đã ngừng dùng)");
    if (!cities.has(t.destination)) add(`${p}.destination`, "Thành phố không có (hoặc đã ngừng dùng)");
    if (t.origin === t.destination) add(`${p}.destination`, "Điểm đến trùng điểm đi");
    if (!refIds("layouts").has(t.layoutId)) add(`${p}.layoutId`, "Sơ đồ không có trong danh mục");
    else {
      const seats = seatsOf("layouts", t.layoutId);
      const bad = t.sold.filter((c) => !seats.has(c));
      if (bad.length) add(`${p}.sold`, `Giường không có trong sơ đồ: ${bad.join(", ")}`);
    }
    if (new Set(t.sold).size !== t.sold.length) add(`${p}.sold`, "Trùng mã giường");
    if (t.priceVnd.lower === 0 && t.priceVnd.upper === 0) add(`${p}.priceVnd.lower`, "Giá phải lớn hơn 0 ở ít nhất một tầng");
  });

  d.movie.shows.forEach((x, i) => {
    const p = `movie.shows.${i}`;
    if (!active("movie.shows", x.id)) return;
    if (!movies.has(x.movieId)) add(`${p}.movieId`, "Phim không có (hoặc đã ngừng dùng)");
    if (!cins.has(x.cinemaId)) add(`${p}.cinemaId`, "Rạp không có trong danh mục");
    if (!refIds("rooms").has(x.roomId)) add(`${p}.roomId`, "Phòng không có trong danh mục");
    else {
      const seats = seatsOf("rooms", x.roomId);
      const bad = x.sold.filter((c) => !seats.has(c));
      if (bad.length) add(`${p}.sold`, `Ghế không có trong phòng: ${bad.join(", ")}`);
    }
    if (new Set(x.sold).size !== x.sold.length) add(`${p}.sold`, "Trùng mã ghế");
    if (x.priceVnd === 0) add(`${p}.priceVnd`, "Giá vé phải lớn hơn 0");
  });
  d.movie.combos.forEach((x, i) => { if (!cins.has(x.cinemaId)) add(`movie.combos.${i}.cinemaId`, "Rạp không có trong danh mục"); });

  const accounts = new Map<string, number>(); // providerId:customerCode -> chỉ số địa điểm
  d.utility.places.forEach((pl, i) => {
    for (const svc of ["electricity", "water"] as const) {
      const a = pl.accounts[svc];
      const prov = refs.providers.find((x) => x.id === a.providerId);
      if (!prov) add(`utility.places.${i}.accounts.${svc}.providerId`, "Đơn vị thu không có trong danh mục");
      else if (prov.service !== svc) add(`utility.places.${i}.accounts.${svc}.providerId`, svc === "electricity" ? "Phải là đơn vị điện" : "Phải là đơn vị nước");
      const key = `${a.providerId}:${a.customerCode}`;
      if (accounts.has(key) && accounts.get(key) !== i) add(`utility.places.${i}.accounts.${svc}.customerCode`, `Mã khách trùng với địa điểm số ${accounts.get(key)! + 1}`);
      else accounts.set(key, i);
    }
  });
  const activePlaceAccounts = new Set(d.utility.places.filter((pl) => active("utility.places", pl.id))
    .flatMap((pl) => [`${pl.accounts.electricity.providerId}:${pl.accounts.electricity.customerCode}`, `${pl.accounts.water.providerId}:${pl.accounts.water.customerCode}`]));
  d.utility.bills.forEach((b, i) => {
    if (!refs.providers.some((x) => x.id === b.providerId)) add(`utility.bills.${i}.providerId`, "Đơn vị thu không có trong danh mục");
    else if (!activePlaceAccounts.has(`${b.providerId}:${b.customerCode}`)) add(`utility.bills.${i}.customerCode`, "Không có địa điểm nào dùng mã khách này với đơn vị thu đã chọn");
  });

  d.mobile.packages.forEach((x, i) => {
    const p = `mobile.packages.${i}`;
    if (!carriers.has(x.carrierId)) add(`${p}.carrierId`, "Nhà mạng không có trong danh mục");
    if (x.days === 0 && !x.hours) add(`${p}.hours`, "Gói 0 ngày phải có thời hạn theo giờ");
    if (x.days > 0 && x.hours) add(`${p}.hours`, "Gói theo ngày thì bỏ trống số giờ");
    if (x.gb === 0 && !x.scope) add(`${p}.gb`, "Dung lượng 0 chỉ dùng cho gói một ứng dụng (điền ô Chỉ một ứng dụng)");
  });
  const msisdns = new Map<string, number>();
  d.mobile.subscribers.forEach((x, i) => {
    const p = `mobile.subscribers.${i}`;
    if (!active("mobile.subscribers", x.id)) return;
    if (!contacts.has(x.contactId)) add(`${p}.contactId`, "Liên hệ không có (hoặc đã ngừng dùng)");
    if (!carriers.has(x.carrierId)) add(`${p}.carrierId`, "Nhà mạng không có trong danh mục");
    else if (detectCarrier(x.msisdn)?.id !== x.carrierId) add(`${p}.msisdn`, "Đầu số không thuộc nhà mạng đã chọn");
    if (msisdns.has(x.msisdn)) add(`${p}.msisdn`, `Trùng số với thuê bao số ${msisdns.get(x.msisdn)! + 1}`);
    else msisdns.set(x.msisdn, i);
  });

  // Ngừng dùng một bản ghi còn được bản ghi đang dùng tham chiếu
  for (const [k, refBy] of [["bus.cities", "bus.trips"], ["movie.movies", "movie.shows"], ["mobile.contacts", "mobile.subscribers"]] as const) {
    listOf(d, k).forEach((x, i) => {
      const id = entitySpec(k).idOf(x);
      if (active(k, id)) return;
      const users = listOf(d, refBy).filter((r) => active(refBy, entitySpec(refBy).idOf(r)) && Object.values(r).includes(id));
      if (users.length) add(`${k}.${i}.id`, `Đang được ${users.length} ${entitySpec(refBy).label.toLowerCase()} dùng; ngừng dùng chúng trước`);
    });
  }
  return out;
}

/** Bản ghi đang được bản ghi khác tham chiếu (để chặn xoá, gợi ý ngừng dùng). */
export function referencedBy(ds: unknown, k: EntityKey, id: string): string[] {
  const deps: Partial<Record<EntityKey, [EntityKey, (r: Record<string, unknown>) => boolean][]>> = {
    "bus.cities": [["bus.trips", (r) => r.origin === id || r.destination === id]],
    "movie.movies": [["movie.shows", (r) => r.movieId === id]],
    "mobile.contacts": [["mobile.subscribers", (r) => r.contactId === id]],
    "utility.places": [["utility.bills", (r) => {
      const pl = listOf(ds, "utility.places").find((p) => entitySpec("utility.places").idOf(p) === id) as
        { accounts?: Record<string, { providerId: string; customerCode: string }> } | undefined;
      return !!pl?.accounts && Object.values(pl.accounts).some((a) => a.providerId === r.providerId && a.customerCode === r.customerCode);
    }]],
  };
  return (deps[k] ?? []).flatMap(([dep, uses]) => listOf(ds, dep).filter(uses).map((r) => `${entitySpec(dep).label}: ${entitySpec(dep).title(r)}`));
}
