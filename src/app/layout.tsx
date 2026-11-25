import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ví Ủy Quyền",
  description: "Giao việc cho AI bằng tiếng Việt, ví chỉ trả khi đơn khớp giấy ủy quyền.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
