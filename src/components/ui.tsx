"use client";
// Thành phần giao diện dùng chung (Fluent 2 + nhận diện ví): nút, huy hiệu, thông báo, phán quyết, khung bước, ngăn kéo.
import { useEffect, useId, useRef, type ReactNode } from "react";
import type { Verdict, Violation } from "./types";
import { VERDICT_LABEL } from "./format";
import Link from "next/link";
import { Icon, type IconName } from "./icons";
import type { StepState } from "./flow";

/** Cuộn tới phần tử, tôn trọng prefers-reduced-motion. */
export function scrollToEl(el: Element | null, block: ScrollLogicalPosition = "start") {
  if (!el) return;
  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block });
}

// ------------------------------------------------------------------ Nút

type BtnProps = {
  children?: ReactNode; onClick?: () => void; disabled?: boolean; busy?: boolean; type?: "button" | "submit"; title?: string;
  variant?: "primary" | "secondary" | "subtle" | "ghost" | "danger"; size?: "sm" | "md" | "lg"; icon?: IconName; iconEnd?: IconName;
  full?: boolean; ariaLabel?: string; ariaExpanded?: boolean; ariaControls?: string; ariaPressed?: boolean; ariaDescribedBy?: string;
  className?: string; autoFocus?: boolean;
  /** Nút chỉ có icon trên màn nhỏ: đệm hẹp hơn dưới sm. */
  compact?: boolean;
};

function buttonClass({ variant = "primary", size = "md", compact, full, className = "" }: Pick<BtnProps, "variant" | "size" | "compact" | "full" | "className">) {
  const v = {
    primary: "border border-brand-600 bg-brand-600 text-white shadow-e2 hover:border-brand-700 hover:bg-brand-700 active:bg-brand-800",
    secondary: "border border-stroke-strong bg-surface text-ink hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 active:bg-brand-100",
    subtle: "border border-transparent text-brand-700 hover:bg-brand-50 active:bg-brand-100",
    ghost: "border border-transparent text-brand-700 hover:bg-brand-50 active:bg-brand-100",
    danger: "border border-danger-stroke bg-surface text-danger hover:bg-danger-bg",
  }[variant];
  // Nút tắt vẫn đọc được: nền xám nhạt, chữ xám đậm (không chỉ làm mờ).
  const off = "disabled:cursor-not-allowed disabled:border-stroke disabled:bg-surface-3 disabled:text-ink-3 disabled:shadow-none";
  const s = compact ? "min-h-10 px-2.5 text-sm gap-2 sm:px-4"
    : { sm: "min-h-8 px-3 text-sm gap-1.5", md: "min-h-10 px-4 text-sm gap-2", lg: "min-h-11 px-5 text-base gap-2" }[size];
  return `inline-flex items-center justify-center rounded-ctl font-medium transition-colors ${v} ${off} ${s} ${full ? "w-full" : ""} ${className}`;
}

export function Button({ children, onClick, disabled, busy, type = "button", variant = "primary", size = "md", title, icon, iconEnd,
  full, ariaLabel, ariaExpanded, ariaControls, ariaPressed, ariaDescribedBy, className = "", autoFocus, compact }: BtnProps) {
  const iconCls = size === "lg" ? "size-5" : "size-[18px]";
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy} title={title} aria-label={ariaLabel} aria-busy={busy || undefined}
      aria-expanded={ariaExpanded} aria-controls={ariaControls} aria-pressed={ariaPressed} aria-describedby={ariaDescribedBy} autoFocus={autoFocus}
      className={buttonClass({ variant, size, compact, full, className })}>
      {busy ? <Spinner /> : icon && <Icon name={icon} className={iconCls} />}
      {children}
      {iconEnd && <Icon name={iconEnd} className={iconCls} />}
    </button>
  );
}

/** Liên kết trông như nút (điều hướng trong app, ví dụ Công cụ, Hướng dẫn, Quay lại giao dịch). */
export function ButtonLink({ href, children, icon, variant = "secondary", size = "md", compact, ariaLabel, className, ariaCurrent }: {
  href: string; children?: ReactNode; icon?: IconName; ariaLabel?: string; ariaCurrent?: "page";
} & Pick<BtnProps, "variant" | "size" | "compact" | "className">) {
  return (
    <Link href={href} aria-label={ariaLabel} aria-current={ariaCurrent} className={buttonClass({ variant, size, compact, className })}>
      {icon && <Icon name={icon} className={size === "lg" ? "size-5" : "size-[18px]"} />}
      {children}
    </Link>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
      {label && <span>{label}</span>}
    </span>
  );
}

// ------------------------------------------------------------------ Huy hiệu, thông báo

export type Tone = "zinc" | "green" | "amber" | "red" | "brand" | "blue";

const BADGE: Record<Tone, string> = {
  zinc: "bg-surface-3 text-ink-2", green: "bg-success-bg text-success ring-1 ring-success-stroke/70",
  amber: "bg-warning-bg text-warning ring-1 ring-warning-stroke/70", red: "bg-danger-bg text-danger ring-1 ring-danger-stroke/70",
  brand: "bg-brand-50 text-brand-700 ring-1 ring-brand-200", blue: "bg-info-bg text-info ring-1 ring-info-stroke/70",
};

export function Badge({ children, tone = "zinc", icon }: { children: ReactNode; tone?: Tone; icon?: IconName }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[tone]}`}>
      {icon && <Icon name={icon} className="size-3.5" />}
      {children}
    </span>
  );
}

const NOTICE: Record<"zinc" | "red" | "amber" | "green" | "blue", { cls: string; icon: IconName }> = {
  zinc: { cls: "border-stroke bg-surface-2 text-ink-2", icon: "info" },
  red: { cls: "border-danger-stroke bg-danger-bg text-danger", icon: "block" },
  amber: { cls: "border-warning-stroke bg-warning-bg text-warning", icon: "warning" },
  green: { cls: "border-success-stroke bg-success-bg text-success", icon: "checkCircle" },
  blue: { cls: "border-info-stroke bg-info-bg text-info", icon: "info" },
};

/** Thông báo có icon theo sắc thái. live: "polite" cho trạng thái, "assertive" cho lỗi quan trọng (đọc ngay cho trình đọc màn hình). */
export function Notice({ tone = "zinc", title, icon, children, live, action }: {
  tone?: "zinc" | "red" | "amber" | "green" | "blue"; title?: ReactNode; icon?: IconName | null; children?: ReactNode;
  live?: "polite" | "assertive"; action?: ReactNode;
}) {
  const t = NOTICE[tone];
  const role = live === "assertive" ? "alert" : live === "polite" ? "status" : undefined;
  return (
    <div role={role} className={`flex gap-2.5 rounded-ctl-lg border px-3.5 py-3 text-sm ${t.cls}`}>
      {icon !== null && <Icon name={icon ?? t.icon} className="mt-px size-5" />}
      <div className="min-w-0 flex-1 leading-relaxed">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={title ? "mt-0.5 text-ink-2" : "text-inherit"}>{children}</div>}
        {action && <div className="mt-2.5 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Kết quả kiểm tra

export const VERDICT_TONE: Record<Verdict, "green" | "amber" | "red"> = { MATCH: "green", CLARIFY: "amber", BLOCK: "red" };
export const VERDICT_ICON: Record<Verdict, IconName> = { MATCH: "checkCircle", CLARIFY: "question", BLOCK: "block" };

/** Phán quyết của bộ kiểm tra: icon + nhãn (KHỚP / CẦN LÀM RÕ / CHẶN) + câu giải thích ngắn. */
export function VerdictBanner({ verdict, children }: { verdict: Verdict; children?: ReactNode }) {
  const style = {
    MATCH: "border-success-stroke bg-success-bg text-success",
    CLARIFY: "border-warning-stroke bg-warning-bg text-warning",
    BLOCK: "border-danger-stroke bg-danger-bg text-danger",
  }[verdict];
  return (
    <div role="status" className={`flex items-start gap-3 rounded-ctl-lg border px-4 py-3 ${style}`}>
      <Icon name={VERDICT_ICON[verdict]} className="mt-0.5 size-6" />
      <div className="min-w-0 flex-1">
        <div className="text-base font-bold tracking-wide">{VERDICT_LABEL[verdict]}</div>
        {children && <div className="mt-0.5 text-sm text-ink-2">{children}</div>}
      </div>
    </div>
  );
}

/** Danh sách vi phạm (đặc tả mục 3, bước 5): lý do nổi bật, điều kiện và thực tế ngay bên dưới, mã quy tắc ở dòng phụ. */
export function ViolationList({ violations }: { violations: Violation[] }) {
  if (violations.length === 0) return null;
  return (
    <ul className="space-y-2">
      {violations.map((v, i) => {
        const block = v.level === "BLOCK";
        return (
          <li key={`${v.rule}-${i}`} className={`rounded-ctl-lg border bg-surface px-3.5 py-3 text-sm ${block ? "border-danger-stroke" : "border-warning-stroke"}`}>
            <div className="flex flex-wrap items-start gap-2">
              <Badge tone={block ? "red" : "amber"} icon={block ? "block" : "question"}>{block ? "CHẶN" : "CẦN LÀM RÕ"}</Badge>
              <span className="min-w-0 flex-1 font-semibold text-ink">{v.reason}</span>
            </div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-ink-3">Điều kiện</dt><dd className="break-words text-ink">{v.expected}</dd>
              <dt className="text-ink-3">Thực tế</dt><dd className={`break-words font-medium ${block ? "text-danger" : "text-warning"}`}>{v.actual}</dd>
            </dl>
            <div className="mt-1.5 text-xs text-ink-3">Mã quy tắc <span className="font-mono">{v.rule}</span>{v.field ? <> · trường <span className="font-mono">{v.field}</span></> : null}</div>
          </li>
        );
      })}
    </ul>
  );
}

// ------------------------------------------------------------------ Khung bước


/** Một bước của luồng. Thu gọn chỉ ẩn phần thân (vẫn mount) để giữ state, lựa chọn và polling bên trong. */
export function StepSection({ step, title, state, open, onToggle, summary, aside, children, toggleLabels = ["Thu gọn", "Xem / sửa"] }: {
  step: number; title: string; state: StepState; open: boolean; onToggle?: () => void; summary?: ReactNode; aside?: ReactNode;
  children: ReactNode; toggleLabels?: [string, string];
}) {
  const id = useId();
  const active = state === "active";
  return (
    <section id={`step-${step}`} aria-labelledby={`${id}-title`}
      className={`scroll-mt-20 rounded-card border bg-surface transition-shadow animate-rise-in ${active ? "border-brand-200 shadow-e8" : state === "stale" ? "border-warning-stroke shadow-e2" : "border-stroke shadow-e2"}`}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5 sm:px-5">
        <StepDot step={step} state={state} />
        <h2 id={`${id}-title`} className="min-w-0 flex-1 text-base font-semibold text-ink sm:text-lg">
          {title}
          {state === "stale" && <span className="ml-2 align-middle"><Badge tone="amber" icon="edit">Theo điều kiện cũ</Badge></span>}
        </h2>
        {aside}
        {onToggle && (
          <Button size="sm" variant="subtle" onClick={onToggle} ariaExpanded={open} ariaControls={`${id}-body`} icon={open ? "chevronDown" : "edit"}
            ariaLabel={`${open ? toggleLabels[0] : toggleLabels[1]}: ${title}`}>
            <span className="hidden sm:inline">{open ? toggleLabels[0] : toggleLabels[1]}</span>
          </Button>
        )}
      </header>
      {!open && summary && <div className="border-t border-stroke px-4 py-3 text-sm sm:px-5">{summary}</div>}
      <div id={`${id}-body`} hidden={!open} className="border-t border-stroke px-4 py-4 sm:px-5 sm:py-5">{children}</div>
    </section>
  );
}

export function StepDot({ step, state }: { step: number; state: StepState }) {
  const cls = state === "done" ? "bg-success text-white" : state === "active" ? "bg-brand-600 text-white"
    : state === "stale" ? "bg-warning-bg text-warning ring-1 ring-warning-stroke" : "bg-surface-3 text-ink-3";
  return (
    <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${cls}`}>
      {state === "done" ? <Icon name="check" className="size-4" label={`Bước ${step} đã xong`} /> : step}
    </span>
  );
}

// ------------------------------------------------------------------ Ngăn kéo (drawer)

/** Ngăn kéo bên phải: giữ focus bên trong, Escape để đóng, trả focus về nút mở. Luôn mount (đóng chỉ ẩn) để không mất state.
 * desktopStatic: từ màn lg trở lên hiện thành cột bên cạnh thay vì ngăn kéo. */
export function Drawer({ open, onClose, title, icon, description, children, desktopStatic = false, label }: {
  open: boolean; onClose: () => void; title: string; icon?: IconName; description?: ReactNode; children: ReactNode;
  desktopStatic?: boolean; label?: string;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement as HTMLElement | null;
    const el = panel.current;
    const focusables = () => [...(el?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])") ?? [])]
      .filter((x) => x.offsetParent !== null);
    const t = setTimeout(() => (el?.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0] ?? el)?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== "Tab") return;
      const f = focusables();
      if (f.length === 0) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (returnTo && document.contains(returnTo)) returnTo.focus();
    };
  }, [open]);

  const st = desktopStatic;
  return (
    <div className={`fixed inset-0 z-40 transition-[visibility] duration-200 ${open ? "visible" : "invisible"} ${st ? "lg:visible lg:static lg:z-auto" : ""}`}>
      <div aria-hidden onClick={onClose}
        className={`absolute inset-0 bg-black/30 transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"} ${st ? "lg:hidden" : ""}`} />
      <div ref={panel} tabIndex={-1} role={open ? "dialog" : st ? "region" : "dialog"} aria-modal={open || undefined}
        aria-labelledby={`${id}-t`} aria-label={label}
        className={`absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-background shadow-e28 outline-none transition-transform duration-200 ease-decel ${open ? "translate-x-0" : "translate-x-full"} ${st ? "lg:static lg:max-w-none lg:translate-x-0 lg:bg-transparent lg:shadow-none" : ""}`}>
        <header className={`flex items-start gap-3 border-b border-stroke bg-surface/90 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-surface/80 ${st ? "lg:hidden" : ""}`}>
          {icon && <Icon name={icon} className="mt-0.5 size-5 text-brand-700" />}
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-t`} className="text-base font-semibold text-ink">{title}</h2>
            {description && <p className="text-sm text-ink-3">{description}</p>}
          </div>
          <Button size="sm" variant="subtle" icon="dismiss" ariaLabel={`Đóng ${title.toLowerCase()}`} onClick={onClose} />
        </header>
        <div className={`flex-1 overflow-y-auto p-4 ${st ? "lg:overflow-visible lg:p-0" : ""}`}>{children}</div>
      </div>
    </div>
  );
}

export type FitItem = { key: string; label: string; detail: string; problem?: boolean };

/** "Vì sao phù hợp" (đặc tả 7.3): mỗi điều kiện đã dặn mà lựa chọn đạt, kèm giá trị thực tế. Do máy chủ sinh khi tìm. */
export function FitList({ fits, note }: { fits: FitItem[]; note?: ReactNode }) {
  if (!fits.length) return null;
  return (
    <div className="mt-3 rounded-ctl-lg bg-success-bg px-3.5 py-2.5 text-sm">
      <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-success"><Icon name="shield" className="size-4" />Vì sao phù hợp</div>
      <ul className="space-y-1">
        {fits.map((f, i) => (
          <li key={`${f.key}-${i}`} className="flex gap-2">
            <Icon name={f.problem ? "warning" : "check"} className={`mt-0.5 size-4 ${f.problem ? "text-warning" : "text-success"}`} />
            <span className="min-w-0"><span className="text-ink-3">{f.label}:</span> <span className="text-ink">{f.detail}</span></span>
          </li>
        ))}
      </ul>
      {note && <div className="mt-1.5 text-xs text-ink-3">{note}</div>}
    </div>
  );
}

/** Tiêu đề mục nhỏ trong thẻ. */
export function SectionTitle({ children, icon, aside }: { children: ReactNode; icon?: IconName; aside?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      {icon && <Icon name={icon} className="size-[18px] text-ink-3" />}
      <h3 className="flex-1 text-sm font-semibold text-ink">{children}</h3>
      {aside}
    </div>
  );
}

// ------------------------------------------------------------------ Hộp xác nhận

/**
 * Hộp thoại xác nhận (dùng <dialog> gốc: bẫy focus, Escape đóng). Escape, nút đóng, bấm ra ngoài và nút huỷ đều là "không":
 * không đổi gì. Nút chính nhận focus mặc định chỉ khi danger = false (hành động nguy hiểm thì focus nút huỷ).
 */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel, onConfirm, onCancel, danger = false, busy = false }: {
  open: boolean; title: string; children?: ReactNode; confirmLabel: string; cancelLabel: string;
  onConfirm: () => void; onCancel: () => void; danger?: boolean; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={`${id}-t`} aria-describedby={children ? `${id}-d` : undefined}
      onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}
      onClick={(e) => { if (e.target === ref.current && !busy) onCancel(); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-card border border-stroke bg-surface p-0 text-ink shadow-e8 backdrop:bg-black/40">
      {open && (
        <div className="space-y-4 p-5">
          <div className="flex items-start gap-3">
            <h2 id={`${id}-t`} className="flex-1 text-base font-semibold text-ink">{title}</h2>
            <button type="button" aria-label="Đóng" disabled={busy} onClick={onCancel}
              className="-mr-1 -mt-1 rounded-ctl p-1 text-ink-3 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-600">
              <Icon name="dismiss" className="size-5" />
            </button>
          </div>
          {children && <div id={`${id}-d`} className="space-y-2 text-sm leading-relaxed text-ink-2">{children}</div>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" disabled={busy} onClick={onCancel} autoFocus={danger}>{cancelLabel}</Button>
            <Button variant={danger ? "danger" : "primary"} busy={busy} onClick={onConfirm} autoFocus={!danger}>{confirmLabel}</Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
