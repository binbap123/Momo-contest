// Duyệt chi qua MoMo sandbox: mở cổng chỉ cho đơn KHỚP, nhận kết quả (tra trạng thái, redirect, IPN) rồi ghi biên nhận
// bằng chính pay() để bộ kiểm tra chạy lại lần cuối. MoMo đã thu mà ví chặn thì hoàn tiền MoMo.
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { momoAttempts, orders } from "@/db/schema";
import { pendingMomo } from "./session-flow";
import { pay, precheck, type PayResult, type PrecheckResult } from "./wallet";
import {
  MOMO_MAX_VND, MOMO_MIN_VND, MOMO_PENDING, createPayment, momoConfig, momoOrderIdFor, parseMomoOrderId,
  queryPayment, refundPayment, MomoBlockedError,
} from "./momo";
import { formatVnd } from "./normalize";

const SERVICE_INFO: Record<string, string> = {
  bus: "Vé xe", movie: "Vé phim", electricity: "Tiền điện", water: "Tiền nước", mobile_data: "Gói data",
};

export type MomoStart =
  | { status: "REDIRECT"; payUrl: string; momoOrderId: string; /** giao dịch MoMo đang chờ của đúng đơn, phiên bản này: mở lại, không tạo mới */ resumed?: boolean }
  | { status: "MOMO_UNAVAILABLE"; message: string }
  | Exclude<PrecheckResult, { status: "OK" }>;

/** Bấm "Thanh toán qua MoMo": kiểm tra đơn như khi duyệt, rồi tạo giao dịch trên cổng MoMo sandbox. */
export async function startMomo(sessionId: string, orderId: string, orderVersion: number, origin: string): Promise<MomoStart> {
  if (!momoConfig().enabled) return { status: "MOMO_UNAVAILABLE", message: "Cổng MoMo sandbox đang tắt. Hãy trả bằng ví thử nghiệm." };
  // Đã có giao dịch MoMo chưa có kết quả cho đúng đơn và phiên bản này (tải lại trang, bấm lần nữa, tab khác): tra lại; vẫn chờ thì
  // mở lại đúng giao dịch đó, không tạo yêu cầu thanh toán mới.
  for (const p of (await pendingMomo(db, sessionId, orderId)).filter((x) => x.orderVersion === orderVersion)) {
    const r = await settleMomo(p.momoOrderId, undefined, sessionId);
    if (r.status === "PENDING") return { status: "REDIRECT", payUrl: p.payUrl, momoOrderId: p.momoOrderId, resumed: true };
  }
  const check = await precheck(sessionId, orderId, orderVersion);
  if (check.status !== "OK") return check;
  const { order, service } = check;
  if (order.totalVnd < MOMO_MIN_VND || order.totalVnd > MOMO_MAX_VND) {
    return { status: "MOMO_UNAVAILABLE",
      message: `MoMo chỉ nhận giao dịch từ ${formatVnd(MOMO_MIN_VND)} đến ${formatVnd(MOMO_MAX_VND)}. Hãy trả bằng ví thử nghiệm.` };
  }
  const momoOrderId = momoOrderIdFor(orderId, orderVersion);
  try {
    const r = await createPayment({
      momoOrderId, amountVnd: order.totalVnd,
      orderInfo: `Ví Ủy Quyền - ${SERVICE_INFO[service] ?? "Thanh toán"} (demo, dữ liệu hư cấu)`,
      redirectUrl: `${origin}/momo/return`, ipnUrl: `${origin}/api/pay/momo/ipn`,
    });
    if (r.resultCode !== 0 || !r.payUrl) {
      return { status: "MOMO_UNAVAILABLE", message: `MoMo sandbox từ chối tạo giao dịch: ${r.message} (mã ${r.resultCode}). Hãy trả bằng ví thử nghiệm.` };
    }
    // Ghi lại giao dịch để tab mở lại (kể cả sau khi đóng trình duyệt) tra đúng giao dịch này, và đặt lại phiên biết còn giao dịch chờ.
    await db.insert(momoAttempts).values({ momoOrderId, sessionId, orderId, orderVersion, amountVnd: order.totalVnd, payUrl: r.payUrl });
    return { status: "REDIRECT", payUrl: r.payUrl, momoOrderId };
  } catch (e) {
    console.error("[momo] create", e);
    if (e instanceof MomoBlockedError) {
      return { status: "MOMO_UNAVAILABLE", message: "Cổng MoMo sandbox chỉ nhận kết nối từ máy chủ đặt tại Việt Nam nên bản online chưa gọi được. Hãy trả bằng ví thử nghiệm (chạy app trên máy ở Việt Nam thì dùng được MoMo)." };
    }
    return { status: "MOMO_UNAVAILABLE", message: "Không kết nối được MoMo sandbox. Hãy trả bằng ví thử nghiệm." };
  }
}

export type MomoRefund = { ok: boolean; message: string };
export type MomoSettle =
  | { status: "PENDING"; message: string }
  | { status: "FAILED"; resultCode: number; message: string }
  | { status: "NOT_FOUND" }
  | (PayResult & { momo: { transId: string; momoOrderId: string }; refund?: MomoRefund });

/** Kết quả MoMo đã được chứng thực (chữ ký hợp lệ), dùng khi không tra được trạng thái. */
export type SignedResult = { resultCode: number; amountVnd: number; transId: string; payType?: string; message: string };

/**
 * Chốt một giao dịch MoMo: tra trạng thái trên MoMo (nguồn tin chính), thành công thì ghi biên nhận bằng pay().
 * Gọi được nhiều lần (tab ví hỏi định kỳ, trang quay về, IPN) vì pay() có khóa chống trả hai lần.
 */
export async function settleMomo(momoOrderId: string, signed?: SignedResult, sessionId?: string): Promise<MomoSettle> {
  const r = await settleOnce(momoOrderId, signed, sessionId);
  // Ghi kết quả vào lượt MoMo đã lưu (đang chờ thì giữ nguyên). Phiên đã đặt lại thì không còn dòng nào để ghi.
  if (r.status !== "PENDING" && r.status !== "NOT_FOUND") {
    const status = r.status === "FAILED" ? "failed" : "refund" in r && r.refund ? "blocked"
      : r.status === "PAID" || r.status === "ALREADY_PAID" ? "paid" : "blocked";
    await db.update(momoAttempts).set({ status, message: "message" in r ? String(r.message) : null, settledAt: new Date() })
      .where(and(eq(momoAttempts.momoOrderId, momoOrderId), eq(momoAttempts.status, "pending")));
  }
  return r;
}

/** Chốt các giao dịch MoMo đang chờ của phiên (tra MoMo); trả về những giao dịch vẫn còn chờ. */
export async function settlePending(sessionId: string) {
  for (const p of await pendingMomo(db, sessionId)) {
    try { await settleMomo(p.momoOrderId, undefined, sessionId); } catch (e) { console.error("[momo] settle pending", e); }
  }
  return pendingMomo(db, sessionId);
}

async function settleOnce(momoOrderId: string, signed?: SignedResult, sessionId?: string): Promise<MomoSettle> {
  const ref = parseMomoOrderId(momoOrderId);
  if (!ref) return { status: "NOT_FOUND" };
  const [order] = await db.select().from(orders).where(eq(orders.id, ref.orderId));
  if (!order || (sessionId && order.sessionId !== sessionId)) return { status: "NOT_FOUND" };

  let state: SignedResult | undefined;
  try {
    const q = await queryPayment(momoOrderId);
    state = { resultCode: q.resultCode, amountVnd: Number(q.amount), transId: String(q.transId ?? ""), payType: q.payType, message: q.message };
  } catch (e) {
    console.error("[momo] query", e);
    state = signed; // MoMo không trả lời: dùng kết quả có chữ ký nếu có
  }
  if (!state) return { status: "PENDING", message: "Chưa tra được trạng thái MoMo, đang thử lại…" };
  if (MOMO_PENDING.has(state.resultCode)) return { status: "PENDING", message: "Đang chờ bạn thanh toán trên trang MoMo…" };
  if (state.resultCode !== 0) return { status: "FAILED", resultCode: state.resultCode, message: state.message };

  const momo = { transId: state.transId, momoOrderId };
  const r = await pay(order.sessionId, ref.orderId, ref.orderVersion,
    { method: "momo", momoOrderId, transId: state.transId, amountVnd: state.amountVnd, payType: state.payType });
  if (r.status === "PAID") return { ...r, momo };

  // Đã có biên nhận: nếu là của chính giao dịch MoMo này thì xong, còn không (đã trả bằng ví) thì hoàn MoMo.
  if (r.status === "ALREADY_PAID") {
    const [fresh] = await db.select({ details: orders.details }).from(orders).where(eq(orders.id, ref.orderId));
    const payment = fresh?.details.payment as { momoOrderId?: string } | undefined;
    if (payment?.momoOrderId === momoOrderId) return { ...r, momo };
  }
  const reason = r.status === "ALREADY_PAID" ? "Đơn đã được trả bằng nguồn khác"
    : r.status === "ORDER_CHANGED" ? "Đơn đã đổi trong lúc thanh toán"
    : "Ví Ủy Quyền chặn đơn khi kiểm tra lần cuối";
  return { ...r, momo, refund: await refund(momoOrderId, state, reason) };
}

async function refund(momoOrderId: string, s: SignedResult, reason: string): Promise<MomoRefund> {
  try {
    const r = await refundPayment({ momoOrderId, transId: s.transId, amountVnd: s.amountVnd, reason });
    if (r.resultCode === 0) return { ok: true, message: `Đã hoàn ${formatVnd(s.amountVnd)} về MoMo (${reason.toLowerCase()}).` };
    return { ok: false, message: `MoMo chưa hoàn tiền: ${r.message} (mã ${r.resultCode}).` };
  } catch (e) {
    console.error("[momo] refund", e);
    return { ok: false, message: "Không kết nối được MoMo để hoàn tiền." };
  }
}
