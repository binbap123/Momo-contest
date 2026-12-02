// Bản nháp bộ dữ liệu của một phiên (trang Thiết kế dữ liệu). Chỉ phiên sở hữu đọc/sửa được.
// POST: đọc (chưa có thì tạo từ bộ dữ liệu phiên đang dùng). PUT: lưu nháp (cho phép còn lỗi), hoặc bắt đầu lại từ
// bộ của phiên / bộ mặc định. Không đụng phiên bản đã xuất bản.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { datasetDrafts, sessions } from "@/db/schema";
import { jsonError, readBody } from "@/core/http";
import { cloneDataset, DEFAULT_DATASET, type Dataset } from "@/core/dataset";
import { datasetOfSession } from "@/core/session-data";
import { datasetRefs } from "@/core/dataset-refs";
import { validateDataset } from "@/core/dataset-schema";

/** Khung tối thiểu để lưu nháp (nội dung từng bản ghi được kiểm tra đầy đủ khi xuất bản). */
const arr = z.array(z.record(z.string(), z.unknown())).max(500);
const DraftShape = z.object({
  bus: z.object({ cities: arr, trips: arr }), movie: z.object({ movies: arr, shows: arr, combos: arr }),
  utility: z.object({ places: arr, bills: arr }), mobile: z.object({ packages: arr, contacts: arr, subscribers: arr }),
  disabled: z.array(z.string().max(120)).max(2000).optional(),
});
const MAX_BYTES = 1_500_000;

async function sessionExists(sessionId: string) {
  const [s] = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, sessionId));
  return !!s;
}

async function readDraft(sessionId: string) {
  const [d] = await db.select().from(datasetDrafts).where(eq(datasetDrafts.ownerSessionId, sessionId));
  return d;
}

function payload(row: typeof datasetDrafts.$inferSelect, sessionVersionId: string | null) {
  const refs = datasetRefs();
  return { data: row.data, baseVersionId: row.baseVersionId, sessionVersionId, updatedAt: row.updatedAt,
    issues: validateDataset(row.data, refs), refs };
}

export async function POST(req: Request) {
  const body = await readBody(req, z.object({ sessionId: z.uuid() }));
  if ("error" in body) return body.error;
  const { sessionId } = body.data;
  if (!(await sessionExists(sessionId))) return jsonError("Không tìm thấy phiên thử nghiệm.", 404);
  const { versionId, data } = await datasetOfSession(sessionId);
  let row = await readDraft(sessionId);
  if (!row) {
    [row] = await db.insert(datasetDrafts).values({ ownerSessionId: sessionId, baseVersionId: versionId, data: cloneDataset(data) })
      .onConflictDoNothing().returning();
    row ??= await readDraft(sessionId);
  }
  return Response.json(payload(row!, versionId));
}

const Put = z.object({ sessionId: z.uuid(), data: z.unknown().optional(), reset: z.enum(["session", "default"]).optional() });

export async function PUT(req: Request) {
  const raw = await req.text();
  if (raw.length > MAX_BYTES) return jsonError("Bộ dữ liệu quá lớn.", 413);
  const body = await readBody(new Request(req.url, { method: "PUT", body: raw, headers: { "content-type": "application/json" } }), Put);
  if ("error" in body) return body.error;
  const { sessionId, reset } = body.data;
  if (!(await sessionExists(sessionId))) return jsonError("Không tìm thấy phiên thử nghiệm.", 404);
  const { versionId, data: sessionData } = await datasetOfSession(sessionId);
  let data: Dataset;
  if (reset) data = cloneDataset(reset === "default" ? DEFAULT_DATASET : sessionData);
  else {
    const shape = DraftShape.safeParse(body.data.data);
    if (!shape.success) return jsonError("Bản nháp thiếu khung dữ liệu.", 400, { issues: shape.error.issues.map((i) => i.path.join(".")) });
    data = shape.data as unknown as Dataset;
  }
  const values = { data, updatedAt: new Date(), ...(reset ? { baseVersionId: reset === "default" ? null : versionId } : {}) };
  const [row] = await db.insert(datasetDrafts).values({ ownerSessionId: sessionId, baseVersionId: versionId, ...values })
    .onConflictDoUpdate({ target: datasetDrafts.ownerSessionId, set: values }).returning();
  return Response.json(payload(row, versionId));
}
