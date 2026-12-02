/**
 * Pure parsers for the JSON shapes `generateAsset` (./generate) stores inside
 * a campaign asset's `body` column for the three kinds that don't hold plain
 * text/markdown directly:
 *   - social: `JSON.stringify({ caption, slides })` (see generate.ts's
 *     "social" branch — `slides` mirrors generateCarousel.ts's
 *     `GeneratedSlide[]` shape, duplicated locally below rather than
 *     imported so this file stays genuinely zero-import).
 *   - email:  `JSON.stringify({ subject, content })` (see generate.ts's
 *     "email" branch).
 *   - landing_page (Slice 2): `JSON.stringify({ headline, subhead, bullets,
 *     ctaLabel, metaTitle, metaDescription })` (see generate.ts's
 *     "landing_page" branch).
 *
 * parseSocialBody/parseEmailBody are used by ./materialise (Task 4:
 * materialise-on-approve) to turn an approved asset's ALREADY-TRUSTED stored
 * body back into structured data before writing it into its real home (a
 * carousel_sets/email_campaigns row) — social/email's own generators
 * (generateCarouselSlides/draftCampaignEmail) already return structured data
 * at generation time, so nothing needs parsing until then.
 *
 * parseLandingBody is used differently: landing_page has no existing
 * structured generator to reuse (see generate.ts's header comment), so its
 * branch calls `generateRaw` — the same plain-text call offer/ad_copy/
 * video_script use — and parses the MODEL's raw output with this function
 * immediately, at generation time, before ever storing anything (falling
 * back to a safe default object if the model's output doesn't parse — see
 * generate.ts). materialise.ts's landing_page case never calls it at all
 * (landing_page has no external home, so there's nothing to unpack later);
 * a future public-rendering route reads the already-normalised stored body
 * back out with it instead (same "parse a trusted stored body" shape
 * parseSocialBody/parseEmailBody serve materialise.ts with).
 *
 * All three parsers are total — they NEVER throw, returning `null` for
 * anything that isn't well-formed (malformed JSON, wrong top-level shape) —
 * so every caller can treat "couldn't parse" as just another reason to
 * degrade gracefully rather than fail outright. `blog` needs no parser:
 * generate.ts's "blog" branch stores the draft's markdown directly as
 * `body`, no JSON envelope.
 *
 * Zero runtime imports (mirrors src/lib/campaigns/plan.ts and
 * src/lib/campaigns/prompts.ts) — loads under the plain tsx test runner with
 * no DB/server-only module graph behind it.
 */

export interface ParsedSocialSlide {
  template: string;
  heading: string;
  body: string;
  image: string;
}

export interface ParsedSocialBody {
  caption: string;
  slides: ParsedSocialSlide[];
}

export interface ParsedEmailBody {
  subject: string;
  content: string;
}

export interface ParsedLandingBody {
  headline: string;
  subhead: string;
  /** "Good to know": 3-6 plain facts about the offer and the visit. */
  bullets: string[];
  /** "Why" section: exactly three reasons, each a short title and one sentence. Empty on pages written before 2026-10-14. */
  benefits: { title: string; text: string }[];
  /** Questions people ask before buying, answered from the offer and the business's own facts. Empty on older pages. */
  faqs: { q: string; a: string }[];
  ctaLabel: string;
  /** Search-engine page title (≤60 chars), rendered into <title>/og:title/
   *  twitter:title by the landing route's generateMetadata. Defaults to ""
   *  — an empty value means "no AI-generated meta title", never a crash;
   *  the route falls back to headline/business name/campaign name. */
  metaTitle: string;
  /** Search-engine snippet (≤155 chars), rendered into the meta description/
   *  og:description/twitter:description. Defaults to "" — the route falls
   *  back to subhead, then the campaign's offer. */
  metaDescription: string;
}

export type GooglePostType = "OFFER" | "STANDARD";
export type GooglePostCtaType = "BOOK" | "LEARN_MORE" | "SIGN_UP" | "ORDER" | "CALL";

export interface ParsedGooglePostBody {
  /** Native Google Business Profile post type: OFFER (with campaign dates) or STANDARD update. */
  topicType: GooglePostType;
  /** Short Offer/Update headline (<= 58 chars — Google's Offer title cap). */
  title: string;
  /** Google post body (front-loaded with offer + service + location, no hashtags, <= 1500 chars). */
  summary: string;
  /** Call-to-action button on Google Search & Maps. */
  ctaType: GooglePostCtaType;
  /** Real clinic photograph URL chosen from the site/library, or null. */
  imageUrl: string | null;
  /** Optional short terms line for Offer posts. */
  terms: string;
  /** Populated once published to Google Business Profile via API. */
  publishedUrl: string | null;
  publishedAt: string | null;
}

function asString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Parse a social asset's stored `{caption, slides}` JSON. Returns `null` for
 * malformed JSON, a non-object payload, a missing/non-array `slides`, or an
 * empty `slides` array (nothing to build a carousel from) — a materialising
 * caller has nothing safe to do with any of those. Individual slide fields
 * missing/mistyped default to `""` rather than rejecting the whole body —
 * only the top-level shape is load-bearing.
 */
export function parseSocialBody(raw: string): ParsedSocialBody | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const obj = value as Record<string, unknown>;
  if (!Array.isArray(obj.slides) || obj.slides.length === 0) return null;

  const slides: ParsedSocialSlide[] = obj.slides.map((s: unknown) => {
    const slide = (s && typeof s === "object" ? (s as Record<string, unknown>) : {}) as Record<string, unknown>;
    return {
      template: asString(slide.template),
      heading: asString(slide.heading),
      body: asString(slide.body),
      image: asString(slide.image),
    };
  });

  return { caption: asString(obj.caption), slides };
}

/**
 * Parse an email asset's stored `{subject, content}` JSON. Returns `null`
 * for malformed JSON, a non-object payload, or either field missing/
 * non-string/blank after trimming — an email draft with no subject or no
 * content isn't a usable draft.
 */
export function parseEmailBody(raw: string): ParsedEmailBody | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const obj = value as Record<string, unknown>;
  const subject = asString(obj.subject);
  const content = asString(obj.content);
  if (!subject || !content) return null;

  return { subject, content };
}

/**
 * Parse a landing-page asset's stored/model-output `{headline, subhead,
 * bullets, ctaLabel, metaTitle, metaDescription}` JSON. Returns `null` only
 * for malformed JSON or a non-object/array payload — unlike parseEmailBody,
 * no individual field is load-bearing: every field tolerantly defaults
 * (headline/subhead/ctaLabel/metaTitle/metaDescription to `""`, bullets to
 * `[]`, and non-string bullet entries to `""`) rather than rejecting the
 * whole body. This extra tolerance matters because generate.ts calls this on
 * the MODEL's raw output directly (see this file's header comment) — a model
 * that gets the shape mostly right but drops one field shouldn't fall all
 * the way back to the generic safe-default object when the rest of its
 * output is perfectly usable.
 *
 * Also strips a leading/trailing markdown code fence before parsing —
 * LANDING_FORMAT_RULES (generate.ts) tells the model to return bare JSON,
 * but Claude sometimes wraps it in ```json anyway; the same real-world quirk
 * generateCarousel.ts's extractPayload defends against. A no-op on text
 * that's already bare JSON (e.g. a previously-normalised stored body), so
 * this stays safe for a future caller that only ever sees clean input.
 */
export function parseLandingBody(raw: string): ParsedLandingBody | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let value: unknown;
  try {
    value = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const obj = value as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const pairs = <A extends string, B extends string>(v: unknown, a: A, b: B) =>
    list(v)
      .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
      .map((x) => ({ [a]: asString(x[a]).trim(), [b]: asString(x[b]).trim() }) as Record<A | B, string>)
      .filter((x) => x[a] && x[b]);
  const bullets = list(obj.bullets ?? obj.details).map((b: unknown) => asString(b));

  return {
    headline: asString(obj.headline),
    subhead: asString(obj.subhead),
    bullets,
    benefits: pairs(obj.benefits, "title", "text"),
    faqs: pairs(obj.faqs, "q", "a"),
    ctaLabel: asString(obj.ctaLabel),
    metaTitle: asString(obj.metaTitle),
    metaDescription: asString(obj.metaDescription),
  };
}

/**
 * What a landing page's copy is missing against the fixed structure every
 * campaign page follows (CampaignLanding): hero, three reasons, good to
 * know, questions, and the search snippet. Empty means complete. Used to
 * send the draft back once with what to fix (lib/campaigns/generate.ts).
 */
export function landingGaps(b: ParsedLandingBody): string[] {
  const gaps: string[] = [];
  if (!b.headline.trim()) gaps.push("a headline");
  if (!b.subhead.trim()) gaps.push("a subhead");
  if (b.benefits.length !== 3) gaps.push(`exactly 3 benefits (got ${b.benefits.length})`);
  const facts = b.bullets.filter((x) => x.trim()).length;
  if (facts < 3 || facts > 6) gaps.push(`3 to 6 bullets (got ${facts})`);
  if (b.faqs.length < 3 || b.faqs.length > 5) gaps.push(`3 to 5 faqs (got ${b.faqs.length})`);
  if (!b.metaTitle.trim()) gaps.push("a metaTitle");
  if (!b.metaDescription.trim()) gaps.push("a metaDescription");
  return gaps;
}

const VALID_GBP_CTAS: readonly GooglePostCtaType[] = ["BOOK", "LEARN_MORE", "SIGN_UP", "ORDER", "CALL"];

/**
 * Parse a `google_post` asset's stored/model-output JSON into structured data
 * for both the Google Business Profile preview card and the live GBP API publisher.
 * Total (never throws): returns `null` for malformed JSON or missing summary.
 */
export function parseGooglePostBody(raw: string): ParsedGooglePostBody | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let value: unknown;
  try {
    value = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const obj = value as Record<string, unknown>;
  const summary = asString(obj.summary || obj.body || obj.text);
  if (!summary) return null;

  const rawType = asString(obj.topicType).toUpperCase();
  const topicType: GooglePostType = rawType === "OFFER" ? "OFFER" : "STANDARD";

  const rawCta = asString(obj.ctaType || obj.cta).toUpperCase().replace(/\s+/g, "_");
  const ctaType: GooglePostCtaType = (VALID_GBP_CTAS as readonly string[]).includes(rawCta)
    ? (rawCta as GooglePostCtaType)
    : "BOOK";

  const imageUrl = asString(obj.imageUrl) || null;
  const publishedUrl = asString(obj.publishedUrl) || null;
  const publishedAt = asString(obj.publishedAt) || null;

  return {
    topicType,
    title: asString(obj.title).slice(0, 58),
    summary,
    ctaType,
    imageUrl,
    terms: asString(obj.terms),
    publishedUrl,
    publishedAt,
  };
}
