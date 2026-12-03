import type { Conditions } from "../core/mandate";
import type { Dataset } from "../core/dataset-context";
import { pgTable, uuid, text, integer, bigint, jsonb, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/** Một dòng tiền trên đơn cuối. kind "fee" là phí; chỉ phí có mã trong danh mục dịch vụ mới được coi là đã thỏa thuận. */
export type OrderLine = {
  kind: "ticket" | "bill" | "package" | "addon" | "fee";
  code?: string;
  label: string;
  amountVnd: number;
};

const vnd = (n: string) => bigint(n, { mode: "number" });
const now = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

/** Phiên bản bộ dữ liệu mẫu đã xuất bản: bất biến, phiên trỏ tới để mọi request của phiên đọc cùng một bộ. */
export const datasetVersions = pgTable("dataset_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  data: jsonb("data").$type<Dataset>().notNull(),
  label: text("label").notNull().default(""),
  createdBySession: uuid("created_by_session"),
  createdAt: now(),
});

/** Phiên thử nghiệm. datasetVersionId null = bộ dữ liệu mặc định đóng gói cùng mã nguồn (phiên cũ, Phiên mới). */
export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  datasetVersionId: uuid("dataset_version_id").references(() => datasetVersions.id),
  createdAt: now(),
});

/** Bản nháp bộ dữ liệu, thuộc về một phiên (chỉ phiên đó đọc/sửa được). Sửa nháp không đụng phiên bản đã xuất bản. */
export const datasetDrafts = pgTable("dataset_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerSessionId: uuid("owner_session_id").notNull().references(() => sessions.id),
  baseVersionId: uuid("base_version_id").references(() => datasetVersions.id),
  data: jsonb("data").$type<Dataset>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  createdAt: now(),
}, (t) => [uniqueIndex("dataset_draft_owner").on(t.ownerSessionId)]);

export const wallets = pgTable("wallets", {
  sessionId: uuid("session_id").primaryKey().references(() => sessions.id),
  balanceVnd: vnd("balance_vnd").notNull(),
});

export const mandates = pgTable("mandates", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => sessions.id),
  version: integer("version").notNull().default(1),
  service: text("service").notNull(),              // bus | movie | electricity | water | mobile_data
  rawText: text("raw_text").notNull(),             // lời dặn gốc
  conditions: jsonb("conditions").$type<Conditions>().notNull(),      // điều kiện đã chuẩn hoá
  status: text("status").notNull().default("draft"), // draft | confirmed | used | expired | replaced (đã phân tích lại)
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: now(),
});

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull(),
  mandateId: uuid("mandate_id").notNull().references(() => mandates.id),
  version: integer("version").notNull().default(1), // tăng mỗi lần bảng nhà cung cấp sửa
  payeeId: text("payee_id").notNull(),
  lines: jsonb("lines").$type<OrderLine[]>().notNull(), // từng dòng tiền
  totalVnd: vnd("total_vnd").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull(), // ghế, suất, hóa đơn, gói...
  status: text("status").notNull().default("open"), // open | paid | blocked
  createdAt: now(),
});

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull(),
  orderId: uuid("order_id").notNull().references(() => orders.id),
  orderVersion: integer("order_version").notNull(),
  amountVnd: vnd("amount_vnd").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: now(),
}, (t) => [uniqueIndex("tx_idem").on(t.idempotencyKey)]);

export const bills = pgTable("bills", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull(),
  providerId: text("provider_id").notNull(),
  customerCode: text("customer_code").notNull(),
  billCode: text("bill_code").notNull(),
  period: text("period").notNull(),                // "2026-10"
  amountVnd: vnd("amount_vnd").notNull(),
  status: text("status").notNull().default("unpaid"),
  version: integer("version").notNull().default(1), // bổ sung theo đặc tả mục 5: công nợ có phiên bản
});

export const billPayments = pgTable("bill_payments", {
  sessionId: uuid("session_id").notNull(),
  providerId: text("provider_id").notNull(),
  billCode: text("bill_code").notNull(),
  transactionId: uuid("transaction_id").notNull(),
}, (t) => [uniqueIndex("bill_paid_once").on(t.sessionId, t.providerId, t.billCode)]);

export const seatBookings = pgTable("seat_bookings", {
  sessionId: uuid("session_id").notNull(),
  showId: text("show_id").notNull(),               // mã chuyến xe hoặc suất phim
  seatCode: text("seat_code").notNull(),
  transactionId: uuid("transaction_id").notNull(),
}, (t) => [uniqueIndex("seat_once").on(t.sessionId, t.showId, t.seatCode)]);

/** Lượt kích hoạt gói data thử nghiệm, ghi cùng transaction với ghi nợ. Mỗi đơn kích hoạt tối đa một lần (ca DATA-01). */
export const dataActivations = pgTable("data_activations", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull(),
  orderId: uuid("order_id").notNull(),
  transactionId: uuid("transaction_id").notNull(),
  subscriberId: text("subscriber_id").notNull(),
  packageId: text("package_id").notNull(),
  termsVersion: text("terms_version").notNull(),
  activatedAt: timestamp("activated_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex("data_activation_once").on(t.orderId)]);

export const blockLog = pgTable("block_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull(),
  orderId: uuid("order_id").notNull(),
  orderVersion: integer("order_version").notNull(),
  verdict: text("verdict").notNull(),              // MATCH | CLARIFY | BLOCK
  violations: jsonb("violations").notNull(),
  createdAt: now(),
});

export type MandateRow = typeof mandates.$inferSelect;
export type OrderRow = typeof orders.$inferSelect;
