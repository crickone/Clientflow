import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db, schema } from "@/lib/db";
import type { ImageLibraryAsset, LibraryFolder } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  classifyLibraryExtension,
  contentDispositionForLibraryFile,
  mimeTypeForLibraryFile,
  resolveLibraryUploadPolicy,
  SUPPORTED_LIBRARY_TYPES_MESSAGE,
  type LibraryCategory,
} from "@/lib/image/libraryPolicy";
import { processImageUpload } from "@/lib/image/processUpload";
import { filterEligibleRawMedia } from "@/lib/image/rawMediaHygiene";
import { probe } from "@/lib/video/ffmpeg";

const LIBRARY_ROOT = path.join(process.cwd(), "data", "image-library");

export class LibraryFolderError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export class LibraryPolicyError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * @internal Reserved for test fixtures and internal lib/image staging only.
 * Production code outside lib/image must use ingestLibraryFile() and
 * resolveOwnedLibraryFile() instead of touching the shared directory directly.
 */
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

function isSafePlainFilename(filename: string): boolean {
  if (!filename || filename.length > 255) return false;
  if (filename.includes("/") || filename.includes("\\") || filename.includes("\0")) return false;
  if (filename === "." || filename === "..") return false;
  return path.basename(filename) === filename;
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

export function createLibraryFolder(name: string, parentId: number | null = null): LibraryFolder {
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

/**
 * Find-or-create a folder by name (case-insensitive within `parentId`, default
 * top-level). Replaces ad-hoc find-or-create folder logic across callers and
 * handles duplicate-sibling uniqueness cleanly.
 */
export function ensureLibraryFolder(
  name: string,
  parentId: number | null = null,
): LibraryFolder {
  const clean = normalizeFolderName(name);
  if (parentId != null) {
    const parent = getLibraryFolder(parentId);
    if (!parent) {
      throw new LibraryFolderError("Parent folder not found.", 404);
    }
  }
  const lower = clean.toLowerCase();
  const findExisting = () =>
    listLibraryFolders().find(
      (f) => f.parentId === parentId && f.name.toLowerCase() === lower,
    );
  const existing = findExisting();
  if (existing) return existing;
  try {
    return createLibraryFolder(clean, parentId);
  } catch (err) {
    if (err instanceof LibraryFolderError && err.status === 409) {
      const raced = findExisting();
      if (raced) return raced;
    }
    throw err;
  }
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
export function photoChoices(
  opts: { includeExcluded?: boolean; topic?: string | null; rawOnly?: boolean } = {},
): {
  id: number;
  path: string;
  focalX?: number | null;
  focalY?: number | null;
}[] {
  const images = listLibraryAssets().filter((a) => a.kind !== "video" && a.kind !== "file");
  if (opts.includeExcluded) {
    return images.map((a) => ({
      id: a.id,
      path: libraryFilePath(a.filename),
      focalX: a.focalX,
      focalY: a.focalY,
    }));
  }

  const folderPaths = buildFolderPathMap();
  const candidates = images
    .filter((a) => !a.excludeFromAi && (a.aiQuality == null || a.aiQuality >= 2))
    .map((asset) => ({
      asset,
      filename: asset.filename,
      originalName: asset.originalName,
      label: asset.label,
      category: asset.folderId != null ? folderPaths.get(asset.folderId) ?? null : null,
      aiDescription: asset.aiDescription,
      aiTags: asset.aiTags,
      aiQuality: asset.aiQuality,
      excludeFromAi: asset.excludeFromAi,
    }));

  const eligible = filterEligibleRawMedia(candidates, {
    topic: opts.topic,
    fallbackToNonExcluded: opts.rawOnly !== true,
  });

  return eligible.map(({ asset: a }) => ({
    id: a.id,
    path: libraryFilePath(a.filename),
    focalX: a.focalX,
    focalY: a.focalY,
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
): { id: number; path: string; focalX?: number | null; focalY?: number | null } | null {
  if (assetId != null) {
    const all = photoChoices({ includeExcluded: true });
    return all.find((p) => p.id === assetId) ?? null;
  }
  const all = photoChoices();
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
  patch: {
    label?: string | null;
    folderId?: number | null;
    excludeFromAi?: boolean;
    focalX?: number | null;
    focalY?: number | null;
  },
) {
  const existing = getLibraryAsset(id);
  if (!existing) return null;
  const values: {
    label?: string | null;
    folderId?: number | null;
    excludeFromAi?: boolean;
    focalX?: number | null;
    focalY?: number | null;
  } = {};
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
  if (patch.excludeFromAi !== undefined) {
    values.excludeFromAi = Boolean(patch.excludeFromAi);
  }
  if (patch.focalX !== undefined) {
    values.focalX =
      patch.focalX == null ? null : Math.max(0, Math.min(1, Number(patch.focalX)));
  }
  if (patch.focalY !== undefined) {
    values.focalY =
      patch.focalY == null ? null : Math.max(0, Math.min(1, Number(patch.focalY)));
  }
  if (Object.keys(values).length === 0) return existing;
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

// ─── Unified Ingestion & Ownership Resolution ────────────────────────────────

export type IngestLibraryFileInput = (
  | { buffer: Buffer; stagedPath?: never }
  | { stagedPath: string; buffer?: never; moveStaged?: boolean }
) & {
  originalName?: string | null;
  mimeType?: string | null;
  label?: string | null;
  folderId?: number | null;
  /** Optional top-level folder name; ensures the folder exists when folderId is omitted. */
  folderName?: string | null;
  /** Filename prefix (defaults to canonical policy prefix: "img" | "vid" | "doc"). */
  prefix?: string;
  /** Run processImageUpload on raster images (JPEG/PNG/WebP). Default false. */
  optimizeImage?: boolean;
  /** Probe video dimensions via ffprobe when width/height are missing. Default false. */
  probeVideo?: boolean;
  width?: number | null;
  height?: number | null;
  /** Explicit tenant id; runs DB mutations inside runWithTenant(tenantId, ...) when set. */
  tenantId?: number;
};

/**
 * Canonical single entry point for writing a file into the Media Library.
 * Enforces the libraryPolicy allow-list (blocking .html, .svg, and unknown
 * formats), generates a server-owned filename, optionally optimizes raster
 * images or probes video dimensions, writes the DB row under the right tenant,
 * and cleans up the file on disk if DB persistence fails.
 */
export async function ingestLibraryFile(
  input: IngestLibraryFileInput,
): Promise<ImageLibraryAsset> {
  const spec = resolveLibraryUploadPolicy({
    filename: input.originalName,
    mimeType: input.mimeType,
  });
  if (!spec) {
    const label = input.mimeType || input.originalName || "unknown file";
    throw new LibraryPolicyError(
      `Unsupported file type: ${label}. Allowed: ${SUPPORTED_LIBRARY_TYPES_MESSAGE}`,
      400,
    );
  }

  const rawPrefix = (input.prefix ?? spec.prefix).replace(/[^a-z0-9_-]/gi, "");
  const prefix = rawPrefix || spec.prefix;
  const filename = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${spec.ext}`;
  const dest = path.join(libraryDir(), filename);

  let width: number | null = input.width ?? null;
  let height: number | null = input.height ?? null;
  let sizeBytes: number;
  let written = false;

  try {
    if ("buffer" in input && input.buffer !== undefined) {
      let outBuf = input.buffer;
      if (input.optimizeImage && spec.category === "image") {
        const processed = await processImageUpload(input.buffer, spec.mimeType);
        outBuf = processed.buffer;
        width = processed.width ?? width;
        height = processed.height ?? height;
      }
      fs.writeFileSync(dest, outBuf);
      written = true;
      sizeBytes = outBuf.length;
    } else {
      const stagedPath = input.stagedPath;
      if (input.moveStaged !== false) {
        try {
          fs.renameSync(stagedPath, dest);
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "EXDEV") {
            fs.copyFileSync(stagedPath, dest);
            fs.rmSync(stagedPath, { force: true });
          } else {
            throw err;
          }
        }
      } else {
        fs.copyFileSync(stagedPath, dest);
      }
      written = true;
      sizeBytes = fs.statSync(dest).size;
    }

    if (input.probeVideo && spec.category === "video" && (width == null || height == null)) {
      try {
        const p = await Promise.race([
          probe(dest),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("ffprobe timed out")), 30_000).unref(),
          ),
        ]);
        // Phone clips recorded sideways: report dimensions the way they play.
        const turned = p.rotation === 90 || p.rotation === 270;
        width = (turned ? p.height : p.width) ?? width;
        height = (turned ? p.width : p.height) ?? height;
      } catch {
        // Non-fatal: unreadable video keeps null/fallback dimensions.
      }
    }

    const persistRow = (): ImageLibraryAsset => {
      let folderId: number | null = input.folderId ?? null;
      if (folderId == null && input.folderName && input.folderName.trim()) {
        folderId = ensureLibraryFolder(input.folderName.trim()).id;
      }
      return addLibraryAsset({
        filename,
        originalName: input.originalName?.trim() || filename,
        mimeType: spec.mimeType,
        kind: spec.kind,
        sizeBytes,
        width,
        height,
        label: input.label == null ? null : input.label.trim() || null,
        folderId,
      });
    };

    return input.tenantId !== undefined
      ? runWithTenant(input.tenantId, persistRow)
      : persistRow();
  } catch (err) {
    if (written) {
      try {
        fs.rmSync(dest, { force: true });
      } catch {
        // best effort cleanup
      }
    }
    throw err;
  }
}

export interface OwnedLibraryFile {
  asset: ImageLibraryAsset;
  filePath: string;
  existsOnDisk: boolean;
  mimeType: string;
  contentDisposition: string;
  category: LibraryCategory | null;
}

export interface ResolveOwnedLibraryFileOpts {
  /**
   * Explicit tenant id for public/signed routes outside an authenticated user
   * session (executes lookup inside runWithTenant(tenantId, ...)). When omitted,
   * uses the active request/bound tenant.
   */
  tenantId?: number;
  /** When true (default), returns null if the file does not exist on disk. */
  requireDisk?: boolean;
  /** Optional DB asset kind guard ("image" | "video" | "file"). */
  kind?: "image" | "video" | "file";
}

/**
 * Single tenant-scoped ownership lookup for Media Library files.
 *
 * Because the on-disk library directory is shared across tenants, every read or
 * serve path must verify that the target tenant's own `image_library_assets`
 * table owns the requested id or plain basename before touching disk.
 */
export function resolveOwnedLibraryFile(
  ref: { id?: number; filename?: string },
  opts: ResolveOwnedLibraryFileOpts = {},
): OwnedLibraryFile | null {
  const hasId = ref.id !== undefined;
  const hasFilename = ref.filename !== undefined;
  if (!hasId && !hasFilename) return null;

  if (hasId && (!Number.isInteger(ref.id) || (ref.id as number) <= 0)) {
    return null;
  }
  if (hasFilename && (typeof ref.filename !== "string" || !isSafePlainFilename(ref.filename))) {
    return null;
  }

  const query = (): ImageLibraryAsset | null => {
    const conditions = [];
    if (hasId) conditions.push(eq(schema.imageLibraryAssets.id, ref.id!));
    if (hasFilename) conditions.push(eq(schema.imageLibraryAssets.filename, ref.filename!));
    if (opts.kind) conditions.push(eq(schema.imageLibraryAssets.kind, opts.kind));
    const whereClause = conditions.length === 1 ? conditions[0] : and(...conditions);
    return (
      db
        .select()
        .from(schema.imageLibraryAssets)
        .where(whereClause)
        .get() ?? null
    );
  };

  let asset: ImageLibraryAsset | null;
  if (opts.tenantId !== undefined) {
    if (!Number.isInteger(opts.tenantId) || opts.tenantId <= 0) return null;
    try {
      asset = runWithTenant(opts.tenantId, query);
    } catch {
      return null;
    }
  } else {
    asset = query();
  }

  if (!asset || !isSafePlainFilename(asset.filename)) return null;

  const filePath = libraryFilePath(asset.filename);
  const existsOnDisk = fs.existsSync(filePath);
  if (opts.requireDisk !== false && !existsOnDisk) {
    return null;
  }

  return {
    asset,
    filePath,
    existsOnDisk,
    mimeType: mimeTypeForLibraryFile(asset.filename),
    contentDisposition: contentDispositionForLibraryFile(asset.filename),
    category: classifyLibraryExtension(asset.filename),
  };
}
