// Cổng thanh toán MoMo, môi trường thử nghiệm (sandbox). Tài liệu: https://developers.momo.vn
// Chỉ dùng cổng thanh toán (tạo giao dịch, tra trạng thái, hoàn tiền). Ví Ủy Quyền vẫn là người gác:
// chỉ đơn KHỚP mới được tạo giao dịch, và tiền MoMo thu được chỉ ghi biên nhận khi pay() chạy lại kiểm tra và cho qua.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * Khóa thử nghiệm công khai trong tài liệu và code mẫu của MoMo (không phải tiền thật).
 * Đặt MOMO_PARTNER_CODE / MOMO_ACCESS_KEY / MOMO_SECRET_KEY để dùng khóa riêng của nhóm.
 */
const PUBLIC_TEST = { partnerCode: "MOMO", accessKey: "F8BBA842ECF85", secretKey: "K951B6PE1waDMi640xX08PD3vg6EkVlz" };

export function momoConfig() {
  return {
    endpoint: process.env.MOMO_ENDPOINT || "https://test-payment.momo.vn",
    partnerCode: process.env.MOMO_PARTNER_CODE || PUBLIC_TEST.partnerCode,
    accessKey: process.env.MOMO_ACCESS_KEY || PUBLIC_TEST.accessKey,
    secretKey: process.env.MOMO_SECRET_KEY || PUBLIC_TEST.secretKey,
    enabled: process.env.MOMO_DISABLED !== "1",
  };
}

/** Giới hạn số tiền một giao dịch của cổng MoMo. */
export const MOMO_MIN_VND = 1_000;
export const MOMO_MAX_VND = 50_000_000;

/** resultCode 0 = thành công; 1000 = đã khởi tạo, chờ người dùng trả; 7000/7002 = đang xử lý. */
export const MOMO_PENDING = new Set([1000, 7000, 7002]);

export function sign(raw: string, secretKey = momoConfig().secretKey): string {
  return createHmac("sha256", secretKey).update(raw).digest("hex");
}

/** Chuỗi ký theo thứ tự trường MoMo quy định: key=value nối bằng &. */
function rawOf(fields: [string, string | number][]): string {
  return fields.map(([k, v]) => `${k}=${v}`).join("&");
}

// ------------------------------------------------------------------ Mã giao dịch MoMo <-> đơn trong ví

/** orderId gửi MoMo phải duy nhất với partnerCode (khóa công khai dùng chung), nên ghép mã đơn, phiên bản và hậu tố ngẫu nhiên. */
export function momoOrderIdFor(orderId: string, orderVersion: number): string {
  return `VUQ_${orderId}_${orderVersion}_${randomUUID().slice(0, 8)}`;
}

const MOMO_ORDER_ID = /^VUQ_([0-9a-f-]{36})_(\d+)_[0-9a-f]{8}$/;

export function parseMomoOrderId(momoOrderId: string): { orderId: string; orderVersion: number } | null {
  const m = MOMO_ORDER_ID.exec(momoOrderId);
  return m ? { orderId: m[1], orderVersion: Number(m[2]) } : null;
}

// ------------------------------------------------------------------ Gọi API

/** Cổng thử nghiệm của MoMo chặn IP máy chủ ngoài Việt Nam (đã thử Vercel ở Mỹ và Singapore: nginx 403). */
export class MomoBlockedError extends Error {
  constructor() { super("MoMo sandbox chặn địa chỉ IP của máy chủ (HTTP 403)."); }
}

async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${momoConfig().endpoint}${path}`, {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", accept: "application/json", "user-agent": "ViUyQuyen/1.0 (+momocontest123.vercel.app)" },
    signal: AbortSignal.timeout(12_000), cache: "no-store",
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = JSON.parse(text); } catch { /* MoMo hoặc tường lửa trả về HTML */ }
  if (res.status === 403 && (!data || typeof data !== "object")) throw new MomoBlockedError();
  if (!data || typeof data !== "object") {
    throw new Error(`MoMo trả về dữ liệu không đọc được (HTTP ${res.status}): ${text.replace(/\s+/g, " ").slice(0, 300)}`);
  }
  return data as T;
}

export type MomoCreateResponse = {
  resultCode: number; message: string; orderId: string; requestId: string; amount: number;
  payUrl?: string; deeplink?: string; qrCodeUrl?: string;
};

export async function createPayment(p: {
  momoOrderId: string; amountVnd: number; orderInfo: string; redirectUrl: string; ipnUrl: string;
}): Promise<MomoCreateResponse> {
  const c = momoConfig();
  const requestId = p.momoOrderId;
  const requestType = "payWithMethod"; // trang MoMo cho chọn ví MoMo (QR) hoặc thẻ ATM/Visa thử nghiệm
  const extraData = "";
  const signature = sign(rawOf([
    ["accessKey", c.accessKey], ["amount", p.amountVnd], ["extraData", extraData], ["ipnUrl", p.ipnUrl],
    ["orderId", p.momoOrderId], ["orderInfo", p.orderInfo], ["partnerCode", c.partnerCode],
    ["redirectUrl", p.redirectUrl], ["requestId", requestId], ["requestType", requestType],
  ]), c.secretKey);
  return post<MomoCreateResponse>("/v2/gateway/api/create", {
    partnerCode: c.partnerCode, partnerName: "Ví Ủy Quyền (demo)", storeId: "ViUyQuyen",
    requestId, amount: p.amountVnd, orderId: p.momoOrderId, orderInfo: p.orderInfo,
    redirectUrl: p.redirectUrl, ipnUrl: p.ipnUrl, lang: "vi", requestType, autoCapture: true,
    extraData, signature,
  });
}

export type MomoQueryResponse = {
  resultCode: number; message: string; orderId: string; requestId: string; amount: number;
  transId?: number | string; payType?: string;
};

export async function queryPayment(momoOrderId: string): Promise<MomoQueryResponse> {
  const c = momoConfig();
  const requestId = randomUUID();
  const signature = sign(rawOf([
    ["accessKey", c.accessKey], ["orderId", momoOrderId], ["partnerCode", c.partnerCode], ["requestId", requestId],
  ]), c.secretKey);
  return post<MomoQueryResponse>("/v2/gateway/api/query",
    { partnerCode: c.partnerCode, requestId, orderId: momoOrderId, lang: "vi", signature });
}

export type MomoRefundResponse = { resultCode: number; message: string; orderId: string; transId?: number | string };

/** Hoàn tiền khi MoMo đã thu nhưng ví chặn đơn (đơn đổi trong lúc trả, sai số tiền...). orderId hoàn cố định để không hoàn hai lần. */
export async function refundPayment(p: { momoOrderId: string; transId: string; amountVnd: number; reason: string }) {
  const c = momoConfig();
  const orderId = `${p.momoOrderId}_R`;
  const requestId = randomUUID();
  const description = p.reason.slice(0, 200);
  const signature = sign(rawOf([
    ["accessKey", c.accessKey], ["amount", p.amountVnd], ["description", description], ["orderId", orderId],
    ["partnerCode", c.partnerCode], ["requestId", requestId], ["transId", p.transId],
  ]), c.secretKey);
  return post<MomoRefundResponse>("/v2/gateway/api/refund", {
    partnerCode: c.partnerCode, orderId, requestId, amount: p.amountVnd, transId: Number(p.transId),
    lang: "vi", description, signature,
  });
}

// ------------------------------------------------------------------ Kết quả MoMo gửi về (redirect và IPN)

export type MomoResult = {
  partnerCode: string; orderId: string; requestId: string; amount: string | number; orderInfo: string;
  orderType: string; transId: string | number; resultCode: string | number; message: string; payType: string;
  responseTime: string | number; extraData: string; signature: string;
};

const RESULT_FIELDS = ["amount", "extraData", "message", "orderId", "orderInfo", "orderType", "partnerCode",
  "payType", "requestId", "responseTime", "resultCode", "transId"] as const;

/** Kiểm tra chữ ký của kết quả MoMo gửi về trình duyệt (redirect) hoặc máy chủ (IPN). */
export function verifyResultSignature(r: Partial<MomoResult>): boolean {
  const c = momoConfig();
  if (typeof r.signature !== "string" || r.partnerCode !== c.partnerCode) return false;
  const raw = rawOf([["accessKey", c.accessKey], ...RESULT_FIELDS.map((k) => [k, String(r[k] ?? "")] as [string, string])]);
  const want = Buffer.from(sign(raw, c.secretKey), "hex");
  const got = Buffer.from(r.signature, "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}
