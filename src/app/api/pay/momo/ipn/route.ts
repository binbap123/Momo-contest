// MoMo gọi về máy chủ khi giao dịch xong (IPN). Kiểm chữ ký rồi chốt như tab ví; MoMo chỉ cần HTTP 204.
import { settleMomo } from "@/core/momo-pay";
import { verifyResultSignature, type MomoResult } from "@/core/momo";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Partial<MomoResult> | null;
  if (!body || !verifyResultSignature(body)) return new Response("Chữ ký không hợp lệ", { status: 400 });
  try {
    await settleMomo(String(body.orderId), {
      resultCode: Number(body.resultCode), amountVnd: Number(body.amount), transId: String(body.transId ?? ""),
      payType: body.payType, message: String(body.message ?? ""),
    });
  } catch (e) {
    console.error("[momo] ipn", e);
    return new Response(null, { status: 500 }); // MoMo sẽ gọi lại
  }
  return new Response(null, { status: 204 });
}
