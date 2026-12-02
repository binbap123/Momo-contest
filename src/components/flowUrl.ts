// Luồng bốn bước trên URL: ?m=<giấy ủy quyền>&s=<lựa chọn>&o=<đơn cuối>. Tải lại trang hay mở liên kết thì dựng lại đúng bước;
// Back của trình duyệt lùi bước. Chỉ mang mã, mọi dữ liệu đọc lại từ máy chủ trong đúng phiên. Thuần, không React.

export type FlowParams = { m?: string; s?: string; o?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Mã lựa chọn: mã chuyến / suất / gói / "selected", có thể kèm ghế "<mã>:<ghế>+<ghế>". */
const OPTION = /^[A-Za-z0-9_]{1,64}(:[A-Za-z0-9+]{0,64})?$/;

/** Đọc tham số luồng từ chuỗi query; bỏ giá trị sai định dạng (không gửi rác lên máy chủ). */
export function parseFlowQuery(search: string): FlowParams {
  const q = new URLSearchParams(search);
  const m = q.get("m"), s = q.get("s"), o = q.get("o");
  const out: FlowParams = {};
  if (m && UUID.test(m)) out.m = m;
  else return out; // không có giấy ủy quyền thì lựa chọn và đơn không có nghĩa
  if (s && OPTION.test(s)) out.s = s;
  if (o && UUID.test(o)) out.o = o;
  return out;
}

/** Ghép query giữ thứ tự m, s, o; rỗng khi chưa có giấy ủy quyền. Giữ các tham số khác của trang. */
export function buildFlowQuery(p: FlowParams, current = ""): string {
  const q = new URLSearchParams(current);
  for (const k of ["m", "s", "o"] as const) q.delete(k);
  const rest = q.toString();
  const flow = new URLSearchParams();
  if (p.m) {
    flow.set("m", p.m);
    if (p.s) flow.set("s", p.s);
    if (p.o) flow.set("o", p.o);
  }
  return [flow.toString(), rest].filter(Boolean).join("&");
}

/** Mã lựa chọn trên URL còn khớp một lựa chọn trong kết quả tìm lại không (vé xe, phim so theo chuyến/suất, ghế có thể khác). */
export function matchesOption(saved: string, optionIds: string[]): boolean {
  const key = saved.split(":")[0];
  return optionIds.some((id) => id === saved || id.split(":")[0] === key);
}
