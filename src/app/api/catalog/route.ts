// Danh mục hiển thị theo bộ dữ liệu của phiên (phiên dùng bộ tùy chỉnh thấy đúng chuyến, suất, địa điểm, gói của bộ đó).
import { z } from "zod";
import { readBody } from "@/core/http";
import { catalog } from "@/core/catalog";
import { datasetOfSession } from "@/core/session-data";
import { runWithDataset } from "@/core/dataset-context";

const Body = z.object({ sessionId: z.uuid() });

export async function POST(req: Request) {
  const body = await readBody(req, Body);
  if ("error" in body) return body.error;
  const { versionId, data } = await datasetOfSession(body.data.sessionId);
  return Response.json({ catalog: runWithDataset(data, catalog), datasetVersionId: versionId });
}
