/**
 * Pure parser, normaliser, and vision-QA patcher for structured archetype social
 * posts. Zero runtime / DB imports so it can be unit-tested directly.
 */

import {
  SLIDE_ARCHETYPE_IDS,
  stripAiDashes,
  type ArchetypeCallout,
  type ArchetypeListItem,
  type ArchetypeMythFact,
  type ArchetypeReview,
  type ArchetypeSlideSpec,
  type SlideArchetypeId,
} from "@/lib/design/archetypes";

export interface ArtDirectedPayload {
  caption: string;
  slides: ArchetypeSlideSpec[];
}

export interface VisionQaPatch {
  slideIndex: number;
  reason?: string;
  archetype?: SlideArchetypeId;
  ground?: "dark" | "light" | "signature";
  kicker?: string;
  heading?: string;
  accentLine?: string;
  body?: string;
  stat?: string;
  statLabel?: string;
  photoSide?: "left" | "right";
  items?: ArchetypeListItem[];
  callout?: ArchetypeCallout;
  photoAssetId?: number | null;
  focalX?: number | null;
  focalY?: number | null;
  zoom?: number | null;
}

export interface VisionQaReport {
  approved: boolean;
  patches: VisionQaPatch[];
}

const VALID_ARCHETYPES = new Set<string>(SLIDE_ARCHETYPE_IDS);

function cleanStr(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== "string") return undefined;
  const s = stripAiDashes(val.replace(/\s+/g, " ").trim());
  return s ? s.slice(0, maxLen) : undefined;
}

function cleanCaption(val: unknown): string {
  if (typeof val !== "string") return "";
  return val
    .split(/\n/)
    .map((line) => stripAiDashes(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function clampOrUndef(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== "number" || !Number.isFinite(val)) return undefined;
  return Number(Math.max(min, Math.min(max, val)).toFixed(2));
}

function normalizeArchetype(raw: unknown, index: number, total: number): SlideArchetypeId {
  if (typeof raw === "string" && VALID_ARCHETYPES.has(raw)) {
    return raw as SlideArchetypeId;
  }
  if (total === 1) return "single-poster";
  if (index === 0) return "photo-poster-cover";
  if (index === total - 1) return "framed-photo-cta";
  return "dossier-callout";
}

function normalizeItems(raw: unknown, maxCount: number): ArchetypeListItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ArchetypeListItem[] = [];
  for (const entry of raw.slice(0, maxCount)) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Record<string, unknown>;
    const title = cleanStr(o.title, 90);
    const detail = cleanStr(o.detail, 220) ?? "";
    const meta = cleanStr(o.meta, 48);
    const label = cleanStr(o.label, 24);
    if (!title && !detail) continue;
    out.push({
      ...(label ? { label } : {}),
      title: title ?? detail.slice(0, 50),
      detail,
      ...(meta ? { meta } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeCallout(raw: unknown): ArchetypeCallout | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const title = cleanStr(o.title, 120);
  const body = cleanStr(o.body, 220);
  const sub = cleanStr(o.sub, 140);
  if (!body && !title) return undefined;
  return {
    ...(title ? { title } : {}),
    body: body ?? title!,
    ...(sub ? { sub } : {}),
  };
}

function normalizeMythFact(raw: unknown): ArchetypeMythFact | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const myth = cleanStr(o.myth, 220);
  const fact = cleanStr(o.fact, 260);
  if (!myth || !fact) return undefined;
  const mythLabel = cleanStr(o.mythLabel, 32);
  const factLabel = cleanStr(o.factLabel, 32);
  return {
    ...(mythLabel ? { mythLabel } : {}),
    myth,
    ...(factLabel ? { factLabel } : {}),
    fact,
  };
}

function normalizeReview(raw: unknown): ArchetypeReview | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const quote = cleanStr(o.quote, 320);
  const reviewer = cleanStr(o.reviewer, 60);
  if (!quote) return undefined;
  const source = cleanStr(o.source, 40);
  const rating =
    typeof o.rating === "number" && Number.isFinite(o.rating)
      ? Math.max(1, Math.min(5, Math.round(o.rating)))
      : 5;
  return {
    quote,
    reviewer: reviewer ?? "Google Reviewer",
    ...(source ? { source } : {}),
    rating,
  };
}

export function normalizeSlideSpec(
  raw: Record<string, unknown>,
  index: number,
  total: number,
): ArchetypeSlideSpec {
  const archetype = normalizeArchetype(raw.archetype, index, total);
  const ground =
    raw.ground === "dark" || raw.ground === "light" || raw.ground === "signature"
      ? raw.ground
      : undefined;

  const heading =
    cleanStr(raw.heading, 110) ??
    (archetype === "review-spotlight" ? "What locals say" : "Start with a plan.");
  const accentLine = cleanStr(raw.accentLine, 90);
  const kicker = cleanStr(raw.kicker, 48);
  const body = cleanStr(raw.body, 280);
  const stat = cleanStr(raw.stat, 18);
  const statLabel = cleanStr(raw.statLabel, 48);
  const photoSide =
    raw.photoSide === "left" || raw.photoSide === "right" ? raw.photoSide : undefined;

  const maxItems =
    archetype === "schedule-hours"
      ? 6
      : archetype === "side-by-side-compare"
        ? 2
        : archetype === "comparison-cards"
          ? 3
          : 4;
  const items = normalizeItems(raw.items, maxItems);
  const callout = normalizeCallout(raw.callout);
  const mythFact = normalizeMythFact(raw.mythFact);
  const review = normalizeReview(raw.review);

  const footerLeft = cleanStr(raw.footerLeft, 72);
  const footerRight = cleanStr(raw.footerRight, 72);

  const rawPhotoId = raw.photoAssetId;
  const photoAssetId =
    typeof rawPhotoId === "number" && Number.isInteger(rawPhotoId) && rawPhotoId > 0
      ? rawPhotoId
      : typeof rawPhotoId === "string" && /^\d+$/.test(rawPhotoId.trim())
        ? Number(rawPhotoId.trim())
        : null;
  const photoScene = cleanStr(raw.photoScene, 220);

  const focalX = clampOrUndef(raw.focalX, 0.05, 0.95);
  const focalY = clampOrUndef(raw.focalY, 0.05, 0.95);
  const zoom = clampOrUndef(raw.zoom, 1, 1.35);

  return {
    archetype,
    ...(ground ? { ground } : {}),
    ...(kicker ? { kicker } : {}),
    heading,
    ...(accentLine ? { accentLine } : {}),
    ...(body ? { body } : {}),
    ...(stat ? { stat } : {}),
    ...(statLabel ? { statLabel } : {}),
    ...(photoSide ? { photoSide } : {}),
    ...(items ? { items } : {}),
    ...(callout ? { callout } : {}),
    ...(mythFact ? { mythFact } : {}),
    ...(review ? { review } : {}),
    ...(footerLeft ? { footerLeft } : {}),
    ...(footerRight ? { footerRight } : {}),
    ...(photoAssetId != null ? { photoAssetId } : {}),
    ...(photoScene ? { photoScene } : {}),
    ...(focalX !== undefined ? { focalX } : {}),
    ...(focalY !== undefined ? { focalY } : {}),
    ...(zoom !== undefined ? { zoom } : {}),
  };
}

function extractTaggedJson(raw: string, tag: string): Record<string, unknown> {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = raw.match(re);
  const candidate = (match ? match[1] : raw)
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error(`Could not find JSON object inside <${tag}> response.`);
  }
  return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

/**
 * Parse `<post>...</post>` JSON emitted by the structured art-director writer.
 */
export function extractArtDirectedPayload(raw: string): ArtDirectedPayload {
  const obj = extractTaggedJson(raw, "post");
  const rawSlides = Array.isArray(obj.slides) ? obj.slides : [];
  if (rawSlides.length === 0) {
    throw new Error("The writer returned no slides.");
  }

  const slides: ArchetypeSlideSpec[] = rawSlides.map((entry, idx) =>
    normalizeSlideSpec(
      entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {},
      idx,
      rawSlides.length,
    ),
  );

  return {
    caption: cleanCaption(obj.caption),
    slides,
  };
}

/**
 * Parse `<qa>...</qa>` JSON emitted by the Vision Self-Critique pass.
 */
export function extractVisionQaReport(raw: string, slideCount: number): VisionQaReport {
  let obj: Record<string, unknown>;
  try {
    obj = extractTaggedJson(raw, "qa");
  } catch {
    return { approved: true, patches: [] };
  }

  const rawPatches = Array.isArray(obj.patches) ? obj.patches : [];
  const patches: VisionQaPatch[] = [];

  for (const item of rawPatches) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const idx = Number(o.slideIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= slideCount) continue;

    const patch: VisionQaPatch = { slideIndex: idx };
    if (typeof o.reason === "string") patch.reason = o.reason.trim().slice(0, 200);
    if (typeof o.archetype === "string" && VALID_ARCHETYPES.has(o.archetype)) {
      patch.archetype = o.archetype as SlideArchetypeId;
    }
    if (o.ground === "dark" || o.ground === "light" || o.ground === "signature") {
      patch.ground = o.ground;
    }
    const heading = cleanStr(o.heading, 110);
    if (heading) patch.heading = heading;
    if ("accentLine" in o) {
      patch.accentLine = cleanStr(o.accentLine, 90) ?? "";
    }
    if ("kicker" in o) {
      patch.kicker = cleanStr(o.kicker, 48) ?? "";
    }
    if ("body" in o) {
      patch.body = cleanStr(o.body, 280) ?? "";
    }
    if ("stat" in o) {
      patch.stat = cleanStr(o.stat, 18) ?? "";
    }
    if ("statLabel" in o) {
      patch.statLabel = cleanStr(o.statLabel, 48) ?? "";
    }
    if (o.photoSide === "left" || o.photoSide === "right") {
      patch.photoSide = o.photoSide;
    }
    if (Array.isArray(o.items)) {
      const items = normalizeItems(o.items, 6);
      if (items) patch.items = items;
    }
    if (o.callout && typeof o.callout === "object") {
      const callout = normalizeCallout(o.callout);
      if (callout) patch.callout = callout;
    }
    if ("photoAssetId" in o) {
      const pid = Number(o.photoAssetId);
      if (Number.isInteger(pid) && pid > 0) patch.photoAssetId = pid;
    }
    const fx = clampOrUndef(o.focalX, 0.05, 0.95);
    const fy = clampOrUndef(o.focalY, 0.05, 0.95);
    const z = clampOrUndef(o.zoom, 1, 1.35);
    if (fx !== undefined) patch.focalX = fx;
    if (fy !== undefined) patch.focalY = fy;
    if (z !== undefined) patch.zoom = z;

    patches.push(patch);
  }

  return {
    approved: obj.approved === true || patches.length === 0,
    patches,
  };
}

/**
 * Apply a single vision-QA patch cleanly onto an existing slide spec.
 */
export function applyVisionQaPatch(
  spec: ArchetypeSlideSpec,
  patch: VisionQaPatch,
): ArchetypeSlideSpec {
  return {
    ...spec,
    ...(patch.archetype ? { archetype: patch.archetype } : {}),
    ...(patch.ground ? { ground: patch.ground } : {}),
    ...(patch.kicker !== undefined ? { kicker: patch.kicker || undefined } : {}),
    ...(patch.heading ? { heading: patch.heading } : {}),
    ...(patch.accentLine !== undefined ? { accentLine: patch.accentLine || undefined } : {}),
    ...(patch.body !== undefined ? { body: patch.body || undefined } : {}),
    ...(patch.stat !== undefined ? { stat: patch.stat || undefined } : {}),
    ...(patch.statLabel !== undefined ? { statLabel: patch.statLabel || undefined } : {}),
    ...(patch.photoSide ? { photoSide: patch.photoSide } : {}),
    ...(patch.items ? { items: patch.items } : {}),
    ...(patch.callout ? { callout: patch.callout } : {}),
    ...(patch.photoAssetId !== undefined ? { photoAssetId: patch.photoAssetId } : {}),
    ...(patch.focalX !== undefined ? { focalX: patch.focalX } : {}),
    ...(patch.focalY !== undefined ? { focalY: patch.focalY } : {}),
    ...(patch.zoom !== undefined ? { zoom: patch.zoom } : {}),
  };
}

export function parseStoredArchetypeSpec(raw: string | null | undefined): ArchetypeSlideSpec | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || typeof obj.archetype !== "string") return null;
    if (!VALID_ARCHETYPES.has(obj.archetype)) return null;
    return normalizeSlideSpec(obj, 0, 1);
  } catch {
    return null;
  }
}
