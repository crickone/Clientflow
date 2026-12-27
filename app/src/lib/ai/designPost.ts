import "server-only";
import { AiCapError } from "@/lib/ai/usage";
import type Anthropic from "@anthropic-ai/sdk";

import {
  getBusinessContext,
  getConfiguredFacts,
  getSignoffRule,
} from "@/lib/ai/businessContext";
import { CONTENT_MODEL } from "@/lib/ai/client";
import {
  DESIGN_RULES,
  logoReserveRule,
  photographyRuleFor,
  COVER_PHOTO_RULE,
  checkDesigns,
  describeSystemForDesign,
  extractDesignPayload,
  redesignPhotoSlots,
  type CheckedDesign,
  type PhotoChoice,
  type RawDesign,
} from "@/lib/ai/designPost.parse";
import {
  generateCarouselSlides,
  type GenerateInput,
  type GenerateResult,
} from "@/lib/ai/generateCarousel";
import { artDirectPost, redesignArchetypeSlide } from "@/lib/ai/artDirectPost";
import { parseStoredArchetypeSpec } from "@/lib/ai/artDirectPost.parse";
import { meteredCreateStreamed, type MeterContext } from "@/lib/ai/metered";
import { logoBox } from "@/lib/design/renderDesign";
import { collisionViolation, logoViolation } from "@/lib/design/layoutBoxes";
import { safeZoneRule, safeZoneViolation } from "@/lib/design/safeZones";
import { MAX_PHOTO_SLOTS, PHOTO_TOKEN, photoSlotsUsed } from "@/lib/design/photoSlots";
import { choosePhotos } from "@/lib/design/choosePhotos";
import {
  canvasFor,
  overflowViolation,
  renderDesignedSlide,
} from "@/lib/design/renderDesignedSlide";
import { getDesignSystem } from "@/lib/design/system";
import { RECENT_OPENINGS, pickOpeningMove, rememberRecent } from "@/lib/ai/openingMoves";
import {
  RECENT_TREATMENTS,
  directionProblems,
  pickTreatment,
  treatmentPhotoLine,
} from "@/lib/ai/postTreatments";
import { readKey, setKey } from "@/lib/settings";
import type { DesignSystem } from "@/lib/design/parse";
import { briefsAfterRedesign, cleanScene } from "@/lib/image/photoScenes";

/**
 * The design pass: the model authors the post, this renders it.
 *
 * A tenant with no design system falls through to today's generator unchanged.
 * That is the whole compatibility story -- Inspire and Renova keep exactly the
 * behaviour they have, because a design system is the only thing that makes
 * "design it yourself" safe to ask for.
 */

/**
 * An HTML design per slide is the largest payload this app asks a model for,
 * and adaptive thinking spends from the same output budget. 4096 truncated the
 * far smaller archetype payload in production; this is not the place to be
 * frugal. Output tokens bill as used, so the headroom is free unless taken.
 */
const DESIGN_MAX_TOKENS = 32000;

/** Settings key holding the opening move the LAST post used (kept for the redesign path). */
const LAST_OPENING_MOVE_KEY = "last_opening_move";
/** The last few opening moves and post treatments, newest first, so recent posts can't repeat them. */
const RECENT_OPENING_MOVES_KEY = "recent_opening_moves";
const RECENT_TREATMENTS_KEY = "recent_post_treatments";

function recentList(key: string, fallback: string | null): string[] {
  const list = readKey<unknown>(key, null);
  if (Array.isArray(list)) return list.filter((k): k is string => typeof k === "string");
  return fallback ? [fallback] : [];
}

export type { PhotoChoice };

export interface DesignedSlide {
  /** The authored markup, with the photo placeholder still in it. Source of
   *  truth: the render is derived and can be rebuilt from this. */
  html: string;
  /** Structured JSON archetype spec compiled into `html` (lib/design/archetypes.ts). */
  archetypeSpec?: string | null;
  /** The stored PNG, or null when the markup would not render. */
  renderFilename: string | null;
  /** The scene the design asked for, in the designer's words. Kept so a slide
   *  can be re-photographed later against what it actually wanted. SLOT 1's
   *  scene, and photoScenes[0]. */
  photo: string;
  /** The scene per slot, index 0 being slot 1. Carried through because a
   *  two-photograph slide asks for two DIFFERENT pictures -- infrared above,
   *  HBOT below -- and briefing slot 2's regeneration with slot 1's scene is
   *  how the operator got a second infrared bed. */
  photoScenes: string[];
  /** The library asset slot 1's photograph came from, if it used one. Kept as
   *  the shorthand every reader that only cares about one photograph already
   *  uses (the routes, background_asset_id), and it is photoAssetIds[0]. */
  photoAssetId: number | null;
  /** The library asset per slot, index 0 being slot 1. Empty on a flat slide;
   *  one entry on the common one-photograph slide. */
  photoAssetIds: (number | null)[];
  violations: string[];
}

export interface DesignPostResult {
  designed: true;
  slides: DesignedSlide[];
  caption: string;
  repaired: boolean;
  usage: GenerateResult["usage"];
}

export interface FellThroughResult extends GenerateResult {
  designed: false;
}

export type DesignPostOutcome = DesignPostResult | FellThroughResult;

/**
 * Render one design, in the generator's terms: a filename, or a violation the
 * repair call can act on.
 *
 * The recipe itself lives in lib/design/renderDesignedSlide -- three copies of
 * it had drifted apart. What is left here is the translation from "it
 * overflowed" / "it would not render" into the sentences this file feeds back
 * to the model, which is a generation concern and not a rendering one.
 */
async function renderOne(
  design: CheckedDesign,
  system: DesignSystem,
  aspectRatio: string,
  photos: (PhotoChoice | null)[],
  logoPath: string | null,
): Promise<{ renderFilename: string | null; violation: string | null }> {
  try {
    const render = await renderDesignedSlide({
      html: design.html,
      aspectRatio,
      photos,
      logoPath,
      system,
    });

    // Does the design actually FIT? satori has no auto-fit, so a slide with one
    // sentence too many renders with its last line sliced off at the canvas
    // edge -- and it renders "successfully", which is why this cannot be left
    // to the catch below. The render is still kept: a clipped slide the
    // operator can see beats no slide at all, and the violation puts it in
    // front of the repair call, which is the thing that can actually fix it.
    //
    // Text landing ON text is the same kind of fault and reaches the same
    // place: the model chooses a block's `top` before satori has wrapped the
    // block above it, so a heading that takes one line more than it budgeted
    // for sits across its own body copy. Both are measured in one pass -- see
    // measureLayout -- and both are reported rather than repaired here.
    const faults = [
      render.overflowPx > 0
        ? overflowViolation(render.overflowPx, render.width, render.height)
        : null,
      render.collisions.length > 0 ? collisionViolation(render.collisions) : null,
      render.outsideSafe.length > 0 ? safeZoneViolation(render.outsideSafe, render.width, render.height) : null,
      render.underLogo.length > 0 && render.logo
        ? logoViolation(render.underLogo, render.logo, Math.round(render.width * 0.02))
        : null,
    ].filter((v): v is string => v !== null);

    return {
      renderFilename: render.filename,
      violation: faults.length > 0 ? faults.join(" ") : null,
    };
  } catch (err) {
    // A design that will not render must not take the whole set down with it.
    // The slide is kept, flagged with the renderer's own words, and the
    // operator can regenerate just that one.
    const message = err instanceof Error ? err.message : String(err);
    return {
      renderFilename: null,
      violation: `This design could not be rendered: ${message}`,
    };
  }
}

/**
 * Whether two slides were handed the same photographs, slot for slot. What the
 * reuse check above compares: identical markup on identical pictures paints
 * identical pixels, so the render can be carried over instead of redone. It was
 * a single `===` on one asset id, which could not tell "the same picture in
 * both slots" from "two different ones".
 */
function sameAssetIds(a: (number | null)[], b: (number | null)[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * The brief for an ad set: one slide per version, each built around its own
 * words. An ad is read in a second at thumbnail size between other people's
 * posts, so it is one message, large, with the button's words on it.
 */
/**
 * The ad layouts, one per version. An ad stops a thumb with a PICTURE and one
 * line of type; the first ad prompt let the model pick a flat ground, and all
 * three versions came back as colour blocks with decorative rectangles and
 * nothing to look at. Each version now gets a different photograph-led
 * composition, so the three are worth testing against each other.
 */
export const AD_LAYOUTS: readonly string[] = [
  "the photograph full-bleed across the whole canvas, a dark scrim rising from the bottom, the hook set large over the lower third",
  "the photograph filling the top 60 percent edge to edge, a solid band of a brand colour below it holding the hook at display size",
  "the hook set very large on a brand ground across the top, the photograph filling the bottom half and bleeding off three edges",
  "the photograph full-bleed, the hook inside a solid brand-colour panel anchored to the bottom-left corner, the panel flush with the canvas edges",
  "the photograph full-bleed, the hook across the top on a scrim falling from the top edge, the lower part of the picture left clear",
];

function adUserPrompt(
  topic: string,
  versions: { hook: string; support: string; button: string; angle: string }[],
  width: number,
  height: number,
  rand: () => number = Math.random,
): string {
  const offset = Math.floor(rand() * AD_LAYOUTS.length);
  return [
    `These are PAID ADS for: ${topic}`,
    `Slides: ${versions.length} -- each slide is a SEPARATE version of the ad, tested against the others, not a sequence.`,
    "",
    `The canvas for every slide is EXACTLY ${width}x${height} pixels.`,
    "",
    "AN AD IS NOT A POST. Ignore the guidance above about teaching, paragraphs and body copy: an ad carries the hook and, at most, one short support line. It is seen for under a second between other people's photos, so it has to stop the thumb.",
    "",
    "What every version must do:",
    `- BUILT ON A PHOTOGRAPH. Every slide uses ${PHOTO_TOKEN}, and the photograph takes at least half of the canvas. It is the reason anyone stops. A slide on a flat ground is not an ad.`,
    "- The photograph's scene shows the service or the person it is for, specific to this version's angle: real people in a real setting, natural light, shot like a professional campaign. Name subject, setting, light and framing. No text, signage or screens in shot.",
    "- The HOOK is the biggest thing on the slide by far: display size, at least 84px on this canvas, heavy weight, tight leading, never more than four lines.",
    "- The SUPPORT line, if there is one, sits right under the hook and must be easy to read on a phone: at least 34px, weight 500 or heavier, never thin or light grey.",
    "- THE BUTTON. Every slide carries one button with EXACTLY the button words given below, so the ad says what to do next. A solid filled shape in the brand's strongest colour (or white on a dark ground), text in a contrasting colour at 34px or larger, weight 600 or heavier, padding about 26px by 52px, rounded corners from the brand system. It sits close under the text block, never floating alone at the canvas edge, and never on a busy part of the photograph. One button only.",
    "- LEGIBILITY IS NOT OPTIONAL. Every piece of text needs strong contrast against what is directly behind it (WCAG 4.5:1 at least). Text never sits straight on a photograph: put it on a solid panel or band, or on a dark scrim of at least rgba(0,0,0,0.7) where the text sits, fading out beyond it. Pale text on a pale ground and dark text on a mid-tone ground are both failures.",
    "- Words on the slide are EXACTLY the hook, support and button given below. Do not add, reword or invent text, prices, offers or claims.",
    "- NO DECORATION. No empty coloured blocks, rows of squares, stripes, frames or shapes that carry nothing. Colour comes in as a solid band or panel behind the type, or not at all.",
    "- Keep the logo's box in the top-left corner clear of all text, the button included.",
    "",
    ...versions.flatMap((v, i) => [
      `SLIDE ${i + 1} (angle: ${v.angle || "-"})`,
      `  layout: ${AD_LAYOUTS[(offset + i) % AD_LAYOUTS.length]}`,
      `  hook: ${v.hook}`,
      v.support ? `  support: ${v.support}` : "  support: (none)",
      `  button: ${v.button}`,
    ]),
    "",
    'Leave "caption" empty: the ad copy is written separately.',
    "Return ONLY the JSON in <design>...</design>.",
  ].join("\n");
}

export async function designPost(
  input: GenerateInput,
  meter: MeterContext,
  model: string = CONTENT_MODEL,
  options: {
    aspectRatio?: "1:1" | "4:5" | "9:16";
    /**
     * Photographs available to slides that ask for one. Each slide that uses
     * the placeholder takes the NEXT entry, so a set moves through the library
     * instead of repeating one picture; the list cycles when there are more
     * photo slides than photos.
     */
    photos?: PhotoChoice[];
    /**
     * Make a photograph to the design's own brief, for a caller that can.
     *
     * When this is supplied it is the FIRST answer for every photo slot and
     * `photos` becomes the fallback: the design asks for a specific scene, so
     * a picture made to that brief beats the next one off a shelf. It is
     * passed in rather than imported because generating is a metered,
     * server-only call and this module has to stay loadable under the test
     * runner.
     *
     * Returning null means "I could not make one" (the provider declined, the
     * spend cap is close) and the library answers instead. Anything it THROWS
     * stops the run -- that is how a hit cap reaches the operator as a reason
     * rather than as a quietly different post.
     */
    makePhoto?: (scene: string) => Promise<PhotoChoice | null>;
    /** The tenant's logo file, stamped onto every slide. Null to omit it. */
    logoPath?: string | null;
    /**
     * Called as the run moves through its stages, for a caller that has
     * somewhere to show them. A generation is two to four minutes and was
     * reported as a hang when it accounted for none of that.
     */
    onProgress?: (stage: string) => void;
    /**
     * Design ADS rather than a post: one slide per version, each carrying
     * exactly its own words. Skips the post rotation (opening moves and
     * treatments), which is about organic feeds looking varied.
     */
    ad?: { versions: { hook: string; support: string; button: string; angle: string }[] };
  } = {},
): Promise<DesignPostOutcome> {
  const system = getDesignSystem();
  if (!system) {
    const result = await generateCarouselSlides(input, meter, model);
    return { designed: false, ...result };
  }

  if (input.slideCount < 1 || input.slideCount > 10) {
    throw new Error("Slide count must be between 1 and 10.");
  }

  // Organic posts and carousels use the 4-stage Brand-Kit Archetype +
  // Real-Photo-First + Vision QA pipeline (artDirectPost). Paid ad creatives
  // (`options.ad`) keep their dedicated ad-variant path below.
  if (!options.ad) {
    return artDirectPost(input, system, meter, model, {
      aspectRatio: options.aspectRatio ?? "4:5",
      photos: options.photos,
      makePhoto: options.makePhoto,
      logoPath: options.logoPath,
      onProgress: options.onProgress,
    });
  }

  const aspectRatio = options.aspectRatio ?? "1:1";
  const { width, height } = canvasFor(aspectRatio);

  // Whether photography exists changes what the model should design, not just
  // what it gets. Offering a photograph that will then be stripped leaves the
  // scrim built for it lying on a flat ground.
  const photos = options.photos ?? [];
  const makePhoto = options.makePhoto;
  // A photographer means photography is effectively unlimited: every slot gets
  // a picture made to its own brief. The count below only exists to warn the
  // model when there are none, or only one to go round.
  const available = makePhoto ? MAX_PHOTO_SLOTS + 1 : photos.length;
  const hasPhotography = available > 0;
  const onProgress = options.onProgress;

  // Computed from the real logo file, not stated as a fraction: its height is
  // its own aspect ratio at the stamped width, which no fixed phrasing can
  // stand in for. See logoReserveRule.
  const reserve = options.logoPath ? await logoBox(options.logoPath, width, height) : null;

  const systemPrompt = [
    getBusinessContext(),
    describeSystemForDesign(system),
    DESIGN_RULES,
    logoReserveRule(reserve, width, height),
    safeZoneRule(width, height),
    // From the COUNT, not just "any at all": the rotation below hands the same
    // choice to both slots of a two-slot slide whenever the library holds one
    // photograph, so a library of one that was invited to design a comparison
    // produced the same picture twice. See photographyRuleFor.
    photographyRuleFor(available),
    hasPhotography ? COVER_PHOTO_RULE : null,
    getSignoffRule("social"),
  ]
    .filter(Boolean)
    .join("\n\n");

  // A direction for slide one, rotated between generations. Without it the
  // model opens every post the same way -- the prompt is identical each time,
  // so it settles on its favourite composition and posts start to resemble
  // each other even though each SET is varied internally. See ./openingMoves
  // for why this is a direction rather than a layout to fill in.
  const ad = options.ad ?? null;
  const recentMoves = recentList(RECENT_OPENING_MOVES_KEY, readKey<string | null>(LAST_OPENING_MOVE_KEY, null));
  const move = pickOpeningMove(recentMoves, hasPhotography, Math.random, hasPhotography);
  if (!ad) {
    setKey(LAST_OPENING_MOVE_KEY, move.key);
    setKey(RECENT_OPENING_MOVES_KEY, rememberRecent(recentMoves, move.key, RECENT_OPENINGS));
  }

  // And one approach for the whole set, rotated the same way. Covers alone did
  // not stop posts looking alike: everything after slide one was built from
  // the same small kit each time. See ./postTreatments.
  const recentTreatments = recentList(RECENT_TREATMENTS_KEY, null);
  const treatment = pickTreatment(recentTreatments, hasPhotography);
  if (!ad) setKey(RECENT_TREATMENTS_KEY, rememberRecent(recentTreatments, treatment.key, RECENT_TREATMENTS));

  const userPrompt = ad ? adUserPrompt(input.topic, ad.versions, width, height) : [
    `Topic: ${input.topic}`,
    `Slides: ${input.slideCount}`,
    input.tone ? `Tone: ${input.tone}` : null,
    "",
    `The canvas for every slide is EXACTLY ${width}x${height} pixels.`,
    `Design ${input.slideCount} slide${input.slideCount === 1 ? "" : "s"} as ONE set: different compositions, one visual world. Rotate the grounds within the budgets above.`,
    "",
    `THIS POST'S APPROACH: ${treatment.directive}. Build the whole set around it, inside the brand's colours, type and grounds. It replaces the habit of a small label over a heading, a rule and a list on every slide: use those only where this approach calls for them.`,
    treatmentPhotoLine(treatment),
    "",
    `THE COVER (slide one) MUST open on ${move.directive}.${move.needsPhoto ? "" : " No photograph on the cover."} Compose it yourself, and let the slides after it move away from that shape.`,
    "",
    "Return ONLY the JSON in <design>...</design>.",
  ]
    .filter(Boolean)
    .join("\n");

  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
  };
  const addUsage = (m: Anthropic.Message) => {
    usage.inputTokens += m.usage.input_tokens;
    usage.outputTokens += m.usage.output_tokens;
    usage.cacheCreationInputTokens += m.usage.cache_creation_input_tokens ?? 0;
    usage.cacheReadInputTokens += m.usage.cache_read_input_tokens ?? 0;
  };
  const textOf = (m: Anthropic.Message) =>
    m.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");

  // Streamed, not because the output is shown live but because the SDK refuses
  // a non-streaming request at this max_tokens: it could outrun the 10-minute
  // HTTP limit. finalMessage() hands back one finished Message, so everything
  // downstream is unchanged.
  const ask = (messages: Anthropic.MessageParam[]) =>
    meteredCreateStreamed(meter, () => ({
      model,
      max_tokens: DESIGN_MAX_TOKENS,
      thinking: { type: "adaptive" as const },
      system: [
        {
          type: "text" as const,
          text: systemPrompt,
          cache_control: { type: "ephemeral" as const },
        },
      ],
      messages,
    }));

  onProgress?.(`Designing ${input.slideCount} slides`);
  const first = await ask([{ role: "user", content: userPrompt }]);
  addUsage(first);
  if (first.stop_reason === "max_tokens") {
    throw new Error(
      `The design ran out of room before it finished (${input.slideCount} slides). Try fewer slides, or a shorter topic.`,
    );
  }

  /**
   * Audit AND RENDER a set, so `problems` carries everything the repair call
   * could fix.
   *
   * Rendering before the repair decision is the whole point. The audit reads
   * markup and cannot know that satori will reject a container missing
   * display:flex -- only the renderer knows that, and on the first real
   * generation three of four slides failed exactly that way with no chance to
   * be repaired, because rendering happened after the repair opportunity had
   * passed. Rendering is local and fast; a wasted render costs far less than a
   * slide the operator has to regenerate by hand.
   */
  /**
   * `previous` is the attempt this one supersedes, when there is one. A repair
   * is asked to return the WHOLE post with only the named slides fixed, so most
   * of what comes back is byte-identical to what was already rendered -- and
   * rendering a slide is TWO satori passes (the render, then the overflow
   * measurement). Reusing the render for markup that did not change is the
   * difference between a repair costing one slide's work and costing the set's,
   * which an operator felt directly: "it got there in the end, just really
   * slow".
   */
  async function attempt(slides: RawDesign[], previous?: DesignedSlide[]) {
    const checked = checkDesigns(slides, system!, getConfiguredFacts(), { coverPhoto: hasPhotography });
    const problems = [...checked.problems];
    const rendered: DesignedSlide[] = [];
    const unchanged = new Map(
      (previous ?? [])
        .filter((p) => p.renderFilename)
        .map((p) => [p.html, p] as const),
    );
    // Advanced only by slots that actually take a photograph, so two photo
    // slides never land on the same picture just because a flat slide sat
    // between them. It now advances per SLOT rather than per slide, which is
    // the same rule applied one level down: a slide asking for two pictures
    // takes the next two, so a comparison shows two things rather than one
    // thing twice.
    let nextPhoto = 0;
    for (let i = 0; i < checked.designs.length; i++) {
      const design = checked.designs[i];
      // Slots past the cap are left unassigned deliberately: the audit has
      // already flagged them as unfillable, and handing one a photograph would
      // contradict that. They render with the <img> dropped instead.
      const slots = photoSlotsUsed(design.html).filter((s) => s <= MAX_PHOTO_SLOTS);
      const already = unchanged.get(design.html);

      // A repair returns the WHOLE post with only the named slides fixed, so a
      // slide can come back byte-identical. With a photographer that has to be
      // settled BEFORE any photograph is made: re-photographing a slide the
      // repair did not touch would pay for the same picture twice and change a
      // slide nobody asked to change.
      if (already && makePhoto) {
        already.violations.forEach((v) => problems.push(`Slide ${i + 1}: ${v}`));
        rendered.push({ ...already, violations: [...already.violations] });
        continue;
      }

      // Made-beats-taken, positional slots, and a rotation that advances per
      // SLOT: the rule lives in @/lib/design/choosePhotos, where it is tested.
      const chosen = await choosePhotos({
        slots,
        scenes: design.photos ?? [],
        fallbackScene: design.photo ?? "",
        library: photos,
        nextPhoto,
        makePhoto,
        onPhotographing: () =>
          onProgress?.(`Photographing slide ${i + 1} of ${checked.designs.length}`),
      });
      const forThisSlide = chosen.photos;
      nextPhoto = chosen.nextPhoto;
      const assetIds = forThisSlide.map((p) => p?.id ?? null);

      // Identical markup on the identical photographs paints identical pixels.
      if (already && sameAssetIds(already.photoAssetIds, assetIds)) {
        already.violations.forEach((v) => problems.push(`Slide ${i + 1}: ${v}`));
        rendered.push({ ...already, violations: [...already.violations] });
        continue;
      }

      onProgress?.(`Drawing slide ${i + 1} of ${checked.designs.length}`);
      const { renderFilename, violation } = await renderOne(
        design,
        system!,
        aspectRatio,
        forThisSlide,
        options.logoPath ?? null,
      );
      if (violation) problems.push(`Slide ${i + 1}: ${violation}`);
      rendered.push({
        html: design.html,
        renderFilename,
        photo: design.photo,
        photoScenes: design.photos,
        photoAssetId: assetIds[0] ?? null,
        photoAssetIds: assetIds,
        violations: violation
          ? [...design.violations, violation]
          : design.violations,
      });
    }
    // Held to the cover and photograph parts of the direction: a direction
    // the model may ignore is how every cover ended up the same.
    if (!ad) problems.push(...directionProblems(checked.designs.map((d) => d.html), move, treatment));
    return { slides: rendered, problems };
  }

  const firstText = textOf(first);
  const payload = extractDesignPayload(firstText);
  let checked = await attempt(payload.slides);
  let caption = payload.caption;
  let repaired = false;

  // EXACTLY ONE repair call. A model that cannot satisfy the constraints twice
  // will not satisfy them on the fifth attempt either, and the operator pays
  // for every attempt. What survives is shown flagged.
  if (checked.problems.length > 0) {
    repaired = true;
    onProgress?.("Correcting what didn't fit the brand's rules");
    const repair = await ask([
      { role: "user", content: userPrompt },
      { role: "assistant", content: firstText },
      {
        role: "user",
        content: `These designs break the brand's own rules or will not render:\n\n${checked.problems
          .map((p) => `- ${p}`)
          .join(
            "\n",
          )}\n\nReturn the WHOLE post again, corrected, in the same format. Keep everything that was not named above. Fix only what is listed.`,
      },
    ]);
    addUsage(repair);
    try {
      const second = extractDesignPayload(textOf(repair));
      const recheck = await attempt(second.slides, checked.slides);
      // Take the repair only if it is actually better. One that returns fewer
      // slides, or more problems, is a regression -- keep the first.
      if (
        recheck.slides.length >= checked.slides.length &&
        recheck.problems.length < checked.problems.length
      ) {
        checked = recheck;
        caption = second.caption || caption;
      }
    } catch {
      // A repair that does not parse leaves the first attempt standing.
    }
  }

  return { designed: true, slides: checked.slides, caption, repaired, usage };
}

/**
 * Redesign ONE slide.
 *
 * This is the whole editing model for a designed slide. There are no inspector
 * controls because there is no fixed slot for them to point at -- the AI
 * decided where the heading goes -- so an operator accepts what they see,
 * regenerates it, or nudges it with a sentence ("make the headline bigger",
 * "try it on the dark ground").
 *
 * The previous markup goes back in as the assistant's turn, so a nudge is a
 * revision of THIS design rather than a fresh attempt at the topic: "bigger"
 * has no meaning without the thing it is bigger than.
 */
export async function redesignSlide(
  input: {
    topic: string;
    /** The markup being revised. */
    previousHtml: string;
    /** Stored archetype JSON when the slide was built with the brand-kit compiler. */
    previousArchetypeSpec?: string | null;
    /** 0-based index of this slide in its carousel (for counter preservation). */
    slideIndex?: number;
    /** Total slides in this carousel (for counter preservation). */
    slideCount?: number;
    /** The operator's instruction, or null for a plain regenerate. */
    note: string | null;
    aspectRatio?: "1:1" | "4:5" | "9:16";
    /** The photograph this slide already has: it keeps the first slot. */
    photo?: PhotoChoice | null;
    /**
     * What `photo` shows: the brief it was made from. The model never sees the
     * picture, so without this it designs around a scene of its own invention
     * and writes that scene down as the slide's brief.
     */
    photoBrief?: string | null;
    /**
     * Everything the library can supply, for a slide the model redesigns into
     * a genuine comparison. Without it a redesign carried one photograph, so
     * the prompt forbade a second slot outright and "make this a split screen,
     * infrared on top" could not be answered.
     */
    photoLibrary?: PhotoChoice[];
    logoPath?: string | null;
    /**
     * Makes a photograph to the scene the redesign writes. A slot the slide
     * did not already have a picture for gets one MADE to its brief rather
     * than the library's first photograph, which is how every "add a
     * background image" used to land on the same generic shot. The library
     * stays the fallback when this declines or fails.
     */
    makePhoto?: (scene: string) => Promise<PhotoChoice | null>;
  },
  meter: MeterContext,
  model: string = CONTENT_MODEL,
): Promise<{ slide: DesignedSlide; usage: GenerateResult["usage"] } | null> {
  const system = getDesignSystem();
  if (!system) return null;

  const storedArchetype = parseStoredArchetypeSpec(input.previousArchetypeSpec);
  if (storedArchetype) {
    return redesignArchetypeSlide(
      {
        topic: input.topic,
        previousSpec: storedArchetype,
        slideIndex: input.slideIndex ?? 0,
        slideCount: input.slideCount ?? 1,
        note: input.note,
        aspectRatio: input.aspectRatio ?? "4:5",
        photo: input.photo,
        logoPath: input.logoPath,
        makePhoto: input.makePhoto,
      },
      system,
      meter,
      model,
    );
  }

  const aspectRatio = input.aspectRatio ?? "1:1";
  const { width, height } = canvasFor(aspectRatio);
  const hasPhotography = !!input.photo;
  const photoBrief = input.photo ? cleanScene(input.photoBrief ?? "") : "";
  const keepsPhoto = photoBrief !== "";

  // The slide's own photograph first, then the rest of the library with it
  // removed, so the count is of DISTINCT pictures and redesignPhotoSlots draws
  // a second slot from something the slide is not already showing.
  const available: PhotoChoice[] = [
    ...(input.photo ? [input.photo] : []),
    ...(input.photoLibrary ?? []).filter(
      (p) => input.photo == null || p.id == null || p.id !== input.photo.id,
    ),
  ];

  // Computed from the real logo file, not stated as a fraction: its height is
  // its own aspect ratio at the stamped width, which no fixed phrasing can
  // stand in for. See logoReserveRule.
  const reserve = input.logoPath ? await logoBox(input.logoPath, width, height) : null;

  const systemPrompt = [
    getBusinessContext(),
    describeSystemForDesign(system),
    DESIGN_RULES,
    logoReserveRule(reserve, width, height),
    safeZoneRule(width, height),
    // Counted over what a redesign can ACTUALLY fill: the slide's own
    // photograph plus the library behind it. It used to be `input.photo ? 1 :
    // 0`, which is the count that makes photographyRuleFor emit "do NOT write
    // {{PHOTO:2}} anywhere" -- so a two-photograph slide was unreachable from
    // the one place an operator asks for one, and the request came back as a
    // single picture with no error. A library that genuinely holds one
    // photograph still gets that rule, since two slots would then show the
    // same picture twice under two headings.
    photographyRuleFor(available.length),
    getSignoffRule("social"),
  ]
    .filter(Boolean)
    .join("\n\n");

  const askFor = `Topic: ${input.topic}\n\nDesign ONE slide on a ${width}x${height} canvas. Return ONLY the JSON in <design>...</design>, with exactly one entry in "slides".`;

  const redesignMove = pickOpeningMove(
    recentList(RECENT_OPENING_MOVES_KEY, readKey<string | null>(LAST_OPENING_MOVE_KEY, null)),
    hasPhotography,
  );

  const message = await meteredCreateStreamed(meter, () => ({
    model,
    max_tokens: DESIGN_MAX_TOKENS,
    thinking: { type: "adaptive" as const },
    system: [
      {
        type: "text" as const,
        text: systemPrompt,
        cache_control: { type: "ephemeral" as const },
      },
    ],
    messages: [
      { role: "user" as const, content: askFor },
      {
        role: "assistant" as const,
        content: `<design>\n${JSON.stringify({ caption: "", slides: [{ photos: [photoBrief], html: input.previousHtml }] })}\n</design>`,
      },
      {
        role: "user" as const,
        content: (input.note?.trim()
          ? `${input.note.trim()}\n\nRedesign that slide accordingly. Keep everything the instruction does not touch. Same format.`
          : // A plain regenerate with no steer lands on a near-identical
            // composition surprisingly often — the model has just written this
            // slide, and it is the strongest thing in its context. Naming a
            // different direction is what makes "again, differently" actually
            // different. Only when the operator gave no instruction of their
            // own: a note is a steer, and this would fight it.
            `Design that slide again, differently. Same content, a different composition -- take it toward ${redesignMove.directive}. Same format.`) +
          (keepsPhoto
            ? `\n\nThe photograph in {{PHOTO}} stays. It shows: ${photoBrief}. Design around that picture and keep "photos"[0] as that description.`
            : ""),
      },
    ],
  }));

  if (message.stop_reason === "max_tokens") {
    throw new Error("The design ran out of room before it finished. Try a shorter note.");
  }

  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  const payload = extractDesignPayload(text);
  const first = payload.slides[0];
  if (!first) throw new Error("The designer returned no slide.");

  const checked = checkDesigns([first], system, getConfiguredFacts());
  const design = checked.designs[0];

  // The same slot-indexed assignment `attempt` makes, for the same reason:
  // renderDesignedSlide reads photos[slot - 1], so a redesign that comes back
  // using only {{PHOTO:2}} -- which the system prompt this very call sent
  // teaches it -- must not have its one photograph land at index 0, where the
  // markup has no <img> to fill. A one-entry list did exactly that, and the
  // slide came back with no photograph at all while renderFilename was
  // non-null, so the route's null-render guard showed the operator a broken
  // slide as a success. Slots past the cap stay unassigned: the audit has
  // already flagged them as unfillable, and handing one a photograph would
  // contradict that.
  //
  // The slide's own photograph keeps the first slot -- a plain regenerate is a
  // change of composition, not of picture -- and a second slot draws a
  // DIFFERENT one from the library. See redesignPhotoSlots.
  const forThisSlide = redesignPhotoSlots(design.html, input.photo ?? null, available);
  if (input.makePhoto) {
    const scenes = design.photos ?? [];
    for (let i = 0; i < forThisSlide.length; i++) {
      const pick = forThisSlide[i];
      // Slot 1 keeps the slide's own photograph; every other filled slot was
      // about to be handed a library picture.
      if (pick == null || (i === 0 && input.photo != null && pick === input.photo)) continue;
      const scene = (scenes[i] ?? (i === 0 ? design.photo : "") ?? "").trim() || input.note?.trim() || input.topic;
      try {
        const made = await input.makePhoto(scene);
        if (made) forThisSlide[i] = made;
      } catch (err) {
        if (err instanceof AiCapError) throw err;
        console.warn("[redesignSlide] photograph failed, using the library instead:", err);
      }
    }
  }
  // Derived from the list that was RENDERED, never from "does this markup use
  // a photograph": recording [input.photo.id] for markup using only slot 2
  // claimed slot 1 held that asset while the render carried no photograph --
  // and that id goes on to become the row's background_asset_id.
  const assetIds = forThisSlide.map((p) => p?.id ?? null);

  const { renderFilename, violation } = await renderOne(
    design,
    system,
    aspectRatio,
    forThisSlide,
    input.logoPath ?? null,
  );

  // The model's slot 1 brief is a guess at a picture it never saw; when slot 1
  // still holds the photograph it was given, that photograph's own brief is
  // the true one. See briefsAfterRedesign.
  const briefs = briefsAfterRedesign({
    keptPhotoId: input.photo?.id ?? null,
    keptBrief: photoBrief,
    slotIds: assetIds,
    photo: design.photo,
    photos: design.photos,
  });

  return {
    slide: {
      html: design.html,
      renderFilename,
      photo: briefs.photo,
      photoScenes: briefs.photos,
      photoAssetId: assetIds[0] ?? null,
      photoAssetIds: assetIds,
      violations: violation
        ? [...design.violations, violation]
        : design.violations,
    },
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
    },
  };
}
