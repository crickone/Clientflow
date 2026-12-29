/**
 * Pure brand-kit Reel Style definitions, post-to-post rotation, focal-point
 * FFmpeg crop/Ken-Burns expressions, duration-preserving `xfade` graph math,
 * and vision-indexed library catalog formatting.
 *
 * Zero runtime / DB / server-only imports so every invariant is unit-tested
 * cleanly in Node.
 */

import { stripAiDashes } from "@/lib/design/archetypes";
import type { LibraryMediaItem } from "@/lib/video/libraryReelModel";

export type ReelStyleId =
  | "editorial_film"
  | "kinetic_poster"
  | "split_explainer"
  | "framed_magazine"
  | "proof_spotlight"
  | "announcement_card";

export const REEL_STYLE_IDS: readonly ReelStyleId[] = [
  "editorial_film",
  "kinetic_poster",
  "split_explainer",
  "framed_magazine",
  "proof_spotlight",
  "announcement_card",
] as const;

export type ReelSceneVisualMode =
  | "footage"
  | "stat_card"
  | "statement_card"
  | "review_card"
  | "hours_card";

export interface ReelStyleSpec {
  id: ReelStyleId;
  label: string;
  /** FFmpeg `xfade` transition name between scenes. */
  xfadeTransition: "fade" | "smoothleft" | "slideup" | "dissolve" | "fadeblack";
  /** Overlap duration in seconds for each scene-to-scene xfade. */
  xfadeDurationSec: number;
  /** Whether scenes play inside a split/framed window rather than full-bleed. */
  frameLayout: "full_bleed" | "split_top" | "framed_window";
  /** Short creative instruction injected into the video director prompt. */
  directorGuidance: string;
}

export const REEL_STYLES: Record<ReelStyleId, ReelStyleSpec> = {
  editorial_film: {
    id: "editorial_film",
    label: "Editorial Film",
    xfadeTransition: "fade",
    xfadeDurationSec: 0.4,
    frameLayout: "full_bleed",
    directorGuidance:
      "Calm documentary editorial feel: smooth dissolves between real clips/photos with refined lower-third headline beats and an understated brand end card. Keep lines calm, human, and uncluttered.",
  },
  kinetic_poster: {
    id: "kinetic_poster",
    label: "Kinetic Poster",
    xfadeTransition: "smoothleft",
    xfadeDurationSec: 0.28,
    frameLayout: "full_bleed",
    directorGuidance:
      "High-impact athletic/editorial rhythm: snappy cuts between real footage AND include 1 full-screen `stat_card` scene (with a bold short `stat` like \"8 MAX\", \"12 MIN\", \"60 SEC\", or \"5x\" and `statLabel`) or `statement_card` mid-reel to break up footage with bold brand typography.",
  },
  split_explainer: {
    id: "split_explainer",
    label: "Split-Screen Explainer",
    xfadeTransition: "fade",
    xfadeDurationSec: 0.32,
    frameLayout: "split_top",
    directorGuidance:
      "Modern 56/44 split-screen format: crisp real footage plays cleanly in the top half while the bottom solid brand colour panel holds the step counter, short kicker, and punchy scene headline. Great for how-it-works explainers and step-by-step coaching tips.",
  },
  framed_magazine: {
    id: "framed_magazine",
    label: "Framed Magazine",
    xfadeTransition: "dissolve",
    xfadeDurationSec: 0.38,
    frameLayout: "framed_window",
    directorGuidance:
      "Luxury editorial magazine format: real footage plays inside a crisp bordered window set on the brand's clean signature/light/dark matte, with refined kicker and scene copy beneath. Keep scene text concise (5 to 11 words).",
  },
  proof_spotlight: {
    id: "proof_spotlight",
    label: "Social Proof Spotlight",
    xfadeTransition: "fade",
    xfadeDurationSec: 0.38,
    frameLayout: "full_bleed",
    directorGuidance:
      "Trust-building reel mixing real facility/session footage with 1 full-screen `review_card` beat quoting a REAL 5-star Google review verbatim from the live snapshot (populate `reviewQuote` and `reviewAuthor`). Never invent a review; if no real review is in the snapshot, use a `statement_card` instead.",
  },
  announcement_card: {
    id: "announcement_card",
    label: "Editorial Announcement",
    xfadeTransition: "fade",
    xfadeDurationSec: 0.42,
    frameLayout: "full_bleed",
    directorGuidance:
      "Warm, polished announcement or seasonal reel: atmospheric real footage with centered editorial typography beats and, if sharing specific opening times or dates, 1 crisp `hours_card` beat (`hoursRows`: array of {day, hours}).",
  },
};

export const RECENT_REEL_STYLE_LIMIT = 3;

export function isReelStyleId(val: unknown): val is ReelStyleId {
  return typeof val === "string" && (REEL_STYLE_IDS as readonly string[]).includes(val);
}

export function rememberRecentReelStyles(
  existing: readonly string[],
  added: ReelStyleId,
  limit = RECENT_REEL_STYLE_LIMIT,
): string[] {
  const out: string[] = [added];
  for (const item of existing) {
    if (!item || out.includes(item)) continue;
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

function isAnnouncementOrHoursTopic(topic: string): boolean {
  return /\b(christmas|new year|easter|bank holiday|opening hours|holiday hours|closed|open tomorrow|open today|announcement|happy christmas|merry christmas|thank you|event)\b/i.test(
    topic,
  );
}

function isReviewTopic(topic: string): boolean {
  return /\b(review|testimonial|what (our )?(clients|members|locals) say|5[- ]star|google review|member story)\b/i.test(
    topic,
  );
}

/**
 * Pick a visually distinct Reel Style for this video, respecting explicit topic
 * cues (holiday/hours or review spotlights) and rotating across recent reels
 * so consecutive videos in a business's feed never look identical.
 */
export function pickReelStyle(opts: {
  topic: string;
  venueType?: string | null;
  hasRealReviews: boolean;
  recentStyles: readonly string[];
  random?: () => number;
}): ReelStyleSpec {
  const random = opts.random ?? Math.random;

  if (isAnnouncementOrHoursTopic(opts.topic)) {
    return REEL_STYLES.announcement_card;
  }
  if (isReviewTopic(opts.topic) && opts.hasRealReviews) {
    return REEL_STYLES.proof_spotlight;
  }

  const isAthletic = opts.venueType === "gym" || opts.venueType === "gaa_club";
  const basePool: ReelStyleId[] = isAthletic
    ? [
        "kinetic_poster",
        "split_explainer",
        "editorial_film",
        "framed_magazine",
        ...(opts.hasRealReviews ? (["proof_spotlight"] as const) : []),
      ]
    : [
        "editorial_film",
        "split_explainer",
        "framed_magazine",
        "kinetic_poster",
        ...(opts.hasRealReviews ? (["proof_spotlight"] as const) : []),
      ];

  const excluded = opts.recentStyles.slice(0, RECENT_REEL_STYLE_LIMIT);
  const fresh = basePool.filter((id) => !excluded.includes(id));
  const candidates = fresh.length > 0 ? fresh : basePool;
  const idx = Math.floor(random() * candidates.length) % candidates.length;
  return REEL_STYLES[candidates[idx]];
}

// ─── Focal-point FFmpeg crop & Ken Burns expressions ─────────────────────────

function clampFocal(v: number | null | undefined, fallback = 0.5): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(0.05, Math.min(0.95, Number(v.toFixed(3))));
}

/**
 * FFmpeg `crop` X and Y expressions that centre the output window around the
 * vision-indexed subject `(focalX, focalY)`, clamped cleanly to frame bounds.
 */
export function focalCropExpressions(
  focalX?: number | null,
  focalY?: number | null,
): { xExpr: string; yExpr: string } {
  const fx = clampFocal(focalX, 0.5);
  const fy = clampFocal(focalY, 0.45);
  return {
    xExpr: `'max(0,min(iw-ow,iw*${fx}-ow/2))'`,
    yExpr: `'max(0,min(ih-oh,ih*${fy}-oh/2))'`,
  };
}

/**
 * Smooth 30fps Ken Burns `zoompan` filter expression anchored around the photo's
 * vision-indexed focal point `(focalX, focalY)` so faces and key equipment stay
 * cleanly centered throughout the pan/zoom instead of getting sliced at the edge.
 */
export function focalKenBurnsExpr(opts: {
  motion: "zoom_in" | "zoom_out" | "pan_left" | "pan_right";
  focalX?: number | null;
  focalY?: number | null;
  frames: number;
}): string {
  const fx = clampFocal(opts.focalX, 0.5);
  const fy = clampFocal(opts.focalY, 0.45);
  const f = Math.max(15, Math.round(opts.frames));

  const clampX = (expr: string) => `max(0,min(iw-iw/zoom,${expr}))`;
  const clampY = (expr: string) => `max(0,min(ih-ih/zoom,${expr}))`;
  const yCenter = clampY(`ih*${fy}-ih/zoom/2`);

  if (opts.motion === "zoom_out") {
    return `z='max(1.0,1.12-0.12*on/${f})':x='${clampX(`iw*${fx}-iw/zoom/2`)}':y='${yCenter}'`;
  }
  if (opts.motion === "pan_left") {
    const startFx = clampFocal(fx + 0.08, 0.58);
    const endFx = clampFocal(fx - 0.08, 0.42);
    return `z='1.12':x='${clampX(`iw*(${startFx}+(${(endFx - startFx).toFixed(3)})*on/${f})-iw/zoom/2`)}':y='${yCenter}'`;
  }
  if (opts.motion === "pan_right") {
    const startFx = clampFocal(fx - 0.08, 0.42);
    const endFx = clampFocal(fx + 0.08, 0.58);
    return `z='1.12':x='${clampX(`iw*(${startFx}+(${(endFx - startFx).toFixed(3)})*on/${f})-iw/zoom/2`)}':y='${yCenter}'`;
  }
  // zoom_in
  return `z='min(1.12,1.0+0.12*on/${f})':x='${clampX(`iw*${fx}-iw/zoom/2`)}':y='${yCenter}'`;
}

// ─── Exact Duration-Preserving FFmpeg `xfade` Chaining Math ──────────────────

export interface XfadePlan {
  /** Exact duration to render each individual scene MP4 (non-final scenes padded by `+fadeSec`). */
  renderDurations: number[];
  /** Chained `xfade` filter steps from `[0:v]..[N-1:v]` -> `[vout]`. */
  filters: string[];
  /** Guaranteed final assembled video duration (equals `sum(targetDurations)`!). */
  totalDurationSec: number;
  /** Effective per-transition fade duration (clamped safely for short clips). */
  fadeSec: number;
}

/**
 * Compute exact scene render durations and FFmpeg `xfade` offsets so that
 * chaining N scenes with smooth transitions preserves the EXACT voiceover &
 * caption timeline (`sum(targetDurations)`) with zero drift!
 */
export function buildXfadePlan(
  targetDurations: readonly number[],
  transition: ReelStyleSpec["xfadeTransition"],
  requestedFadeSec: number,
): XfadePlan {
  const clean = targetDurations.map((d) => Math.max(0.8, Number(d.toFixed(3))));
  const total = Number(clean.reduce((a, b) => a + b, 0).toFixed(3));
  if (clean.length <= 1) {
    return {
      renderDurations: clean,
      filters: clean.length === 1 ? ["[0:v]setsar=1,format=yuv420p[vout]"] : [],
      totalDurationSec: total,
      fadeSec: 0,
    };
  }

  const shortest = Math.min(...clean);
  const fadeSec = Number(
    Math.max(0.16, Math.min(requestedFadeSec, shortest * 0.35)).toFixed(3),
  );

  // Pad every non-final scene by +fadeSec so the overlap consumes ONLY the pad
  // and each scene boundary lands at the exact original cumulative timestamp!
  const renderDurations = clean.map((d, idx) =>
    idx < clean.length - 1 ? Number((d + fadeSec).toFixed(3)) : d,
  );

  const filters: string[] = [];
  let prevLabel = "0:v";
  let offset = 0;

  for (let i = 0; i < clean.length - 1; i++) {
    offset = Number((offset + clean[i]).toFixed(3));
    const isLast = i === clean.length - 2;
    const outLabel = isLast ? "vout" : `xf${i + 1}`;
    const tail = isLast ? ",setsar=1,format=yuv420p" : "";
    filters.push(
      `[${prevLabel}][${i + 1}:v]xfade=transition=${transition}:duration=${fadeSec.toFixed(3)}:offset=${offset.toFixed(3)}${tail}[${outLabel}]`,
    );
    prevLabel = outLabel;
  }

  return {
    renderDurations,
    filters,
    totalDurationSec: total,
    fadeSec,
  };
}

// ─── Raw Footage Hygiene Filter (No Recycled Ads, Static Text Posts, or Off-Season Clips) ─

const GENERATED_EXPORT_FILENAME_RE =
  /^(reel|sandbox|export|render|ad|carousel|post|story|slide|graphic|flyer|poster)[-_]/i;

const RECYCLED_OR_BAKED_TEXT_RE =
  /\b(baked[- ]text|graphic[- ]post|finished[- ](ad|reel|video)|text overlay|on[- ]screen text|subtitle[sd]?|caption(s|ed)?|title card|end card|social (media )?post|instagram post|thank you|thanks for|opening hours|holiday hours|price list|gift voucher|voucher graphic|flyer|poster|brochure|infographic|screenshot|promo(tional)? (graphic|ad|video)|finished ad)\b/i;

const RECYCLED_FOLDER_RE =
  /\b(finished|exports?|ads?|posts?|graphics?|flyers?|posters?|vouchers?|carousels?|stories|social posts?|campaigns?)\b/i;

const SEASONAL_GROUPS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "christmas", re: /\b(christmas|xmas|festive|santa|holiday season|merry christmas|happy christmas|christmas tree|december 25|st stephen)\b/i },
  { name: "new_year", re: /\b(new year'?s?|nye|happy new year)\b/i },
  { name: "easter", re: /\b(easter|good friday|easter bunny)\b/i },
  { name: "halloween", re: /\b(halloween|spooky|pumpkin|trick or treat)\b/i },
  { name: "valentines", re: /\b(valentine'?s?|galentine)\b/i },
  { name: "black_friday", re: /\b(black friday|cyber monday)\b/i },
  { name: "st_patrick", re: /\b(st\.?\s*patrick'?s?|paddy'?s? day)\b/i },
  { name: "mothers_fathers", re: /\b(mother'?s? day|father'?s? day)\b/i },
];

/**
 * Decide whether a library clip/photo is clean raw studio footage suitable for
 * a new Reel, automatically excluding:
 * 1. Previously exported Adonis reels, sandbox renders, and promo ads
 * 2. Designed static graphic posts (e.g. Thank You cards, flyers, hours posters)
 *    or video clips with baked-in text/titles/subtitles
 * 3. Seasonal/holiday assets (e.g. Christmas ads) when the current reel topic
 *    is NOT about that holiday/season.
 */
export function isEligibleReelBroll(
  item: Pick<
    LibraryMediaItem,
    "filename" | "label" | "category" | "aiDescription" | "aiTags" | "aiQuality"
  >,
  opts: { topic: string; preferredFolder?: string | null },
): boolean {
  if (item.aiQuality != null && item.aiQuality < 2) return false;

  const pref = (opts.preferredFolder ?? "").trim().toLowerCase();
  const catLower = (item.category ?? "").trim().toLowerCase();
  const explicitlyPreferredFolder = Boolean(pref && catLower && catLower.includes(pref));

  // 1. Exclude generated/exported finished reels, sandbox exports, and ad renders
  if (!explicitlyPreferredFolder && GENERATED_EXPORT_FILENAME_RE.test(item.filename)) {
    return false;
  }

  // 2. Exclude finished graphic/ads folders unless explicitly targeted
  if (!explicitlyPreferredFolder && item.category && RECYCLED_FOLDER_RE.test(item.category)) {
    return false;
  }

  // 3. Exclude static graphic posts, thank-you cards, flyers, or clips with baked-in text/captions
  const haystack = [
    item.filename.replace(/[_-]+/g, " "),
    item.label,
    item.category ?? "",
    item.aiDescription ?? "",
    ...(item.aiTags ?? []),
  ].join(" ");

  if (RECYCLED_OR_BAKED_TEXT_RE.test(haystack)) {
    return false;
  }

  // 4. Exclude seasonal/holiday clips & posts unless the reel topic (or preferred folder) asks for that season
  const topicText = `${opts.topic} ${opts.preferredFolder ?? ""}`;
  for (const season of SEASONAL_GROUPS) {
    if (season.re.test(haystack) && !season.re.test(topicText)) {
      return false;
    }
  }

  return true;
}

/**
 * Filter a tenant's media list to clean raw footage for this topic, falling back
 * to the unfiltered list ONLY if every single asset in a tiny library was filtered.
 */
export function filterEligibleReelMedia<
  T extends Pick<
    LibraryMediaItem,
    "filename" | "label" | "category" | "aiDescription" | "aiTags" | "aiQuality"
  >,
>(items: readonly T[], opts: { topic: string; preferredFolder?: string | null }): T[] {
  const clean = items.filter((item) => isEligibleReelBroll(item, opts));
  return clean.length > 0 ? clean : [...items];
}

// ─── Vision-Indexed Media Catalog Formatter for Reel Director ────────────────

function orientTag(w: number | null, h: number | null): string {
  if (!w || !h) return "media";
  if (h > w * 1.1) return "portrait";
  if (w > h * 1.1) return "landscape";
  return "square";
}

/**
 * Format eligible, non-excluded video clips and photos (with vision descriptions,
 * tags, quality, duration, and orientation) so the video director picks exact
 * `#assetId` shots that genuinely fit each scene.
 */
export function formatReelMediaCatalogForPrompt(
  items: readonly LibraryMediaItem[],
  maxItems = 50,
): string {
  if (items.length === 0) return "";

  const sorted = [...items].sort((a, b) => {
    // Video clips first, then higher AI quality, then indexed before unindexed
    if (a.kind !== b.kind) return a.kind === "video" ? -1 : 1;
    const aq = a.aiQuality ?? 3;
    const bq = b.aiQuality ?? 3;
    if (aq !== bq) return bq - aq;
    const ai = a.aiDescription ? 1 : 0;
    const bi = b.aiDescription ? 1 : 0;
    if (ai !== bi) return bi - ai;
    return b.assetId - a.assetId;
  });

  const shown = sorted.slice(0, maxItems);
  const lines = shown.map((m) => {
    const folder = m.category ? `[${m.category}] ` : "";
    const kindTag =
      m.kind === "video"
        ? `video${m.durationSeconds ? ` ${m.durationSeconds.toFixed(1)}s` : ""}`
        : "photo";
    const orient = orientTag(m.width, m.height);
    const qual = m.aiQuality != null ? `, q${m.aiQuality}/5` : "";
    const desc = stripAiDashes(m.aiDescription || m.label);
    const tags = m.aiTags && m.aiTags.length > 0 ? ` | tags: ${m.aiTags.join(", ")}` : "";
    return `- #${m.assetId} ${folder}(${kindTag}, ${orient}${qual}): ${desc}${tags}`;
  });

  return [
    "VERIFIED REAL MEDIA LIBRARY (pick the exact integer `#id` as `assetId` for each footage scene — strongly prefer video clips over photos when a matching clip exists, and never repeat the same `assetId` back-to-back):",
    ...lines,
  ].join("\n");
}
