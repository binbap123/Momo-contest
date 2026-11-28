// Thành phần giao diện nhỏ dùng chung.
import type { ReactNode } from "react";
import type { Verdict, Violation } from "./types";
import { VERDICT_LABEL } from "./format";

export function Card({ step, title, aside, children, muted }: {
  step?: number; title: string; aside?: ReactNode; children: ReactNode; muted?: boolean;
}) {
  return (
    <section className={`rounded-2xl border bg-white shadow-sm ${muted ? "border-zinc-200 opacity-60" : "border-zinc-200"}`}>
      <header className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3 sm:px-5">
        {step !== undefined && (
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white">{step}</span>
        )}
        <h2 className="flex-1 text-base font-semibold">{title}</h2>
        {aside}
      </header>
      <div className="px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}

type BtnProps = { children: ReactNode; onClick?: () => void; disabled?: boolean; busy?: boolean; type?: "button" | "submit"; title?: string };

export function Button({ children, onClick, disabled, busy, type = "button", variant = "primary", size = "md", title }: BtnProps & {
  variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md";
}) {
  const v = {
    primary: "bg-brand-600 text-white hover:bg-brand-700 disabled:bg-zinc-300",
    secondary: "border border-zinc-300 bg-white text-zinc-800 hover:border-brand-500 hover:text-brand-700 disabled:text-zinc-400",
    ghost: "text-brand-700 hover:bg-brand-50 disabled:text-zinc-400",
    danger: "border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:text-zinc-400",
  }[variant];
  const s = size === "sm" ? "px-2.5 py-1 text-xs" : "px-4 py-2 text-sm";
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy} title={title}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition disabled:cursor-not-allowed ${v} ${s}`}>
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />;
}

export function Badge({ children, tone = "zinc" }: { children: ReactNode; tone?: "zinc" | "green" | "amber" | "red" | "brand" | "blue" }) {
  const t = {
    zinc: "bg-zinc-100 text-zinc-700", green: "bg-emerald-100 text-emerald-800", amber: "bg-amber-100 text-amber-800",
    red: "bg-red-100 text-red-800", brand: "bg-brand-100 text-brand-700", blue: "bg-sky-100 text-sky-800",
  }[tone];
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
}

export const VERDICT_TONE: Record<Verdict, "green" | "amber" | "red"> = { MATCH: "green", CLARIFY: "amber", BLOCK: "red" };

export function VerdictBanner({ verdict, children }: { verdict: Verdict; children?: ReactNode }) {
  const style = {
    MATCH: "border-emerald-200 bg-emerald-50 text-emerald-900",
    CLARIFY: "border-amber-200 bg-amber-50 text-amber-900",
    BLOCK: "border-red-200 bg-red-50 text-red-900",
  }[verdict];
  const icon = { MATCH: "✓", CLARIFY: "?", BLOCK: "✕" }[verdict];
  return (
    <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${style}`}>
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-white/70 text-sm font-bold">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{VERDICT_LABEL[verdict]}</div>
        {children && <div className="mt-0.5 text-sm">{children}</div>}
      </div>
    </div>
  );
}

/** Bảng vi phạm: mã quy tắc, điều kiện, thực tế và lý do (đặc tả mục 3, bước 5). */
export function ViolationList({ violations }: { violations: Violation[] }) {
  if (violations.length === 0) return null;
  return (
    <ul className="space-y-2">
      {violations.map((v, i) => (
        <li key={`${v.rule}-${i}`} className={`rounded-lg border px-3 py-2 text-sm ${v.level === "BLOCK" ? "border-red-200 bg-white" : "border-amber-200 bg-white"}`}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={v.level === "BLOCK" ? "red" : "amber"}>{v.rule} · {v.level === "BLOCK" ? "CHẶN" : "CẦN LÀM RÕ"}</Badge>
            <span className="font-medium">{v.reason}</span>
          </div>
          <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-zinc-600">
            <dt>Điều kiện</dt><dd className="break-words text-zinc-900">{v.expected}</dd>
            <dt>Thực tế</dt><dd className="break-words text-zinc-900">{v.actual}</dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

export function Notice({ tone = "zinc", children }: { tone?: "zinc" | "red" | "amber" | "green" | "blue"; children: ReactNode }) {
  const t = {
    zinc: "border-zinc-200 bg-zinc-50 text-zinc-700", red: "border-red-200 bg-red-50 text-red-800",
    amber: "border-amber-200 bg-amber-50 text-amber-900", green: "border-emerald-200 bg-emerald-50 text-emerald-900",
    blue: "border-sky-200 bg-sky-50 text-sky-900",
  }[tone];
  return <div className={`rounded-xl border px-3.5 py-2.5 text-sm ${t}`}>{children}</div>;
}
