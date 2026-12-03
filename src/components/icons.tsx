// Bộ icon nét mảnh kiểu Fluent (khung 20×20, nét 1.5, bo tròn) dùng chung toàn ứng dụng thay cho emoji.
// Icon trang trí mặc định aria-hidden; truyền `label` khi icon mang nghĩa mà không có chữ đi kèm.
import type { ReactNode } from "react";
import type { Service } from "./types";
import { SERVICE_ICON, SERVICE_LABEL } from "./format";

const PATHS = {
  bus: <><rect x="3.5" y="2.75" width="13" height="11.75" rx="2.5" /><path d="M3.5 9h13M6.75 12h.01M13.25 12h.01M6 14.5v2.25M14 14.5v2.25" /></>,
  movie: <><rect x="2.75" y="4.25" width="14.5" height="11.5" rx="2" /><path d="M2.75 8h14.5M6.25 4.25 8 8M10.25 4.25 12 8M14.25 4.25 16 8" /></>,
  electricity: <path d="M11.25 2.5 4.75 11h5l-1 6.5 6.5-8.5h-5l1-6.5Z" />,
  water: <path d="M10 2.75c2.6 3.1 5.25 6.2 5.25 9a5.25 5.25 0 0 1-10.5 0c0-2.8 2.65-5.9 5.25-9Z" />,
  mobile_data: <path d="M4.25 16.5v-3M8.08 16.5v-6M11.92 16.5v-9M15.75 16.5v-12.5" />,
  receipt: <><path d="M5 2.75h10v14.5l-1.75-1.1-1.6 1.1L10 16.15l-1.65 1.1-1.6-1.1L5 17.25V2.75Z" /><path d="M7.5 6.5h5M7.5 9.5h5M7.5 12.5h3" /></>,
  beaker: <><path d="M8 2.75v4.9L3.9 14.9a1.75 1.75 0 0 0 1.52 2.6h9.16a1.75 1.75 0 0 0 1.52-2.6L12 7.65v-4.9M6.75 2.75h6.5" /><path d="M5.6 12h8.8" /></>,
  wallet: <><path d="M14.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A2 2 0 0 0 3 5.5" /><rect x="3" y="6.5" width="14" height="10" rx="2" /><path d="M13.25 11.5h.01" /></>,
  check: <path d="m4.75 10.5 3.25 3.25 7.25-7.5" />,
  checkCircle: <><circle cx="10" cy="10" r="7.25" /><path d="m6.9 10.2 2.1 2.15 4.1-4.4" /></>,
  warning: <><path d="M8.7 3.4a1.5 1.5 0 0 1 2.6 0l5.9 10.4a1.5 1.5 0 0 1-1.3 2.25H4.1a1.5 1.5 0 0 1-1.3-2.25L8.7 3.4Z" /><path d="M10 7.75v3.5M10 13.6h.01" /></>,
  question: <><circle cx="10" cy="10" r="7.25" /><path d="M8.1 8.1a1.95 1.95 0 1 1 2.75 1.78c-.52.25-.85.72-.85 1.3v.27M10 13.9h.01" /></>,
  block: <><circle cx="10" cy="10" r="7.25" /><path d="m7.5 7.5 5 5M12.5 7.5l-5 5" /></>,
  info: <><circle cx="10" cy="10" r="7.25" /><path d="M10 9.25v4.25M10 6.6h.01" /></>,
  shield: <><path d="M10 2.6 4.25 4.7v4.55c0 3.6 2.45 6.4 5.75 8.15 3.3-1.75 5.75-4.55 5.75-8.15V4.7L10 2.6Z" /><path d="m7.6 10 1.7 1.7 3.2-3.35" /></>,
  chevronDown: <path d="m5.5 7.75 4.5 4.5 4.5-4.5" />,
  chevronRight: <path d="m7.75 5.5 4.5 4.5-4.5 4.5" />,
  chevronLeft: <path d="m12.25 5.5-4.5 4.5 4.5 4.5" />,
  edit: <path d="M13.4 3.6a1.8 1.8 0 0 1 2.55 2.55L7.1 15l-3.35.95.95-3.35 8.7-9Z" />,
  refresh: <><path d="M15.9 9.25A6 6 0 0 0 5.2 6.35M4.1 10.75a6 6 0 0 0 10.7 2.9" /><path d="M14.75 2.9v3.6h-3.6M5.25 17.1v-3.6h3.6" /></>,
  dismiss: <path d="m5.25 5.25 9.5 9.5M14.75 5.25l-9.5 9.5" />,
  open: <><path d="M8.5 4.25H5.5a1.25 1.25 0 0 0-1.25 1.25v9A1.25 1.25 0 0 0 5.5 15.75h9a1.25 1.25 0 0 0 1.25-1.25v-3" /><path d="M11.75 4.25h4v4M15.5 4.5l-6 6" /></>,
  sparkle: <path d="M10 2.75 11.4 8.6 17.25 10 11.4 11.4 10 17.25 8.6 11.4 2.75 10 8.6 8.6 10 2.75Z" />,
  store: <><path d="M3.75 8.25v8.25h12.5V8.25" /><path d="M2.75 3.5h14.5l-1 4.75H3.75l-1-4.75Z" /><path d="M8 16.5v-4h4v4" /></>,
  send: <path d="M3.5 10h12.25M11 5.25 15.75 10 11 14.75" />,
  add: <path d="M10 4.25v11.5M4.25 10h11.5" />,
  reset: <><path d="M4 10a6 6 0 1 0 1.8-4.3L3.75 7.75" /><path d="M3.75 3.75v4h4" /></>,
  document: <><path d="M5.25 2.75h6l3.5 3.5v11H5.25V2.75Z" /><path d="M11.25 2.75v3.5h3.5M7.75 10h4.5M7.75 13h4.5" /></>,
  clock: <><circle cx="10" cy="10" r="7.25" /><path d="M10 6v4.25l2.75 1.6" /></>,
  location: <><path d="M10 17.5s5.5-4.9 5.5-9a5.5 5.5 0 0 0-11 0c0 4.1 5.5 9 5.5 9Z" /><circle cx="10" cy="8.5" r="2" /></>,
  phone: <><rect x="5.75" y="2.5" width="8.5" height="15" rx="1.75" /><path d="M8.75 14.75h2.5" /></>,
  lock: <><rect x="4.5" y="8.5" width="11" height="8.75" rx="2" /><path d="M7 8.5V6.25a3 3 0 0 1 6 0V8.5" /></>,
  person: <><circle cx="10" cy="6.5" r="3.25" /><path d="M3.75 17c.6-3 3.1-4.75 6.25-4.75s5.65 1.75 6.25 4.75" /></>,
  arrowRight: <path d="M4 10h11.5M11.25 5.75 15.5 10l-4.25 4.25" />,
  ticket: <><path d="M3 6.25A1.25 1.25 0 0 1 4.25 5h11.5A1.25 1.25 0 0 1 17 6.25v1.9a1.9 1.9 0 0 0 0 3.7v1.9A1.25 1.25 0 0 1 15.75 15H4.25A1.25 1.25 0 0 1 3 13.75v-1.9a1.9 1.9 0 0 0 0-3.7v-1.9Z" /><path d="M12 5v10" strokeDasharray="1.5 1.75" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "size-5", label }: { name: IconName; className?: string; label?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 ${className}`} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      {PATHS[name]}
    </svg>
  );
}

/** Màu ô dịch vụ: mỗi dịch vụ một sắc nhẹ để dễ nhận ra, chữ đậm đủ tương phản. */
const SERVICE_TINT: Record<Service, string> = {
  bus: "bg-sky-50 text-sky-800", movie: "bg-violet-50 text-violet-800", electricity: "bg-orange-50 text-orange-800",
  water: "bg-cyan-50 text-cyan-800", mobile_data: "bg-teal-50 text-teal-800",
};

/** Ô biểu tượng dịch vụ (kiểu ô dịch vụ trên ví). */
export function ServiceIcon({ service, size = "md", label }: { service: Service; size?: "sm" | "md" | "lg"; label?: boolean }) {
  const box = { sm: "size-6 rounded-md", md: "size-9 rounded-ctl-lg", lg: "size-11 rounded-xl" }[size];
  const icon = { sm: "size-4", md: "size-5", lg: "size-6" }[size];
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${box} ${SERVICE_TINT[service]}`}>
      <Icon name={service} className={icon} label={label ? SERVICE_LABEL[service] : undefined} />
    </span>
  );
}

/** Câu mẫu có thể ghi đè biểu tượng bằng emoji (vd "⚡💧" cho điện lẫn nước): đổi sang các dịch vụ tương ứng. */
export function servicesOfIcon(icon: string | undefined, fallback: Service): Service[] {
  if (!icon) return [fallback];
  const found = (Object.entries(SERVICE_ICON) as [Service, string][]).filter(([, e]) => icon.includes(e)).map(([s]) => s);
  return found.length ? found : [fallback];
}
