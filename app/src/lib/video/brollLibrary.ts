import "server-only";

import fs from "node:fs";
import path from "node:path";

import { probe } from "@/lib/video/ffmpeg";
import {
  buildFolderPathMap,
  libraryFilePath,
  listLibraryAssets,
  resolveOwnedLibraryFile,
} from "@/lib/image/library";
import { isVideoExt, mimeTypeForLibraryFile } from "@/lib/image/libraryPolicy";

export interface LibraryClip {
  /** Media Library asset id (present for tenant Media Library clips, null/omitted for built-in clips). */
  assetId?: number | null;
  filename: string;
  /** Original uploaded filename (present for tenant Media Library clips). */
  originalName?: string | null;
  /** Operator-entered label before fallback formatting (present for tenant Media Library clips). */
  rawLabel?: string | null;
  label: string;
  /** Folder id in library_folders when filed (present for tenant Media Library clips). */
  folderId?: number | null;
  /** Optional category: real folder path, or parsed from structured labels such as "HBOT - 01". */
  category: string | null;
  sizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  /** Cached display rotation in degrees (0 / 90 / 180 / 270) from ffprobe. */
  rotation?: number;
  source: "media_library" | "builtin";
  /** Preview URL served behind auth for tenant media library clips (null for built-in clips). */
  previewUrl: string | null;
}

export interface LibraryVideoClip extends LibraryClip {
  id: number;
  assetId: number;
  originalName: string;
  rawLabel: string | null;
  folderId: number | null;
  rotation: number;
  source: "media_library";
  previewUrl: string;
}

export interface ResolvedLibraryClip {
  path: string;
  label: string;
  mimeType: string;
  source: "media_library" | "builtin";
}

interface ProbeCacheEntry {
  mtimeMs: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  rotation: number;
}

const LIBRARY_DIR = path.join(process.cwd(), "data", "broll-library");
const PROBE_CONCURRENCY = 8;
const PROBE_TIMEOUT_MS = 15_000;

// In-memory + on-disk probe cache keyed by absolute path + mtime so listing
// hundreds of library videos stays instant even right after a cold restart and
// across both B-roll browsing and Meta video ads listing.
const probeCache = new Map<string, ProbeCacheEntry>();
let diskCacheLoaded = false;

function diskCachePath(): string {
  return libraryFilePath(".broll-probe-cache.json");
}

function ensureDiskCacheLoaded(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    const file = diskCachePath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, ProbeCacheEntry>;
    for (const [k, v] of Object.entries(raw)) {
      if (
        v &&
        typeof v.mtimeMs === "number" &&
        typeof v.durationSeconds === "number" &&
        typeof v.rotation === "number"
      ) {
        probeCache.set(k, v);
      }
    }
  } catch (err) {
    console.warn("[broll-library] probe cache read skipped:", err);
  }
}

function persistDiskCache(): void {
  try {
    const obj: Record<string, ProbeCacheEntry> = {};
    for (const [k, v] of probeCache.entries()) {
      // Persist positive probe results to disk; negative entries stay in-memory
      // so fixing/replacing ffprobe or a file recovers cleanly on restart.
      if (typeof v.durationSeconds === "number") {
        obj[k] = v;
      }
    }
    const file = diskCachePath();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn("[broll-library] probe cache write skipped:", err);
  }
}

export function libraryDir(): string {
  return LIBRARY_DIR;
}

function toLabel(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
}

/**
 * Derive a clean category from a structured label like "HBOT - 01" or
 * "Lymphatic Boots - 04" (requires a trailing numeric index so ordinary titles
 * like "Black Friday - Promo reel" aren't split into fake single-item categories).
 */
export function parseClipCategory(label: string): string | null {
  const m = /^(.+?)\s*[-–—]\s*\d+(?:\b.*)?$/.exec(label.trim());
  if (!m) return null;
  const cat = m[1].trim();
  return cat.length >= 2 && cat.length <= 40 ? cat : null;
}

/**
 * Resolve a library video clip for the CURRENT tenant. Checks the tenant's own
 * Media Library DB rows first via resolveOwnedLibraryFile() (preventing
 * cross-tenant filename guessing across the shared image-library directory),
 * then falls back to built-in b-roll clips.
 */
export function resolveLibraryClip(filename: string): ResolvedLibraryClip | null {
  if (!filename) return null;
  const safeName = path.basename(filename);
  if (safeName !== filename) return null;
  if (!isVideoExt(safeName)) return null;

  // 1) Current tenant's Content Studio Media Library videos (DB-verified ownership).
  try {
    const owned = resolveOwnedLibraryFile({ filename: safeName }, { kind: "video" });
    if (owned) {
      return {
        path: owned.filePath,
        label: owned.asset.label?.trim() || owned.asset.originalName || toLabel(safeName),
        mimeType: owned.asset.mimeType || owned.mimeType,
        source: "media_library",
      };
    }
  } catch (err) {
    console.warn("[broll-library] tenant media lookup failed:", err);
  }

  // 2) Built-in filesystem b-roll library (data/broll-library/).
  const inBroll = path.join(LIBRARY_DIR, safeName);
  if (fs.existsSync(inBroll)) {
    return {
      path: inBroll,
      label: toLabel(safeName),
      mimeType: mimeTypeForLibraryFile(safeName),
      source: "builtin",
    };
  }

  return null;
}

export function resolveLibraryPath(filename: string): string | null {
  return resolveLibraryClip(filename)?.path ?? null;
}

async function probeCached(
  fullPath: string,
  mtimeMs: number,
  probeFn: typeof probe = probe,
): Promise<{
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  rotation: number;
  cacheMiss: boolean;
}> {
  const cached = probeCache.get(fullPath);
  if (cached && cached.mtimeMs === mtimeMs) {
    return {
      durationSeconds: cached.durationSeconds,
      width: cached.width,
      height: cached.height,
      rotation: cached.rotation,
      cacheMiss: false,
    };
  }
  try {
    const p = await Promise.race([
      probeFn(fullPath),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("ffprobe timed out")), PROBE_TIMEOUT_MS).unref(),
      ),
    ]);
    const rotation = typeof p.rotation === "number" && Number.isFinite(p.rotation) ? p.rotation : 0;
    const turned = rotation === 90 || rotation === 270;
    const width = turned ? p.height : p.width;
    const height = turned ? p.width : p.height;
    const durationSeconds = p.durationSeconds > 0 ? p.durationSeconds : null;
    probeCache.set(fullPath, {
      mtimeMs,
      durationSeconds,
      width,
      height,
      rotation,
    });
    return {
      durationSeconds,
      width,
      height,
      rotation,
      cacheMiss: durationSeconds != null,
    };
  } catch (err) {
    console.warn(`[broll-library] probe failed for ${path.basename(fullPath)}:`, err);
    probeCache.set(fullPath, {
      mtimeMs,
      durationSeconds: null,
      width: null,
      height: null,
      rotation: 0,
    });
    return { durationSeconds: null, width: null, height: null, rotation: 0, cacheMiss: false };
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

export interface ListLibraryVideoClipsOpts {
  /** Cap the number of clips returned/probed (applied in newest-first DB order). */
  limit?: number;
  /** "newest" keeps newest-first DB order; "label" sorts naturally by display label. Default "label". */
  sort?: "newest" | "label";
  /** Include DB rows whose file is currently missing on disk (with null duration). Default false. */
  includeMissingDisk?: boolean;
  /** Injectable probe adapter for in-process tests. */
  probeMedia?: typeof probe;
}

/**
 * Cached, folder-aware listing of the current tenant's Media Library video clips.
 * Shared single source of truth consumed by both Content Studio B-roll pickers
 * (`listClips`) and Meta Ads video listing (`tools.ads.ts`).
 */
export async function listLibraryVideoClips(
  opts: ListLibraryVideoClipsOpts = {},
): Promise<LibraryVideoClip[]> {
  ensureDiskCacheLoaded();

  const includeMissingDisk = opts.includeMissingDisk === true;
  const folderPaths = buildFolderPathMap();
  const allVideos = listLibraryAssets().filter((a) => a.kind === "video");

  const candidates: Array<{
    asset: (typeof allVideos)[number];
    fullPath: string;
    existsOnDisk: boolean;
    sizeBytes: number;
    mtimeMs: number;
    folderPath: string | null;
  }> = [];

  for (const v of allVideos) {
    if (opts.limit != null && candidates.length >= opts.limit) break;
    const full = libraryFilePath(v.filename);
    const existsOnDisk = fs.existsSync(full);
    if (!existsOnDisk && !includeMissingDisk) continue;
    const stat = existsOnDisk ? fs.statSync(full) : null;
    candidates.push({
      asset: v,
      fullPath: full,
      existsOnDisk,
      sizeBytes: stat ? stat.size : v.sizeBytes,
      mtimeMs: stat ? stat.mtimeMs : 0,
      folderPath: v.folderId != null ? folderPaths.get(v.folderId) ?? null : null,
    });
  }

  let anyMiss = false;
  const probeFn = opts.probeMedia ?? probe;
  const clips = await mapWithConcurrency(candidates, PROBE_CONCURRENCY, async (c) => {
    const meta = c.existsOnDisk
      ? await probeCached(c.fullPath, c.mtimeMs, probeFn)
      : { durationSeconds: null, width: null, height: null, rotation: 0, cacheMiss: false };
    if (meta.cacheMiss) anyMiss = true;
    const rawLabel = c.asset.label?.trim() || null;
    const label = rawLabel || toLabel(c.asset.originalName);
    return {
      id: c.asset.id,
      assetId: c.asset.id,
      filename: c.asset.filename,
      originalName: c.asset.originalName,
      rawLabel,
      label,
      folderId: c.asset.folderId ?? null,
      category: c.folderPath ?? parseClipCategory(label),
      sizeBytes: c.sizeBytes,
      durationSeconds: meta.durationSeconds,
      width: meta.width ?? c.asset.width,
      height: meta.height ?? c.asset.height,
      rotation: meta.rotation,
      source: "media_library" as const,
      previewUrl: `/api/content-studio/image-library/file/${encodeURIComponent(c.asset.filename)}`,
    } satisfies LibraryVideoClip;
  });

  if (anyMiss) {
    persistDiskCache();
  }

  if ((opts.sort ?? "label") === "label") {
    clips.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  }

  return clips;
}

/**
 * Look up one owned Media Library video clip by asset id for the current tenant,
 * enriched with its folder path and cached ffprobe metadata.
 */
export async function getLibraryClipById(
  assetId: number,
  opts: { probeMedia?: typeof probe } = {},
): Promise<LibraryVideoClip | null> {
  const owned = resolveOwnedLibraryFile({ id: assetId }, { kind: "video" });
  if (!owned) return null;
  ensureDiskCacheLoaded();

  const stat = fs.statSync(owned.filePath);
  const meta = await probeCached(owned.filePath, stat.mtimeMs, opts.probeMedia ?? probe);
  if (meta.cacheMiss) {
    persistDiskCache();
  }

  const folderPaths = owned.asset.folderId != null ? buildFolderPathMap() : null;
  const folderPath =
    owned.asset.folderId != null ? folderPaths?.get(owned.asset.folderId) ?? null : null;
  const rawLabel = owned.asset.label?.trim() || null;
  const label = rawLabel || toLabel(owned.asset.originalName);

  return {
    id: owned.asset.id,
    assetId: owned.asset.id,
    filename: owned.asset.filename,
    originalName: owned.asset.originalName,
    rawLabel,
    label,
    folderId: owned.asset.folderId ?? null,
    category: folderPath ?? parseClipCategory(label),
    sizeBytes: stat.size,
    durationSeconds: meta.durationSeconds,
    width: meta.width ?? owned.asset.width,
    height: meta.height ?? owned.asset.height,
    rotation: meta.rotation,
    source: "media_library",
    previewUrl: `/api/content-studio/image-library/file/${encodeURIComponent(owned.asset.filename)}`,
  };
}

export async function listClips(opts: { probeMedia?: typeof probe } = {}): Promise<LibraryClip[]> {
  ensureDiskCacheLoaded();

  let mediaClips: LibraryVideoClip[] = [];
  try {
    mediaClips = await listLibraryVideoClips({
      sort: "label",
      includeMissingDisk: false,
      probeMedia: opts.probeMedia,
    });
  } catch (err) {
    console.warn("[broll-library] media library merge failed:", err);
  }

  const seen = new Set(mediaClips.map((c) => c.filename));
  const builtinCandidates: Array<{
    filename: string;
    label: string;
    fullPath: string;
    sizeBytes: number;
    mtimeMs: number;
  }> = [];

  // Optional built-in b-roll directory (data/broll-library/), if present.
  if (fs.existsSync(LIBRARY_DIR)) {
    const entries = fs.readdirSync(LIBRARY_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || seen.has(entry.name)) continue;
      if (!isVideoExt(entry.name)) continue;
      const full = path.join(LIBRARY_DIR, entry.name);
      const stat = fs.statSync(full);
      builtinCandidates.push({
        filename: entry.name,
        label: toLabel(entry.name),
        fullPath: full,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    }
  }

  let anyMiss = false;
  const probeFn = opts.probeMedia ?? probe;
  const builtinClips = await mapWithConcurrency(builtinCandidates, PROBE_CONCURRENCY, async (c) => {
    const meta = await probeCached(c.fullPath, c.mtimeMs, probeFn);
    if (meta.cacheMiss) anyMiss = true;
    return {
      assetId: null,
      filename: c.filename,
      originalName: null,
      rawLabel: null,
      label: c.label,
      folderId: null,
      category: parseClipCategory(c.label),
      sizeBytes: c.sizeBytes,
      durationSeconds: meta.durationSeconds,
      width: meta.width,
      height: meta.height,
      rotation: meta.rotation,
      source: "builtin" as const,
      previewUrl: null,
    } satisfies LibraryClip;
  });

  if (anyMiss) {
    persistDiskCache();
  }

  builtinClips.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  // Show tenant's Media Library clips first (natural numeric order), then built-in clips.
  return [...mediaClips, ...builtinClips];
}
