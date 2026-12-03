// Chuỗi AI tách lệnh: Gemini -> Gemini dự phòng -> Groq -> nhập tay (src/core/aiParse.ts, parseRequest.ts, parseSchema.ts).
// Toàn bộ dùng mock: không gọi Gemini hay Groq thật, không tốn lượt.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Type } from "@google/genai";
import {
  callGroq, classify, failureMessage, groqBody, groqMode, LlmUnavailableError, parseRetryAfter, parseWithAi,
  ProviderHttpError, readLlmConfig, type CallFn, type LlmConfig, type ParseDeps,
} from "@/core/aiParse";
import { InvalidOutputError, PARSE_FIELDS, ParseSchema, parseJsonSchema, readParsedRaw } from "@/core/parseSchema";
import { parseRequest, QUOTA_MESSAGE } from "@/core/parseRequest";
import { normalizeParsed, type ParsedRaw } from "@/core/normalize";
import { PARSE_SYSTEM_PROMPT } from "@/core/llm";
import { SAMPLES } from "@/core/samples";

const SYS = PARSE_SYSTEM_PROMPT;
const BUS: ParsedRaw = { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "tối thứ Sáu", quantity: 2,
  budget_text: "tối đa 900k", seat_text: "tầng dưới cạnh nhau", missing: [] };
const ok = (raw: unknown = BUS): CallFn => vi.fn(async () => JSON.stringify(raw));
const fail = (e: unknown): CallFn => vi.fn(async () => { throw e; });
const http = (status: number, msg = `HTTP ${status}`, retryAfterMs?: number) => new ProviderHttpError(status, msg, retryAfterMs);
/** Lỗi kiểu ApiError của SDK Gemini (có status). */
const apiErr = (status: number, message = `got status: ${status}`) => Object.assign(new Error(message), { status });
const abortErr = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });

const BOTH: LlmConfig = { gemini: { keys: ["g-key-1"], models: ["gem-main"] }, groq: { key: "gsk-secret", model: "openai/gpt-oss-20b" }, deadlineMs: 30_000 };
const run = (deps: ParseDeps & { config?: LlmConfig }, opts = {}) =>
  parseWithAi(SYS, "Tìm 2 vé xe, gọi 0912345678", opts, { log: () => {}, sleep: async () => {}, config: BOTH, ...deps });

describe("hợp đồng đầu ra (parseSchema)", () => {
  it("schema Gemini: các trường cũ giữ nguyên như trước khi tách module, chỉ thêm trường quyền tự chọn", () => {
    const str = { type: Type.STRING, nullable: true };
    const legacy = {
      type: Type.OBJECT,
      properties: {
        service: { type: Type.STRING, enum: ["bus", "movie", "electricity", "water", "mobile_data", "unknown"] },
        origin: str, destination: str,
        date_text: { ...str, description: "Cụm chỉ NGÀY, kể cả thứ trong tuần: \"thứ Bảy\", \"tối thứ Sáu\", \"mai\", \"25/12\". Có thứ hoặc ngày thì không để null." },
        time_text: { ...str, description: "Cụm chỉ GIỜ hoặc buổi: \"tối\", \"sau 19h\", \"từ 18h đến 21h\". Không chứa thứ trong tuần." },
        quantity: { type: Type.INTEGER, nullable: true },
        budget_text: { ...str, description: "Chép NGUYÊN cụm ngân sách KÈM từ so sánh: \"dưới 300 nghìn\", \"tối đa 900k\", \"không quá 1 triệu\". Không bỏ chữ \"dưới\"/\"tối đa\"." },
        budget_vnd_guess: { type: Type.INTEGER, nullable: true },
        seat_text: { ...str, description: "Mọi lời dặn về ghế/giường: tầng, cạnh nhau, vị trí (\"cạnh cửa sổ\", \"cuối xe\", \"hàng giữa\", \"gần nhà vệ sinh\"...)." },
        operator_text: { ...str, description: "Nhà xe người dùng chọn hoặc cho phép, chép nguyên: \"xe Gió Cao Nguyên\", \"Biển Xanh hoặc Gió Cao Nguyên\"." },
        format_text: { ...str, description: "Định dạng suất chiếu người dùng dặn: \"2D\", \"3D\"." },
        movie_text: str,
        cinema_text: { ...str, description: "Rạp người dùng chọn, chép nguyên; nói \"rạp nào cũng được\" thì chép đúng cụm đó." },
        language_text: str, combo_text: str,
        place_alias: { ...str, description: "Tiền điện/nước: địa điểm đã lưu, chép nguyên cụm (vd 'nhà mẹ', 'căn hộ của tôi')" }, period_text: str,
        contact_alias: str, data_text: str, renew_text: str,
        escalate_text: { ...str, description: "Điều người dùng dặn phải hỏi lại trước khi chọn, chép nguyên: \"Sau 21 giờ thì hỏi tôi\", \"quá 22h thì báo mình\"." },
        missing: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ["service", "missing"],
    };
    const props = ParseSchema.properties!;
    for (const [k, v] of Object.entries(legacy.properties)) expect(props[k]).toEqual(v);
    expect(ParseSchema.required).toEqual(legacy.required); // trường mới tùy chọn: đầu ra cũ vẫn hợp lệ
    expect(Object.keys(props).filter((k) => !(k in legacy.properties)).sort()).toEqual(["arrive_text", "auto_pick", "genre_text", "prefer_text", "price_conditions"]);
    // auto_pick: mảng object phẳng {target, stance, evidence}, mọi thuộc tính bắt buộc
    const ap = props.auto_pick;
    expect(ap.type).toBe(Type.ARRAY);
    expect(ap.items?.type).toBe(Type.OBJECT);
    expect(ap.items?.required).toEqual(["target", "stance", "evidence"]);
    expect(ap.items?.properties?.target.enum).toEqual(["operator", "movie", "cinema", "package", "period", "any"]);
    expect(ap.items?.properties?.stance.enum).toEqual(["delegate", "suggest", "forbid"]);
    expect(ap.items?.properties?.evidence).toMatchObject({ type: Type.STRING, nullable: true });
  });

  it("JSON Schema strict: auto_pick là mảng object strict (required đủ, additionalProperties false)", () => {
    const s = parseJsonSchema({ strict: true }) as { properties: Record<string, { type: unknown; items?: Record<string, unknown> }> };
    const items = s.properties.auto_pick.items as { type: string; required: string[]; additionalProperties: boolean; properties: Record<string, { type: unknown; enum?: string[] }> };
    expect(s.properties.auto_pick.type).toBe("array");
    expect(items.type).toBe("object");
    expect(items.additionalProperties).toBe(false);
    expect(items.required).toEqual(["target", "stance", "evidence"]);
    expect(items.properties.evidence.type).toEqual(["string", "null"]);
    expect(items.properties.stance.enum).toEqual(["delegate", "suggest", "forbid"]);
    for (const k of ["genre_text", "prefer_text", "arrive_text"]) expect(s.properties[k].type).toEqual(["string", "null"]);
  });

  it("readParsedRaw: đầu ra cũ không có auto_pick vẫn hợp lệ; auto_pick hỏng thì bỏ riêng mảng đó, trường chính vẫn kiểm chặt", () => {
    expect(readParsedRaw(JSON.stringify({ service: "movie", missing: [] })).auto_pick).toBeUndefined();
    const ok = readParsedRaw(JSON.stringify({ service: "movie", missing: [], auto_pick: [{ target: "movie", stance: "delegate", evidence: "phim nào cũng được" }] }));
    expect(ok.auto_pick).toEqual([{ target: "movie", stance: "delegate", evidence: "phim nào cũng được" }]);
    const bad = readParsedRaw(JSON.stringify({ service: "movie", missing: [], auto_pick: [{ target: "showtime", stance: "maybe" }] }));
    expect(bad.auto_pick).toBeUndefined();
    expect(() => readParsedRaw(JSON.stringify({ service: "cinema", missing: [] }))).toThrow();
  });

  it("JSON Schema strict: mọi trường bắt buộc, trường tùy chọn vẫn nhận null, không thêm trường lạ", () => {
    const s = parseJsonSchema({ strict: true }) as { properties: Record<string, Record<string, unknown>>; required: string[]; additionalProperties: boolean };
    expect(s.additionalProperties).toBe(false);
    expect(new Set(s.required)).toEqual(new Set(Object.keys(PARSE_FIELDS)));
    expect(s.properties.service).toEqual({ type: "string", enum: ["bus", "movie", "electricity", "water", "mobile_data", "unknown"] });
    expect(s.properties.missing).toEqual({ type: "array", items: { type: "string" } });
    expect(s.properties.quantity.type).toEqual(["integer", "null"]);
    expect(s.properties.budget_vnd_guess.type).toEqual(["integer", "null"]);
    for (const k of ["origin", "date_text", "budget_text", "seat_text", "escalate_text", "renew_text"]) expect(s.properties[k].type).toEqual(["string", "null"]);
    expect(s.properties.budget_text.description).toContain("dưới");
  });

  it("JSON Schema không strict: required giống Gemini (service, missing)", () => {
    const s = parseJsonSchema({ strict: false }) as { required: string[]; properties: object };
    expect(s.required).toEqual(["service", "missing"]);
    expect(Object.keys(s.properties)).toEqual(Object.keys(PARSE_FIELDS));
  });

  it("kiểm tra lúc chạy: JSON đọc được chưa đủ, phải đúng hợp đồng", () => {
    expect(readParsedRaw(JSON.stringify(BUS))).toEqual(BUS);
    expect(readParsedRaw('{"service":"water","missing":[],"place_alias":null}')).toEqual({ service: "water", missing: [], place_alias: null });
    expect(readParsedRaw('{"service":"bus","missing":[],"la":1}')).toEqual({ service: "bus", missing: [] }); // trường lạ bị bỏ
    for (const bad of ["", "không phải JSON", "[]", "{}", '{"service":"bus"}', '{"service":"taxi","missing":[]}',
      '{"service":"bus","missing":"date"}', '{"service":"bus","missing":[],"quantity":"2"}', '{"service":"bus","missing":[],"quantity":2.5}',
      '{"service":"bus","missing":[],"budget_text":500000}']) {
      expect(() => readParsedRaw(bad), bad).toThrow(InvalidOutputError);
    }
  });
});

// ---------------------------------------------------------------- Cùng kết quả nghiệp vụ dù Gemini hay Groq trả lời

const NOW = new Date("2026-11-25T06:00:00Z"); // thứ Tư 25/11/2026 13:00 giờ VN
/** Gemini thường bỏ trường không có; Groq strict ghi đủ mọi trường, trường không có là null. */
const asStrict = (r: ParsedRaw) => Object.fromEntries(Object.keys(PARSE_FIELDS).map((k) => [k, (r as Record<string, unknown>)[k] ?? null]));

const FIXTURES: { name: string; text: string; raw: ParsedRaw }[] = [
  { name: "dưới 500k", text: "Tìm 1 vé xe TP.HCM đi Đà Lạt thứ Bảy dưới 500k",
    raw: { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 1, budget_text: "dưới 500k", missing: [] } },
  { name: "tối đa 500k", text: "Tìm 1 vé xe TP.HCM đi Đà Lạt thứ Bảy tối đa 500k",
    raw: { service: "bus", origin: "TP.HCM", destination: "Đà Lạt", date_text: "thứ Bảy", quantity: 1, budget_text: "tối đa 500k", missing: [] } },
  { name: "ngày giờ, tầng, cạnh nhau, vị trí, phải hỏi", text: SAMPLES[0].text, raw: SAMPLES[0].raw },
  { name: "khung giờ cụ thể", text: "2 vé xe Sài Gòn đi Nha Trang mai từ 18h đến 21h, giường cạnh cửa sổ, tối đa 1 triệu",
    raw: { service: "bus", origin: "Sài Gòn", destination: "Nha Trang", date_text: "mai", time_text: "từ 18h đến 21h", quantity: 2,
      seat_text: "giường cạnh cửa sổ", budget_text: "tối đa 1 triệu", missing: [] } },
  { name: "phim phụ đề, không combo", text: SAMPLES.find((s) => s.service === "movie")!.text, raw: SAMPLES.find((s) => s.service === "movie")!.raw },
  { name: "điện + nước, địa điểm, kỳ", text: SAMPLES[1].text, raw: SAMPLES[1].raw },
  { name: "nước, căn hộ", text: "Đóng hết tiền nước còn nợ của căn hộ của tôi.", raw: { service: "water", place_alias: "căn hộ của tôi", missing: [] } },
  { name: "data theo ngày, thuê bao, không gia hạn", text: SAMPLES.find((s) => s.service === "mobile_data")!.text, raw: SAMPLES.find((s) => s.service === "mobile_data")!.raw },
  { name: "data toàn kỳ, số điện thoại", text: "Mua gói data 30 ngày tổng 60GB cho 0912345678, tối đa 200k, không tự gia hạn",
    raw: { service: "mobile_data", contact_alias: "0912345678", data_text: "30 ngày tổng 60GB", budget_text: "tối đa 200k", renew_text: "không tự gia hạn", missing: [] } },
  { name: "thiếu thông tin", text: "Đặt vé xe đi Đà Lạt", raw: { service: "bus", destination: "Đà Lạt", missing: ["origin", "date", "quantity", "budget"] } },
  { name: "mơ hồ", text: "Mua 2 vé phim cuối tuần", raw: { service: "movie", date_text: "cuối tuần", quantity: 2, missing: ["date", "movie", "cinema", "budget"] } },
  { name: "không dấu", text: "tim 2 ve xe tphcm di da lat toi thu bay toi da 900k",
    raw: { service: "bus", origin: "tphcm", destination: "da lat", date_text: "toi thu bay", quantity: 2, budget_text: "toi da 900k", missing: [] } },
  { name: "không rõ dịch vụ", text: "làm giúp tôi cái này", raw: { service: "unknown", missing: ["service"] } },
];

describe("Gemini và Groq trả cùng nội dung thì ra cùng giấy ủy quyền", () => {
  for (const f of FIXTURES) {
    it(f.name, () => {
      const viaGemini = normalizeParsed(readParsedRaw(JSON.stringify(f.raw)), { now: NOW, text: f.text });
      const viaGroq = normalizeParsed(readParsedRaw(JSON.stringify(asStrict(f.raw))), { now: NOW, text: f.text });
      expect(viaGroq).toEqual(viaGemini);
    });
  }

  it("giữ khác biệt dưới / tối đa sau khi qua Groq", () => {
    const [lt, lte] = FIXTURES.slice(0, 2).map((f) => normalizeParsed(readParsedRaw(JSON.stringify(asStrict(f.raw))), { now: NOW, text: f.text }));
    expect(lt.conditions.budget).toEqual({ op: "lt", amountVnd: 500_000 });
    expect(lte.conditions.budget).toEqual({ op: "lte", amountVnd: 500_000 });
  });
});

describe("điều kiện giá có cấu trúc (price_conditions) qua Gemini và Groq", () => {
  const PC = { scope: "total", op: "eq", amount_vnd: 900_000, min_vnd: null, min_inclusive: null, max_vnd: null, max_inclusive: null, evidence: "đúng 900k" };
  it("schema: Gemini và Groq strict cùng thuộc tính; số nguyên, boolean nhận null; Groq strict đủ required, không trường lạ", () => {
    const g = (ParseSchema.properties as Record<string, { items: { properties: Record<string, { type: unknown; nullable?: boolean; enum?: string[] }>; required: string[] } }>).price_conditions.items;
    expect(g.required.sort()).toEqual(["amount_vnd", "evidence", "max_inclusive", "max_vnd", "min_inclusive", "min_vnd", "op", "scope"]);
    expect(g.properties.op.enum).toEqual(["lt", "lte", "gt", "gte", "eq", "range", "approx"]);
    expect(g.properties.min_inclusive).toMatchObject({ type: Type.BOOLEAN, nullable: true });
    const j = (parseJsonSchema({ strict: true }) as { properties: Record<string, { items: { required: string[]; additionalProperties: boolean; properties: Record<string, { type: unknown }> } }> }).properties.price_conditions.items;
    expect(j.additionalProperties).toBe(false);
    expect(j.required.sort()).toEqual(g.required);
    expect(j.properties.amount_vnd.type).toEqual(["integer", "null"]);
    expect(j.properties.max_inclusive.type).toEqual(["boolean", "null"]);
  });
  it("lời dặn nêu rõ: không dưới là ≥, đúng giá là =, tầm là ước chừng, tầng trên/dưới không phải giá", () => {
    expect(SYS).toMatch(/không dưới" = gte \(KHÔNG phải lt\)/);
    expect(SYS).toMatch(/approx \(KHÔNG phải eq\)/);
    expect(SYS).toMatch(/KHÔNG tự chọn lte/);
    expect(SYS).toMatch(/tầng dưới.*không phải điều kiện giá/);
  });
  it("Groq (null đầy đủ) và Gemini (bỏ trống) ra cùng điều kiện; câu gốc là căn cứ cuối", () => {
    const text = "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, tổng đúng 900k";
    const gem = normalizeParsed(readParsedRaw(JSON.stringify({ ...BUS, budget_text: null, price_conditions: [{ scope: "total", op: "eq", amount_vnd: 900_000, evidence: "đúng 900k" }] })), { now: NOW, text });
    const groq = normalizeParsed(readParsedRaw(JSON.stringify(asStrict({ ...BUS, budget_text: null, price_conditions: [PC] } as ParsedRaw))), { now: NOW, text });
    expect(gem.conditions.budget).toEqual({ op: "eq", amountVnd: 900_000 });
    expect(groq.conditions).toEqual(gem.conditions);
    expect(gem.intent!.corrections).toEqual([]);
  });
  it("AI đọc sai cách so (không dưới -> lt) thì sửa theo câu gốc thành ≥ và báo ngắn", () => {
    const text = "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, tổng không dưới 900k";
    const d = normalizeParsed(readParsedRaw(JSON.stringify({ ...BUS, price_conditions: [{ ...PC, op: "lt", evidence: "không dưới 900k" }] })), { now: NOW, text });
    expect(d.conditions.budget).toEqual({ op: "gte", amountVnd: 900_000 });
    expect(d.intent!.corrections[0].message).toMatch(/≥ 900.000đ \(AI: < 900.000đ\)/);
  });
  it("phần tử hỏng (op lạ, thiếu số) bị bỏ, không làm hỏng cả đầu ra; khi đó đọc giá từ câu gốc", () => {
    const r = readParsedRaw(JSON.stringify({ ...BUS, price_conditions: [{ ...PC, op: "about" }] }));
    expect(r.price_conditions).toBeUndefined();
    const text = "Tìm 2 vé từ TP.HCM đi Đà Lạt tối thứ Sáu, tối đa 900k";
    const d = normalizeParsed(readParsedRaw(JSON.stringify({ ...BUS, price_conditions: [{ ...PC, amount_vnd: null }] })), { now: NOW, text });
    expect(d.conditions.budget).toEqual({ op: "lte", amountVnd: 900_000 });
  });
});

// ---------------------------------------------------------------- Chuỗi dự phòng

describe("chuỗi dự phòng Gemini -> Groq", () => {
  it("Gemini trả đúng: không gọi Groq", async () => {
    const gemini = ok(), groq = ok();
    const r = await run({ gemini, groq });
    expect(r).toMatchObject({ provider: "gemini", model: "gem-main", raw: BUS });
    expect(groq).not.toHaveBeenCalled();
  });

  for (const [name, err] of [
    ["429", apiErr(429)], ["500", apiErr(500)], ["503", apiErr(503)], ["quá giờ", abortErr()], ["lỗi mạng", new TypeError("fetch failed")],
  ] as const) {
    it(`Gemini ${name} -> Groq trả lời`, async () => {
      const gemini = fail(err), groq = ok();
      const r = await run({ gemini, groq });
      expect(r.provider).toBe("groq");
      expect(gemini).toHaveBeenCalledTimes(1);
      expect(groq).toHaveBeenCalledTimes(1);
    });
  }

  it("Gemini trả JSON hỏng hoặc sai hợp đồng -> Groq", async () => {
    for (const bad of ["{oops", JSON.stringify({ service: "bus" }), JSON.stringify({ service: "bus", missing: [], quantity: "hai" })]) {
      const groq = ok();
      const r = await run({ gemini: vi.fn(async () => bad), groq });
      expect(r.provider).toBe("groq");
      expect(r.attempts[0]).toMatchObject({ provider: "gemini", ok: false, kind: "invalid_output" });
    }
  });

  it("thứ tự: Gemini chính -> Gemini dự phòng -> Groq; không thử lại cùng model", async () => {
    const config: LlmConfig = { ...BOTH, gemini: { keys: ["k1", "k2"], models: ["gem-main", "gem-lite"] } };
    const gemini = fail(apiErr(503)), groq = ok();
    const r = await run({ config, gemini, groq });
    expect(r.provider).toBe("groq");
    // 503 không phụ thuộc khóa: mỗi model gọi đúng một lần, không đổi khóa
    expect((gemini as ReturnType<typeof vi.fn>).mock.calls.map(([a]) => `${a.model}/${a.apiKey}`)).toEqual(["gem-main/k1", "gem-lite/k1"]);
  });

  it("429 của Gemini không xoay sang khóa dự phòng (hai khóa cùng project chung hạn mức)", async () => {
    const config: LlmConfig = { ...BOTH, gemini: { keys: ["k1", "k2"], models: ["gem-main"] } };
    const gemini = fail(apiErr(429));
    await run({ config, gemini, groq: ok() });
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("lỗi cấu hình cố định không bị thử lại cùng cấu hình", async () => {
    // Khóa 1 sai (401) -> thử khóa 2 cho cùng model; model chính không có (404) -> sang model dự phòng, không quay lại khóa 1.
    const config: LlmConfig = { ...BOTH, gemini: { keys: ["bad", "good"], models: ["gem-main", "gem-lite"] } };
    const gemini = vi.fn<CallFn>(async ({ apiKey, model }) => {
      if (apiKey === "bad") throw apiErr(401);
      if (model === "gem-main") throw apiErr(404);
      return JSON.stringify(BUS);
    });
    const r = await run({ config, gemini, groq: ok() });
    expect(r).toMatchObject({ provider: "gemini", model: "gem-lite" });
    expect(gemini.mock.calls.map(([a]) => `${a.model}/${a.apiKey}`)).toEqual(["gem-main/bad", "gem-main/good", "gem-lite/good"]);
  });

  it("mọi khóa Gemini đều sai: không gọi model dự phòng nữa, sang Groq", async () => {
    const config: LlmConfig = { ...BOTH, gemini: { keys: ["a", "b"], models: ["gem-main", "gem-lite"] } };
    const gemini = fail(apiErr(400, "API key not valid. Please pass a valid API key."));
    const r = await run({ config, gemini, groq: ok() });
    expect(r.provider).toBe("groq");
    expect(gemini).toHaveBeenCalledTimes(2);
  });

  it("chưa cấu hình Gemini nhưng có Groq: vẫn tách được", async () => {
    const gemini = ok(), groq = ok();
    const r = await run({ config: { ...BOTH, gemini: null }, gemini, groq });
    expect(r.provider).toBe("groq");
    expect(gemini).not.toHaveBeenCalled();
  });

  it("không cấu hình Groq: giữ hành vi cũ (thông báo lỗi Gemini, rồi nhập tay)", async () => {
    const groq = ok();
    const e = await run({ config: { ...BOTH, groq: null }, gemini: fail(apiErr(429)), groq }).catch((x) => x);
    expect(e).toBeInstanceOf(LlmUnavailableError);
    expect(e.message).toBe("Gemini báo hết lượt gọi (429). Thử lại sau ít phút hoặc đổi API key. Bạn có thể nhập điều kiện bằng tay.");
    expect(groq).not.toHaveBeenCalled();
  });

  it("không cấu hình gì: báo thiếu cấu hình, không gọi gì", async () => {
    const gemini = ok(), groq = ok();
    const e = await run({ config: { gemini: null, groq: null, deadlineMs: 30_000 }, gemini, groq }).catch((x) => x);
    expect(e).toBeInstanceOf(LlmUnavailableError);
    expect(e.message).toContain("GROQ_API_KEY");
    expect(gemini).not.toHaveBeenCalled();
    expect(groq).not.toHaveBeenCalled();
  });

  for (const [name, groqFn, reason] of [
    ["429", fail(http(429)), "Groq hết lượt gọi (429)"],
    ["quá giờ", fail(abortErr()), "Groq trả lời quá chậm"],
    ["JSON hỏng", vi.fn(async () => "{không phải json"), "Groq trả dữ liệu không hợp lệ"],
    ["sai hợp đồng", vi.fn(async () => JSON.stringify({ service: "bus", missing: [], quantity: "2" })), "Groq trả dữ liệu không hợp lệ"],
    ["400 json_validate_failed", fail(http(400, "json_validate_failed")), "Groq trả dữ liệu không hợp lệ"],
  ] as const) {
    it(`Groq ${name} sau khi Gemini lỗi -> nhập tay, thông báo nêu cả hai`, async () => {
      const e = await run({ gemini: fail(apiErr(429)), groq: groqFn }).catch((x) => x);
      expect(e).toBeInstanceOf(LlmUnavailableError);
      expect(e.message).toBe(`Chưa tách được lệnh bằng AI: Gemini hết lượt gọi (429); ${reason}. Bạn có thể nhập điều kiện bằng tay.`);
    });
  }

  it("Groq 429 kèm retry-after ngắn: chờ đúng chừng đó rồi thử lại một lần", async () => {
    const sleep = vi.fn(async () => {});
    const groq = vi.fn<CallFn>().mockRejectedValueOnce(http(429, "rate", 1_000)).mockResolvedValueOnce(JSON.stringify(BUS));
    const r = await run({ gemini: fail(apiErr(429)), groq, sleep });
    expect(r.provider).toBe("groq");
    expect(sleep).toHaveBeenCalledWith(1_000);
    expect(groq).toHaveBeenCalledTimes(2);
  });

  it("Groq 429 kèm retry-after dài: không chờ, chuyển nhập tay", async () => {
    const sleep = vi.fn(async () => {});
    const groq = fail(http(429, "rate", 20_000));
    await expect(run({ gemini: fail(apiErr(429)), groq, sleep })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(sleep).not.toHaveBeenCalled();
    expect(groq).toHaveBeenCalledTimes(1);
  });

  it("hết hạn chót chung: dừng, không gọi tiếp", async () => {
    let t = 0;
    const config: LlmConfig = { ...BOTH, gemini: { keys: ["k"], models: ["gem-main", "gem-lite"] }, deadlineMs: 30_000 };
    const gemini = vi.fn<CallFn>(async () => { t += 29_500; throw abortErr(); }); // model chính dùng gần hết giờ
    const groq = ok();
    const e = await run({ config, gemini, groq, now: () => t }).catch((x) => x);
    expect(e).toBeInstanceOf(LlmUnavailableError);
    expect(gemini).toHaveBeenCalledTimes(1);
    expect(groq).not.toHaveBeenCalled();
    expect(e.attempts.map((a: { provider: string; kind?: string }) => `${a.provider}:${a.kind}`))
      .toEqual(["gemini:timeout", "gemini:deadline", "groq:deadline"]);
    expect(e.message).toBe("Chưa tách được lệnh bằng AI: Gemini trả lời quá chậm; Groq chưa kịp thử vì hết thời gian chờ. Bạn có thể nhập điều kiện bằng tay.");
  });

  it("Gemini chậm không ăn hết giờ của Groq: lần gọi Gemini bị giới hạn để chừa giờ cho Groq", async () => {
    const gemini = vi.fn<CallFn>(async () => JSON.stringify(BUS));
    await run({ config: { ...BOTH, deadlineMs: 15_000 }, gemini, groq: ok(), now: () => 0 });
    expect(gemini.mock.calls[0][0].timeoutMs).toBe(5_000); // 15 giây chung - 10 giây chừa cho Groq
  });

  it("hủy thật lần gọi quá giờ (AbortSignal)", async () => {
    const hang: CallFn = ({ signal }) => new Promise((_, rej) => signal.addEventListener("abort", () => rej(abortErr())));
    const groq = ok();
    const r = await run({ config: { ...BOTH, deadlineMs: 11_600 }, gemini: hang, groq });
    expect(r.provider).toBe("groq");
    expect(r.attempts[0]).toMatchObject({ provider: "gemini", ok: false, kind: "timeout" });
  }, 10_000);

  it("chạy riêng một provider (bộ đánh giá): không âm thầm chuyển sang provider kia", async () => {
    const groq = ok();
    await expect(run({ gemini: fail(apiErr(429)), groq }, { only: ["gemini"] })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(groq).not.toHaveBeenCalled();
    const gemini = ok();
    const r = await run({ gemini, groq: ok() }, { only: ["groq"] });
    expect(r.provider).toBe("groq");
    expect(gemini).not.toHaveBeenCalled();
  });

  it("log ghi provider, model, loại lỗi; không ghi khóa, câu người dùng hay số điện thoại", async () => {
    const lines: string[] = [];
    await run({ gemini: fail(apiErr(429)), groq: ok(), log: (l) => lines.push(l) });
    expect(lines[0]).toMatch(/^\[llm\] gemini model=gem-main attempt=1 fail kind=quota status=429 \d+ms$/);
    expect(lines[1]).toMatch(/^\[llm\] groq model=openai\/gpt-oss-20b attempt=2 ok \d+ms$/);
    const all = lines.join("\n");
    for (const secret of ["g-key-1", "gsk-secret", "0912345678", "Tìm 2 vé"]) expect(all).not.toContain(secret);
  });
});

// ---------------------------------------------------------------- Lượt của ứng dụng

describe("lượt tách lệnh của ứng dụng", () => {
  it("câu mẫu: không gọi provider nào, không tốn lượt", async () => {
    const takeQuota = vi.fn(() => true), parse = vi.fn();
    const r = await parseRequest("s", SAMPLES[0].text, { takeQuota, parse });
    expect(r).toEqual({ ok: true, raw: SAMPLES[0].raw, source: "cache" });
    expect(takeQuota).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
  });

  it("hết lượt của phiên: không gọi Gemini hay Groq", async () => {
    const gemini = ok(), groq = ok();
    const parse = vi.fn((t: string) => run({ gemini, groq }).then((r) => ({ ...r, text: t })));
    const r = await parseRequest("s", "câu tự do", { takeQuota: () => false, parse });
    expect(r).toEqual({ ok: false, status: 429, message: QUOTA_MESSAGE });
    expect(parse).not.toHaveBeenCalled();
    expect(gemini).not.toHaveBeenCalled();
    expect(groq).not.toHaveBeenCalled();
  });

  it("chuyển sang Groq vẫn chỉ tốn một lượt", async () => {
    let used = 0;
    const takeQuota = vi.fn(() => { used++; return true; });
    const groq = ok();
    const r = await parseRequest("s", "câu tự do", { takeQuota, parse: () => run({ gemini: fail(apiErr(429)), groq }) });
    expect(r).toMatchObject({ ok: true, source: "groq" });
    expect(used).toBe(1);
  });

  it("cả hai lỗi: 503 kèm thông báo để giao diện mở nhập tay", async () => {
    const r = await parseRequest("s", "câu tự do", { takeQuota: () => true, parse: () => run({ gemini: fail(apiErr(503)), groq: fail(http(503)) }) });
    expect(r).toEqual({ ok: false, status: 503, message: "Chưa tách được lệnh bằng AI: Gemini máy chủ đang lỗi (503); Groq máy chủ đang lỗi (503). Bạn có thể nhập điều kiện bằng tay." });
  });
});

// ---------------------------------------------------------------- Cấu hình và gọi Groq

describe("cấu hình", () => {
  it("không có GROQ_MODEL thì không dùng Groq (không tự chọn model)", () => {
    expect(readLlmConfig({ GROQ_API_KEY: "x" }).groq).toBeNull();
    expect(readLlmConfig({ GROQ_MODEL: "openai/gpt-oss-20b" }).groq).toBeNull();
    expect(readLlmConfig({ GROQ_API_KEY: " x ", GROQ_MODEL: "openai/gpt-oss-20b" }).groq).toEqual({ key: "x", model: "openai/gpt-oss-20b" });
  });

  it("Gemini: khóa dự phòng và model dự phòng như trước; khóa trùng chỉ dùng một lần", () => {
    expect(readLlmConfig({ GEMINI_API_KEY: "a", GEMINI_API_KEY_BACKUP: "a", GEMINI_MODEL: "m" }).gemini)
      .toEqual({ keys: ["a"], models: ["m", "gemini-3.5-flash-lite"] });
    expect(readLlmConfig({ GEMINI_API_KEY: "a", GEMINI_MODEL: "m", GEMINI_MODEL_FALLBACK: "" }).gemini).toEqual({ keys: ["a"], models: ["m"] });
    expect(readLlmConfig({ GEMINI_API_KEY: "a" }).gemini).toBeNull();
  });

  it("hạn chót: mặc định 30 giây, giới hạn trong 5–50 giây", () => {
    expect(readLlmConfig({}).deadlineMs).toBe(30_000);
    expect(readLlmConfig({ LLM_DEADLINE_MS: "1000" }).deadlineMs).toBe(5_000);
    expect(readLlmConfig({ LLM_DEADLINE_MS: "999999" }).deadlineMs).toBe(50_000);
    expect(readLlmConfig({ LLM_DEADLINE_MS: "abc" }).deadlineMs).toBe(30_000);
  });
});

describe("gọi Groq", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("model có strict: JSON Schema strict; gpt-oss suy nghĩ ít và không trả phần suy nghĩ; khóa không nằm trong thân", () => {
    const b = groqBody("openai/gpt-oss-20b", SYS, "câu") as Record<string, unknown> & { response_format: { json_schema: { strict: boolean; schema: object } } };
    expect(groqMode("openai/gpt-oss-20b")).toBe("strict");
    expect(b.response_format.json_schema.strict).toBe(true);
    expect(b.response_format.json_schema.schema).toEqual(parseJsonSchema({ strict: true }));
    expect(b).toMatchObject({ temperature: 0, reasoning_effort: "low", include_reasoning: false });
    expect(b.messages).toEqual([{ role: "system", content: SYS }, { role: "user", content: "câu" }]);
  });

  it("model chỉ có best-effort: json_schema không strict, required như Gemini", () => {
    const b = groqBody("openai/gpt-oss-safeguard-20b", SYS, "câu") as { response_format: { json_schema: { strict: boolean; schema: { required: string[] } } } };
    expect(b.response_format.json_schema.strict).toBe(false);
    expect(b.response_format.json_schema.schema.required).toEqual(["service", "missing"]);
  });

  it("model khác: JSON Object mode, schema nằm trong lời dặn; không gửi tham số suy nghĩ", () => {
    const b = groqBody("llama-3.3-70b-versatile", SYS, "câu") as Record<string, unknown> & { messages: { content: string }[] };
    expect(b.response_format).toEqual({ type: "json_object" });
    expect(b.messages[0].content).toContain(SYS);
    expect(b.messages[0].content).toContain('"budget_text"');
    expect(b).not.toHaveProperty("reasoning_effort");
    expect(b).not.toHaveProperty("include_reasoning");
  });

  const args = { model: "openai/gpt-oss-20b", apiKey: "gsk-secret", system: SYS, prompt: "câu", signal: new AbortController().signal, timeoutMs: 10_000 };
  const stubFetch = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    const f = vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("thành công: trả nội dung, gửi khóa qua header Authorization", async () => {
    const f = stubFetch(200, { choices: [{ message: { content: JSON.stringify(BUS) }, finish_reason: "stop" }] });
    expect(await callGroq(args)).toBe(JSON.stringify(BUS));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer gsk-secret");
    expect(String(init.body)).not.toContain("gsk-secret");
  });

  it("429 kèm retry-after: lỗi quota có thời gian chờ", async () => {
    stubFetch(429, { error: { message: "Rate limit reached", type: "tokens" } }, { "retry-after": "2" });
    const e = await callGroq(args).catch((x) => x);
    expect(classify(e, "groq")).toEqual({ kind: "quota", status: 429, retryAfterMs: 2_000 });
  });

  it("phân loại lỗi HTTP của Groq", async () => {
    for (const [status, body, kind] of [
      [401, { error: { message: "Invalid API Key", code: "invalid_api_key" } }, "auth"],
      [404, { error: { message: "The model does not exist", code: "model_not_found" } }, "model_not_found"],
      [400, { error: { message: "Generated JSON does not match the expected schema. Please adjust your prompt.", code: "json_validate_failed" } }, "invalid_output"],
      [400, { error: { message: "response_format json_schema is not supported with this model" } }, "config"],
      [422, { error: { message: "unprocessable" } }, "invalid_output"],
      [503, { error: { message: "over capacity" } }, "server"],
    ] as const) {
      stubFetch(status, body);
      const e = await callGroq(args).catch((x) => x);
      expect(classify(e, "groq").kind, `${status}`).toBe(kind);
    }
  });

  it("bị cắt vì hết max_completion_tokens hoặc không có nội dung: dữ liệu không hợp lệ", async () => {
    stubFetch(200, { choices: [{ message: { content: '{"service":"bu' }, finish_reason: "length" }] });
    await expect(callGroq(args)).rejects.toBeInstanceOf(InvalidOutputError);
    stubFetch(200, { choices: [{ message: { content: null }, finish_reason: "stop" }] });
    await expect(callGroq(args)).rejects.toBeInstanceOf(InvalidOutputError);
  });

  it("retry-after nhận số giây hoặc ngày giờ", () => {
    expect(parseRetryAfter("3")).toBe(3_000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6_000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("không rõ")).toBeUndefined();
  });

  it("thông báo khi chỉ Gemini được thử giữ như cũ", () => {
    expect(failureMessage([{ provider: "gemini", model: "m", ms: 1, ok: false, kind: "server", status: 503 }], apiErr(503)))
      .toBe("Máy chủ Gemini đang lỗi (503). Thử lại sau. Bạn có thể nhập điều kiện bằng tay.");
  });
});
