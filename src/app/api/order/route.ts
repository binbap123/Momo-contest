// Đơn cuối: POST tạo đơn từ lựa chọn người dùng bấm; PATCH là bảng nhà cung cấp sửa đơn (mỗi lần sửa tăng orders.version).
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates, orders } from "@/db/schema";
import { serviceApis } from "@/services/registry";
import { jsonError, readBody } from "@/core/http";
import { withSessionData } from "@/core/session-data";

const CreateBody = z.object({ sessionId: z.uuid(), mandateId: z.uuid(), optionId: z.string().min(1) });

export async function POST(req: Request) {
  const body = await readBody(req, CreateBody);
  if ("error" in body) return body.error;
  const { sessionId, mandateId, optionId } = body.data;

  return withSessionData(sessionId, () => db.transaction(async (tx) => {
    const [mandate] = await tx.select().from(mandates).where(and(eq(mandates.id, mandateId), eq(mandates.sessionId, sessionId)));
    if (!mandate) return jsonError("Không tìm thấy giấy ủy quyền.", 404);
    if (mandate.status !== "confirmed") return jsonError("Giấy ủy quyền chưa xác nhận, đã dùng hoặc đã hết hạn.", 409);
    const api = serviceApis[mandate.conditions.service];
    if (!api) return jsonError("Dịch vụ này chưa được hỗ trợ.", 501);
    const built = await api.buildOrder(tx, mandate, optionId);
    if ("error" in built) return jsonError(built.error, 422);
    const [row] = await tx.insert(orders).values({ ...built, sessionId, mandateId }).returning();
    return Response.json(row);
  }));
}

const Line = z.object({
  kind: z.enum(["ticket", "bill", "package", "addon", "fee"]),
  code: z.string().optional(), label: z.string(), amountVnd: z.number().int(),
});
// Bảng giám khảo chỉ sửa bản đơn cuối gửi đến ví (đặc tả mục 6): người nhận, dòng tiền, tổng, chi tiết.
const EditBody = z.object({
  sessionId: z.uuid(), orderId: z.uuid(),
  preset: z.string().optional(),
  patch: z.object({
    payeeId: z.string().min(1).optional(),
    lines: z.array(Line).optional(),
    totalVnd: z.number().int().optional(),
    details: z.record(z.string(), z.unknown()).optional(), // gộp nông vào details hiện có
  }).optional(),
});

export async function PATCH(req: Request) {
  const body = await readBody(req, EditBody);
  if ("error" in body) return body.error;
  const { sessionId, orderId, preset, patch } = body.data;

  return withSessionData(sessionId, () => db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.sessionId, sessionId))).for("update");
    if (!order) return jsonError("Không tìm thấy đơn.", 404);
    if (order.status !== "open") return jsonError("Đơn đã đóng, không sửa được.", 409);

    let change: Record<string, unknown> = {};
    if (preset) {
      const [mandate] = await tx.select().from(mandates).where(eq(mandates.id, order.mandateId));
      const api = serviceApis[mandate.conditions.service];
      if (!api?.applyPreset) return jsonError("Dịch vụ này chưa có kịch bản sửa đơn.", 501);
      const r = await api.applyPreset(tx, order, preset);
      if ("error" in r) return jsonError(r.error, 422);
      change = r;
    }
    if (patch) {
      const { details, ...rest } = patch;
      change = { ...change, ...rest, ...(details ? { details: { ...order.details, ...(change.details as object), ...details } } : {}) };
    }
    if (Object.keys(change).length === 0) return jsonError("Không có thay đổi nào.", 400);

    const before = order;
    const [after] = await tx.update(orders).set({ ...change, version: sql`${orders.version} + 1` })
      .where(eq(orders.id, orderId)).returning();
    return Response.json({ before, after }); // giao diện hiện trước/sau cạnh nhau
  }));
}
