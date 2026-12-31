/**
 * Pure parser, catalog formatter, and real-photo matcher for the Content Studio
 * image library vision index. Zero runtime/DB imports so it can be unit-tested
 * directly without a database or network.
 */

import {
  filterEligibleRawMedia,
  isGeneratedExportFilename,
} from "./rawMediaHygiene";

export interface PhotoVisionMetadata {
  description: string;
  tags: string[];
  focalX: number;
  focalY: number;
  quality: number;
}

export interface PhotoCatalogAsset {
  id: number;
  filename: string;
  originalName: string;
  kind: string;
  label: string | null;
  folderId: number | null;
  width: number | null;
  height: number | null;
  aiDescription: string | null;
  aiTags: string | null;
  focalX: number | null;
  focalY: number | null;
  aiQuality: number | null;
  excludeFromAi: boolean;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function parseAiTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((t) => String(t).trim().toLowerCase())
      .filter((t) => t.length > 0 && t.length <= 40)
      .slice(0, 12);
  } catch {
    return [];
  }
}

/**
 * Extract structured vision metadata from Claude Haiku's JSON response.
 */
export function parsePhotoVisionJson(raw: string): PhotoVisionMetadata | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }

  const description =
    typeof obj.description === "string" ? obj.description.replace(/\s+/g, " ").trim().slice(0, 220) : "";
  if (!description) return null;

  const rawTags = Array.isArray(obj.tags) ? obj.tags : [];
  const tags = Array.from(
    new Set(
      rawTags
        .map((t) => String(t).trim().toLowerCase().replace(/[^a-z0-9 -]/g, ""))
        .filter((t) => t.length >= 2 && t.length <= 32),
    ),
  ).slice(0, 10);

  const fx = typeof obj.focalX === "number" && Number.isFinite(obj.focalX) ? obj.focalX : 0.5;
  const fy = typeof obj.focalY === "number" && Number.isFinite(obj.focalY) ? obj.focalY : 0.45;
  const q = typeof obj.quality === "number" && Number.isFinite(obj.quality) ? Math.round(obj.quality) : 3;

  return {
    description,
    tags,
    focalX: Number(clamp(fx, 0.05, 0.95).toFixed(2)),
    focalY: Number(clamp(fy, 0.05, 0.95).toFixed(2)),
    quality: clamp(q, 1, 5),
  };
}

function orientationLabel(width: number | null, height: number | null): string {
  if (!width || !height) return "photo";
  const r = width / height;
  if (r >= 1.18) return "landscape";
  if (r <= 0.85) return "portrait";
  return "square";
}

export interface EligibleLibraryPhotoOptions {
  folderPaths?: Map<number, string>;
  topic?: string | null;
  preferredFolder?: string | null;
  /** Default true: fall back to non-excluded quality >= 2 photos only when a tiny library has zero clean raw photos. */
  fallbackToNonExcluded?: boolean;
}

/**
 * Select unindexed non-excluded library assets eligible for opportunistic
 * Haiku vision tagging, automatically skipping Adonis-generated export
 * filenames (`reel-*`, `post-*`, `sandbox-*`, etc.) so credits are spent only
 * on real uploaded media.
 */
export function selectAssetsToIndex<
  T extends {
    filename: string;
    kind: string;
    excludeFromAi: boolean;
    aiIndexedAt: Date | number | null;
  },
>(
  assets: readonly T[],
  opts: { limit?: number; includeVideos?: boolean } = {},
): T[] {
  const limit = opts.limit ?? 12;
  const includeVideos = Boolean(opts.includeVideos);
  const candidates = assets.filter(
    (a) =>
      !a.excludeFromAi &&
      a.aiIndexedAt == null &&
      !isGeneratedExportFilename(a.filename),
  );
  return includeVideos
    ? [
        ...candidates.filter((a) => a.kind === "video"),
        ...candidates.filter((a) => a.kind === "image"),
      ].slice(0, limit)
    : candidates.filter((a) => a.kind === "image").slice(0, limit);
}

/**
 * Filter library assets to real, usable, non-excluded raw photographs sorted by
 * usability quality (indexed high-quality shots first). Applies the canonical
 * `Media library` raw-media hygiene seam (blocking generated exports, finished
 * ad folders, baked-text graphics, and off-season holiday photos).
 */
export function eligibleLibraryPhotos<T extends PhotoCatalogAsset>(
  assets: T[],
  opts: EligibleLibraryPhotoOptions = {},
): T[] {
  const folderPaths = opts.folderPaths;
  const photoPool = assets.filter(
    (a) =>
      a.kind !== "video" &&
      a.kind !== "file" &&
      !a.excludeFromAi &&
      (a.aiQuality == null || a.aiQuality >= 2),
  );
  const enriched = photoPool.map((asset) => ({
    asset,
    filename: asset.filename,
    originalName: asset.originalName,
    label: asset.label,
    category:
      asset.folderId != null && folderPaths
        ? folderPaths.get(asset.folderId) ?? null
        : null,
    aiDescription: asset.aiDescription,
    aiTags: asset.aiTags,
    aiQuality: asset.aiQuality,
    excludeFromAi: asset.excludeFromAi,
  }));
  const clean = filterEligibleRawMedia(enriched, {
    topic: opts.topic,
    preferredFolder: opts.preferredFolder,
    fallbackToNonExcluded: opts.fallbackToNonExcluded ?? true,
  }).map((entry) => entry.asset);

  return clean.sort((a, b) => {
    const aIndexed = a.aiDescription ? 1 : 0;
    const bIndexed = b.aiDescription ? 1 : 0;
    if (aIndexed !== bIndexed) return bIndexed - aIndexed;
    const aq = a.aiQuality ?? 3;
    const bq = b.aiQuality ?? 3;
    if (aq !== bq) return bq - aq;
    return b.id - a.id;
  });
}

/**
 * Format the tenant's real photo library for the creative director prompt so
 * the AI picks real authentic photos by exact `photoAssetId`.
 */
export function formatLibraryCatalogForBrief(
  assets: PhotoCatalogAsset[],
  folderPaths: Map<number, string> = new Map(),
  maxItems = 45,
  opts: { topic?: string | null; preferredFolder?: string | null } = {},
): string {
  const usable = eligibleLibraryPhotos(assets, {
    folderPaths,
    topic: opts.topic,
    preferredFolder: opts.preferredFolder,
  }).slice(0, maxItems);
  if (usable.length === 0) return "";

  const lines = usable.map((a) => {
    const folder = a.folderId != null ? folderPaths.get(a.folderId) : null;
    const where = folder ? `[${folder}] ` : "";
    const orient = orientationLabel(a.width, a.height);
    const qual = a.aiQuality != null ? `, q${a.aiQuality}/5` : "";
    const focal =
      a.focalX != null || a.focalY != null
        ? `, focal ${Number(a.focalX ?? 0.5).toFixed(2)},${Number(a.focalY ?? 0.5).toFixed(2)}`
        : "";
    const desc =
      a.aiDescription ||
      a.label ||
      a.originalName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
    const tags = parseAiTags(a.aiTags);
    const tagTail = tags.length > 0 ? ` | tags: ${tags.join(", ")}` : "";
    return `- #${a.id} ${where}(${orient}${qual}${focal}): ${desc}${tagTail}`;
  });

  return [
    "REAL BUSINESS PHOTO LIBRARY (ALWAYS prefer these authentic photos over AI-generated stock! Pick the exact `#id` as `photoAssetId` when a photo fits the slide):",
    ...lines,
  ].join("\n");
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "into", "about",
  "show", "showing", "photo", "image", "shot", "clean", "modern", "warm", "light",
  "room", "natural", "scene", "inside", "people", "person", "client", "session",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Deterministic fallback matcher: scores eligible non-excluded real photos
 * against a slide's topic/scene query so real library photography is matched
 * accurately without repeating the same photo across slides.
 */
export function pickBestLibraryPhoto<T extends PhotoCatalogAsset>(
  query: string,
  assets: T[],
  usedIds: Set<number>,
  folderPaths: Map<number, string> = new Map(),
  preferOrientation?: "landscape" | "portrait" | null,
  opts: { topic?: string | null; preferredFolder?: string | null } = {},
): T | null {
  const pool = eligibleLibraryPhotos(assets, {
    folderPaths,
    topic: opts.topic ?? query,
    preferredFolder: opts.preferredFolder,
  }).filter((a) => !usedIds.has(a.id));
  if (pool.length === 0) return null;

  const qTokens = tokenize(query);
  let best: T | null = null;
  let bestScore = -Infinity;

  for (const a of pool) {
    const folder = a.folderId != null ? folderPaths.get(a.folderId) ?? "" : "";
    const haystack = [
      a.aiDescription ?? "",
      parseAiTags(a.aiTags).join(" "),
      a.label ?? "",
      folder,
      a.originalName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
    ]
      .join(" ")
      .toLowerCase();

    let score = (a.aiQuality ?? 3) * 0.6;
    for (const tok of qTokens) {
      if (haystack.includes(tok)) score += 3;
    }
    if (preferOrientation) {
      const orient = orientationLabel(a.width, a.height);
      if (orient === preferOrientation) score += 1.2;
    }

    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }

  return best ?? pool[0];
}
