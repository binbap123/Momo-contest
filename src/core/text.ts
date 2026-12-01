// Xử lý chữ tiếng Việt dùng chung cho chuẩn hoá lệnh và tra danh mục (không import gì để tránh vòng import).

/** Bỏ dấu và viết thường: "Đà Lạt" -> "da lat". Người dùng hay gõ không dấu; LLM có lúc tự thêm dấu sai ("mua he" -> "mùa hè"). */
export function deaccent(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
}

/** Khoá so tên trong danh mục: bỏ dấu, bỏ dấu cách và dấu câu. "Rạp Ánh Sao", "anh sao", "ánhsao" -> "anhsao". */
export function foldName(s: string): string {
  return deaccent(s).replace(/[^a-z0-9]/g, "");
}

/** Có một trong các tên (đã fold) nằm trong câu không. Dùng khi LLM bỏ sót trường nhưng câu gốc có nói. */
export function mentions(text: string | null | undefined, names: string[]): boolean {
  const t = foldName(text ?? "");
  return !!t && names.some((n) => { const f = foldName(n); return f.length >= 4 && t.includes(f); });
}

const ASCII_TO_VI: [RegExp, string][] = [
  [/\bchu nhat\b/g, "chủ nhật"], [/\bthu hai\b/g, "thứ hai"], [/\bthu ba\b/g, "thứ ba"], [/\bthu tu\b/g, "thứ tư"],
  [/\bthu nam\b/g, "thứ năm"], [/\bthu sau\b/g, "thứ sáu"], [/\bthu bay\b/g, "thứ bảy"], [/\bthu (\d)\b/g, "thứ $1"],
  [/\bhom nay\b/g, "hôm nay"], [/\bngay mai\b/g, "ngày mai"], [/\bngay kia\b/g, "ngày kia"], [/\bcuoi tuan\b/g, "cuối tuần"],
  [/\btuan sau\b/g, "tuần sau"], [/\btuan toi\b/g, "tuần tới"], [/\bngay\b/g, "ngày"], [/\bthang\b/g, "tháng"],
  [/\btoi\b/g, "tối"], [/\bsang\b/g, "sáng"], [/\bchieu\b/g, "chiều"], [/\btrua\b/g, "trưa"], [/\bdem\b/g, "đêm"],
  [/\bgio\b/g, "giờ"], [/\btu\b/g, "từ"], [/\bden\b/g, "đến"], [/\btruoc\b/g, "trước"],
];

/** Thêm dấu cho các từ chỉ ngày giờ thường gặp ở câu gõ không dấu ("toi thu bay" -> "tối thứ bảy"). Chỉ dùng làm dự phòng. */
export function accentDateWords(s: string): string {
  return ASCII_TO_VI.reduce((acc, [re, vi]) => acc.replace(re, vi), deaccent(s));
}
