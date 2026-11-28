import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import "./globals.css";

const font = Be_Vietnam_Pro({ subsets: ["latin", "vietnamese"], weight: ["400", "500", "600", "700"], variable: "--font-be-vietnam" });

export const metadata: Metadata = {
  title: "Ví Ủy Quyền",
  description: "Giao việc cho AI bằng tiếng Việt, ví chỉ trả khi đơn khớp giấy ủy quyền.",
};

export const viewport: Viewport = { themeColor: "#a50064", colorScheme: "light" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi" className={`h-full antialiased ${font.variable}`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
