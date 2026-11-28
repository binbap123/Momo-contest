"use client";
import Link from "next/link";
// Trang MoMo mở trong tab riêng thì đóng tab để quay về ví; mở trực tiếp thì đi về trang chính.
export function CloseTab() {
  return (
    <Link href="/"
      onClick={(e) => { if (window.opener) { e.preventDefault(); window.close(); } }}
      className="mx-auto rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
      Quay về ví
    </Link>
  );
}
