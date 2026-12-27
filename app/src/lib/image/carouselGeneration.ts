import "server-only";

import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import { designPost } from "@/lib/ai/designPost";
import { AiCapError } from "@/lib/ai/usage";
import { withUsageContextIfNone } from "@/lib/ai/usageContext";
import { getBrandImageStyle } from "@/lib/settings";
import { getBusinessProfile } from "@/lib/businessProfile";
import { resolveLogoPath } from "@/lib/branding";
import { buildImagePrompt, defaultImageStyle, fallbackScene } from "@/lib/ai/image/prompt";
import { isImageGenConfigured } from "@/lib/ai/image/falClient";
import { generatePostImage } from "@/lib/ai/image/generatePostImage";
import { getTemplate, templateUsesPhoto } from "@/lib/image/templates";
import { DESIGNED_TEMPLATE_ID } from "@/lib/image/paintSlide";
import { libraryFilePath, photoChoices } from "@/lib/image/library";
import { getDesignSystem } from "@/lib/design/system";
import { refreshSlidesContent } from "@/lib/ai/refreshSlides";
import { DEFAULT_SINGLE_TEMPLATE } from "@/lib/image/slots";
import { serialisePhotoAssetIds } from "@/lib/image/photoAssetIds";
import { serialisePhotoScenes } from "@/lib/image/photoScenes";
import {
  addSlide,
  deleteSlot,
  getCarousel,
  setGenerationStage,
  setGenerationStatus,
  updateSlide,
} from "@/lib/image/carousels";
import { queueSlideImages, type SlideImageJob } from "@/lib/image/autoImages";

/**
 * Writing a carousel, DETACHED from the request that asked for it.
 *
 * Why detached at all: a generation takes a minute or more, and it used to run
 * inside the POST that started it, with the operator parked on a "Writing..."
 * screen that owned the only handle on it. Clicking anything -- Templates, the
 * back button, another design -- unmounted that screen, and the work went with
 * it. The operator's report was "it stopped the whole generation", and nothing
 * in the product disagreed: there was no record that a generation was ever
 * running, so there was nothing to come back to.
 *
 * This is the shape queueSlideImages already uses for slide backgrounds (which
 * is why the two live next to each other): capture the tenant while still in
 * the request, hand the work to a continuation that re-enters that tenant, and
 * keep the state on the row so any later page load can find it. Railway runs
 * this app as a persistent `next start` process, not serverless, so the
 * continuation genuinely survives the response.
 */
export interface CarouselGenerationInput {
  tenantId: number;
  carouselId: number;
  topic: string;
  slideCount: number;
  tone: string | null;
  slotKey: string;
  replaceExisting: boolean;
  aspectRatio?: "4:5" | "1:1" | "9:16";
}

/**
 * Mark the design as writing and hand the run to a detached continuation.
 *
 * The status is set HERE, inside the request, rather than inside the
 * continuation: the client navigates to the editor the moment this returns, and
 * an editor that arrived before the continuation had set 'writing' would see an
 * empty design and conclude nothing was happening.
 */
export function queueCarouselGeneration(input: CarouselGenerationInput): void {
  setGenerationStatus(input.carouselId, "writing");
  void runWithTenant(input.tenantId, () => runAndRecord(input));
}

/**
 * The same run, but one at a time across the whole process.
 *
 * The agent creates a week of posts in one approval: seven designs, each two
 * to four minutes of model calls and renders. Fired the way the editor's
 * Generate button fires them they would all run at once, and seven concurrent
 * satori renders on the one Node process that serves every tenant is the kind
 * of load that turns into a restart. So they queue behind each other instead.
 *
 * The row says 'writing' from the moment it is queued -- the editor and the
 * agent's list both need to show it as in hand -- and is stamped 'writing'
 * AGAIN when its turn actually comes, which restarts the staleness clock
 * (generationState's GENERATION_STALE_MS). Without that second stamp the
 * seventh post in a queue would be reported as lost before it had begun.
 *
 * A failed run never breaks the chain: each link swallows its own outcome
 * into the row, so the next design always gets its turn.
 */
let generationQueue: Promise<void> = Promise.resolve();

export function enqueueCarouselGeneration(input: CarouselGenerationInput): void {
  setGenerationStatus(input.carouselId, "writing");
  generationQueue = generationQueue
    .then(() =>
      runWithTenant(input.tenantId, async () => {
        // The design may have been deleted while it waited; a run on a
        // missing row would only log an error that means nothing to anyone.
        if (!getCarousel(input.carouselId)) return;
        setGenerationStatus(input.carouselId, "writing");
        await runAndRecord(input);
      }),
    )
    .catch(() => {
      // runAndRecord never throws; this guards the chain against anything
      // runWithTenant itself might raise, so one bad link cannot stall the rest.
    });
}

/** Run one generation and write its outcome onto the row. Never throws. */
async function runAndRecord(input: CarouselGenerationInput): Promise<void> {
  try {
    // For the AI usage page: a design made on its own is filed under itself.
    const name = getCarousel(input.carouselId)?.name || input.topic;
    await withUsageContextIfNone({ ref: `post:${input.carouselId}`, label: `Post: ${name}`.slice(0, 120) }, () =>
      runCarouselGeneration(input),
    );
    setGenerationStatus(input.carouselId, null);
  } catch (err) {
    const message =
      err instanceof AiCapError
        ? err.message
        : err instanceof Error
          ? err.message
          : "Couldn't write the slides.";
    console.error(`[carousel-generate] design ${input.carouselId} failed:`, err);
    setGenerationStatus(input.carouselId, "failed", message);
  }
}

/**
 * One template slide with copy written for it, and a background queued if the
 * template shows one. Mirrors what the editor does when an operator starts a
 * single post with AI and presses Refresh copy: the same copy writer
 * (refreshSlidesContent) and the same background queue.
 */
async function writeSingleTemplateSlide(input: CarouselGenerationInput): Promise<void> {
  const { tenantId, carouselId, topic, tone, slotKey, replaceExisting } = input;
  const copy = await refreshSlidesContent({
    slides: [{ template: DEFAULT_SINGLE_TEMPLATE, heading: "", body: "" }],
    designName: topic,
    tone,
    tenantId,
  });
  const written = copy.slides[0];
  if (!written) throw new Error("The copy writer returned no slide.");

  if (replaceExisting) deleteSlot(carouselId, slotKey);

  const template = getTemplate(DEFAULT_SINGLE_TEMPLATE);
  const houseStyle = isImageGenConfigured()
    ? (getBrandImageStyle() ?? defaultImageStyle(getBusinessProfile()))
    : null;
  const prompt =
    houseStyle && template && templateUsesPhoto(template)
      ? buildImagePrompt({
          houseStyle,
          scene: fallbackScene({ heading: written.heading, body: written.body }),
        })
      : null;

  const row = addSlide({
    carouselSetId: carouselId,
    slotKey,
    templateId: DEFAULT_SINGLE_TEMPLATE,
    aspectRatio: "1:1",
    headingText: template?.headingHighlight ? written.heading : written.heading.replace(/\*/g, ""),
    bodyText: written.body,
    caption: copy.caption,
    imagePrompt: prompt,
    imageStatus: prompt ? "generating" : null,
  });
  if (prompt) queueSlideImages(tenantId, [{ slideId: row.id, prompt, aspectRatio: "1:1" }]);
}

/**
 * The generation itself. Throws on failure -- the caller decides whether that
 * becomes a response or a row of state.
 */
export async function runCarouselGeneration(
  input: CarouselGenerationInput,
): Promise<void> {
  const { tenantId, carouselId, topic, slideCount, tone, slotKey, replaceExisting } =
    input;
  const aspectRatio: "4:5" | "1:1" | "9:16" = input.aspectRatio ?? "4:5";
  const carousel = getCarousel(carouselId);
  if (!carousel) throw new Error("The design was deleted while it was being written.");

  // A single-image post without a design system. designPost designs one slide
  // as readily as ten, but its template fallback (generateCarouselSlides) is a
  // SERIES writer and refuses fewer than two -- and a single post is not a
  // short series, it is one statement. The studio's own single-post flow seeds
  // one template slide and has the copy written onto it; this is that flow,
  // run detached so the agent can queue a single the same way as a carousel.
  if (slideCount === 1 && !getDesignSystem()) {
    await writeSingleTemplateSlide(input);
    db.update(schema.carouselSets)
      .set({ updatedAt: new Date() })
      .where(eq(schema.carouselSets.id, carouselId))
      .run();
    return;
  }

  // A designed slide names the scene it wants. So the photograph is MADE to
  // that brief, one per photo slot, rather than taken off the shelf -- a
  // slide asking for "a quiet treatment room, late afternoon light" should get
  // that, not the next thing in the library because it happened to be next.
  //
  // The library is the fallback, still rotated so two photo slides never land
  // on the same picture. It stopped being a good default the day real
  // photographs went into it: the rotation has no idea which of 162 pictures
  // suits this slide, so it reached for whatever came next.
  const imageGen = isImageGenConfigured();
  const houseStyle = imageGen
    ? (getBrandImageStyle() ?? defaultImageStyle(getBusinessProfile()))
    : null;
  const photos = photoChoices();
  const makePhoto =
    imageGen && houseStyle
      ? async (scene: string) => {
          const asset = await generatePostImage(
            {
              prompt: buildImagePrompt({ houseStyle, scene: scene || topic }),
              aspectRatio,
            },
            { tenantId, agentKey: "carousel" },
          );
          return { id: asset.id, path: libraryFilePath(asset.filename) };
        }
      : undefined;

  // designPost is the entry point for BOTH paths: with a tenant design system
  // the AI designs each slide via brand-kit archetypes + real-photo matching +
  // vision QA; without one it delegates to generateCarouselSlides unchanged.
  const result = await designPost(
    { topic, slideCount, tone, styleSlot: slotKey },
    { tenantId, agentKey: "carousel" },
    undefined,
    {
      aspectRatio,
      photos,
      makePhoto: makePhoto
        ? async (scene) => {
            try {
              return await makePhoto(scene);
            } catch (err) {
              // The monthly cap is the operator's to act on, so it stops the
              // run and reaches them as the reason it stopped. Anything else
              // -- the provider hiccuping on one image -- falls back to the
              // library rather than losing a post that is otherwise written.
              if (err instanceof AiCapError) throw err;
              console.warn(
                `[carousel-generate] design ${carouselId}: photograph failed, using the library instead:`,
                err,
              );
              return null;
            }
          }
        : undefined,
      // The design carries the logo the same way a template slide does, and
      // obeys the same per-design switch.
      logoPath: carousel.showLogo ? resolveLogoPath() : null,
      onProgress: (stage) => setGenerationStage(carouselId, stage),
    },
  );

  setGenerationStage(carouselId, "Saving the slides");

  // Inherit accent from the previous first slide in this slot (or the
  // design's first slide overall) for visual continuity.
  const slotSlides = carousel.slides.filter((s) => s.slotKey === slotKey);
  const previousAccent =
    slotSlides[0]?.accentColor ?? carousel.slides[0]?.accentColor ?? "#2c6ce0";

  if (replaceExisting) deleteSlot(carouselId, slotKey);

  const jobs: SlideImageJob[] = [];

  try {
    if (result.designed) {
      // A designed slide stores its markup and its render. There is no
      // imagePrompt and no queueSlideImages: the photograph is embedded in the
      // markup at render time, so the AI-background queue plays no part.
      for (let i = 0; i < result.slides.length; i++) {
        const slide = result.slides[i];
        addSlide({
          carouselSetId: carouselId,
          slotKey,
          templateId: DESIGNED_TEMPLATE_ID,
          aspectRatio,
          // A designed slide has no slots; its copy lives inside the markup.
          headingText: "",
          bodyText: "",
          caption: i === 0 ? result.caption : "",
          designHtml: slide.html,
          archetypeSpec: slide.archetypeSpec ?? null,
          renderFilename: slide.renderFilename,
          // Recorded so the slide can be re-rendered, or re-photographed,
          // against what it actually asked for. Inert for painting -- a
          // designed slide is its stored PNG (see paintSlide).
          backgroundAssetId: slide.photoAssetId ?? undefined,
          // Slot 1 stays in background_asset_id, so a one-photograph slide is
          // stored exactly as it was before two-photograph slides existed;
          // this column is written only when there is a second one to record.
          photoAssetIds: serialisePhotoAssetIds(slide.photoAssetIds),
          imagePrompt: slide.photo || null,
          // Slot 1's scene stays in image_prompt (above), the same as before;
          // this column is written only when the design named a second one, so
          // "Make a new photo" on slot 2 is briefed with slot 2's scene rather
          // than slot 1's.
          photoScenes: serialisePhotoScenes(slide.photoScenes),
        });
      }
    } else {
      for (let i = 0; i < result.slides.length; i++) {
        const slide = result.slides[i];
        // Only spend on a background the template can actually show — several
        // (quote, CTA, checklist, myth, stat, save) never paint one, and an
        // image generated for those is metered money buying nothing.
        const template = getTemplate(slide.template);
        // *asterisk* highlight markup only means something to templates that
        // parse it — anywhere else it would render literally.
        const heading = template?.headingHighlight
          ? slide.heading
          : slide.heading.replace(/\*/g, "");
        const wantsImage = houseStyle && template && templateUsesPhoto(template);
        const prompt = wantsImage
          ? buildImagePrompt({
              houseStyle,
              scene:
                slide.image?.trim() ||
                fallbackScene({ heading: slide.heading, body: slide.body }),
            })
          : null;
        const row = addSlide({
          carouselSetId: carouselId,
          slotKey,
          templateId: slide.template,
          aspectRatio: "1:1",
          headingText: heading,
          bodyText: slide.body,
          // Some templates read the tagline as content (the stat, the tip
          // label) — carry it when the generator wrote one.
          tagline: slide.tagline ?? null,
          // Caption belongs to the carousel as a whole — store it on slide[0]
          caption: i === 0 ? result.caption : "",
          accentColor: previousAccent,
          imagePrompt: prompt,
          imageStatus: prompt ? "generating" : null,
        });
        if (prompt) jobs.push({ slideId: row.id, prompt, aspectRatio: "1:1" });
      }

      if (jobs.length > 0) queueSlideImages(tenantId, jobs);
    }
  } catch (err) {
    // A mid-loop failure must not strand earlier-inserted slides at
    // 'generating' — that state is only ever cleared by the queue, which
    // won't fire now. Mark them failed (best-effort) so the designer shows
    // a Retry instead of an eternal spinner.
    for (const job of jobs) {
      try {
        updateSlide(job.slideId, {
          imageStatus: "failed",
          imageError: "Slide creation failed part-way — regenerate the carousel.",
        });
      } catch {
        // best effort
      }
    }
    throw err;
  }

  db.update(schema.carouselSets)
    .set({ updatedAt: new Date() })
    .where(eq(schema.carouselSets.id, carouselId))
    .run();
}
