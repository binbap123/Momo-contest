// Kiểu dữ liệu giao diện dùng (khớp với JSON các route trong src/app/api trả về).
export type Service = "bus" | "movie" | "electricity" | "water" | "mobile_data";
export type Verdict = "MATCH" | "CLARIFY" | "BLOCK";
export type Conditions = Record<string, unknown> & { service?: Service };
export type Choice = { id: string; label: string };

export type MandateDraft = {
  mandateId: string;
  conditions: Conditions;
  missing: string[];
  assumptions: string[];
  choices: Record<string, Choice[]>;
  rawText: string;
  /** Lệnh có nhiều dịch vụ: lượt còn lại sau thẻ này (service null = dịch vụ khác loại, giao việc riêng). */
  followUp?: { service: "electricity" | "water"; placeId?: string; period?: string | null; pick?: "one" | "all" } | { service: null };
  /** Điện/nước: kết quả tra khi không chọn sẵn được hóa đơn (kỳ đã trả, kỳ không có, hết hóa đơn). */
  billNotice?: { message: string; nothingToPay: boolean; suggest?: string };
  /** Đối chiếu với câu gốc: trường cần người dùng chốt -> câu hỏi riêng (và gợi ý một chạm nếu có). */
  clarify?: Record<string, { question: string; suggest?: { label: string; value: unknown } }>;
  /** Hiệu chỉnh chắc chắn theo câu gốc (AI hiểu sai hoặc bỏ sót). */
  corrections?: { field: string; message: string }[];
  /** Trường lấy theo mặc định của ví vì người dùng không dặn. */
  defaults?: string[];
  /** Điện/nước: "one" = người dùng cho ví chọn một kỳ, "all" = trả hết các kỳ còn nợ. */
  billPick?: "one" | "all";
  /** Ví đã tự chọn theo quyền người dùng giao (vd kỳ hóa đơn nào): nêu để người dùng xem lại. */
  autoNote?: string;
  /** Lời nhắn sau câu trả lời bổ sung gần nhất (chỉ ở giao diện). */
  replyNote?: string;
  /** Đổi khi câu trả lời bổ sung cập nhật bản nháp, để dựng lại thẻ (chỉ ở giao diện). */
  rev?: number;
};

/** /api/mandate/reply: điều kiện sau câu trả lời bổ sung. note: ví chưa cập nhật gì và nói lý do. */
export type ReplyResponse = {
  conditions: Conditions; missing: string[]; corrections: { field: string; message: string }[];
  clarify: Record<string, { question: string }>; note?: string; autoNote?: string;
};

export type Confirmed = { mandateId: string; version: number; status: string; expiresAt: string; conditions: Conditions };

export type Mismatch = { rule: string; field: string; expected: string; actual: string; reason: string };
export type Violation = Mismatch & { level: "BLOCK" | "CLARIFY" };

export type SearchOption = { id: string; label: string; data: Record<string, unknown> };
export type SearchResult = {
  status: "found" | "choose" | "none" | "stop";
  message: string;
  options: SearchOption[];
  recommendedId?: string | null;                                     // gói data; xe/phim khi người dùng cho ví tự chọn
  recommendNote?: string;                                             // xe/phim: ví chọn theo quy tắc nào
  escalated?: SearchOption[];                                         // vé xe/phim: chuyến, suất phải hỏi (XE-02)
  excluded?: { id?: string; tripId?: string; showId?: string; label: string; reasons: Mismatch[]; data?: Record<string, unknown> }[];
  subscriber?: { id: string; carrierId: string; carrierName: string; msisdnMasked: string }; // gói data: số nhận và nhà mạng
};

export type OrderLine = { kind: "ticket" | "bill" | "package" | "addon" | "fee"; code?: string; label: string; amountVnd: number };
export type Order = {
  id: string; sessionId: string; mandateId: string; version: number; payeeId: string;
  lines: OrderLine[]; totalVnd: number; details: Record<string, unknown>; status: string; createdAt: string;
};

/** logged: lần kiểm tra này vừa ghi một dòng nhật ký chặn (phiên bản đơn bị CHẶN lần đầu). */
export type VerifyResponse = { orderId: string; orderVersion: number; verdict: Verdict; violations: Violation[]; logged?: boolean };

export type TransactionRow = { id: string; orderId: string; orderVersion: number; amountVnd: number; idempotencyKey: string; createdAt: string };
export type MomoMeta = { momo?: { transId: string; momoOrderId: string }; refund?: { ok: boolean; message: string } };
type PayBase =
  | { status: "PAID"; transaction: TransactionRow }
  | { status: "ALREADY_PAID"; transaction: TransactionRow | null }
  | { status: "ORDER_NOT_OPEN" }
  /** Đơn đã đổi: kèm đơn mới nhất và kết quả kiểm tra của chính phiên bản đó (có thể thiếu ở máy chủ cũ). */
  | { status: "ORDER_CHANGED"; currentVersion: number; order?: Order; check?: { orderVersion: number; verdict: Verdict; violations: Violation[] } }
  /** verdict: kết quả thực tế (CHẶN hay CẦN LÀM RÕ), orderVersion: phiên bản đã kiểm tra. */
  | { status: "BLOCKED"; verdict?: Verdict; orderVersion?: number; result: { verdict: Verdict; violations: Violation[] }; live: { ok: boolean; violations: Violation[] } }
  | { status: "INSUFFICIENT_FUNDS"; balanceVnd: number; totalVnd: number }
  | { status: "NO_WALLET" };
/** Kết quả duyệt chi. Khi trả qua MoMo có thêm mã giao dịch MoMo và, nếu ví chặn sau khi MoMo đã thu, kết quả hoàn tiền. */
export type PayResponse = PayBase & MomoMeta;

/** /api/pay/momo: mở trang MoMo, hoặc trả status như /api/pay khi đơn không qua kiểm tra. */
export type MomoStartResponse =
  | { status: "REDIRECT"; payUrl: string; momoOrderId: string }
  | { status: "MOMO_UNAVAILABLE"; message: string }
  | Exclude<PayResponse, { status: "PAID" } | { status: "INSUFFICIENT_FUNDS" }>;
/** /api/pay/momo/status: đang chờ, thất bại, hoặc kết quả ghi biên nhận (kèm hoàn tiền nếu ví chặn). */
export type MomoStatusResponse =
  | { status: "PENDING"; message: string }
  | { status: "FAILED"; resultCode: number; message: string }
  | PayResponse;

export type Receipt = TransactionRow & {
  service: Service | null; rawText: string | null; payeeId: string | null; lines: OrderLine[]; details: Record<string, unknown>;
  /** Gói data: lượt kích hoạt thử nghiệm (đặc tả 4.4: biên nhận ghi thời điểm hết hiệu lực). */
  activation?: { activatedAt: string; expiresAt: string };
};
export type BlockEntry = { id: string; orderId: string; orderVersion: number; verdict: Verdict; violations: Violation[]; createdAt: string; service: Service | null };
export type SessionState = { sessionId: string; balanceVnd: number; receipts: Receipt[]; blocks: BlockEntry[] };

/** Dữ liệu danh mục tĩnh do trang (server) truyền xuống: câu mẫu, danh bạ, người nhận, kịch bản sửa đơn. */
export type Catalog = {
  samples: { service: Service; label: string; text: string; icon?: string }[];
  services: Service[];                       // dịch vụ đã cắm vào /api/search
  payees: Record<string, string>;            // payeeId -> tên người nhận đã xác minh
  names: Record<string, string>;             // mã đơn vị thu, nhà mạng, liên hệ -> tên hiển thị
  places: Choice[];
  subscribers: (Choice & { contactId: string; carrierId: string })[];
  cities: Choice[];
  operators: Choice[];                       // vé xe: mã nhà xe -> tên nhà xe
  movies: Choice[];                          // vé phim: mã phim -> tên phim
  cinemas: Choice[];                         // vé phim: mã rạp -> tên rạp
  presets: Partial<Record<Service, Record<string, string>>>;
};
