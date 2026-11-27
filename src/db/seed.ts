import { eq } from "drizzle-orm";
import { db } from "./index";
import { sessions, wallets, bills, billPayments, seatBookings } from "./schema";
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
 * Giường đã đặt (seat_bookings) cũng được xoá. TODO (Bước 6): xoá đơn/ủy quyền/biên nhận của phiên nếu cần giao diện sạch. */
export async function resetSession(sessionId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(wallets).set({ balanceVnd: INITIAL_BALANCE_VND }).where(eq(wallets.sessionId, sessionId));
    await tx.delete(bills).where(eq(bills.sessionId, sessionId));
    await tx.delete(billPayments).where(eq(billPayments.sessionId, sessionId)); // nếu không, hóa đơn mới nạp vẫn bị coi là đã trả
    await tx.delete(seatBookings).where(eq(seatBookings.sessionId, sessionId)); // nếu không, giường đã đặt vẫn bị coi là có người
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
