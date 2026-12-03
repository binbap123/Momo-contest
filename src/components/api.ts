// Gọi API route của ứng dụng. Lỗi mạng hoặc lỗi máy chủ trả về { error } bằng tiếng Việt để giao diện hiện.
export type ApiError = { error: string; status?: number; fallback?: string; issues?: string[]; code?: string;
  /** Route xác nhận: trường giá đã nói mà ví chưa đọc trọn còn bỏ trống (lý do nằm trong error). */ review?: boolean };

export async function api<T>(path: string, body: unknown, method: "POST" | "PATCH" | "PUT" = "POST"): Promise<T | ApiError> {
  try {
    const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const d = (data ?? {}) as Partial<ApiError>;
      return { ...d, error: d.error ?? `Máy chủ lỗi (${res.status}). Hãy thử lại.`, status: res.status };
    }
    return data as T;
  } catch {
    return { error: "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại." };
  }
}
