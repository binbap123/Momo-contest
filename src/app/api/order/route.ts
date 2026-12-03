// Đơn cuối: POST tạo đơn từ lựa chọn người dùng bấm; PATCH là bảng nhà cung cấp sửa đơn (mỗi lần sửa tăng orders.version).
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { mandates, orders } from "@/db/schema";
import { serviceApis } from "@/services/registry";
import { jsonError, readBody } from "@/core/http";
import { withSessionData } from "@/core/session-data";
import { setActive, supersedeOrders } from "@/core/session-flow";

// seatConsent: người dùng vừa bấm "Có, đổi ghế" cho đúng các ghế trong optionId (máy chủ kiểm lại, chỉ miễn quy tắc vị trí).
const SeatConsentBody = z.object({ seats: z.array(z.string().min(1).max(8)).min(1).max(8), rules: z.array(z.string().max(4)).min(1).max(6) });
const CreateBody = z.object({ sessionId: z.uuid(), mandateId: z.uuid(), optionId: z.string().min(1), seatConsent: SeatConsentBody.optional() });

export async function POST(req: Request) {
  const body = await readBody(req, CreateBody);
  if ("error" in body) return body.error;
  const { sessionId, mandateId, optionId, seatConsent } = body.data;

  return withSessionData(sessionId, () => db.transaction(async (tx) => {
    const [mandate] = await tx.select().from(mandates).where(and(eq(mandates.id, mandateId), eq(mandates.sessionId, sessionId)));
    if (!mandate) return jsonError("Không tìm thấy giấy ủy quyền.", 404);
    if (mandate.status !== "confirmed") return jsonError("Giấy ủy quyền chưa xác nhận, đã dùng hoặc đã hết hạn.", 409);
    const api = serviceApis[mandate.conditions.service];
    if (!api) return jsonError("Dịch vụ này chưa được hỗ trợ.", 501);
    const built = await api.buildOrder(tx, mandate, optionId, { seatConsent });
    if ("error" in built) return jsonError(built.error, 422);
    const [row] = await tx.insert(orders).values({ ...built, sessionId, mandateId }).returning();
    await supersedeOrders(tx, sessionId, mandateId, row.id); // chọn lại ở bước 3: đơn cũ của lượt này không trả được nữa
    await setActive(tx, sessionId, { mandateId, orderId: row.id });
    return Response.json(row);
  }));
}

const Line = z.object({
  kind: z.enum(["ticket", "bill", "package", "addon", "fee"]),
  code: z.string().optional(), label: z.string(), amountVnd: z.number().int(),
});
// Bảng giám khảo chỉ sửa bản đơn cuối gửi đến ví (đặc tả mục 6): người nhận, dòng tiền, tổng, chi tiết.
// baseVersion: phiên bản bảng nhà cung cấp đang nhìn. Lệch với database (tab khác vừa sửa) thì 409 kèm đơn mới nhất, không ghi đè.
const EditBody = z.object({
  sessionId: z.uuid(), orderId: z.uuid(), baseVersion: z.number().int().min(1).optional(),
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
  const { sessionId, orderId, preset, patch, baseVersion } = body.data;

  return withSessionData(sessionId, () => db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.sessionId, sessionId))).for("update");
    if (!order) return jsonError("Không tìm thấy đơn.", 404);
    if (order.status !== "open") return jsonError(order.status === "paid" ? "Đơn đã thanh toán, không sửa được." : "Đơn đã đóng, không sửa được.", 409, { order });
    if (baseVersion !== undefined && baseVersion !== order.version) {
      return jsonError(`Đơn đã đổi sang phiên bản ${order.version} sau khi bảng này đọc (phiên bản ${baseVersion}). Tải lại đơn rồi sửa tiếp.`, 409,
        { code: "ORDER_CONFLICT", order });
    }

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
