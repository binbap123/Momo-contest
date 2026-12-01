"use client";
// Đồng hồ cho giao diện (đếm ngược hạn hiệu lực). Đọc giờ trong effect, không đọc lúc render: Next (cacheComponents)
// dựng sẵn trang nên giá trị Date.now() lúc render sẽ bị đóng băng. Lần render đầu trả null (chưa biết giờ).
import { useEffect, useState } from "react";

export function useNow(intervalMs = 15_000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, intervalMs);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [intervalMs]);
  return now;
}
