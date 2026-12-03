// Nạp bộ dữ liệu mẫu của phiên và chạy một request trong ngữ cảnh đó (xem core/dataset-context.ts).
// Phiên không gắn bộ dữ liệu (phiên cũ, Phiên mới) hoặc không tìm thấy -> bộ mặc định.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { datasetVersions, sessions } from "@/db/schema";
import { currentDataset, runWithDataset, type Dataset } from "./dataset-context";
import { DEFAULT_DATASET } from "./dataset";

/** Phiên bản đã xuất bản là bất biến nên giữ trong bộ nhớ theo id. */
const cache = new Map<string, Dataset>();

export async function datasetOfVersion(versionId: string | null | undefined): Promise<Dataset> {
  if (!versionId) return DEFAULT_DATASET;
  const hit = cache.get(versionId);
  if (hit) return hit;
  const [row] = await db.select({ data: datasetVersions.data }).from(datasetVersions).where(eq(datasetVersions.id, versionId));
  if (!row) return DEFAULT_DATASET;
  cache.set(versionId, row.data);
  return row.data;
}

export async function datasetOfSession(sessionId: string): Promise<{ versionId: string | null; data: Dataset }> {
  const [s] = await db.select({ v: sessions.datasetVersionId }).from(sessions).where(eq(sessions.id, sessionId));
  const versionId = s?.v ?? null;
  return { versionId, data: await datasetOfVersion(versionId) };
}

/** Chạy fn với bộ dữ liệu của phiên. Đã ở trong ngữ cảnh (gọi lồng) thì giữ ngữ cảnh hiện có. */
export async function withSessionData<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  if (currentDataset()) return fn();
  const { data } = await datasetOfSession(sessionId);
  return runWithDataset(data, fn);
}
