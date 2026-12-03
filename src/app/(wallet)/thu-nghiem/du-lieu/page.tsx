import type { Metadata } from "next";
import { DataDesigner } from "@/components/DataDesigner";

export const metadata: Metadata = { title: "Thiết kế dữ liệu · Ví Ủy Quyền" };

export default function Page() {
  return <DataDesigner />;
}
