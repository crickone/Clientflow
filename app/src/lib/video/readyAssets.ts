import "server-only";

import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import type { VideoAsset } from "@/lib/db/schema";

export type VideoAssetKind = VideoAsset["kind"];

export interface ReadyAssetLike {
  filename: string | null | undefined;
  genStatus?: string | null;
}

/**
 * Single canonical predicate determining whether a `video_assets` row is
 * backed by a finalized media file on disk and safe to inspect, stage,
 * transform, or render.
 *
 * Placeholder rows created for in-flight AI B-roll and V2V jobs carry
 * `filename === ""` and `genStatus === "generating"` (or `"failed"`). Reading
 * `path.join(projectDir, "")` resolves to the directory itself and throws
 * `EISDIR`; filtering through `isAssetReady` prevents that across staging,
 * vision analysis, planning, V2V, and rendering.
 */
export function isAssetReady(asset: ReadyAssetLike | null | undefined): boolean {
  if (!asset) return false;
  const trimmed = typeof asset.filename === "string" ? asset.filename.trim() : "";
  if (!trimmed || trimmed === "." || trimmed === "..") return false;
  if (asset.genStatus === "generating" || asset.genStatus === "failed") return false;
  return true;
}

/**
 * Filter a list of video assets down to ready clips, optionally narrowed to a
 * single kind (`"main"` or `"broll"`).
 */
export function filterReadyAssets<T extends ReadyAssetLike & { kind?: string }>(
  assets: readonly T[],
  kind?: VideoAssetKind,
): T[] {
  return assets.filter((asset) => {
    if (kind && asset.kind !== kind) return false;
    return isAssetReady(asset);
  });
}

/**
 * Fetch ready `video_assets` rows for a project in the active tenant,
 * optionally narrowed to `"main"` or `"broll"`.
 */
export function getReadyAssets(
  projectId: number,
  kind?: VideoAssetKind,
): VideoAsset[] {
  const rows = db
    .select()
    .from(schema.videoAssets)
    .where(eq(schema.videoAssets.projectId, projectId))
    .all();
  return filterReadyAssets(rows, kind);
}
