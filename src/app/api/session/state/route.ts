// Trạng thái phiên cho giao diện: số dư ví, biên nhận và nhật ký chặn (đặc tả mục 7.5).
// Biên nhận gói data kèm thời điểm kích hoạt và hết hiệu lực của gói (đặc tả 4.4, bước 5).
import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { blockLog, dataActivations, mandates, orders, transactions, wallets } from "@/db/schema";
import { jsonError, readBody } from "@/core/http";

const Body = z.object({ sessionId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId } = body.data;

  const [wallet] = await db.select().from(wallets).where(eq(wallets.sessionId, sessionId));
  if (!wallet) return jsonError("Không tìm thấy phiên thử nghiệm.", 404, { code: "NO_SESSION" });

  const [txs, blocks] = await Promise.all([
    db.select().from(transactions).where(eq(transactions.sessionId, sessionId)).orderBy(desc(transactions.createdAt)).limit(50),
    db.select().from(blockLog).where(eq(blockLog.sessionId, sessionId)).orderBy(desc(blockLog.createdAt)).limit(50),
  ]);
  const orderIds = [...new Set([...txs.map((t) => t.orderId), ...blocks.map((b) => b.orderId)])];
  const orderRows = orderIds.length ? await db.select({ order: orders, service: mandates.service, rawText: mandates.rawText })
    .from(orders).innerJoin(mandates, eq(orders.mandateId, mandates.id)).where(inArray(orders.id, orderIds)) : [];
  const byId = new Map(orderRows.map((r) => [r.order.id, r]));
  const acts = txs.length ? await db.select({ transactionId: dataActivations.transactionId, activatedAt: dataActivations.activatedAt,
    expiresAt: dataActivations.expiresAt }).from(dataActivations).where(inArray(dataActivations.transactionId, txs.map((t) => t.id))) : [];
  const actByTx = new Map(acts.map((a) => [a.transactionId, { activatedAt: a.activatedAt, expiresAt: a.expiresAt }]));

  return Response.json({
    sessionId,
    balanceVnd: wallet.balanceVnd,
    receipts: txs.map((t) => {
      const o = byId.get(t.orderId);
      return { ...t, service: o?.service ?? null, rawText: o?.rawText ?? null, payeeId: o?.order.payeeId ?? null,
        lines: o?.order.lines ?? [], details: o?.order.details ?? {}, ...(actByTx.has(t.id) ? { activation: actByTx.get(t.id) } : {}) };
    }),
    blocks: blocks.map((b) => ({ ...b, service: byId.get(b.orderId)?.service ?? null })),
  });
}
