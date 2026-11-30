import "server-only";

import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";

import { imageLibraryAssets } from "@/lib/db/schema";
import { getTenantDbById } from "@/lib/db/tenant";
import { libraryFilePath } from "@/lib/image/library";

const TYPE_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

/**
 * The library video a signed "lib-<filename>" claim names, for Meta to fetch
 * when an ad uses it: only a plain file name, only a video, and only one the
 * signing business's own library holds (the library folder is shared by every
 * business, so the row is the ownership check). Null otherwise.
 */
export function libraryVideoForToken(tenantId: number, claimed: string): { file: string; contentType: string } | null {
  const m = /^lib-([A-Za-z0-9][A-Za-z0-9._-]{0,200})$/.exec(claimed);
  if (!m || m[1] !== path.basename(m[1])) return null;
  const filename = m[1];
  const contentType = TYPE_BY_EXT[path.extname(filename).toLowerCase()];
  if (!contentType) return null;
  let row: { id: number } | undefined;
  try {
    row = getTenantDbById(tenantId)
      .select({ id: imageLibraryAssets.id })
      .from(imageLibraryAssets)
      .where(and(eq(imageLibraryAssets.filename, filename), eq(imageLibraryAssets.kind, "video")))
      .get();
  } catch {
    return null;
  }
  if (!row) return null;
  const file = libraryFilePath(filename);
  return fs.existsSync(file) ? { file, contentType } : null;
}
