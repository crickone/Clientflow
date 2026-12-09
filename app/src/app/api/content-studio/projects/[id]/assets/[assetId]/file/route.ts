import { guard } from "@/lib/api/guard";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { streamMediaRangeResponse } from "@/lib/api/rangeStream";
import { uploadDir } from "@/lib/video/projects";
import { isAssetReady } from "@/lib/video/readyAssets";

export const dynamic = "force-dynamic";

/**
 * Serve a single project asset (the main clip or any B-roll) to the browser
 * so the timeline editor can scrub it. Supports HTTP range requests so the
 * <video> element can seek without re-downloading.
 */
export async function GET(
  req: Request,
  props: { params: Promise<{ id: string; assetId: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const projectId = Number(params.id);
  const assetId = Number(params.assetId);

  const asset = db
    .select()
    .from(schema.videoAssets)
    .where(
      and(
        eq(schema.videoAssets.id, assetId),
        eq(schema.videoAssets.projectId, projectId),
      ),
    )
    .get();

  if (!asset) {
    return NextResponse.json(
      { ok: false, error: "Asset not found." },
      { status: 404 },
    );
  }

  if (!isAssetReady(asset)) {
    return NextResponse.json(
      { ok: false, error: "Asset file missing on disk." },
      { status: 404 },
    );
  }

  const filePath = path.join(uploadDir(projectId), asset.filename);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json(
      { ok: false, error: "Asset file missing on disk." },
      { status: 404 },
    );
  }

  return streamMediaRangeResponse(req, filePath, {
    contentType: asset.mimeType || "video/mp4",
    cacheControl: "private, max-age=300",
  });
}
