// Xuất bản bản nháp và mở phiên thử nghiệm mới dùng bộ đó. Một transaction: phiên bản bất biến + phiên mới (ví, công nợ
// của bộ dữ liệu) + chuyển bản nháp sang phiên mới. Lỗi ở bất kỳ bước nào thì không tạo gì. Phiên cũ giữ nguyên.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { datasetDrafts, datasetVersions } from "@/db/schema";
import { jsonError, readBody } from "@/core/http";
import { createSessionTx } from "@/db/seed";
import { datasetRefs } from "@/core/dataset-refs";
import { DatasetSchema, validateDataset } from "@/core/dataset-schema";
import type { Dataset } from "@/core/dataset";

const Body = z.object({ sessionId: z.uuid(), label: z.string().trim().max(60).optional() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { sessionId, label } = body.data;
  const [draft] = await db.select().from(datasetDrafts).where(eq(datasetDrafts.ownerSessionId, sessionId));
  if (!draft) return jsonError("Chưa có bản nháp.", 404);
  const issues = validateDataset(draft.data, datasetRefs());
  if (issues.length) return jsonError(`Bộ dữ liệu còn ${issues.length} lỗi.`, 422, { issues });
  const data = DatasetSchema.parse(draft.data) as Dataset; // đã kiểm tra: lấy bản chuẩn (bỏ trường lạ)

  const out = await db.transaction(async (tx) => {
    const [v] = await tx.insert(datasetVersions).values({ data, label: label ?? "", createdBySession: sessionId }).returning();
    const newSession = await createSessionTx(tx, v.id, data);
    await tx.update(datasetDrafts).set({ ownerSessionId: newSession, baseVersionId: v.id, updatedAt: new Date() })
      .where(eq(datasetDrafts.id, draft.id));
    return { sessionId: newSession, versionId: v.id };
  });
  return Response.json(out);
}
