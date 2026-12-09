import "server-only";

import fs from "node:fs";
import path from "node:path";

import { probe } from "@/lib/video/ffmpeg";
import {
  buildFolderPathMap,
  libraryDir as mediaLibraryDir,
  libraryFilePath,
  listLibraryAssets,
} from "@/lib/image/library";

export interface LibraryClip {
  filename: string;
  label: string;
  /** Optional category parsed from structured labels such as "HBOT - 01". */
  category: string | null;
  sizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  source: "media_library" | "builtin";
  /** Preview URL served behind auth for tenant media library clips (null for built-in clips). */
  previewUrl: string | null;
}

export interface ResolvedLibraryClip {
  path: string;
  label: string;
  mimeType: string;
  source: "media_library" | "builtin";
}

interface ProbeCacheEntry {
  mtimeMs: number;
  durationSeconds: number;
  width: number | null;
  height: number | null;
}

const LIBRARY_DIR = path.join(process.cwd(), "data", "broll-library");
const ALLOWED_EXT = new Set([".mp4", ".mov", ".webm", ".m4v", ".mkv"]);
const PROBE_CONCURRENCY = 8;

// In-memory + on-disk probe cache keyed by absolute path + mtime so listing
// hundreds of library videos stays instant even right after a cold restart.
const probeCache = new Map<string, ProbeCacheEntry>();
let diskCacheLoaded = false;

function diskCachePath(): string {
  return path.join(mediaLibraryDir(), ".broll-probe-cache.json");
}

function ensureDiskCacheLoaded(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    const file = diskCachePath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, ProbeCacheEntry>;
    for (const [k, v] of Object.entries(raw)) {
      if (v && typeof v.mtimeMs === "number" && typeof v.durationSeconds === "number") {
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
    for (const [k, v] of probeCache.entries()) obj[k] = v;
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

function mimeForExt(ext: string): string {
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".webm") return "video/webm";
  if (ext === ".m4v") return "video/x-m4v";
  if (ext === ".mkv") return "video/x-matroska";
  return "video/mp4";
}

/**
 * Resolve a library video clip for the CURRENT tenant. Checks the tenant's own
 * Media Library DB rows first (preventing cross-tenant filename guessing across
 * the shared image-library directory), then falls back to built-in b-roll clips.
 */
export function resolveLibraryClip(filename: string): ResolvedLibraryClip | null {
  if (!filename) return null;
  const safeName = path.basename(filename);
  if (safeName !== filename) return null;
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) return null;

  // 1) Current tenant's Content Studio Media Library videos (DB-verified ownership).
  try {
    const match = listLibraryAssets().find(
      (a) => a.kind === "video" && a.filename === safeName,
    );
    if (match) {
      const full = libraryFilePath(match.filename);
      if (fs.existsSync(full)) {
        return {
          path: full,
          label: match.label?.trim() || match.originalName || toLabel(safeName),
          mimeType: match.mimeType || mimeForExt(ext),
          source: "media_library",
        };
      }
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
      mimeType: mimeForExt(ext),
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
): Promise<{
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  cacheMiss: boolean;
}> {
  const cached = probeCache.get(fullPath);
  if (cached && cached.mtimeMs === mtimeMs) {
    return {
      durationSeconds: cached.durationSeconds,
      width: cached.width,
      height: cached.height,
      cacheMiss: false,
    };
  }
  try {
    const p = await probe(fullPath);
    probeCache.set(fullPath, {
      mtimeMs,
      durationSeconds: p.durationSeconds,
      width: p.width,
      height: p.height,
    });
    return {
      durationSeconds: p.durationSeconds,
      width: p.width,
      height: p.height,
      cacheMiss: true,
    };
  } catch (err) {
    console.warn(`[broll-library] probe failed for ${path.basename(fullPath)}:`, err);
    return { durationSeconds: null, width: null, height: null, cacheMiss: false };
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

interface CandidateClip {
  filename: string;
  label: string;
  folderPath: string | null;
  fullPath: string;
  sizeBytes: number;
  mtimeMs: number;
  fallbackWidth: number | null;
  fallbackHeight: number | null;
  source: "media_library" | "builtin";
  previewUrl: string | null;
}

export async function listClips(): Promise<LibraryClip[]> {
  ensureDiskCacheLoaded();

  const candidates: CandidateClip[] = [];
  const seen = new Set<string>();

  // 1) Videos uploaded to this tenant's Content Studio Media Library (primary source).
  // Always scanned even when the legacy data/broll-library directory does not exist.
  try {
    const folderPaths = buildFolderPathMap();
    const videos = listLibraryAssets().filter((a) => a.kind === "video");
    for (const v of videos) {
      const full = libraryFilePath(v.filename);
      if (!fs.existsSync(full)) continue;
      seen.add(v.filename);
      const stat = fs.statSync(full);
      candidates.push({
        filename: v.filename,
        label: v.label?.trim() || toLabel(v.originalName),
        folderPath: v.folderId != null ? folderPaths.get(v.folderId) ?? null : null,
        fullPath: full,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        fallbackWidth: v.width,
        fallbackHeight: v.height,
        source: "media_library",
        previewUrl: `/api/content-studio/image-library/file/${encodeURIComponent(v.filename)}`,
      });
    }
  } catch (err) {
    console.warn("[broll-library] media library merge failed:", err);
  }

  // 2) Optional built-in b-roll directory (data/broll-library/), if present.
  if (fs.existsSync(LIBRARY_DIR)) {
    const entries = fs.readdirSync(LIBRARY_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || seen.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXT.has(ext)) continue;
      const full = path.join(LIBRARY_DIR, entry.name);
      const stat = fs.statSync(full);
      candidates.push({
        filename: entry.name,
        label: toLabel(entry.name),
        folderPath: null,
        fullPath: full,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        fallbackWidth: null,
        fallbackHeight: null,
        source: "builtin",
        previewUrl: null,
      });
    }
  }

  let anyMiss = false;
  const clips = await mapWithConcurrency(candidates, PROBE_CONCURRENCY, async (c) => {
    const meta = await probeCached(c.fullPath, c.mtimeMs);
    if (meta.cacheMiss) anyMiss = true;
    return {
      filename: c.filename,
      label: c.label,
      category: c.folderPath ?? parseClipCategory(c.label),
      sizeBytes: c.sizeBytes,
      durationSeconds: meta.durationSeconds,
      width: meta.width ?? c.fallbackWidth,
      height: meta.height ?? c.fallbackHeight,
      source: c.source,
      previewUrl: c.previewUrl,
    } satisfies LibraryClip;
  });

  if (anyMiss) {
    persistDiskCache();
  }

  // Show tenant's Media Library clips first (natural numeric order), then built-in clips.
  clips.sort((a, b) => {
    if (a.source !== b.source) return a.source === "media_library" ? -1 : 1;
    return a.label.localeCompare(b.label, undefined, { numeric: true });
  });
  return clips;
}
