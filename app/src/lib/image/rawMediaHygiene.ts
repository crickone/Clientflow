/**
 * Canonical raw-media hygiene rules owned by `Media library` (`lib/image/`).
 *
 * Shared across Library Reels, Carousels, Slide Redesign, Meta Ad Creatives,
 * and opportunistic vision indexing so recycled ads, exported reels/posts,
 * finished-graphic folders, baked-in text flyers, and off-season holiday shots
 * are excluded uniformly from one pure module.
 *
 * Zero server/DB/runtime imports so every rule is unit-tested directly in Node.
 */

export const GENERATED_EXPORT_FILENAME_RE =
  /^(reel|sandbox|export|render|ad|carousel|post|story|slide|graphic|flyer|poster)[-_]/i;

export const RECYCLED_OR_BAKED_TEXT_RE =
  /\b(baked[- ]text|graphic[- ]post|finished[- ](ad|reel|video)|text overlay|on[- ]screen text|subtitle[sd]?|caption(s|ed)?|title card|end card|social (media )?post|instagram post|thank you|thanks for|opening hours|holiday hours|price list|gift voucher|voucher graphic|flyer|poster|brochure|infographic|screenshot|promo(tional)? (graphic|ad|video)|finished ad)\b/i;

export const RECYCLED_FOLDER_RE =
  /\b(finished|exports?|ads?|posts?|graphics?|flyers?|posters?|vouchers?|carousels?|stories|social posts?|campaigns?)\b/i;

export const SEASONAL_GROUPS: ReadonlyArray<{ name: string; re: RegExp }> = [
  {
    name: "christmas",
    re: /\b(christmas|xmas|festive|santa|holiday season|merry christmas|happy christmas|christmas tree|december 25|st stephen)\b/i,
  },
  { name: "new_year", re: /\b(new year'?s?|nye|happy new year)\b/i },
  { name: "easter", re: /\b(easter|good friday|easter bunny)\b/i },
  { name: "halloween", re: /\b(halloween|spooky|pumpkin|trick or treat)\b/i },
  { name: "valentines", re: /\b(valentine'?s?|galentine)\b/i },
  { name: "black_friday", re: /\b(black friday|cyber monday)\b/i },
  { name: "st_patrick", re: /\b(st\.?\s*patrick'?s?|paddy'?s? day)\b/i },
  { name: "mothers_fathers", re: /\b(mother'?s? day|father'?s? day)\b/i },
];

export interface RawMediaHygieneCandidate {
  filename: string;
  originalName?: string | null;
  label?: string | null;
  category?: string | null;
  aiDescription?: string | null;
  /** Either pre-parsed tag array or raw JSON string from `image_library_assets.ai_tags`. */
  aiTags?: readonly string[] | string | null;
  aiQuality?: number | null;
  excludeFromAi?: boolean;
}

export interface RawMediaHygieneOptions {
  /** Brief or topic text used to unlock matching seasonal/holiday media. */
  topic?: string | null;
  /** Explicitly requested library folder (exempts generated-filename and folder filters when matched). */
  preferredFolder?: string | null;
}

/** True when a library filename carries an Adonis-generated or exported asset prefix. */
export function isGeneratedExportFilename(filename: string): boolean {
  return GENERATED_EXPORT_FILENAME_RE.test((filename ?? "").trim());
}

function normalizeTags(raw: readonly string[] | string | null | undefined): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
      }
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Decide whether a library photo or video clip is clean raw studio media
 * suitable for creative generation (Reels, Carousels, Slide Redesign, Ads),
 * automatically excluding:
 * 1. Operator-excluded (`excludeFromAi`) or quality-1 blurry/unusable assets
 * 2. Previously exported Adonis reels, sandbox renders, posts, and promo ads
 * 3. Finished graphic / ads / exports folders unless explicitly targeted
 * 4. Designed static graphic posts (flyers, posters, thank-you cards, hours graphics)
 *    or clips with baked-in text/captions
 * 5. Off-season holiday/Christmas assets unless the topic or preferred folder asks for that season
 */
export function isEligibleRawMedia(
  item: RawMediaHygieneCandidate,
  opts: RawMediaHygieneOptions = {},
): boolean {
  if (item.excludeFromAi === true) return false;
  if (item.aiQuality != null && item.aiQuality < 2) return false;

  const pref = (opts.preferredFolder ?? "").trim().toLowerCase();
  const catLower = (item.category ?? "").trim().toLowerCase();
  const explicitlyPreferredFolder = Boolean(pref && catLower && catLower.includes(pref));

  // 1. Exclude generated/exported finished reels, sandbox exports, and post/ad renders
  if (!explicitlyPreferredFolder && isGeneratedExportFilename(item.filename)) {
    return false;
  }

  // 2. Exclude finished graphic/ads folders unless explicitly targeted
  if (!explicitlyPreferredFolder && item.category && RECYCLED_FOLDER_RE.test(item.category)) {
    return false;
  }

  // 3. Exclude static graphic posts, thank-you cards, flyers, or clips with baked-in text/captions
  const haystack = [
    item.filename.replace(/[_-]+/g, " "),
    (item.originalName ?? "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
    item.label ?? "",
    item.category ?? "",
    item.aiDescription ?? "",
    ...normalizeTags(item.aiTags),
  ].join(" ");

  if (RECYCLED_OR_BAKED_TEXT_RE.test(haystack)) {
    return false;
  }

  // 4. Exclude seasonal/holiday clips & photos unless the brief/topic asks for that season
  const topicText = `${opts.topic ?? ""} ${opts.preferredFolder ?? ""}`;
  for (const season of SEASONAL_GROUPS) {
    if (season.re.test(haystack) && !season.re.test(topicText)) {
      return false;
    }
  }

  return true;
}

/**
 * Filter a list of library assets to clean raw studio media.
 *
 * Hard exclusions (`excludeFromAi` and `aiQuality < 2`) are never bypassed.
 * When `fallbackToNonExcluded` is true (default), falls back to the non-excluded,
 * quality >= 2 subset ONLY when every single candidate in a tiny library was
 * filtered out by hygiene heuristics.
 */
export function filterEligibleRawMedia<T extends RawMediaHygieneCandidate>(
  items: readonly T[],
  opts: RawMediaHygieneOptions & { fallbackToNonExcluded?: boolean } = {},
): T[] {
  const base = items.filter(
    (item) => item.excludeFromAi !== true && (item.aiQuality == null || item.aiQuality >= 2),
  );
  const clean = base.filter((item) => isEligibleRawMedia(item, opts));
  if (clean.length > 0) return clean;
  return opts.fallbackToNonExcluded === false ? [] : base;
}
