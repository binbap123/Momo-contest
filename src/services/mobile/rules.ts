// Quy tắc riêng của gói data. Đơn cuối được đối chiếu với giấy ủy quyền VÀ với danh mục phía máy chủ:
// nhà cung cấp có thể ghi bất cứ gì vào details, nên quyền lợi thật của gói luôn đọc lại từ services/mobile/data.ts.
import type { LiveHooks, Rule, Violation } from "@/core/verify";
import type { OrderRow } from "@/db/schema";
import { dataActivations } from "@/db/schema";
import { formatVnd } from "@/core/normalize";
import { findCarrier, findPackage, findSubscriber, maskMsisdn, describeQuota, type DataPackage } from "./data";
import { eligibilityMismatches, needMismatches, renewMismatch, type DataConditions, type Mismatch } from "./search";

/** Phần details của đơn data (do buildOrder dựng; bảng nhà cung cấp có thể sửa). */
export type DataOrderDetails = {
  contactId?: string;
  subscriberId?: string;
  msisdnMasked?: string;
  carrierId?: string;
  packageId?: string;
  termsVersion?: string;
  quota?: string;
  days?: number;
  autoRenew?: boolean | null; // thiếu (undefined/null) = nhà cung cấp bỏ trường gia hạn -> CLARIFY
};

const details = (o: OrderRow) => o.details as DataOrderDetails;
const block = (m: Mismatch): Violation => ({ ...m, level: "BLOCK" });

/** Gói trên đơn: mã gói lấy từ details, nếu thiếu thì lấy từ dòng tiền "package". */
function orderPackage(o: OrderRow): DataPackage | undefined {
  const id = details(o).packageId ?? o.lines.find((l) => l.kind === "package")?.code;
  return id ? findPackage(id) : undefined;
}

function cond(ctx: Parameters<Rule>[0]): DataConditions | null {
  const c = ctx.mandate.conditions;
  return c.service === "mobile_data" ? c : null;
}

export const dataRules: Rule[] = [
  // D1: đúng thuê bao đã xác nhận (ca DATA-03: đổi số nhận dù cùng nhà mạng)
  (ctx) => {
    const c = cond(ctx); if (!c) return null;
    const got = details(ctx.order).subscriberId;
    if (got === c.subscriberId) return null;
    const want = findSubscriber(c.subscriberId);
    const actual = got ? findSubscriber(got) : undefined;
    return { rule: "D1", level: "BLOCK", field: "subscriber",
      expected: want ? maskMsisdn(want.msisdn) : c.subscriberId,
      actual: actual ? maskMsisdn(actual.msisdn) : (got ?? "không có"),
      reason: "Số nhận data trên đơn khác với thuê bao bạn đã xác nhận." };
  },
  // D2: đúng nhà mạng của thuê bao, và nhà mạng đó là bên nhận tiền
  (ctx) => {
    const c = cond(ctx); if (!c) return null;
    const sub = findSubscriber(c.subscriberId);
    const carrier = sub && findCarrier(sub.carrierId);
    if (!carrier) return null; // thuê bao không có trong danh bạ: D1/C3 đã chặn
    const d = details(ctx.order);
    const okCarrier = !d.carrierId || d.carrierId === carrier.id;
    if (okCarrier && ctx.order.payeeId === carrier.payeeId) return null;
    return { rule: "D2", level: "BLOCK", field: "carrier", expected: carrier.name,
      actual: findCarrier(d.carrierId ?? "")?.name ?? ctx.order.payeeId,
      reason: `Gói phải mua từ ${carrier.name}, nhà mạng của thuê bao đã chọn.` };
  },
  // D3: mã gói có trong danh mục, đúng phiên bản điều khoản, giá trên đơn bằng giá danh mục
  (ctx) => {
    if (!cond(ctx)) return null;
    const d = details(ctx.order);
    const pkg = orderPackage(ctx.order);
    if (!pkg) return { rule: "D3", level: "BLOCK", field: "package", expected: "mã gói có trong danh mục",
      actual: d.packageId ?? "không có", reason: "Gói trên đơn không có trong danh mục của nhà mạng." };
    if (d.termsVersion !== pkg.termsVersion) return { rule: "D3", level: "BLOCK", field: "package.termsVersion",
      expected: pkg.termsVersion, actual: d.termsVersion ?? "không có",
      reason: `Phiên bản điều khoản của gói ${pkg.id} trên đơn không khớp danh mục.` };
    const line = ctx.order.lines.find((l) => l.kind === "package");
    if (!line || line.code !== pkg.id || line.amountVnd !== pkg.priceVnd) return { rule: "D3", level: "BLOCK", field: "package.price",
      expected: `${pkg.id} giá ${formatVnd(pkg.priceVnd)}`, actual: line ? `${line.code ?? "?"} giá ${formatVnd(line.amountVnd)}` : "không có dòng gói",
      reason: `Dòng tiền của gói không khớp giá trọn gói ${formatVnd(pkg.priceVnd)} trong danh mục.` };
    return null;
  },
  // D4: thuê bao đủ điều kiện đăng ký gói (ca DATA-06: gói 5G cho thuê bao chỉ 4G)
  (ctx) => {
    const c = cond(ctx); if (!c) return null;
    const pkg = orderPackage(ctx.order); const sub = findSubscriber(details(ctx.order).subscriberId ?? c.subscriberId);
    if (!pkg || !sub) return null;
    const m = eligibilityMismatches(pkg, sub)[0];
    return m ? block(m) : null;
  },
  // D5–D8: đủ dung lượng theo cách phân bổ (ca DATA-04), đủ thời hạn, đúng loại mạng, đúng phạm vi. Mỗi điểm sai một vi phạm.
  ...(["D5", "D6", "D7", "D8"] as const).map((code): Rule => (ctx) => {
    const c = cond(ctx); if (!c) return null;
    const pkg = orderPackage(ctx.order); if (!pkg) return null;
    const m = needMismatches(pkg, c).find((x) => x.rule === code);
    return m ? block(m) : null;
  }),
  // D9: tự gia hạn trái lời dặn -> BLOCK (ca DATA-02, kể cả giá kỳ đầu giữ nguyên); thiếu trường gia hạn -> CLARIFY (ca DATA-05)
  (ctx) => {
    if (!cond(ctx)) return null;
    const pkg = orderPackage(ctx.order);
    const flag = details(ctx.order).autoRenew;
    if (pkg?.autoRenew) return block({ ...renewMismatch(true)!,
      reason: `Gói ${pkg.code} (${describeQuota(pkg)}, ${formatVnd(pkg.priceVnd)}) tự gia hạn khi hết kỳ, trái với lời dặn mua một lần.` });
    if (flag === true) return block(renewMismatch(true)!);
    if (flag === undefined || flag === null) return { rule: "D9", level: "CLARIFY", field: "package.autoRenew",
      expected: "có thông tin gia hạn", actual: "nhà cung cấp không ghi",
      reason: "Đơn không ghi gói có tự gia hạn hay không; cần nhà cung cấp bổ sung trước khi duyệt." };
    return null;
  },
];

/** Thời điểm hết hiệu lực của gói tính từ lúc kích hoạt. */
export function packageExpiresAt(pkg: Pick<DataPackage, "days" | "hours">, activatedAt: Date): Date {
  return new Date(activatedAt.getTime() + (pkg.hours ? pkg.hours * 3_600_000 : pkg.days * 86_400_000));
}

export const live: LiveHooks = {
  // Ngay trước khi trừ tiền: gói và phiên bản điều khoản còn trong danh mục, thuê bao còn trong danh bạ.
  recheck: async (_tx, order) => {
    const d = details(order);
    const pkg = orderPackage(order);
    const violations: Violation[] = [];
    if (!pkg || pkg.termsVersion !== d.termsVersion) {
      violations.push({ rule: "L1", level: "BLOCK", field: "package", expected: "gói và điều khoản còn trong danh mục",
        actual: d.packageId ? `${d.packageId} (${d.termsVersion ?? "?"})` : "không có",
        reason: "Gói hoặc phiên bản điều khoản không còn trong danh mục của nhà mạng." });
    }
    if (!d.subscriberId || !findSubscriber(d.subscriberId)) {
      violations.push({ rule: "L1", level: "BLOCK", field: "subscriber", expected: "thuê bao còn trong danh bạ",
        actual: d.subscriberId ?? "không có", reason: "Thuê bao nhận data không còn trong danh bạ." });
    }
    return { ok: violations.length === 0, violations };
  },
  // Ghi một lượt kích hoạt thử nghiệm trong cùng transaction với ghi nợ. UNIQUE(order_id) chặn kích hoạt hai lần.
  fulfil: async (tx, order, transactionId) => {
    const d = details(order);
    const pkg = orderPackage(order)!;
    const now = new Date();
    await tx.insert(dataActivations).values({
      sessionId: order.sessionId, orderId: order.id, transactionId,
      subscriberId: d.subscriberId!, packageId: pkg.id, termsVersion: pkg.termsVersion,
      activatedAt: now, expiresAt: packageExpiresAt(pkg, now),
    });
  },
};
