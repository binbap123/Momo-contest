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
};

export type Confirmed = { mandateId: string; version: number; status: string; expiresAt: string; conditions: Conditions };

export type Mismatch = { rule: string; field: string; expected: string; actual: string; reason: string };
export type Violation = Mismatch & { level: "BLOCK" | "CLARIFY" };

export type SearchOption = { id: string; label: string; data: Record<string, unknown> };
export type SearchResult = {
  status: "found" | "choose" | "none" | "stop";
  message: string;
  options: SearchOption[];
  recommendedId?: string | null;                                     // gói data
  escalated?: SearchOption[];                                         // vé xe/phim: chuyến, suất phải hỏi (XE-02)
  excluded?: { id?: string; tripId?: string; showId?: string; label: string; reasons: Mismatch[] }[];
};

export type OrderLine = { kind: "ticket" | "bill" | "package" | "addon" | "fee"; code?: string; label: string; amountVnd: number };
export type Order = {
  id: string; sessionId: string; mandateId: string; version: number; payeeId: string;
  lines: OrderLine[]; totalVnd: number; details: Record<string, unknown>; status: string; createdAt: string;
};

export type VerifyResponse = { orderId: string; orderVersion: number; verdict: Verdict; violations: Violation[] };

export type TransactionRow = { id: string; orderId: string; orderVersion: number; amountVnd: number; idempotencyKey: string; createdAt: string };
export type PayResponse =
  | { status: "PAID"; transaction: TransactionRow }
  | { status: "ALREADY_PAID"; transaction: TransactionRow | null }
  | { status: "ORDER_NOT_OPEN" }
  | { status: "ORDER_CHANGED"; currentVersion: number }
  | { status: "BLOCKED"; result: { verdict: Verdict; violations: Violation[] }; live: { ok: boolean; violations: Violation[] } }
  | { status: "INSUFFICIENT_FUNDS"; balanceVnd: number; totalVnd: number }
  | { status: "NO_WALLET" };

export type Receipt = TransactionRow & {
  service: Service | null; rawText: string | null; payeeId: string | null; lines: OrderLine[]; details: Record<string, unknown>;
};
export type BlockEntry = { id: string; orderId: string; orderVersion: number; verdict: Verdict; violations: Violation[]; createdAt: string; service: Service | null };
export type SessionState = { sessionId: string; balanceVnd: number; receipts: Receipt[]; blocks: BlockEntry[] };

/** Dữ liệu danh mục tĩnh do trang (server) truyền xuống: câu mẫu, danh bạ, người nhận, kịch bản sửa đơn. */
export type Catalog = {
  samples: { service: Service; label: string; text: string }[];
  services: Service[];                       // dịch vụ đã cắm vào /api/search
  payees: Record<string, string>;            // payeeId -> tên người nhận đã xác minh
  names: Record<string, string>;             // mã đơn vị thu, nhà mạng, liên hệ -> tên hiển thị
  places: Choice[];
  subscribers: (Choice & { contactId: string })[];
  cities: Choice[];
  movies: Choice[];                          // vé phim: mã phim -> tên phim
  cinemas: Choice[];                         // vé phim: mã rạp -> tên rạp
  presets: Partial<Record<Service, Record<string, string>>>;
};
