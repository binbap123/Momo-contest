// Bảng "Thử nhanh các tình huống": câu điền sẵn phải chạy được không cần Gemini, kịch bản nhắc tới phải có thật.
import { describe, expect, it } from "vitest";
import { SCENARIOS } from "@/components/scenarios";
import { cachedParse } from "@/core/samples";
import { BUS_PRESETS } from "@/services/bus/api";
import { MOVIE_PRESETS } from "@/services/movie/api";
import { UTILITY_PRESETS } from "@/services/utility/api";
import { DATA_PRESETS } from "@/services/mobile/api";

const PRESETS: Record<string, Record<string, string>> = {
  bus: BUS_PRESETS, movie: MOVIE_PRESETS, electricity: UTILITY_PRESETS, water: UTILITY_PRESETS, mobile_data: DATA_PRESETS,
};

describe("bảng thử nhanh các tình huống", () => {
  it("mã ca không trùng; câu không đánh dấu cần AI đều có kết quả tách lệnh lưu sẵn", () => {
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
    for (const s of SCENARIOS.filter((x) => !x.needsAi)) expect(cachedParse(s.text), s.id).not.toBeNull();
  });
  it("kịch bản nhà cung cấp nhắc tới đều có trong danh mục của dịch vụ đó", () => {
    for (const s of SCENARIOS.filter((x) => x.preset)) expect(PRESETS[s.service][s.preset!], `${s.id}: ${s.preset}`).toBeDefined();
  });
  it("phủ các nhóm ca của đặc tả mục 8", () => {
    const ids = SCENARIOS.map((s) => s.id);
    for (const id of ["OK-01", "OK-02", "OK-03", "OK-04", "XE-01", "XE-02", "PH-01", "PH-02", "DI-01", "DI-02", "NU-01", "NU-02",
      "DATA-01", "DATA-02", "DATA-03", "DATA-04", "DATA-05", "DATA-06", "CH-01", "CH-03", "CH-04", "CH-05"]) expect(ids).toContain(id);
  });
});
