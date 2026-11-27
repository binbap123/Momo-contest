import { eq } from "drizzle-orm";
import { db } from "./index";
import { sessions, wallets, bills, billPayments, seatBookings, mandates, orders, transactions, blockLog, dataActivations } from "./schema";
import { initialBills } from "../services/utility/data";

/** Số dư thử nghiệm đầu phiên (VND). */
export const INITIAL_BALANCE_VND = 5_000_000;

/** Tạo phiên mới: ví thử nghiệm + công nợ mẫu. Trả về sessionId. */
export async function createSession(): Promise<string> {
  return db.transaction(async (tx) => {
    const [session] = await tx.insert(sessions).values({}).returning();
    await tx.insert(wallets).values({ sessionId: session.id, balanceVnd: INITIAL_BALANCE_VND });
    const seed = initialBills();
    if (seed.length) await tx.insert(bills).values(seed.map((b) => ({ ...b, sessionId: session.id })));
    return session.id;
  });
}

/** Đặt lại dữ liệu mẫu của một phiên: số dư về ban đầu, công nợ về trạng thái gốc.
 * Giường đã đặt, gói đã kích hoạt, đơn, giấy ủy quyền, biên nhận và nhật ký chặn của phiên cũng được xoá để giao diện sạch. */
export async function resetSession(sessionId: string): Promise<void> {
  await db.transaction(async (tx) => {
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
    const seed = initialBills();
    if (seed.length) await tx.insert(bills).values(seed.map((b) => ({ ...b, sessionId })));
  });
}

// Chạy trực tiếp: `pnpm db:seed` (cần DATABASE_URL trong .env.local) -> in ra sessionId mới.
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/db/seed.ts")) {
  createSession()
    .then((id) => { console.log(`Đã tạo phiên thử nghiệm: ${id}`); process.exit(0); })
    .catch((e) => { console.error(e); process.exit(1); });
}
