import { describe, expect, it } from "vitest";
import { describeLlmError } from "@/core/llm";

describe("describeLlmError", () => {
  it("nói rõ lý do theo mã lỗi của Gemini", () => {
    expect(describeLlmError({ status: 429 }, "m")).toContain("hết lượt");
    expect(describeLlmError({ status: 404 }, "gemini-x")).toContain('"gemini-x"');
    expect(describeLlmError({ status: 403 }, "m")).toContain("GEMINI_API_KEY");
    expect(describeLlmError({ status: 503 }, "m")).toContain("503");
    expect(describeLlmError(new SyntaxError("x"), "m")).toContain("không đọc được");
    expect(describeLlmError(new Error("fetch failed"), "m")).toContain("kết nối");
    expect(describeLlmError(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }), "m")).toContain("quá chậm");
  });
});
