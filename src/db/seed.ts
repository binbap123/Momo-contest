import { eq } from "drizzle-orm";
import { db, type Tx } from "./index";
import { sessions, wallets, bills, billPayments, seatBookings, mandates, orders, transactions, blockLog, dataActivations, momoAttempts } from "./schema";
import { bumpEpochTx } from "../core/session-flow";
import type { Dataset } from "../core/dataset-context";
import { DEFAULT_DATASET } from "../core/dataset";
import { datasetOfSession } from "../core/session-data";
import { billsOf } from "../services/utility/data";

/** Số dư thử nghiệm đầu phiên (VND). */
export const INITIAL_BALANCE_VND = 5_000_000;

/** Công nợ mẫu của bộ dữ liệu, bỏ hóa đơn ngừng dùng (bản sao để không ghi vào bộ dữ liệu). */
const seedBills = (ds: Dataset) => billsOf(ds).map((b) => ({ ...b }));

/**
 * Tạo phiên trong một transaction có sẵn: ví thử nghiệm + công nợ mẫu của bộ dữ liệu.
 * datasetVersionId null = bộ mặc định. Dùng chung cho "Phiên mới" và "Áp dụng bộ dữ liệu" (xuất bản cùng transaction).
 */
export async function createSessionTx(tx: Tx, datasetVersionId: string | null, ds: Dataset): Promise<string> {
  const [session] = await tx.insert(sessions).values({ datasetVersionId }).returning();
  await tx.insert(wallets).values({ sessionId: session.id, balanceVnd: INITIAL_BALANCE_VND });
  const seed = seedBills(ds);
  if (seed.length) await tx.insert(bills).values(seed.map((b) => ({ ...b, sessionId: session.id })));
  return session.id;
}

/** Tạo phiên mới với bộ dữ liệu mặc định. Trả về sessionId. */
export async function createSession(): Promise<string> {
  return db.transaction((tx) => createSessionTx(tx, null, DEFAULT_DATASET));
}

/** Đặt lại dữ liệu mẫu của một phiên theo bộ dữ liệu phiên đang dùng (kể cả bộ tùy chỉnh): số dư về ban đầu,
 * công nợ về trạng thái gốc. Giường đã đặt, gói đã kích hoạt, đơn, giấy ủy quyền, biên nhận và nhật ký chặn của phiên
 * cũng được xoá để giao diện sạch. Không đổi bộ dữ liệu của phiên. Giao dịch đang làm bị xoá, epoch tăng: tab cũ và bản lưu muộn
 * không ghi được vào phiên đã đặt lại. Người gọi phải chốt giao dịch MoMo đang chờ trước (route /api/session/reset). Trả epoch mới. */
export async function resetSession(sessionId: string): Promise<number> {
  const { data } = await datasetOfSession(sessionId);
  return db.transaction(async (tx) => {
    await tx.update(wallets).set({ balanceVnd: INITIAL_BALANCE_VND }).where(eq(wallets.sessionId, sessionId));
    await tx.delete(bills).where(eq(bills.sessionId, sessionId));
    await tx.delete(billPayments).where(eq(billPayments.sessionId, sessionId)); // nếu không, hóa đơn mới nạp vẫn bị coi là đã trả
    await tx.delete(seatBookings).where(eq(seatBookings.sessionId, sessionId)); // nếu không, giường đã đặt vẫn bị coi là có người
    // Lịch sử của phiên: xoá theo thứ tự khoá ngoại (biên nhận -> đơn -> ủy quyền).
    await tx.delete(dataActivations).where(eq(dataActivations.sessionId, sessionId));
    await tx.delete(blockLog).where(eq(blockLog.sessionId, sessionId));
    await tx.delete(transactions).where(eq(transactions.sessionId, sessionId));
    await tx.delete(orders).where(eq(orders.sessionId, sessionId));
    await tx.delete(mandates).where(eq(mandates.sessionId, sessionId));
    await tx.delete(momoAttempts).where(eq(momoAttempts.sessionId, sessionId));
    const seed = seedBills(data);
    if (seed.length) await tx.insert(bills).values(seed.map((b) => ({ ...b, sessionId })));
    return bumpEpochTx(tx, sessionId);
  });
}

// Chạy trực tiếp: `pnpm db:seed` (cần DATABASE_URL trong .env.local) -> in ra sessionId mới.
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/db/seed.ts")) {
  createSession()
    .then((id) => { console.log(`Đã tạo phiên thử nghiệm: ${id}`); process.exit(0); })
    .catch((e) => { console.error(e); process.exit(1); });
}
