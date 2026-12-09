import "server-only";

import fs from "node:fs";
import path from "node:path";

import { probe } from "@/lib/video/ffmpeg";
import { libraryFilePath, listLibraryAssets } from "@/lib/image/library";

export interface LibraryClip {
  filename: string;
  label: string;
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

const LIBRARY_DIR = path.join(process.cwd(), "data", "broll-library");
const ALLOWED_EXT = new Set([".mp4", ".mov", ".webm", ".m4v", ".mkv"]);

// Cache probe results so repeated list calls don't reprobe every video.
// Keyed by absolute path + mtime so updated files re-probe automatically.
const probeCache = new Map<
  string,
  { mtimeMs: number; durationSeconds: number; width: number | null; height: number | null }
>();

export function libraryDir(): string {
  return LIBRARY_DIR;
}

function toLabel(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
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
): Promise<{ durationSeconds: number | null; width: number | null; height: number | null }> {
  const cached = probeCache.get(fullPath);
  if (cached && cached.mtimeMs === mtimeMs) {
    return {
      durationSeconds: cached.durationSeconds,
      width: cached.width,
      height: cached.height,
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
    };
  } catch (err) {
    console.warn(`[broll-library] probe failed for ${path.basename(fullPath)}:`, err);
    return { durationSeconds: null, width: null, height: null };
  }
}

export async function listClips(): Promise<LibraryClip[]> {
  const clips: LibraryClip[] = [];
  const seen = new Set<string>();

  // 1) Videos uploaded to this tenant's Content Studio Media Library (primary source).
  // Always scanned even when the legacy data/broll-library directory does not exist.
  try {
    const videos = listLibraryAssets().filter((a) => a.kind === "video");
    for (const v of videos) {
      const full = libraryFilePath(v.filename);
      if (!fs.existsSync(full)) continue;
      seen.add(v.filename);
      const stat = fs.statSync(full);
      const meta = await probeCached(full, stat.mtimeMs);
      clips.push({
        filename: v.filename,
        label: v.label?.trim() || toLabel(v.originalName),
        sizeBytes: stat.size,
        durationSeconds: meta.durationSeconds,
        width: meta.width ?? v.width,
        height: meta.height ?? v.height,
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
      const meta = await probeCached(full, stat.mtimeMs);
      clips.push({
        filename: entry.name,
        label: toLabel(entry.name),
        sizeBytes: stat.size,
        durationSeconds: meta.durationSeconds,
        width: meta.width,
        height: meta.height,
        source: "builtin",
        previewUrl: null,
      });
    }
  }

  // Show tenant's Media Library clips first (newest/alphabetical), then built-in clips.
  clips.sort((a, b) => {
    if (a.source !== b.source) return a.source === "media_library" ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  return clips;
}
