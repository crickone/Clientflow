/**
 * Post-to-post and slide-to-slide layout variety engine.
 *
 * Pure module (zero runtime / DB imports) so rotation rules are deterministic,
 * testable, and guaranteed to prevent consecutive posts in a brand's feed from
 * repeating the same visual template.
 */

import {
  PHOTO_ARCHETYPES,
  type SlideArchetypeId,
} from "@/lib/design/archetypes";

export const RECENT_COVER_LIMIT = 4;
export const RECENT_CLOSER_LIMIT = 2;
export const RECENT_SINGLE_LIMIT = 4;
export const RECENT_MIDDLE_LIMIT = 4;

export const COVER_ARCHETYPES: readonly SlideArchetypeId[] = [
  "photo-poster-cover",
  "split-hero-cover",
  "top-headline-photo-cover",
  "inset-photo-editorial",
  "photo-side-split",
  "editorial-statement-cover",
];

export const CLOSER_ARCHETYPES: readonly SlideArchetypeId[] = [
  "framed-photo-cta",
  "bold-cta-card",
  "photo-overlay-cta",
];

export const SINGLE_POST_ARCHETYPES: readonly SlideArchetypeId[] = [
  "split-hero-cover",
  "top-headline-photo-cover",
  "inset-photo-editorial",
  "photo-side-split",
  "photo-overlay-cta",
  "single-poster",
  "editorial-statement-cover",
  "big-stat-callout",
];

export const MIDDLE_ARCHETYPES: readonly SlideArchetypeId[] = [
  "big-stat-callout",
  "photo-band-middle",
  "pull-quote-minimal",
  "side-by-side-compare",
  "numbered-list",
  "comparison-cards",
  "dossier-callout",
  "myth-vs-fact",
  "photo-side-split",
];

export interface LayoutRotationHistory {
  recentCovers: string[];
  recentClosers: string[];
  recentSingles: string[];
  recentMiddles: string[];
}

export interface PostLayoutPlan {
  /** Suggested archetype for each slide index (0..slideCount-1). */
  recommendedSequence: SlideArchetypeId[];
  /** Suggested ground rhythm ("dark" | "light" | "signature") across slides so adjacent slides contrast cleanly. */
  recommendedGrounds: Array<"dark" | "light" | "signature">;
  /** Clear directive injected into the writer prompt. */
  directive: string;
}

export function rememberRecentArchetypes(
  existing: readonly string[],
  added: readonly string[],
  limit: number,
): string[] {
  const out: string[] = [];
  for (const item of [...added, ...existing]) {
    if (!item || out.includes(item)) continue;
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

function pickExcluding<T extends string>(
  pool: readonly T[],
  excluded: readonly string[],
  random: () => number,
): T {
  const fresh = pool.filter((item) => !excluded.includes(item));
  const candidates = fresh.length > 0 ? fresh : pool;
  const idx = Math.floor(random() * candidates.length) % candidates.length;
  return candidates[idx];
}

function isHoursTopic(topic: string): boolean {
  return /\b(opening hours|holiday hours|christmas hours|bank holiday|closed|open today|open tomorrow|timetable|schedule)\b/i.test(
    topic,
  );
}

function isReviewTopic(topic: string): boolean {
  return /\b(review|testimonial|what (our )?(clients|members|locals) say|5[- ]star|google review)\b/i.test(
    topic,
  );
}

function defaultGroundFor(
  archetype: SlideArchetypeId,
  prevGround: "dark" | "light" | "signature" | null,
  hasSignature: boolean,
): "dark" | "light" | "signature" {
  switch (archetype) {
    case "photo-poster-cover":
    case "single-poster":
    case "framed-photo-cta":
      return "dark";
    case "comparison-cards":
    case "myth-vs-fact":
    case "schedule-hours":
      return "light";
    case "split-hero-cover":
    case "photo-overlay-cta":
    case "pull-quote-minimal":
    case "bold-cta-card":
    case "editorial-statement-cover":
      if (hasSignature && prevGround !== "signature") return "signature";
      return prevGround === "dark" ? "light" : "dark";
    default:
      if (prevGround === "dark") return hasSignature ? "light" : "light";
      if (prevGround === "light") return hasSignature ? "signature" : "dark";
      return "dark";
  }
}

/**
 * Pick a visually distinct layout blueprint for this post based on slide count,
 * available real photography, topic cues, and recent tenant post history.
 */
export function pickPostLayoutPlan(args: {
  slideCount: number;
  hasPhotography: boolean;
  hasSignatureGround: boolean;
  topic: string;
  history: LayoutRotationHistory;
  random?: () => number;
}): PostLayoutPlan {
  const { slideCount, hasPhotography, hasSignatureGround, topic, history } = args;
  const random = args.random ?? Math.random;
  const filterPhoto = (list: readonly SlideArchetypeId[]) =>
    hasPhotography ? list : list.filter((a) => !PHOTO_ARCHETYPES.has(a));

  // Special-case single-slide schedule or review topics
  if (slideCount === 1) {
    let single: SlideArchetypeId;
    if (isHoursTopic(topic)) {
      single = "schedule-hours";
    } else if (isReviewTopic(topic)) {
      single = "review-spotlight";
    } else {
      const pool = filterPhoto(SINGLE_POST_ARCHETYPES);
      single = pickExcluding(pool, history.recentSingles.slice(0, RECENT_SINGLE_LIMIT), random);
    }
    const ground = defaultGroundFor(single, null, hasSignatureGround);
    const directive = [
      `THIS POST'S LAYOUT DIRECTION (rotated automatically so your feed never repeats the same look twice):`,
      `- Use "${single}" on the "${ground}" ground for this single-slide post.`,
      history.recentSingles.length > 0
        ? `- Recent posts already used: ${history.recentSingles.join(", ")}. Keep this layout visually distinct from them.`
        : null,
    ]
      .filter(Boolean)
      .join("\n");
    return {
      recommendedSequence: [single],
      recommendedGrounds: [ground],
      directive,
    };
  }

  // Multi-slide carousel
  const coverPool = filterPhoto(COVER_ARCHETYPES);
  const cover: SlideArchetypeId = isHoursTopic(topic)
    ? "schedule-hours"
    : pickExcluding(coverPool, history.recentCovers.slice(0, RECENT_COVER_LIMIT), random);

  const closerPool = filterPhoto(CLOSER_ARCHETYPES);
  const closer: SlideArchetypeId = isHoursTopic(topic)
    ? "schedule-hours"
    : pickExcluding(
        closerPool.filter((c) => c !== cover),
        history.recentClosers.slice(0, RECENT_CLOSER_LIMIT),
        random,
      );

  const middleCount = Math.max(0, slideCount - 2);
  const middlePool = filterPhoto(MIDDLE_ARCHETYPES).filter(
    (m) => m !== cover && m !== closer,
  );

  const usedInSet = new Set<SlideArchetypeId>([cover, closer]);
  const middles: SlideArchetypeId[] = [];
  const excludedMiddles = [...history.recentMiddles.slice(0, RECENT_MIDDLE_LIMIT)];

  for (let i = 0; i < middleCount; i++) {
    // Avoid putting two heavy photo slides directly adjacent to a photo cover or closer
    const prev = i === 0 ? cover : middles[i - 1];
    const nextIsCloser = i === middleCount - 1;
    const prevIsPhoto = PHOTO_ARCHETYPES.has(prev);
    const closerIsPhoto = PHOTO_ARCHETYPES.has(closer);

    let stepPool = middlePool.filter((m) => !usedInSet.has(m));
    if (prevIsPhoto || (nextIsCloser && closerIsPhoto)) {
      const nonPhoto = stepPool.filter((m) => !PHOTO_ARCHETYPES.has(m));
      if (nonPhoto.length > 0) stepPool = nonPhoto;
    }
    if (stepPool.length === 0) {
      stepPool = middlePool.filter((m) => m !== prev);
    }

    const picked = pickExcluding(stepPool, excludedMiddles, random);
    middles.push(picked);
    usedInSet.add(picked);
    excludedMiddles.unshift(picked);
  }

  const sequence: SlideArchetypeId[] = [cover, ...middles, closer];
  const grounds: Array<"dark" | "light" | "signature"> = [];
  for (let i = 0; i < sequence.length; i++) {
    const prevGround = i > 0 ? grounds[i - 1] : null;
    grounds.push(defaultGroundFor(sequence[i], prevGround, hasSignatureGround));
  }

  const slidePlanLines = sequence.map(
    (arch, i) => `  - Slide ${i + 1}: "${arch}" (suggested ground: "${grounds[i]}")`,
  );

  const directive = [
    "THIS POST'S LAYOUT BLUEPRINT (rotated automatically from your recent feed history so every post looks genuinely fresh and varied):",
    ...slidePlanLines,
    "- Follow this exact slide-by-slide layout rhythm (especially Slide 1 and the final slide) so your Instagram grid has rich visual variety across posts. You may swap a middle slide to `review-spotlight` ONLY if quoting a real 5-star Google review from the live snapshot, or to `schedule-hours` if sharing specific opening times.",
    history.recentCovers.length > 0
      ? `- Do NOT fall back to recent covers (${history.recentCovers.slice(0, 3).join(", ")}) unless Slide 1 above explicitly calls for one.`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    recommendedSequence: sequence,
    recommendedGrounds: grounds,
    directive,
  };
}

/**
 * Pick 3 genuinely different alternative silhouettes when the operator clicks
 * "Redesign slide" without a custom instruction.
 */
export function pickRedesignAlternatives(
  current: SlideArchetypeId,
  hasPhotography: boolean,
  slideIndex: number,
  slideCount: number,
  random: () => number = Math.random,
): SlideArchetypeId[] {
  const basePool: readonly SlideArchetypeId[] =
    slideCount === 1
      ? SINGLE_POST_ARCHETYPES
      : slideIndex === 0
        ? COVER_ARCHETYPES
        : slideIndex === slideCount - 1
          ? [...CLOSER_ARCHETYPES, "photo-side-split", "split-hero-cover"]
          : MIDDLE_ARCHETYPES;

  const filtered = (hasPhotography ? basePool : basePool.filter((a) => !PHOTO_ARCHETYPES.has(a)))
    .filter((a) => a !== current);

  const shuffled = [...new Set(filtered)].sort(() => random() - 0.5);
  return shuffled.slice(0, 3);
}
