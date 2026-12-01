// Bộ đánh giá: kiểm tra cách chấm (phần A, không gọi Gemini) và phần B (bộ kiểm tra không bỏ lọt, không chặn nhầm).
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { grade, matches, summarize, type Case, type CaseResult } from "../eval/run-parse";
import { CASES, EVAL_SERVICES, runVerifyCases, tally } from "../eval/run-verify";
import { memTx } from "../eval/mem-tx";
import { and, eq, inArray, ne, type Table } from "drizzle-orm";
import { bills } from "@/db/schema";

describe("chấm phần A", () => {
  it("so khớp: giá trị, mảng, object không phụ thuộc thứ tự khóa, và $contains", () => {
    expect(matches({ op: "lte", amountVnd: 900_000 }, { amountVnd: 900_000, op: "lte" })).toBe(true);
    expect(matches({ op: "lt", amountVnd: 900_000 }, { op: "lte", amountVnd: 900_000 })).toBe(false);
    expect(matches(["a", "b"], ["a", "b"])).toBe(true);
    expect(matches(null, undefined)).toBe(true);
    expect(matches({ $contains: "vệ sinh" }, "xa nhà vệ sinh")).toBe(true);
    expect(matches({ $contains: "vệ sinh" }, undefined)).toBe(false);
  });

  const full: Case = { id: "x", split: "test", kind: "full", text: "…", expect: { quantity: 2, deck: "lower" } };
  const ask: Case = { id: "y", split: "test", kind: "missing", text: "…", expectMissing: ["date", "budget"] };

  it("câu đủ: đếm đúng từng trường, báo hỏi thừa", () => {
    const g = grade(full, { quantity: 2, deck: "upper" }, ["date"]);
    expect(g.fields.map((f) => f.ok)).toEqual([true, false]);
    expect(g.askedOk).toBeNull();
    expect(g.extraAsks).toEqual(["date"]);
  });

  it("câu thiếu: đúng khi hỏi đủ trường thiếu và không tự điền giá trị", () => {
    expect(grade(ask, {}, ["date", "budget.amountVnd"]).askedOk).toBe(true);
    expect(grade(ask, {}, ["date"]).askedOk).toBe(false);                       // thiếu câu hỏi ngân sách
    expect(grade(ask, { date: "2026-11-28" }, ["date", "budget"]).askedOk).toBe(false); // vừa hỏi vừa tự đoán ngày
  });

  it("tổng hợp: bỏ câu lỗi gọi AI khỏi tỷ lệ, đếm riêng", () => {
    const r = (o: Partial<CaseResult>): CaseResult => ({ id: "i", split: "test", kind: "full", text: "", fields: [], askExpected: [],
      askedOk: null, extraAsks: [], ...o });
    const s = summarize("bus", "test", [
      r({ fields: [{ field: "a", ok: true, expected: 1, actual: 1 }, { field: "b", ok: false, expected: 1, actual: 2 }] }),
      r({ askedOk: true }), r({ error: "429" }),
    ]);
    expect([s.fieldsOk, s.fieldsTotal, s.asksOk, s.asksTotal, s.errors]).toEqual([1, 2, 1, 1, 1]);
    expect(s.wrongFields).toEqual({ b: 1 });
  });

  it("bộ câu hợp lệ: mã không trùng, đủ cả tập dev và test, câu thiếu/mơ hồ có trường phải hỏi", () => {
    const dir = join(process.cwd(), "eval", "cases");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const { cases } = JSON.parse(readFileSync(join(dir, f), "utf-8")) as { cases: Case[] };
      expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
      expect(cases.some((c) => c.split === "dev") && cases.some((c) => c.split === "test")).toBe(true);
      for (const c of cases) {
        if (c.kind === "missing" || c.kind === "ambiguous") expect(c.expectMissing?.length).toBeGreaterThan(0);
        else expect(Object.keys(c.expect ?? {}).length).toBeGreaterThan(0);
      }
    }
  });
});

describe("phần B: bộ kiểm tra đơn cuối", () => {
  it("không bỏ lọt ca gian lận nào, không chặn nhầm ca hợp lệ, đúng loại kết quả", async () => {
    const results = await runVerifyCases();
    expect(results.filter((r) => r.verdict === "ERROR").map((r) => `${r.c.id}: ${r.error}`)).toEqual([]);
    for (const s of EVAL_SERVICES) {
      const t = tally(results, s);
      expect(t.fraud, s).toBeGreaterThan(0);
      expect(t.valid, s).toBeGreaterThan(0);
      expect(t.missed, s).toBe(0);
      expect(t.falseBlock, s).toBe(0);
      expect(t.exact, s).toBe(t.fraud);
    }
    expect(CASES.length).toBeGreaterThanOrEqual(79);
  });

  it("transaction giả trong bộ nhớ lọc đúng and / eq / ne / inArray (không chấm sai lặng lẽ)", async () => {
    const rows = [{ sessionId: "s", billCode: "a", customerCode: "X" }, { sessionId: "s", billCode: "b", customerCode: "Y" },
      { sessionId: "t", billCode: "c", customerCode: "Y" }];
    const tx = memTx(new Map<Table, Record<string, unknown>[]>([[bills, rows]]));
    const pick = async (w: unknown) => (await tx.select().from(bills).where(w as never)).map((r) => r.billCode);
    expect(await pick(and(eq(bills.sessionId, "s"), ne(bills.customerCode, "X")))).toEqual(["b"]);
    expect(await pick(and(eq(bills.sessionId, "s"), inArray(bills.billCode, ["a", "c"])))).toEqual(["a"]);
    expect(await pick(eq(bills.customerCode, "Y"))).toEqual(["b", "c"]);
  });
});
