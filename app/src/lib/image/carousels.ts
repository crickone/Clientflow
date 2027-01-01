import "server-only";

import { db, schema } from "@/lib/db";
import type { CarouselSet, CarouselSlide } from "@/lib/db/schema";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  honestGenerationState,
  type GenerationStatus,
} from "@/lib/image/generationState";

export interface CarouselWithSlides extends CarouselSet {
  slides: CarouselSlide[];
}

/**
 * Record where a detached generation has got to. Starting a run stamps the
 * time, so staleness can be judged later; finishing or failing clears it.
 */
export function setGenerationStatus(
  carouselId: number,
  status: GenerationStatus,
  error: string | null = null,
): void {
  db.update(schema.carouselSets)
    .set({
      generationStatus: status,
      generationError: error,
      generationStartedAt: status === "writing" ? new Date() : null,
      // A stage belongs to a run. Starting one clears the last run's, and
      // ending one leaves nothing behind to be shown next to a finished design.
      generationStage: null,
    })
    .where(eq(schema.carouselSets.id, carouselId))
    .run();
}

/**
 * Say what the run is doing. Best-effort and deliberately unguarded: a stage
 * that fails to write must never take a generation down with it.
 */
export function setGenerationStage(carouselId: number, stage: string): void {
  try {
    db.update(schema.carouselSets)
      .set({ generationStage: stage })
      .where(eq(schema.carouselSets.id, carouselId))
      .run();
  } catch {
    // Nothing to do: the stage is a courtesy, the run is the work.
  }
}

/** Apply the staleness rule (see ./generationState) to a row on its way out. */
function withHonestGenerationState<T extends CarouselSet>(set: T): T {
  return {
    ...set,
    ...honestGenerationState({
      generationStatus: set.generationStatus as GenerationStatus,
      generationError: set.generationError,
      generationStartedAt: set.generationStartedAt,
    }),
  };
}

export function createCarousel(input: { name: string }): CarouselSet {
  const [row] = db
    .insert(schema.carouselSets)
    .values({ name: input.name })
    .returning()
    .all();
  return row;
}

/**
 * Return a carousel set with every slide across every slot. The UI groups
 * them by slot_key client-side.
 */
export function getCarousel(id: number): CarouselWithSlides | null {
  const set = db
    .select()
    .from(schema.carouselSets)
    .where(eq(schema.carouselSets.id, id))
    .get();
  if (!set) return null;
  const slides = db
    .select()
    .from(schema.carouselSlides)
    .where(eq(schema.carouselSlides.carouselSetId, id))
    .orderBy(
      asc(schema.carouselSlides.slotKey),
      asc(schema.carouselSlides.slideOrder),
    )
    .all();
  return { ...withHonestGenerationState(set), slides };
}

export interface CarouselSummary extends CarouselSet {
  slideCount: number;
  firstSlide: CarouselSlide | null;
}

/**
 * Every design, newest first. Versions of an ad (ad_creative_id set) are left
 * out unless asked for: Content Studio shows an ad once, as the ad, and only
 * the Ads manager's picture picker wants its versions as designs.
 */
export function listCarousels(opts: { includeAdVersions?: boolean } = {}): CarouselSummary[] {
  const sets = db
    .select()
    .from(schema.carouselSets)
    .orderBy(desc(schema.carouselSets.updatedAt))
    .all()
    .filter((s) => opts.includeAdVersions || s.adCreativeId == null);

  if (sets.length === 0) return [];

  // Single query for all slides instead of N+1 per carousel set.
  const allSlides = db
    .select()
    .from(schema.carouselSlides)
    .orderBy(asc(schema.carouselSlides.slideOrder), asc(schema.carouselSlides.id))
    .all();

  const slidesBySet = new Map<number, CarouselSlide[]>();
  for (const slide of allSlides) {
    const arr = slidesBySet.get(slide.carouselSetId);
    if (arr) arr.push(slide);
    else slidesBySet.set(slide.carouselSetId, [slide]);
  }

  return sets.map((s) => {
    const slides = slidesBySet.get(s.id) ?? [];
    return {
      ...withHonestGenerationState(s),
      slideCount: slides.length,
      firstSlide: slides[0] ?? null,
    };
  });
}

export function duplicateCarousel(id: number): CarouselWithSlides | null {
  const src = getCarousel(id);
  if (!src) return null;
  const baseName = src.name.replace(/\s*\(copy(?:\s+\d+)?\)\s*$/i, "").trim() || src.name;
  const copyName = `${baseName} (copy)`.slice(0, 180);
  const now = new Date();

  const newSetId = db.transaction((tx) => {
    const inserted = tx
      .insert(schema.carouselSets)
      .values({
        name: copyName,
        showLogo: src.showLogo,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.carouselSets.id })
      .get();

    for (const s of src.slides) {
      const { id: _slideId, carouselSetId: _oldSetId, ...rest } = s;
      tx.insert(schema.carouselSlides)
        .values({
          ...rest,
          carouselSetId: inserted.id,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    return inserted.id;
  });

  return getCarousel(newSetId);
}

export function updateCarousel(
  id: number,
  patch: { name?: string; showLogo?: boolean },
) {
  db.update(schema.carouselSets)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(schema.carouselSets.id, id))
    .run();
}

export function deleteCarousel(id: number) {
  db.delete(schema.carouselSets)
    .where(eq(schema.carouselSets.id, id))
    .run();
}

export interface AddSlideInput {
  carouselSetId: number;
  slotKey?: string;
  templateId: string;
  aspectRatio: "1:1" | "9:16" | "4:5";
  headingText?: string;
  bodyText?: string;
  tagline?: string | null;
  caption?: string;
  headingFont?: string | null;
  bodyFont?: string | null;
  accentColor?: string;
  backgroundColor?: string | null;
  backgroundAssetId?: number | null;
  /** Asset id per photo slot, as JSON (lib/image/photoAssetIds.ts). Null unless
   *  the slide carries more than one photograph. */
  photoAssetIds?: string | null;
  backgroundFit?: "cover" | "contain";
  backgroundOffsetX?: number;
  backgroundOffsetY?: number;
  backgroundZoom?: number;
  imageStatus?: "generating" | "ready" | "failed" | null;
  imagePrompt?: string | null;
  /** The design's scene per photo slot, as JSON (lib/image/photoScenes.ts).
   *  Null unless the slide carries more than one scene. */
  photoScenes?: string | null;
  /** Serialized LayoutSpec for an AI-composed slide (lib/design/grammar.ts).
   *  Null on every slide that uses one of the fixed templates. */
  layoutJson?: string | null;
  /** AI-authored HTML for a designed slide (lib/design/renderDesign.ts). */
  designHtml?: string | null;
  /** Structured JSON archetype spec compiled into designHtml (lib/design/archetypes.ts). */
  archetypeSpec?: string | null;
  /** Filename of the PNG rendered from it (lib/image/renderStore.ts). */
  renderFilename?: string | null;
}

export function addSlide(input: AddSlideInput): CarouselSlide {
  const slotKey = input.slotKey ?? "default";

  const max = db
    .select({
      m: sql<number>`COALESCE(MAX(${schema.carouselSlides.slideOrder}), -1)`,
    })
    .from(schema.carouselSlides)
    .where(
      and(
        eq(schema.carouselSlides.carouselSetId, input.carouselSetId),
        eq(schema.carouselSlides.slotKey, slotKey),
      ),
    )
    .get();
  const nextOrder = (max?.m ?? -1) + 1;

  const [row] = db
    .insert(schema.carouselSlides)
    .values({
      carouselSetId: input.carouselSetId,
      slotKey,
      slideOrder: nextOrder,
      templateId: input.templateId,
      aspectRatio: input.aspectRatio,
      headingText: input.headingText ?? "",
      bodyText: input.bodyText ?? "",
      tagline: input.tagline ?? null,
      caption: input.caption ?? "",
      headingFont: input.headingFont ?? null,
      bodyFont: input.bodyFont ?? null,
      accentColor: input.accentColor ?? "#2c6ce0",
      backgroundColor: input.backgroundColor ?? null,
      backgroundAssetId: input.backgroundAssetId ?? null,
      photoAssetIds: input.photoAssetIds ?? null,
      backgroundFit: input.backgroundFit ?? "cover",
      backgroundOffsetX: input.backgroundOffsetX ?? 0.5,
      backgroundOffsetY: input.backgroundOffsetY ?? 0.5,
      backgroundZoom: input.backgroundZoom ?? 1,
      imageStatus: input.imageStatus ?? null,
      imagePrompt: input.imagePrompt ?? null,
      photoScenes: input.photoScenes ?? null,
      layoutJson: input.layoutJson ?? null,
      designHtml: input.designHtml ?? null,
      archetypeSpec: input.archetypeSpec ?? null,
      renderFilename: input.renderFilename ?? null,
    })
    .returning()
    .all();

  db.update(schema.carouselSets)
    .set({ updatedAt: new Date() })
    .where(eq(schema.carouselSets.id, input.carouselSetId))
    .run();

  return row;
}

export function updateSlide(
  slideId: number,
  patch: Partial<Omit<CarouselSlide, "id" | "carouselSetId" | "createdAt">>,
) {
  const before = db
    .select()
    .from(schema.carouselSlides)
    .where(eq(schema.carouselSlides.id, slideId))
    .get();
  if (!before) return;
  db.update(schema.carouselSlides)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(schema.carouselSlides.id, slideId))
    .run();
  db.update(schema.carouselSets)
    .set({ updatedAt: new Date() })
    .where(eq(schema.carouselSets.id, before.carouselSetId))
    .run();
}

export function deleteSlide(slideId: number) {
  const before = db
    .select()
    .from(schema.carouselSlides)
    .where(eq(schema.carouselSlides.id, slideId))
    .get();
  if (!before) return;
  db.delete(schema.carouselSlides)
    .where(eq(schema.carouselSlides.id, slideId))
    .run();
  // Compact slide_order within the slot so it stays 0..N-1
  const remaining = db
    .select()
    .from(schema.carouselSlides)
    .where(
      and(
        eq(schema.carouselSlides.carouselSetId, before.carouselSetId),
        eq(schema.carouselSlides.slotKey, before.slotKey),
      ),
    )
    .orderBy(asc(schema.carouselSlides.slideOrder))
    .all();
  remaining.forEach((s, idx) => {
    if (s.slideOrder !== idx) {
      db.update(schema.carouselSlides)
        .set({ slideOrder: idx })
        .where(eq(schema.carouselSlides.id, s.id))
        .run();
    }
  });
  db.update(schema.carouselSets)
    .set({ updatedAt: new Date() })
    .where(eq(schema.carouselSets.id, before.carouselSetId))
    .run();
}

/**
 * Delete every slide inside a single slot. Used by Generate to wipe before
 * inserting fresh slides.
 */
export function deleteSlot(carouselSetId: number, slotKey: string) {
  db.delete(schema.carouselSlides)
    .where(
      and(
        eq(schema.carouselSlides.carouselSetId, carouselSetId),
        eq(schema.carouselSlides.slotKey, slotKey),
      ),
    )
    .run();
  db.update(schema.carouselSets)
    .set({ updatedAt: new Date() })
    .where(eq(schema.carouselSets.id, carouselSetId))
    .run();
}

/**
 * Re-order slides within a slot by passing an array of slide IDs in their
 * new order.
 *
 * Every update is scoped to `carouselSetId`, so a slide ID belonging to a
 * different design is a no-op rather than a write — the IDs arrive from the
 * client and nothing else establishes that they belong to this design. The
 * whole run is one transaction so a failure part-way can't leave a carousel
 * half-reordered.
 */
export function reorderSlides(
  carouselSetId: number,
  slideIds: number[],
) {
  if (slideIds.length === 0) return;

  db.transaction((tx) => {
    const rows = tx
      .select()
      .from(schema.carouselSlides)
      .where(eq(schema.carouselSlides.carouselSetId, carouselSetId))
      .all();

    // Every ID has to name a slide of THIS design, and they all have to sit in
    // one slot — order is per-slot, so a mixed list would renumber across two
    // carousels at once. Anything else is a no-op rather than a partial write.
    const byId = new Map(rows.map((r) => [r.id, r]));
    const target = slideIds.map((id) => byId.get(id));
    if (target.some((s) => !s)) return;
    const slotKey = target[0]!.slotKey;
    if (target.some((s) => s!.slotKey !== slotKey)) return;
    if (target.length !== rows.filter((r) => r.slotKey === slotKey).length)
      return;

    // The post caption is stored positionally, on the slot's first slide.
    // Moving a different slide into that position without carrying the caption
    // leaves it stranded where no UI can read it, and the next "Refresh
    // caption" writes over it.
    const caption =
      target.find((s) => s!.caption && s!.caption.trim())?.caption ?? "";

    slideIds.forEach((slideId, idx) => {
      tx.update(schema.carouselSlides)
        .set({
          slideOrder: idx,
          caption: idx === 0 ? caption : "",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(schema.carouselSlides.id, slideId),
            eq(schema.carouselSlides.carouselSetId, carouselSetId),
          ),
        )
        .run();
    });
    tx.update(schema.carouselSets)
      .set({ updatedAt: new Date() })
      .where(eq(schema.carouselSets.id, carouselSetId))
      .run();
  });
}
