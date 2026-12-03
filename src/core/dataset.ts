// Bộ dữ liệu mặc định (đóng gói cùng mã nguồn) và tiện ích chung. Kiểu và ngữ cảnh ở core/dataset-context.ts.
import type { Dataset } from "./dataset-context";
import { DEFAULT_CITIES, DEFAULT_TRIPS } from "@/services/bus/data";
import { DEFAULT_COMBOS, DEFAULT_MOVIES, DEFAULT_SHOWS } from "@/services/movie/data";
import { DEFAULT_BILLS, DEFAULT_PLACES } from "@/services/utility/data";
import { DEFAULT_CONTACTS, DEFAULT_PACKAGES, DEFAULT_SUBSCRIBERS } from "@/services/mobile/data";

export type { Dataset } from "./dataset-context";

/** Bộ mặc định: dùng cho phiên không gắn bộ dữ liệu (phiên cũ, Phiên mới) và làm điểm bắt đầu của bản nháp. */
export const DEFAULT_DATASET: Dataset = {
  bus: { cities: DEFAULT_CITIES, trips: DEFAULT_TRIPS },
  movie: { movies: DEFAULT_MOVIES, shows: DEFAULT_SHOWS, combos: DEFAULT_COMBOS },
  utility: { places: DEFAULT_PLACES, bills: DEFAULT_BILLS },
  mobile: { packages: DEFAULT_PACKAGES, contacts: DEFAULT_CONTACTS, subscribers: DEFAULT_SUBSCRIBERS },
};

/** Bản sao sâu (bộ dữ liệu là JSON thuần), để bản nháp không đụng tới bộ mặc định đang dùng. */
export function cloneDataset(d: Dataset): Dataset {
  return structuredClone(d);
}
