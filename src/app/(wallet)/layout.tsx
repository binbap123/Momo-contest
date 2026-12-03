// Layout dùng chung cho màn giao dịch (/), Công cụ thử nghiệm (/thu-nghiem) và Hướng dẫn (/huong-dan).
// WalletApp nằm ở layout nên không bị gỡ khi chuyển giữa các trang này: câu đang gõ, bản nháp, lựa chọn, đơn và
// polling MoMo vẫn giữ. Các trang con hiện trong khung của WalletApp và đọc trạng thái ví qua context (useWallet).
import { WalletApp } from "@/components/WalletApp";
import { catalog } from "@/core/catalog";

export default function WalletLayout({ children }: LayoutProps<"/">) {
  return <WalletApp catalog={catalog()}>{children}</WalletApp>;
}
