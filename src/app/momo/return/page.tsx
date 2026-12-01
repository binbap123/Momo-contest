// MoMo đưa trình duyệt về đây sau khi trả (redirectUrl). Kiểm chữ ký, chốt giao dịch rồi báo kết quả.
// Trang này thường mở trong tab MoMo riêng: tab ví vẫn đang hỏi trạng thái và tự cập nhật.
import type { Metadata } from "next";
import { Suspense } from "react";
import { CloseTab } from "./CloseTab";
import { settleMomo, type MomoSettle } from "@/core/momo-pay";
import { verifyResultSignature, type MomoResult } from "@/core/momo";
import { formatVnd } from "@/core/normalize";
import { Icon } from "@/components/icons";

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
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5 px-4 py-10">
      <div className="flex items-center justify-center gap-2.5">
        <span aria-hidden className="flex size-9 items-center justify-center rounded-xl bg-brand-600 text-sm font-bold text-white shadow-e2">Ví</span>
        <span className="text-base font-bold text-ink">Ví Ủy Quyền</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning ring-1 ring-warning-stroke/70">
          <Icon name="beaker" className="size-3.5" />MoMo sandbox
        </span>
      </div>
      <Suspense fallback={<div role="status" className="h-32 animate-pulse rounded-card bg-surface-3"><span className="sr-only">Đang chốt giao dịch…</span></div>}>
        <Result searchParams={searchParams} />
      </Suspense>
      <p className="text-center text-sm text-ink-3">Môi trường thử nghiệm của MoMo, không dùng tiền thật.</p>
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
  const tone = { green: "border-success-stroke text-success", red: "border-danger-stroke text-danger", amber: "border-warning-stroke text-warning" }[v.tone];
  const icon = { green: "checkCircle", red: "block", amber: "warning" } as const;
  return (
    <div role="status" className={`rounded-card border bg-surface p-5 shadow-e8 ${tone}`}>
      <div className="flex items-start gap-3">
        <Icon name={icon[v.tone]} className="mt-0.5 size-7" />
        <div className="min-w-0">
          <h1 className="text-lg font-semibold">{v.title}</h1>
          <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{v.detail}</p>
        </div>
      </div>
    </div>
  );
}
