// Mã luồng trên URL (src/components/flowUrl.ts): chỉ nhận mã đúng dạng, giữ thứ tự m/s/o và tham số khác của trang,
// và khớp lại lựa chọn vé xe/phim theo chuyến/suất khi tìm lại.
import { describe, expect, it } from "vitest";
import { buildFlowQuery, matchesOption, parseFlowQuery } from "@/components/flowUrl";

const M = "6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b";
const O = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";

describe("mã luồng trên URL", () => {
  it("đọc đủ m, s, o khi đúng dạng", () => {
    expect(parseFlowQuery(`?m=${M}&s=bxl_2015:A10%2BA11&o=${O}`)).toEqual({ m: M, s: "bxl_2015:A10+A11", o: O });
    expect(parseFlowQuery(`?m=${M}&s=selected`)).toEqual({ m: M, s: "selected" });
    expect(parseFlowQuery(`?m=${M}&s=MBF_MFB30_GH`)).toEqual({ m: M, s: "MBF_MFB30_GH" });
  });

  it("bỏ mã sai dạng; không có giấy ủy quyền thì bỏ cả lựa chọn và đơn", () => {
    expect(parseFlowQuery("?m=abc&s=selected")).toEqual({});
    expect(parseFlowQuery(`?s=selected&o=${O}`)).toEqual({});
    expect(parseFlowQuery(`?m=${M}&s=<script>&o=123`)).toEqual({ m: M });
    expect(parseFlowQuery("")).toEqual({});
  });

  it("ghép lại giữ thứ tự và tham số khác của trang", () => {
    expect(buildFlowQuery({ m: M, s: "x:A1+A2", o: O })).toBe(`m=${M}&s=x%3AA1%2BA2&o=${O}`);
    expect(buildFlowQuery({ m: M }, `?lang=vi&m=old&o=${O}`)).toBe(`m=${M}&lang=vi`);
    expect(buildFlowQuery({}, `?m=${M}&s=a`)).toBe("");
    expect(buildFlowQuery({ s: "a", o: O })).toBe(""); // lựa chọn hay đơn không có giấy ủy quyền thì vô nghĩa
    const round = buildFlowQuery({ m: M, s: "bxl_2015:A10+A11", o: O });
    expect(parseFlowQuery(`?${round}`)).toEqual({ m: M, s: "bxl_2015:A10+A11", o: O });
  });

  it("lựa chọn khớp theo chuyến/suất, ghế có thể khác gợi ý", () => {
    expect(matchesOption("bxl_2015:A10+A11", ["bxl_2015:A1+A2", "bxl_2230:B1"])).toBe(true);
    expect(matchesOption("bxl_9999:A1", ["bxl_2015:A1+A2"])).toBe(false);
    expect(matchesOption("selected", ["selected"])).toBe(true);
    expect(matchesOption("MBF_MFB30_GH", ["VT_X"])).toBe(false);
  });
});
