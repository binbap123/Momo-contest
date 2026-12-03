import type { Metadata } from "next";
import { ToolsPage } from "@/components/ToolsPage";

export const metadata: Metadata = { title: "Công cụ thử nghiệm · Ví Ủy Quyền" };

export default function Page() {
  return <ToolsPage />;
}
