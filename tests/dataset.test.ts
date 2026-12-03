// Bộ dữ liệu theo phiên (src/core/dataset-context.ts): các danh sách trong services/*/data.ts đọc bộ dữ liệu của ngữ cảnh,
// ngoài ngữ cảnh đọc bộ mặc định; hai ngữ cảnh chạy xen kẽ không lẫn dữ liệu của nhau.
import { describe, expect, it } from "vitest";
import { runWithDataset, currentDataset } from "@/core/dataset-context";
import { cloneDataset, DEFAULT_DATASET } from "@/core/dataset";
import { cities, resolveCity, tripById, trips } from "@/services/bus/data";
import { packages } from "@/services/mobile/data";
import { initialBills, places } from "@/services/utility/data";

const custom = () => {
  const d = cloneDataset(DEFAULT_DATASET);
  d.bus.cities.push({ id: "phanthiet", name: "Phan Thiết", aliases: ["phanthiết", "phanthiet"] });
  d.bus.trips = d.bus.trips.filter((t) => t.id !== "bxl_2015");
  d.utility.bills = d.utility.bills.slice(0, 1);
  return d;
};

describe("bộ dữ liệu theo ngữ cảnh", () => {
  it("ngoài ngữ cảnh: bộ mặc định", () => {
    expect(currentDataset()).toBeUndefined();
    expect(resolveCity("Phan Thiết")).toBeUndefined();
    expect(tripById("bxl_2015")?.id).toBe("bxl_2015");
    expect(initialBills()).toHaveLength(DEFAULT_DATASET.utility.bills.length);
  });

  it("trong ngữ cảnh: đọc bộ dữ liệu của phiên ở mọi kiểu dùng mảng", () => {
    runWithDataset(custom(), () => {
      expect(resolveCity("phan thiet")?.name).toBe("Phan Thiết");
      expect(cities.length).toBe(DEFAULT_DATASET.bus.cities.length + 1);
      expect([...cities].map((c) => c.id)).toContain("phanthiet");
      expect(Array.isArray(trips)).toBe(true);
      expect(tripById("bxl_2015")).toBeUndefined();
      expect(trips.some((t) => t.id === "bxl_2015")).toBe(false);
      expect(initialBills()).toHaveLength(1);
      expect(JSON.parse(JSON.stringify(places)).length).toBe(places.length);
      expect(packages.length).toBe(DEFAULT_DATASET.mobile.packages.length);
    });
  });

  it("hai ngữ cảnh xen kẽ qua await không lẫn nhau", async () => {
    const a = custom(), b = cloneDataset(DEFAULT_DATASET);
    const seen = await Promise.all([
      runWithDataset(a, async () => { await new Promise((r) => setTimeout(r, 5)); return resolveCity("Phan Thiết")?.id ?? null; }),
      runWithDataset(b, async () => { await new Promise((r) => setTimeout(r, 1)); return resolveCity("Phan Thiết")?.id ?? null; }),
    ]);
    expect(seen).toEqual(["phanthiet", null]);
  });

  it("danh sách là chỉ đọc", () => {
    expect(() => { (cities as unknown as { push: (x: unknown) => void }).push({}); }).toThrow();
    expect(DEFAULT_DATASET.bus.cities.map((c) => c.id)).not.toContain("phanthiet");
  });

  it("bản sao bộ dữ liệu không đụng bộ mặc định", () => {
    const d = cloneDataset(DEFAULT_DATASET);
    d.bus.trips[0].priceVnd.lower = 1;
    expect(DEFAULT_DATASET.bus.trips[0].priceVnd.lower).not.toBe(1);
  });
});
