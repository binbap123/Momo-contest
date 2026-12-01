"use client";
import Link from "next/link";
// Trang MoMo mở trong tab riêng thì đóng tab để quay về ví; mở trực tiếp thì đi về trang chính.
export function CloseTab() {
  return (
    <Link href="/"
      onClick={(e) => { if (window.opener) { e.preventDefault(); window.close(); } }}
      className="mx-auto inline-flex min-h-11 items-center rounded-ctl bg-brand-600 px-5 text-base font-medium text-white shadow-e2 transition-colors hover:bg-brand-700">
      Quay về ví
    </Link>
  );
}
