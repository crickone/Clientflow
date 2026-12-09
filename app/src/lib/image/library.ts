import "server-only";

import fs from "node:fs";
import path from "node:path";
import { db, schema } from "@/lib/db";
import { desc, eq, inArray } from "drizzle-orm";

const LIBRARY_ROOT = path.join(process.cwd(), "data", "image-library");

export class LibraryFolderError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function libraryDir(): string {
  if (!fs.existsSync(LIBRARY_ROOT)) {
    fs.mkdirSync(LIBRARY_ROOT, { recursive: true });
  }
  return LIBRARY_ROOT;
}

export function libraryFilePath(filename: string): string {
  // Block path traversal — only accept basenames.
  const safe = path.basename(filename);
  return path.join(libraryDir(), safe);
}

// ─── Folders ──────────────────────────────────────────────────────────────────

function normalizeFolderName(raw: string): string {
  const cleaned = raw.replace(/[/\\]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    throw new LibraryFolderError("Folder name is required.", 400);
  }
  if (cleaned.length > 80) {
    throw new LibraryFolderError("Folder name must be 80 characters or fewer.", 400);
  }
  return cleaned;
}

export function listLibraryFolders() {
  const rows = db.select().from(schema.libraryFolders).all();
  rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return rows;
}

export function getLibraryFolder(id: number) {
  return (
    db
      .select()
      .from(schema.libraryFolders)
      .where(eq(schema.libraryFolders.id, id))
      .get() ?? null
  );
}

/**
 * Build a map from folder id -> human-readable path (e.g. "B-roll / HBOT").
 * Guards against corrupted parent cycles defensively.
 */
export function buildFolderPathMap(
  folders: Array<{ id: number; name: string; parentId: number | null }> = listLibraryFolders(),
): Map<number, string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const paths = new Map<number, string>();
  for (const f of folders) {
    const parts: string[] = [];
    const seen = new Set<number>();
    let cur: { id: number; name: string; parentId: number | null } | undefined = f;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur.name);
      cur = cur.parentId != null ? byId.get(cur.parentId) : undefined;
    }
    paths.set(f.id, parts.join(" / "));
  }
  return paths;
}

function assertNoDuplicateSibling(
  name: string,
  parentId: number | null,
  excludeId?: number,
) {
  const lower = name.toLowerCase();
  const siblings = listLibraryFolders().filter(
    (f) => f.parentId === parentId && f.id !== excludeId,
  );
  if (siblings.some((s) => s.name.toLowerCase() === lower)) {
    throw new LibraryFolderError(`A folder named "${name}" already exists here.`, 409);
  }
}

export function createLibraryFolder(name: string, parentId: number | null = null) {
  const clean = normalizeFolderName(name);
  if (parentId != null) {
    const parent = getLibraryFolder(parentId);
    if (!parent) {
      throw new LibraryFolderError("Parent folder not found.", 404);
    }
  }
  assertNoDuplicateSibling(clean, parentId);
  const [row] = db
    .insert(schema.libraryFolders)
    .values({ name: clean, parentId })
    .returning()
    .all();
  return row;
}

export function updateLibraryFolder(
  id: number,
  patch: { name?: string; parentId?: number | null },
) {
  const existing = getLibraryFolder(id);
  if (!existing) {
    throw new LibraryFolderError("Folder not found.", 404);
  }
  const nextName = patch.name !== undefined ? normalizeFolderName(patch.name) : existing.name;
  const nextParentId = patch.parentId !== undefined ? patch.parentId : existing.parentId;

  if (nextParentId !== null) {
    if (nextParentId === id) {
      throw new LibraryFolderError("A folder cannot be moved into itself.", 400);
    }
    const all = listLibraryFolders();
    const byId = new Map(all.map((f) => [f.id, f]));
    if (!byId.has(nextParentId)) {
      throw new LibraryFolderError("Destination folder not found.", 404);
    }
    // Prevent cycle: walk ancestors of nextParentId.
    const seen = new Set<number>();
    let cur: number | null = nextParentId;
    while (cur != null && !seen.has(cur)) {
      if (cur === id) {
        throw new LibraryFolderError("Cannot move a folder into one of its own subfolders.", 400);
      }
      seen.add(cur);
      cur = byId.get(cur)?.parentId ?? null;
    }
  }

  assertNoDuplicateSibling(nextName, nextParentId, id);

  const [updated] = db
    .update(schema.libraryFolders)
    .set({ name: nextName, parentId: nextParentId })
    .where(eq(schema.libraryFolders.id, id))
    .returning()
    .all();
  return updated;
}

/**
 * Delete a folder without deleting any media inside it: assets and direct
 * subfolders are moved safely up to the deleted folder's parent (or Unfiled).
 */
export function deleteLibraryFolder(id: number): { promotedToParentId: number | null } {
  const existing = getLibraryFolder(id);
  if (!existing) {
    throw new LibraryFolderError("Folder not found.", 404);
  }
  const targetParent = existing.parentId;
  db.update(schema.imageLibraryAssets)
    .set({ folderId: targetParent })
    .where(eq(schema.imageLibraryAssets.folderId, id))
    .run();
  db.update(schema.libraryFolders)
    .set({ parentId: targetParent })
    .where(eq(schema.libraryFolders.parentId, id))
    .run();
  db.delete(schema.libraryFolders).where(eq(schema.libraryFolders.id, id)).run();
  return { promotedToParentId: targetParent };
}

// ─── Assets ───────────────────────────────────────────────────────────────────

export function listLibraryAssets() {
  return db
    .select()
    .from(schema.imageLibraryAssets)
    .orderBy(desc(schema.imageLibraryAssets.createdAt))
    .all();
}

export function getLibraryAsset(id: number) {
  return (
    db
      .select()
      .from(schema.imageLibraryAssets)
      .where(eq(schema.imageLibraryAssets.id, id))
      .get() ?? null
  );
}

/**
 * The tenant's photographs, as the renderer wants them: an id and a path.
 *
 * Videos are excluded -- a designed slide embeds a still. The id travels with
 * the path so a slide can RECORD which photograph it used, which is what makes
 * re-rendering one stable and re-photographing it possible. Every caller goes
 * through here so they cannot drift apart: they did, and the result was a
 * seven-slide set with `listLibraryAssets()[0]` on every photo slide.
 */
export function photoChoices(): { id: number; path: string }[] {
  return listLibraryAssets()
    .filter((a: { kind?: string | null }) => a.kind !== "video" && a.kind !== "file")
    .map((a: { id: number; filename: string }) => ({
      id: a.id,
      path: libraryFilePath(a.filename),
    }));
}

/**
 * One photograph by asset id, or the first available when NO id was asked for.
 *
 * An id that does not resolve returns null rather than the library's first
 * photograph. It used to fall through to `all[0]`, which answered a different
 * question than the caller asked: a slide whose background_asset_id pointed at
 * a deleted asset re-rendered with an arbitrary picture after a one-word text
 * edit. The redesign route carries a hand-written pre-check that exists solely
 * to defend against that fallback; slide-text did not, and paid for it.
 *
 * Asking with no id is still a real question ("any photograph") and still
 * answers `all[0]`.
 */
export function photoChoiceFor(
  assetId: number | null | undefined,
): { id: number; path: string } | null {
  const all = photoChoices();
  if (assetId != null) return all.find((p) => p.id === assetId) ?? null;
  return all[0] ?? null;
}

export function addLibraryAsset(input: {
  filename: string;
  originalName: string;
  mimeType: string;
  kind?: "image" | "video" | "file";
  sizeBytes: number;
  width: number | null;
  height: number | null;
  label: string | null;
  folderId?: number | null;
}) {
  const folderId =
    input.folderId != null && getLibraryFolder(input.folderId) ? input.folderId : null;
  const [row] = db
    .insert(schema.imageLibraryAssets)
    .values({ ...input, folderId })
    .returning()
    .all();
  return row;
}

export function updateLibraryAsset(
  id: number,
  patch: { label?: string | null; folderId?: number | null },
) {
  const existing = getLibraryAsset(id);
  if (!existing) return null;
  const values: { label?: string | null; folderId?: number | null } = {};
  if (patch.label !== undefined) {
    const trimmed = patch.label === null ? null : patch.label.trim() || null;
    values.label = trimmed;
  }
  if (patch.folderId !== undefined) {
    if (patch.folderId !== null && !getLibraryFolder(patch.folderId)) {
      throw new LibraryFolderError("Destination folder not found.", 404);
    }
    values.folderId = patch.folderId;
  }
  const [updated] = db
    .update(schema.imageLibraryAssets)
    .set(values)
    .where(eq(schema.imageLibraryAssets.id, id))
    .returning()
    .all();
  return updated ?? existing;
}

export function moveLibraryAssets(assetIds: number[], folderId: number | null): number {
  const cleanIds = Array.from(
    new Set(assetIds.filter((n) => Number.isInteger(n) && n > 0)),
  );
  if (cleanIds.length === 0) return 0;
  if (folderId !== null && !getLibraryFolder(folderId)) {
    throw new LibraryFolderError("Destination folder not found.", 404);
  }
  const result = db
    .update(schema.imageLibraryAssets)
    .set({ folderId })
    .where(inArray(schema.imageLibraryAssets.id, cleanIds))
    .run();
  return result.changes;
}

export function deleteLibraryAsset(id: number) {
  const row = getLibraryAsset(id);
  if (!row) return;
  const filePath = libraryFilePath(row.filename);
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (err) {
    console.warn(`[image-library] couldn't delete ${filePath}:`, err);
  }
  db.delete(schema.imageLibraryAssets)
    .where(eq(schema.imageLibraryAssets.id, id))
    .run();
}
