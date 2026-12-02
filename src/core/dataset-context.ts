// Bộ dữ liệu mẫu của phiên thử nghiệm, dùng trong một request ở máy chủ.
// Các danh sách sửa được (chuyến, suất, địa điểm, gói...) trong services/*/data.ts là proxy đọc bộ dữ liệu hiện hành
// qua AsyncLocalStorage; ngoài ngữ cảnh (test, script, câu lệnh không gắn phiên) thì đọc bộ mặc định đóng gói cùng mã nguồn.
// Danh mục cố định của hệ thống (nhà xe, rạp, đơn vị thu, nhà mạng, mẫu sơ đồ ghế) không nằm trong bộ dữ liệu.
// Chỉ import ở máy chủ (node:async_hooks); giao diện nhận dữ liệu qua API.
import { AsyncLocalStorage } from "node:async_hooks";
import type { City, Trip } from "@/services/bus/data";
import type { Combo, Movie, Show } from "@/services/movie/data";
import type { Place, SeedBill } from "@/services/utility/data";
import type { Contact, DataPackage, Subscriber } from "@/services/mobile/data";

export type Dataset = {
  bus: { cities: City[]; trips: Trip[] };
  movie: { movies: Movie[]; shows: Show[]; combos: Combo[] };
  utility: { places: Place[]; bills: SeedBill[] };
  mobile: { packages: DataPackage[]; contacts: Contact[]; subscribers: Subscriber[] };
  /** Bản ghi ngừng dùng, dạng "bus.trips:<mã>": còn trong bộ dữ liệu nhưng luồng nghiệp vụ không thấy. */
  disabled?: string[];
};

const store = new AsyncLocalStorage<Dataset>();

/** Chạy fn với bộ dữ liệu ds (mọi await bên trong cùng đọc bộ này). */
export function runWithDataset<T>(ds: Dataset, fn: () => T): T {
  return store.run(ds, fn);
}

/** Bộ dữ liệu của request hiện tại, hoặc undefined (đang dùng bộ mặc định). */
export function currentDataset(): Dataset | undefined {
  return store.getStore();
}

/** Danh sách đã bỏ bản ghi ngừng dùng; tính một lần cho mỗi (bộ dữ liệu, danh sách) vì bộ đã xuất bản là bất biến. */
const activeCache = new WeakMap<Dataset, Map<string, unknown[]>>();
export function activeOf<T>(d: Dataset, items: T[], key?: string, idOf?: (x: T) => string): T[] {
  if (!key || !idOf || !d.disabled?.length) return items;
  let byKey = activeCache.get(d);
  if (!byKey) { byKey = new Map(); activeCache.set(d, byKey); }
  const hit = byKey.get(key);
  if (hit) return hit as T[];
  const off = new Set(d.disabled);
  const out = items.filter((x) => !off.has(`${key}:${idOf(x)}`));
  byKey.set(key, out);
  return out;
}

const MUTATORS = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);

/**
 * Mảng chỉ đọc, luôn trỏ tới danh sách của bộ dữ liệu hiện hành (hoặc bộ mặc định). Dùng được như mảng thường:
 * find, filter, map, length, for..of, spread. Không ghi được (bộ dữ liệu đã xuất bản là bất biến).
 */
export function scopedList<T>(pick: (d: Dataset) => T[], fallback: T[], key?: string, idOf?: (x: T) => string): T[] {
  const resolve = (): T[] => { const d = store.getStore(); return d ? activeOf(d, pick(d), key, idOf) : fallback; };
  return new Proxy([] as T[], {
    get(_t, p) {
      if (typeof p === "string" && MUTATORS.has(p)) {
        return () => { throw new TypeError(`Danh sách của bộ dữ liệu là chỉ đọc (${p}). Hãy sao chép trước khi sửa.`); };
      }
      const a = resolve();
      const v = Reflect.get(a, p, a);
      return typeof v === "function" ? v.bind(a) : v;
    },
    has(_t, p) { return Reflect.has(resolve(), p); },
    ownKeys() { return Reflect.ownKeys(resolve()); },
    getOwnPropertyDescriptor(_t, p) {
      const d = Reflect.getOwnPropertyDescriptor(resolve(), p);
      if (d && p !== "length") d.configurable = true; // bất biến của Proxy: chỉ "length" của mảng đích là non-configurable
      return d;
    },
    set() { return false; },
    deleteProperty() { return false; },
    defineProperty() { return false; },
  });
}
