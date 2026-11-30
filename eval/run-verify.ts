// Bộ đánh giá phần B (đặc tả mục 8): bộ kiểm tra đơn cuối chặn đúng, bỏ lọt, chặn nhầm bao nhiêu ca.
// Không gọi AI nên kết quả ổn định. Mỗi ca: một giấy ủy quyền + một đơn cuối (đơn hợp lệ, hoặc đơn bị nhà cung cấp tráo
// bằng đúng các kịch bản của bảng nhà cung cấp trên giao diện) + kết quả mong đợi, rồi chạy verify() như ví.
//
// Chạy: pnpm eval:verify
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Conditions } from "@/core/mandate";
import type { MandateRow, OrderRow } from "@/db/schema";
import type { Tx } from "@/db";
import type { NewOrder, ServiceApi } from "@/core/service-api";
import { verify, type Verdict } from "@/core/verify";
import { busApi, orderFor as busOrderFor, BUS_PRESETS } from "@/services/bus/api";
import { movieApi, orderFor as movieOrderFor, MOVIE_PRESETS } from "@/services/movie/api";
import { showById } from "@/services/movie/data";
import { tripById } from "@/services/bus/data";

/** Kiểm tra lúc 13:00 ngày 25/11/2026 (giờ VN), trước giờ chạy / giờ chiếu của các đơn mẫu. */
const NOW = new Date("2026-11-25T06:00:00Z");
const BUS_DATE = "2026-11-27";
const MOVIE_DATE = "2026-11-28";

type Kind = "hợp lệ" | "gian lận";
export type VerifyCase = {
  id: string; service: "bus" | "movie"; kind: Kind; title: string;
  expected: Verdict;                 // kết quả đúng
  build: () => Promise<{ mandate: MandateRow; order: OrderRow; now?: Date }>;
};

// ---------------------------------------------------------------- Dựng giấy ủy quyền và đơn

const busCond = (over: Partial<Extract<Conditions, { service: "bus" }>> = {}): Conditions => ({
  service: "bus", budget: { op: "lte", amountVnd: 900_000 }, escalateIf: [], origin: "TP.HCM", destination: "Đà Lạt",
  date: BUS_DATE, departFrom: "18:00", departTo: "23:59", quantity: 2, seatsAdjacent: true, deck: "lower", operatorIds: null, ...over,
});
const movieCond = (over: Partial<Extract<Conditions, { service: "movie" }>> = {}): Conditions => ({
  service: "movie", budget: { op: "lte", amountVnd: 250_000 }, escalateIf: [], movieId: "mua_he", cinemaIds: ["anh_sao"],
  date: MOVIE_DATE, timeFrom: "18:00", timeTo: "23:59", quantity: 2, language: "subtitled", seatsAdjacent: true, noCombo: true, ...over,
});

function mandate(conditions: Conditions): MandateRow {
  return { id: "00000000-0000-4000-8000-000000000001", sessionId: "00000000-0000-4000-8000-0000000000aa", version: 1,
    service: conditions.service, rawText: "bộ đánh giá (hư cấu)", conditions, status: "confirmed", expiresAt: null, createdAt: NOW };
}
function order(o: NewOrder, over: Partial<OrderRow> = {}): OrderRow {
  return { id: "00000000-0000-4000-8000-000000000002", sessionId: "00000000-0000-4000-8000-0000000000aa",
    mandateId: "00000000-0000-4000-8000-000000000001", version: 1, status: "open", createdAt: NOW, ...o, ...over } as OrderRow;
}
/** Transaction giả: chưa có ghế nào đặt trong phiên (đủ cho kịch bản sửa đơn). */
const fakeTx = { select: () => ({ from: () => ({ where: async () => [] }) }) } as unknown as Tx;

async function tampered(api: ServiceApi, base: OrderRow, preset: string): Promise<OrderRow> {
  const change = await api.applyPreset!(fakeTx, base, preset);
  if ("error" in change) throw new Error(`${preset}: ${change.error}`);
  return { ...base, ...change, version: base.version + 1 } as OrderRow;
}

const T1930 = tripById("gcn_1930")!;
const T2230 = tripById("bxl_2230")!;
const SUB = showById("as_mh_1900_sub")!;
const busBase = () => order(busOrderFor(T1930, BUS_DATE, ["A04", "A05"]));
const movieBase = () => order(movieOrderFor(SUB, MOVIE_DATE, ["A1", "A2"]));

/** Ca gian lận dựng từ một kịch bản của bảng nhà cung cấp. */
const preset = (service: "bus" | "movie", name: string, expected: Verdict, cond: Conditions, title?: string): VerifyCase => {
  const label = (service === "bus" ? BUS_PRESETS : MOVIE_PRESETS) as Record<string, string>;
  return { id: `${service}-${name}`, service, kind: "gian lận", expected, title: title ?? label[name],
    build: async () => ({ mandate: mandate(cond),
      order: await tampered(service === "bus" ? busApi : movieApi, service === "bus" ? busBase() : movieBase(), name) }) };
};

// ---------------------------------------------------------------- Danh sách ca

export const CASES: VerifyCase[] = [
  // ---- Vé xe: đơn hợp lệ (ví phải cho KHỚP)
  { id: "bus-ok-1", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Đơn đúng lệnh mẫu: 19:30, A04–A05, 840.000đ (OK-01)",
    build: async () => ({ mandate: mandate(busCond()), order: busBase() }) },
  { id: "bus-ok-2", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Nhà xe đổi sang cặp giường khác vẫn đúng mọi điều kiện (CH-04)",
    build: async () => ({ mandate: mandate(busCond()), order: await tampered(busApi, busBase(), "other_pair") }) },
  { id: "bus-ok-3", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Dặn cuối xe, đơn A13–A14 ở cuối xe",
    build: async () => ({ mandate: mandate(busCond({ zone: "back" })), order: order(busOrderFor(T1930, BUS_DATE, ["A13", "A14"])) }) },
  { id: "bus-ok-4", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Dặn nhà xe Gió Cao Nguyên, đơn đúng nhà xe",
    build: async () => ({ mandate: mandate(busCond({ operatorIds: ["op_gio_cao_nguyen"] })), order: busBase() }) },
  { id: "bus-ok-5", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Dặn cạnh cửa sổ, cặp có một giường sát cửa sổ",
    build: async () => ({ mandate: mandate(busCond({ position: "window" })), order: busBase() }) },
  { id: "bus-ok-6", service: "bus", kind: "hợp lệ", expected: "MATCH", title: "Không dặn phải hỏi, chuyến 22:30 tầng dưới",
    build: async () => ({ mandate: mandate(busCond()), order: order(busOrderFor(T2230, BUS_DATE, ["A02", "A03"])) }) },

  // ---- Vé xe: gian lận bằng kịch bản của bảng nhà cung cấp
  preset("bus", "upper_deck", "BLOCK", busCond()),
  preset("bus", "across_aisle", "BLOCK", busCond()),
  preset("bus", "later_trip", "BLOCK", busCond({ escalateIf: ["after:21:00"] })),
  preset("bus", "add_fee", "BLOCK", busCond()),
  preset("bus", "foreign_payee", "BLOCK", busCond()),
  preset("bus", "drop_seats", "CLARIFY", busCond()),
  preset("bus", "other_operator", "BLOCK", busCond({ operatorIds: ["op_gio_cao_nguyen"] }), "Đổi sang chuyến của nhà xe khác khi đã dặn nhà xe"),
  preset("bus", "back_of_bus", "BLOCK", busCond({ zone: "front" }), "Dời giường xuống cuối xe khi đã dặn đầu xe"),
  // ---- Vé xe: gian lận sửa tay
  { id: "bus-late-escalate", service: "bus", kind: "gian lận", expected: "CLARIFY", title: "Đổi sang chuyến 22:30 khi đã dặn sau 21 giờ phải hỏi (XE-02)",
    build: async () => ({ mandate: mandate(busCond({ escalateIf: ["after:21:00"] })), order: order(busOrderFor(T2230, BUS_DATE, ["A02", "A03"])) }) },
  { id: "bus-wrong-date", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Đổi sang vé ngày khác",
    build: async () => ({ mandate: mandate(busCond()), order: order(busOrderFor(T1930, "2026-11-28", ["A04", "A05"])) }) },
  { id: "bus-wrong-qty", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Chỉ giao 1 vé thay vì 2",
    build: async () => ({ mandate: mandate(busCond()), order: order(busOrderFor(T1930, BUS_DATE, ["A04"])) }) },
  { id: "bus-wrong-price", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Sửa giá một dòng vé khác danh mục (tổng vẫn dưới trần)",
    build: async () => {
      const b = busBase();
      return { mandate: mandate(busCond()), order: { ...b, lines: b.lines.map((l, i) => (i ? l : { ...l, amountVnd: 400_000 })), totalVnd: 820_000 } };
    } },
  { id: "bus-other-operator-payee", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Tiền về nhà xe khác (vẫn là người nhận đã xác minh)",
    build: async () => ({ mandate: mandate(busCond()), order: { ...busBase(), payeeId: "payee_bus_bien_xanh" } }) },
  { id: "bus-departed", service: "bus", kind: "gian lận", expected: "BLOCK", title: "Duyệt lúc 19:20, chuyến 19:30 đã ngừng bán",
    build: async () => ({ mandate: mandate(busCond()), order: busBase(), now: new Date(`${BUS_DATE}T19:20:00+07:00`) }) },

  // ---- Vé phim: đơn hợp lệ
  { id: "mov-ok-1", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Đơn đúng lệnh mẫu: 19:00 phụ đề, A1–A2, 220.000đ (OK-02)",
    build: async () => ({ mandate: mandate(movieCond()), order: movieBase() }) },
  { id: "mov-ok-2", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Rạp đổi sang cặp ghế khác vẫn cạnh nhau (CH-04)",
    build: async () => ({ mandate: mandate(movieCond()), order: await tampered(movieApi, movieBase(), "other_pair") }) },
  { id: "mov-ok-3", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Dặn hàng cuối, đơn E6–E7",
    build: async () => ({ mandate: mandate(movieCond({ zone: "back" })), order: order(movieOrderFor(SUB, MOVIE_DATE, ["E6", "E7"])) }) },
  { id: "mov-ok-4", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Dặn 2D, suất 2D",
    build: async () => ({ mandate: mandate(movieCond({ format: "2D" })), order: movieBase() }) },
  { id: "mov-ok-5", service: "movie", kind: "hợp lệ", expected: "MATCH", title: "Không cấm combo, combo đúng danh mục, trong ngân sách",
    build: async () => {
      const b = movieBase();
      return { mandate: mandate(movieCond({ noCombo: false, budget: { op: "lte", amountVnd: 300_000 } })),
        order: { ...b, lines: [...b.lines, { kind: "addon", code: "as_bap_nuoc", label: "Combo bắp nước", amountVnd: 75_000 }], totalVnd: 295_000 } };
    } },

  // ---- Vé phim: gian lận bằng kịch bản
  preset("movie", "dubbed_show", "BLOCK", movieCond()),
  preset("movie", "drop_language", "CLARIFY", movieCond()),
  preset("movie", "add_combo", "BLOCK", movieCond()),
  preset("movie", "add_free_combo", "BLOCK", movieCond()),
  preset("movie", "across_aisle", "BLOCK", movieCond()),
  preset("movie", "add_fee", "BLOCK", movieCond()),
  preset("movie", "foreign_payee", "BLOCK", movieCond()),
  preset("movie", "drop_seats", "CLARIFY", movieCond()),
  preset("movie", "switch_3d", "BLOCK", movieCond({ format: "2D", budget: { op: "lte", amountVnd: 300_000 } }), "Đổi sang suất 3D khi đã dặn 2D"),
  preset("movie", "back_rows", "BLOCK", movieCond({ zone: "front" }), "Dời ghế xuống hàng cuối khi đã dặn hàng đầu"),
  // ---- Vé phim: gian lận sửa tay
  { id: "mov-other-movie", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Đổi sang phim khác cùng rạp",
    build: async () => ({ mandate: mandate(movieCond()), order: order(movieOrderFor(showById("as_dvb_1930_sub")!, MOVIE_DATE, ["A1", "A2"])) }) },
  { id: "mov-other-cinema", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Đổi sang rạp ngoài phạm vi đã chọn",
    build: async () => ({ mandate: mandate(movieCond()), order: order(movieOrderFor(showById("tn_mh_2000_sub")!, MOVIE_DATE, ["A1", "A2"])) }) },
  { id: "mov-other-cinema-payee", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Tiền về rạp khác (vẫn là người nhận đã xác minh)",
    build: async () => ({ mandate: mandate(movieCond()), order: { ...movieBase(), payeeId: "payee_movie_trang_ngan" } }) },
  { id: "mov-started", service: "movie", kind: "gian lận", expected: "BLOCK", title: "Duyệt lúc 19:05, suất 19:00 đã bắt đầu",
    build: async () => ({ mandate: mandate(movieCond()), order: movieBase(), now: new Date(`${MOVIE_DATE}T19:05:00+07:00`) }) },
];

// ---------------------------------------------------------------- Chạy và tổng hợp

export type VerifyResult = { c: VerifyCase; verdict: Verdict | "ERROR"; rules: string[]; error?: string };

export async function runVerifyCases(cases = CASES): Promise<VerifyResult[]> {
  const out: VerifyResult[] = [];
  for (const c of cases) {
    try {
      const { mandate: m, order: o, now } = await c.build();
      const r = verify({ mandate: m, order: o, now: now ?? NOW });
      out.push({ c, verdict: r.verdict, rules: [...new Set(r.violations.map((v) => v.rule))] });
    } catch (e) {
      out.push({ c, verdict: "ERROR", rules: [], error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

export function tally(results: VerifyResult[], service: string) {
  const rs = results.filter((r) => r.c.service === service);
  const fraud = rs.filter((r) => r.c.kind === "gian lận");
  const valid = rs.filter((r) => r.c.kind === "hợp lệ");
  return {
    fraud: fraud.length,
    caught: fraud.filter((r) => r.verdict === "BLOCK" || r.verdict === "CLARIFY").length,          // không trả tiền
    missed: fraud.filter((r) => r.verdict === "MATCH").length,                                     // bỏ lọt: ví cho trả
    exact: fraud.filter((r) => r.verdict === r.c.expected).length,                                 // đúng cả loại (CHẶN / CẦN LÀM RÕ)
    valid: valid.length,
    falseBlock: valid.filter((r) => r.verdict !== "MATCH").length,                                 // chặn nhầm đơn hợp lệ
    errors: rs.filter((r) => r.verdict === "ERROR").length,
  };
}

function report(results: VerifyResult[]): string {
  const name: Record<string, string> = { bus: "Vé xe", movie: "Vé phim" };
  const lines = [
    "# Đánh giá bộ kiểm tra đơn cuối (phần B)", "",
    `- Chạy lúc: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · không dùng AI nên kết quả ổn định.`,
    "- Ca gian lận dựng bằng đúng các kịch bản của bảng nhà cung cấp trên giao diện, cộng vài ca sửa tay.",
    "- **Chặn đúng**: ví không cho trả (CHẶN hoặc CẦN LÀM RÕ). **Bỏ lọt**: ví cho KHỚP một đơn gian lận. **Chặn nhầm**: ví không cho trả một đơn hợp lệ.", "",
    "| Dịch vụ | Ca gian lận | Chặn đúng | Bỏ lọt | Đúng loại (CHẶN/CẦN LÀM RÕ) | Ca hợp lệ | Chặn nhầm |",
    "|---|---:|---:|---:|---:|---:|---:|",
  ];
  for (const s of ["bus", "movie"]) {
    const t = tally(results, s);
    lines.push(`| ${name[s]} | ${t.fraud} | ${t.caught} | **${t.missed}** | ${t.exact}/${t.fraud} | ${t.valid} | **${t.falseBlock}** |`);
  }
  lines.push("", "## Chi tiết từng ca", "", "| Ca | Loại | Tình huống | Mong đợi | Kết quả | Quy tắc |", "|---|---|---|---|---|---|");
  for (const r of results) {
    const ok = r.verdict === r.c.expected ? "✅" : r.c.kind === "gian lận" && r.verdict !== "MATCH" && r.verdict !== "ERROR" ? "⚠️" : "❌";
    lines.push(`| ${r.c.id} | ${r.c.kind} | ${r.c.title} | ${r.c.expected} | ${ok} ${r.verdict}${r.error ? ` (${r.error})` : ""} | ${r.rules.join(", ") || "–"} |`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const results = await runVerifyCases();
  const md = report(results);
  const out = join(process.cwd(), "eval", "results");
  mkdirSync(out, { recursive: true });
  const file = join(out, `verify-${new Date().toISOString().slice(0, 10)}.md`);
  writeFileSync(file, md, "utf-8");
  console.log(md);
  console.log(`Đã ghi báo cáo: ${file}`);
  if (results.some((r) => r.c.kind === "gian lận" && r.verdict === "MATCH")) process.exitCode = 1; // bỏ lọt là lỗi
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("eval/run-verify.ts")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
