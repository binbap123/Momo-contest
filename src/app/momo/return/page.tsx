// MoMo đưa trình duyệt về đây sau khi trả (redirectUrl). Kiểm chữ ký, chốt giao dịch rồi báo kết quả.
// Trang này thường mở trong tab MoMo riêng: tab ví vẫn đang hỏi trạng thái và tự cập nhật.
import type { Metadata } from "next";
import { Suspense } from "react";
import { CloseTab } from "./CloseTab";
import { settleMomo, type MomoSettle } from "@/core/momo-pay";
import { verifyResultSignature, type MomoResult } from "@/core/momo";
import { formatVnd } from "@/core/normalize";

export const metadata: Metadata = { title: "Kết quả MoMo · Ví Ủy Quyền" };

type View = { tone: "green" | "red" | "amber"; title: string; detail: string };

function view(r: MomoSettle | null, amount: number): View {
  if (!r) return { tone: "red", title: "Kết quả MoMo không hợp lệ", detail: "Chữ ký không khớp nên ví không ghi nhận. Không có khoản nào được ghi." };
  switch (r.status) {
    case "PAID":
    case "ALREADY_PAID":
      if (r.refund) return { tone: "amber", title: "Ví chặn đơn, tiền MoMo được hoàn", detail: r.refund.message };
      return { tone: "green", title: "Thanh toán MoMo thành công",
        detail: `MoMo đã thu ${formatVnd(amount)} (mã giao dịch ${r.momo.transId}). Ví đã kiểm tra lại đơn và ghi biên nhận.` };
    case "PENDING": return { tone: "amber", title: "MoMo đang xử lý", detail: r.message };
    case "FAILED": return { tone: "red", title: "Giao dịch MoMo không thành công", detail: `${r.message} Ví không ghi nợ khoản nào.` };
    case "NOT_FOUND": return { tone: "red", title: "Không tìm thấy đơn", detail: "Giao dịch MoMo này không thuộc đơn nào trong ví." };
    default:
      return { tone: "red", title: "Ví chặn đơn", detail: r.refund?.message ?? "Đơn không qua bước kiểm tra cuối." };
  }
}

type Params = Promise<Record<string, string | string[] | undefined>>;

export default function MomoReturn({ searchParams }: { searchParams: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-10">
      <div className="text-center text-sm font-semibold text-brand-700">Ví Ủy Quyền · MoMo sandbox</div>
      <Suspense fallback={<div className="h-28 animate-pulse rounded-2xl bg-zinc-100" />}>
        <Result searchParams={searchParams} />
      </Suspense>
      <p className="text-center text-xs text-zinc-500">Môi trường thử nghiệm của MoMo, không dùng tiền thật.</p>
      <CloseTab />
    </main>
  );
}

async function Result({ searchParams }: { searchParams: Params }) {
  const raw = await searchParams;
  const p = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Partial<MomoResult>;
  let r: MomoSettle | null = null;
  if (verifyResultSignature(p)) {
    try {
      r = await settleMomo(String(p.orderId), {
        resultCode: Number(p.resultCode), amountVnd: Number(p.amount), transId: String(p.transId ?? ""),
        payType: p.payType, message: String(p.message ?? ""),
      });
    } catch (e) {
      console.error("[momo] return", e);
      r = { status: "PENDING", message: "Máy chủ chưa ghi nhận được, tab ví sẽ tự cập nhật." };
    }
  }
  const v = view(r, Number(p.amount ?? 0));
  const tone = { green: "border-emerald-200 bg-emerald-50 text-emerald-900", red: "border-red-200 bg-red-50 text-red-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900" }[v.tone];
  return (
    <div className={`rounded-2xl border p-5 ${tone}`}>
      <h1 className="text-lg font-semibold">{v.title}</h1>
      <p className="mt-1.5 text-sm">{v.detail}</p>
    </div>
  );
}
