import "server-only";

import fs from "node:fs";
import sharp from "sharp";
import type Anthropic from "@anthropic-ai/sdk";

import {
  getBrandFooterMeta,
  getBusinessContext,
  getLiveSocialContext,
  getSignoffRule,
} from "@/lib/ai/businessContext";
import { CONTENT_MODEL } from "@/lib/ai/client";
import { meteredCreate, meteredCreateStreamed, type MeterContext } from "@/lib/ai/metered";
import { MODELS } from "@/lib/ai/modelRegistry";
import { AiCapError } from "@/lib/ai/usage";
import type { GenerateInput, GenerateResult } from "@/lib/ai/generateCarousel";
import type { DesignPostResult, DesignedSlide, PhotoChoice } from "@/lib/ai/designPost";
import {
  applyVisionQaPatch,
  extractArtDirectedPayload,
  extractVisionQaReport,
  normalizeSlideSpec,
  type VisionQaPatch,
} from "@/lib/ai/artDirectPost.parse";
import {
  LANDSCAPE_PHOTO_ARCHETYPES,
  PHOTO_ARCHETYPES,
  PORTRAIT_PHOTO_ARCHETYPES,
  archetypePhotoGrade,
  compileArchetypeSlide,
  describeArchetypesForPrompt,
  resolveBrandKit,
  type ArchetypeSlideSpec,
} from "@/lib/design/archetypes";
import {
  RECENT_CLOSER_LIMIT,
  RECENT_COVER_LIMIT,
  RECENT_MIDDLE_LIMIT,
  RECENT_SINGLE_LIMIT,
  pickPostLayoutPlan,
  pickRedesignAlternatives,
  rememberRecentArchetypes,
} from "@/lib/ai/layoutRotation";
import { readKey, setKey } from "@/lib/settings";
import type { DesignSystem } from "@/lib/design/parse";
import { logoBox, type LogoBox } from "@/lib/design/renderDesign";
import {
  canvasFor,
  overflowViolation,
  renderDesignedSlide,
  type SlidePhoto,
} from "@/lib/design/renderDesignedSlide";
import { collisionViolation, logoViolation } from "@/lib/design/layoutBoxes";
import { safeZoneViolation } from "@/lib/design/safeZones";
import {
  buildFolderPathMap,
  libraryFilePath,
  listLibraryAssets,
} from "@/lib/image/library";
import { ensureLibraryIndexed } from "@/lib/image/photoIndex";
import {
  eligibleLibraryPhotos,
  formatLibraryCatalogForBrief,
  pickBestLibraryPhoto,
  type PhotoCatalogAsset,
} from "@/lib/image/photoIndex.parse";
import { renderFilePath } from "@/lib/image/renderStore";

import type { BrandFooterMeta } from "@/lib/design/archetypes";

const WRITER_MAX_TOKENS = 10000;
const QA_MAX_TOKENS = 2200;

const RECENT_COVERS_KEY = "recent_archetype_covers";
const RECENT_CLOSERS_KEY = "recent_archetype_closers";
const RECENT_SINGLES_KEY = "recent_archetype_singles";
const RECENT_MIDDLES_KEY = "recent_archetype_middles";

function readRecentList(key: string): string[] {
  const val = readKey<unknown>(key, null);
  return Array.isArray(val) ? val.filter((v): v is string => typeof v === "string") : [];
}

const ART_DIRECTOR_RULES = `ART DIRECTION & COPY RULES (follow strictly):
1. Return ONLY valid JSON wrapped in <post>...</post> with keys "caption" (string) and "slides" (array of slide objects).
2. ZERO em dashes (—) and ZERO en dashes (–) anywhere in any slide or caption. Use commas, full stops, or plain words like "to" instead.
3. Keep every slide crisp, scannable, and balanced for a phone feed:
   - "heading": 2 to 6 punchy words (never a long paragraph).
   - "accentLine": optional 2 to 5 words that finish the thought with visual punch (e.g. heading: "Feeling sluggish", accentLine: "after Christmas week?").
   - "body": 1 to 2 short, plain-spoken sentences (max ~170 characters). Avoid awkward 1-word trailing lines.
   - "stat" & "statLabel": when using "big-stat-callout", put the short punchy metric in "stat" (e.g. "8 MAX", "12 MIN", "60 SEC", "€50", "5x") and a 2-4 word descriptor in "statLabel".
   - "items": 3 items max on numbered-list (4 only if very short); 2 items on side-by-side-compare; 2 cards on comparison-cards (3 max); 3 to 6 rows on schedule-hours.
4. VISUAL VARIETY & LAYOUT RHYTHM (non-negotiable):
   - Follow the post's rotated LAYOUT BLUEPRINT in the user prompt so consecutive posts on the brand's feed look genuinely varied (split heroes, top-headline splits, magazine insets, vertical 50/50 side splits, giant stat heroes, panoramic mid-bands, minimalist pull-quotes, 2-column comparisons, bold typographic statements, floating-card overlays — NOT the same dark-scrimmed poster every time!).
   - NEVER use the exact same archetype twice in one carousel.
   - Alternate "ground" ("dark", "light", "signature") cleanly across slides so consecutive slides have strong visual contrast.
5. REAL PHOTO SELECTION (critical):
   - For every slide using a photo archetype ("photo-poster-cover", "split-hero-cover", "top-headline-photo-cover", "inset-photo-editorial", "photo-side-split", "photo-band-middle", "framed-photo-cta", "photo-overlay-cta", "single-poster"), pick the BEST matching authentic photo from the REAL BUSINESS PHOTO LIBRARY above and put its integer ID in "photoAssetId".
   - NEVER pick the same "photoAssetId" twice in one carousel.
   - Match photo orientation when possible: "split-hero-cover", "top-headline-photo-cover", "inset-photo-editorial", "photo-band-middle", and "framed-photo-cta" suit landscape photos; "photo-side-split" suits portrait or vertically framed photos.
   - Set "focalX" (0.0 to 1.0) and "focalY" (0.0 to 1.0) to keep faces/subjects cleanly centered (and optional "zoom" 1.0 to 1.15 to crop out distracting edges).
   - Provide a short "photoScene" fallback description in case the library is empty.
6. Grounding & honesty:
   - Only quote prices, session lengths, opening hours, and reviews that actually appear in the business profile, services list, or live business snapshot.
   - Write the Instagram/Facebook "caption" like a real local owner/coach: 2 to 4 short, natural paragraphs, clear CTA, max 3 to 5 tasteful local hashtags at the end, ZERO em/en dashes, ZERO AI clichés.`;

const VISION_QA_PROMPT = `You are a senior agency art director doing a final visual QA pass on a stitched contact sheet of rendered social media slides (arranged left to right: Slide 0, Slide 1, Slide 2...).

Inspect BOTH the rendered image pixels AND the JSON specs below for these exact defects:
1. Awkward 1-word or 2-word trailing orphan lines (e.g. a sentence wrapping with just "a spot." or "5pm)" alone on the last line) -> tighten or rebalance phrasing by 2-3 words so lines break cleanly!
2. Bad photo framing (a person's head/face cut off, awkward subject off-center, distracting edge object like a bin or doorway) -> adjust "focalX" (0.05..0.95), "focalY" (0.05..0.95), and/or "zoom" (1.0..1.20), OR swap "photoAssetId" to a better-fitting photo from the catalog below.
3. Photo mismatch (e.g. a slide talking about Red Light showing a gym barbell, or same photo repeated) -> swap "photoAssetId" to a better photo from the catalog.
4. Text overflow, clipping, collision, or cramped cards -> shorten the affected copy cleanly.
5. Any em dashes (—), en dashes (–), stiff AI phrasing, or uncontracted robotic wording -> rewrite naturally.

Return ONLY valid JSON inside <qa>...</qa>:
{
  "approved": true,
  "patches": []
}
OR if any slide genuinely improves with a targeted fix:
{
  "approved": false,
  "patches": [
    {
      "slideIndex": 0,
      "reason": "Short reason",
      "body": "Optional tightened copy",
      "focalX": 0.48,
      "focalY": 0.42,
      "zoom": 1.12
    }
  ]
}

Be decisive but surgical: ONLY include slides that genuinely have a visual, framing, or copy flaw. Do not rewrite good slides just to change wording.`;

export interface ArtDirectOptions {
  aspectRatio?: "1:1" | "4:5" | "9:16";
  /** Optional legacy photos array (used only when DB library query returns empty, e.g. in tests). */
  photos?: PhotoChoice[];
  /** Fallback AI image generator ONLY invoked when the real library has zero usable photos. */
  makePhoto?: (scene: string) => Promise<PhotoChoice | null>;
  logoPath?: string | null;
  onProgress?: (stage: string) => void;
}

interface ResolvedSlidePhoto {
  assetId: number | null;
  slidePhoto: SlidePhoto | null;
}

interface RenderedSlideRecord {
  spec: ArchetypeSlideSpec;
  html: string;
  renderFilename: string | null;
  assetId: number | null;
  violations: string[];
}

function addUsageTotals(
  target: GenerateResult["usage"],
  m: Anthropic.Message,
): void {
  target.inputTokens += m.usage.input_tokens;
  target.outputTokens += m.usage.output_tokens;
  target.cacheCreationInputTokens += m.usage.cache_creation_input_tokens ?? 0;
  target.cacheReadInputTokens += m.usage.cache_read_input_tokens ?? 0;
}

function textFromMessage(m: Anthropic.Message): string {
  return m.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

async function resolvePhotoForSlide(args: {
  spec: ArchetypeSlideSpec;
  eligible: PhotoCatalogAsset[];
  byId: Map<number, PhotoCatalogAsset>;
  usedIds: Set<number>;
  folderPaths: Map<number, string>;
  fallbackPhotos: PhotoChoice[];
  makePhoto?: (scene: string) => Promise<PhotoChoice | null>;
  topic: string;
  onPhotographing?: () => void;
}): Promise<ResolvedSlidePhoto> {
  const { spec, eligible, byId, usedIds, folderPaths, fallbackPhotos, makePhoto, topic } = args;
  if (!PHOTO_ARCHETYPES.has(spec.archetype)) {
    return { assetId: null, slidePhoto: null };
  }

  // 1. Writer's explicit real photo pick (if eligible, exists on disk, and not already used in this set)
  if (spec.photoAssetId != null) {
    const picked = byId.get(spec.photoAssetId);
    if (picked && (!usedIds.has(picked.id) || eligible.length <= 1)) {
      const p = libraryFilePath(picked.filename);
      if (fs.existsSync(p)) {
        usedIds.add(picked.id);
        return {
          assetId: picked.id,
          slidePhoto: {
            path: p,
            focalX: spec.focalX ?? picked.focalX ?? undefined,
            focalY: spec.focalY ?? picked.focalY ?? undefined,
            zoom: spec.zoom ?? undefined,
          },
        };
      }
    }
  }

  // 2. Deterministic best-match real photo from the tenant's tagged library
  const query = [spec.photoScene, spec.heading, spec.accentLine, spec.kicker, topic]
    .filter(Boolean)
    .join(" ");
  const preferOrient = LANDSCAPE_PHOTO_ARCHETYPES.has(spec.archetype)
    ? "landscape"
    : PORTRAIT_PHOTO_ARCHETYPES.has(spec.archetype)
      ? "portrait"
      : null;
  const matched =
    pickBestLibraryPhoto(query, eligible, usedIds, folderPaths, preferOrient, { topic }) ??
    pickBestLibraryPhoto(query, eligible, new Set(), folderPaths, preferOrient, { topic });

  if (matched) {
    const p = libraryFilePath(matched.filename);
    if (fs.existsSync(p)) {
      usedIds.add(matched.id);
      return {
        assetId: matched.id,
        slidePhoto: {
          path: p,
          focalX: spec.focalX ?? matched.focalX ?? undefined,
          focalY: spec.focalY ?? matched.focalY ?? undefined,
          zoom: spec.zoom ?? undefined,
        },
      };
    }
  }

  // 3. Fallback photos array (if caller supplied paths directly)
  const fallback = fallbackPhotos.find((f) => f.id == null || !usedIds.has(f.id)) ?? fallbackPhotos[0];
  if (fallback && fs.existsSync(fallback.path)) {
    if (fallback.id != null) usedIds.add(fallback.id);
    return {
      assetId: fallback.id ?? null,
      slidePhoto: {
        path: fallback.path,
        focalX: spec.focalX ?? undefined,
        focalY: spec.focalY ?? undefined,
        zoom: spec.zoom ?? undefined,
      },
    };
  }

  // 4. ONLY when the real photo library has ZERO usable photos: generate an AI image
  if (makePhoto) {
    args.onPhotographing?.();
    const made = await makePhoto(spec.photoScene || `${spec.heading} ${topic}`.trim());
    if (made && fs.existsSync(made.path)) {
      if (made.id != null) usedIds.add(made.id);
      return {
        assetId: made.id ?? null,
        slidePhoto: {
          path: made.path,
          focalX: spec.focalX ?? undefined,
          focalY: spec.focalY ?? undefined,
          zoom: spec.zoom ?? undefined,
        },
      };
    }
  }

  return { assetId: null, slidePhoto: null };
}

async function compileAndRenderOne(args: {
  spec: ArchetypeSlideSpec;
  slideIndex: number;
  slideCount: number;
  system: DesignSystem;
  aspectRatio: "1:1" | "4:5" | "9:16";
  width: number;
  height: number;
  brand: BrandFooterMeta;
  logoPath: string | null;
  logoReserve: LogoBox | null;
  resolvedPhoto: ResolvedSlidePhoto;
}): Promise<RenderedSlideRecord> {
  const {
    spec,
    slideIndex,
    slideCount,
    system,
    aspectRatio,
    width,
    height,
    brand,
    logoPath,
    logoReserve,
    resolvedPhoto,
  } = args;

  const hasPhoto = Boolean(resolvedPhoto.slidePhoto);
  const html = compileArchetypeSlide(spec, {
    system,
    slideIndex,
    slideCount,
    width,
    height,
    brand,
    logoReserve,
    hasPhoto,
  });

  try {
    const render = await renderDesignedSlide({
      html,
      aspectRatio,
      photos: resolvedPhoto.slidePhoto ? [resolvedPhoto.slidePhoto] : [],
      logoPath,
      system,
      gradePerSlot: true,
      photoGradeOverride: archetypePhotoGrade(system),
    });

    const violations = [
      render.overflowPx > 0 ? overflowViolation(render.overflowPx, render.width, render.height) : null,
      render.collisions.length > 0 ? collisionViolation(render.collisions) : null,
      render.outsideSafe.length > 0
        ? safeZoneViolation(render.outsideSafe, render.width, render.height)
        : null,
      render.underLogo.length > 0 && render.logo
        ? logoViolation(render.underLogo, render.logo, Math.round(render.width * 0.02))
        : null,
    ].filter((v): v is string => v !== null);

    return {
      spec: {
        ...spec,
        ...(resolvedPhoto.assetId != null ? { photoAssetId: resolvedPhoto.assetId } : {}),
      },
      html,
      renderFilename: render.filename,
      assetId: resolvedPhoto.assetId,
      violations,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      spec,
      html,
      renderFilename: null,
      assetId: resolvedPhoto.assetId,
      violations: [`Slide could not render: ${message}`],
    };
  }
}

/**
 * Stitch rendered slides horizontally into one compact JPEG contact sheet for
 * a single multimodal vision QA check.
 */
async function buildContactSheet(
  records: RenderedSlideRecord[],
  width: number,
  height: number,
): Promise<Buffer | null> {
  const files = records
    .map((r, i) => ({ index: i, path: r.renderFilename ? renderFilePath(r.renderFilename) : null }))
    .filter((f): f is { index: number; path: string } => Boolean(f.path && fs.existsSync(f.path)));
  if (files.length === 0) return null;

  // Keep total contact sheet width reasonable (~1900px max) for fast crisp vision inspection
  const cols = Math.min(files.length, 5);
  const rows = Math.ceil(files.length / cols);
  const tileW = cols <= 3 ? 480 : 380;
  const tileH = Math.round((tileW * height) / width);
  const gap = 12;
  const sheetW = cols * tileW + (cols + 1) * gap;
  const sheetH = rows * tileH + (rows + 1) * gap;

  const resizedTiles = await Promise.all(
    files.map(async (f) => ({
      index: f.index,
      buf: await sharp(f.path).resize(tileW, tileH, { fit: "fill" }).toBuffer(),
    })),
  );

  const composites = resizedTiles.map((t, pos) => {
    const col = pos % cols;
    const row = Math.floor(pos / cols);
    return {
      input: t.buf,
      left: gap + col * (tileW + gap),
      top: gap + row * (tileH + gap),
    };
  });

  return sharp({
    create: {
      width: sheetW,
      height: sheetH,
      channels: 3,
      background: { r: 20, g: 20, b: 20 },
    },
  })
    .composite(composites)
    .jpeg({ quality: 82 })
    .toBuffer();
}

/**
 * Full 4-Stage Art-Directed Social Post / Carousel Generator:
 * 1. Vision-index unindexed real library photos & prefer real photos first
 * 2. Context-aware structured copywriter (JSON archetypes + live hours/reviews/date)
 * 3. Deterministic Brand-Kit Satori compiler + Sharp focal-point cropping
 * 4. Multimodal Vision Self-Critique QA pass on a stitched contact sheet
 */
export async function artDirectPost(
  input: GenerateInput,
  system: DesignSystem,
  meter: MeterContext,
  model: string = CONTENT_MODEL,
  options: ArtDirectOptions = {},
): Promise<DesignPostResult> {
  if (input.slideCount < 1 || input.slideCount > 10) {
    throw new Error("Slide count must be between 1 and 10.");
  }

  const aspectRatio = options.aspectRatio ?? "4:5";
  const { width, height } = canvasFor(aspectRatio);
  const onProgress = options.onProgress;

  // Stage 1: Ensure a fresh batch of library photos has vision descriptions & focal points
  onProgress?.("Checking your photo library");
  try {
    await ensureLibraryIndexed(meter.tenantId, { limit: 12, agentKey: meter.agentKey });
  } catch (err) {
    console.warn("[artDirectPost] photo library indexing skipped:", err);
  }

  const allAssets = listLibraryAssets();
  const folderPaths = buildFolderPathMap();
  const eligible = eligibleLibraryPhotos(allAssets, { folderPaths, topic: input.topic });
  const eligibleById = new Map(eligible.map((a) => [a.id, a]));
  const catalogText = formatLibraryCatalogForBrief(allAssets, folderPaths, 45, {
    topic: input.topic,
  });
  const hasPhotography =
    eligible.length > 0 || (options.photos?.length ?? 0) > 0 || Boolean(options.makePhoto);

  const logoReserve = options.logoPath ? await logoBox(options.logoPath, width, height) : null;
  const brand = getBrandFooterMeta();
  const kit = resolveBrandKit(system);

  const history = {
    recentCovers: readRecentList(RECENT_COVERS_KEY),
    recentClosers: readRecentList(RECENT_CLOSERS_KEY),
    recentSingles: readRecentList(RECENT_SINGLES_KEY),
    recentMiddles: readRecentList(RECENT_MIDDLES_KEY),
  };
  const layoutPlan = pickPostLayoutPlan({
    slideCount: input.slideCount,
    hasPhotography,
    hasSignatureGround: Boolean(kit.signatureGround),
    topic: input.topic,
    history,
  });

  const systemPrompt = [
    getBusinessContext(),
    getLiveSocialContext(),
    describeArchetypesForPrompt(hasPhotography),
    catalogText || null,
    ART_DIRECTOR_RULES,
    getSignoffRule("social"),
  ]
    .filter(Boolean)
    .join("\n\n");

  const userPrompt = [
    `Topic / Brief: ${input.topic}`,
    `Number of slides: ${input.slideCount}`,
    `Canvas format: ${aspectRatio} (${width}x${height}px)`,
    input.tone ? `Requested tone: ${input.tone}` : null,
    "",
    layoutPlan.directive,
    "",
    `Create a cohesive ${input.slideCount}-slide ${input.slideCount === 1 ? "social post" : "carousel"} that feels like a senior studio art director made it for ${brand.businessName}.`,
    "Return ONLY valid JSON inside <post>...</post>.",
  ]
    .filter(Boolean)
    .join("\n");

  const usage: GenerateResult["usage"] = {
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
  };

  // Stage 2: Structured creative writer
  onProgress?.(`Writing ${input.slideCount} ${input.slideCount === 1 ? "slide" : "slides"}`);
  const writerMsg = await meteredCreateStreamed(meter, () => ({
    model,
    max_tokens: WRITER_MAX_TOKENS,
    thinking: { type: "adaptive" as const },
    system: [
      {
        type: "text" as const,
        text: systemPrompt,
        cache_control: { type: "ephemeral" as const },
      },
    ],
    messages: [{ role: "user", content: userPrompt }],
  }));
  addUsageTotals(usage, writerMsg);

  if (writerMsg.stop_reason === "max_tokens") {
    throw new Error(
      `The post ran out of room before it finished (${input.slideCount} slides). Try fewer slides or a shorter brief.`,
    );
  }

  const payload = extractArtDirectedPayload(textFromMessage(writerMsg));
  const specs = payload.slides.slice(0, input.slideCount);

  // Stage 3: Real-photo-first resolution + Satori compile & render
  const usedPhotoIds = new Set<number>();
  const records: RenderedSlideRecord[] = [];

  for (let i = 0; i < specs.length; i++) {
    onProgress?.(`Designing slide ${i + 1} of ${specs.length}`);
    const resolvedPhoto = await resolvePhotoForSlide({
      spec: specs[i],
      eligible,
      byId: eligibleById,
      usedIds: usedPhotoIds,
      folderPaths,
      fallbackPhotos: options.photos ?? [],
      makePhoto: options.makePhoto,
      topic: input.topic,
      onPhotographing: () => onProgress?.(`Generating photo for slide ${i + 1} of ${specs.length}`),
    });
    const rec = await compileAndRenderOne({
      spec: specs[i],
      slideIndex: i,
      slideCount: specs.length,
      system,
      aspectRatio,
      width,
      height,
      brand,
      logoPath: options.logoPath ?? null,
      logoReserve,
      resolvedPhoto,
    });
    records.push(rec);
  }

  // Stage 4: Multimodal Vision Self-Critique QA Pass on stitched contact sheet
  let repaired = false;
  try {
    const contactSheet = await buildContactSheet(records, width, height);
    if (contactSheet) {
      onProgress?.("Checking visual polish and framing");
      const faultsSummary = records
        .map((r, i) => (r.violations.length > 0 ? `Slide ${i}: ${r.violations.join(" ")}` : null))
        .filter(Boolean)
        .join("\n");

      const qaContext = [
        VISION_QA_PROMPT,
        "",
        `Topic: ${input.topic}`,
        faultsSummary ? `Measured layout faults (MUST fix):\n${faultsSummary}` : "Measured layout faults: none.",
        "",
        "Current slide JSON specs (0-indexed left to right matching the contact sheet):",
        JSON.stringify(records.map((r, i) => ({ slideIndex: i, ...r.spec })), null, 2),
        catalogText ? `\nAvailable library photos for swaps if needed:\n${catalogText}` : "",
      ].join("\n");

      const qaMsg = await meteredCreate(meter, () => ({
        model: MODELS.sonnet,
        max_tokens: QA_MAX_TOKENS,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/jpeg",
                  data: contactSheet.toString("base64"),
                },
              },
              { type: "text", text: qaContext },
            ],
          },
        ],
      }));
      addUsageTotals(usage, qaMsg);

      const qaReport = extractVisionQaReport(textFromMessage(qaMsg), records.length);
      if (!qaReport.approved && qaReport.patches.length > 0) {
        onProgress?.("Polishing slides from visual check");
        const patchByIndex = new Map<number, VisionQaPatch>(
          qaReport.patches.map((p) => [p.slideIndex, p]),
        );

        for (const [idx, patch] of patchByIndex.entries()) {
          const prev = records[idx];
          if (!prev) continue;
          const nextSpec = applyVisionQaPatch(prev.spec, patch);

          // Resolve photo cleanly: honour explicit swap, or keep the current slide's photo with updated focal/zoom
          let resolvedPhoto: ResolvedSlidePhoto = { assetId: null, slidePhoto: null };
          if (PHOTO_ARCHETYPES.has(nextSpec.archetype)) {
            const targetId =
              patch.photoAssetId != null ? patch.photoAssetId : prev.assetId ?? nextSpec.photoAssetId ?? null;
            const asset = targetId != null ? eligibleById.get(targetId) ?? allAssets.find((a) => a.id === targetId) : null;
            if (asset && fs.existsSync(libraryFilePath(asset.filename))) {
              resolvedPhoto = {
                assetId: asset.id,
                slidePhoto: {
                  path: libraryFilePath(asset.filename),
                  focalX: nextSpec.focalX ?? asset.focalX ?? undefined,
                  focalY: nextSpec.focalY ?? asset.focalY ?? undefined,
                  zoom: nextSpec.zoom ?? undefined,
                },
              };
            } else {
              resolvedPhoto = await resolvePhotoForSlide({
                spec: nextSpec,
                eligible,
                byId: eligibleById,
                usedIds: new Set(
                  records.filter((_, i) => i !== idx).map((r) => r.assetId).filter((id): id is number => id != null),
                ),
                folderPaths,
                fallbackPhotos: options.photos ?? [],
                makePhoto: options.makePhoto,
                topic: input.topic,
              });
            }
          }

          const candidate = await compileAndRenderOne({
            spec: nextSpec,
            slideIndex: idx,
            slideCount: records.length,
            system,
            aspectRatio,
            width,
            height,
            brand,
            logoPath: options.logoPath ?? null,
            logoReserve,
            resolvedPhoto,
          });

          // Accept patch when it renders cleanly and does not worsen layout violations
          if (candidate.renderFilename && candidate.violations.length <= prev.violations.length) {
            records[idx] = candidate;
            repaired = true;
          }
        }
      }
    }
  } catch (err) {
    // Vision QA failure or AI cap must never throw away an already-rendered set
    if (err instanceof AiCapError) {
      console.warn("[artDirectPost] vision QA skipped due to AI cap:", err.message);
    } else {
      console.warn("[artDirectPost] vision QA pass skipped:", err);
    }
  }

  // Persist the archetypes actually used so the next post rotates to a fresh visual silhouette
  try {
    const used = records.map((r) => r.spec.archetype);
    if (used.length === 1) {
      setKey(
        RECENT_SINGLES_KEY,
        rememberRecentArchetypes(history.recentSingles, [used[0]], RECENT_SINGLE_LIMIT),
      );
    } else if (used.length >= 2) {
      setKey(
        RECENT_COVERS_KEY,
        rememberRecentArchetypes(history.recentCovers, [used[0]], RECENT_COVER_LIMIT),
      );
      setKey(
        RECENT_CLOSERS_KEY,
        rememberRecentArchetypes(history.recentClosers, [used[used.length - 1]], RECENT_CLOSER_LIMIT),
      );
      const mid = used.slice(1, -1);
      if (mid.length > 0) {
        setKey(
          RECENT_MIDDLES_KEY,
          rememberRecentArchetypes(history.recentMiddles, mid, RECENT_MIDDLE_LIMIT),
        );
      }
    }
  } catch {
    // Non-critical: never fail a finished post because history couldn't be written
  }

  const slides: DesignedSlide[] = records.map((r) => ({
    html: r.html,
    archetypeSpec: JSON.stringify(r.spec),
    renderFilename: r.renderFilename,
    photo: r.spec.photoScene ?? "",
    photoScenes: r.spec.photoScene ? [r.spec.photoScene] : [],
    photoAssetId: r.assetId,
    photoAssetIds: r.assetId != null ? [r.assetId] : [],
    violations: r.violations,
  }));

  return {
    designed: true,
    slides,
    caption: payload.caption,
    repaired,
    usage,
  };
}

/**
 * Redesign a single archetype-backed slide by editing its structured JSON spec
 * and recompiling cleanly through the brand kit, instead of falling back to
 * brittle raw HTML.
 */
export async function redesignArchetypeSlide(
  input: {
    topic: string;
    previousSpec: ArchetypeSlideSpec;
    slideIndex: number;
    slideCount: number;
    note: string | null;
    aspectRatio?: "1:1" | "4:5" | "9:16";
    photo?: PhotoChoice | null;
    logoPath?: string | null;
    makePhoto?: (scene: string) => Promise<PhotoChoice | null>;
  },
  system: DesignSystem,
  meter: MeterContext,
  model: string = CONTENT_MODEL,
): Promise<{ slide: DesignedSlide; usage: GenerateResult["usage"] }> {
  const aspectRatio = input.aspectRatio ?? "4:5";
  const { width, height } = canvasFor(aspectRatio);
  const allAssets = listLibraryAssets();
  const folderPaths = buildFolderPathMap();
  const eligible = eligibleLibraryPhotos(allAssets, { folderPaths, topic: input.topic });
  const eligibleById = new Map(eligible.map((a) => [a.id, a]));
  const catalogText = formatLibraryCatalogForBrief(allAssets, folderPaths, 45, {
    topic: input.topic,
  });
  const hasPhotography = eligible.length > 0 || Boolean(input.photo) || Boolean(input.makePhoto);

  const logoReserve = input.logoPath ? await logoBox(input.logoPath, width, height) : null;
  const brand = getBrandFooterMeta();

  const systemPrompt = [
    getBusinessContext(),
    getLiveSocialContext(),
    describeArchetypesForPrompt(hasPhotography),
    catalogText || null,
    ART_DIRECTOR_RULES,
  ]
    .filter(Boolean)
    .join("\n\n");

  const alts = pickRedesignAlternatives(
    input.previousSpec.archetype,
    hasPhotography,
    input.slideIndex,
    input.slideCount,
  );
  const instruction = input.note?.trim()
    ? `Operator instruction: "${input.note.trim()}"\nUpdate this slide accordingly while keeping everything not mentioned consistent and on-brand. If the instruction asks for a different style or layout (such as Poster, Dossier page, Data point, Ledger, Definition list, Closing card, split, stat, or minimal), switch "archetype" to the closest matching silhouette from the 20 archetypes above.`
    : `Redesign this slide with a COMPLETELY DIFFERENT visual silhouette! You MUST switch "archetype" away from "${input.previousSpec.archetype}" to one of these contrasting layouts: ${alts.map((a) => `"${a}"`).join(", ")} (and vary "ground" if appropriate). Keep the core message sharp and concise.`;

  const userPrompt = [
    `Post topic: ${input.topic}`,
    `Slide ${input.slideIndex + 1} of ${input.slideCount} (${aspectRatio})`,
    "",
    "Current slide JSON:",
    JSON.stringify(input.previousSpec, null, 2),
    "",
    instruction,
    'Return ONLY valid JSON inside <post>{"caption":"","slides":[{...}]}</post> with exactly 1 slide.',
  ].join("\n");

  const msg = await meteredCreateStreamed(meter, () => ({
    model,
    max_tokens: 4000,
    thinking: { type: "adaptive" as const },
    system: [
      {
        type: "text" as const,
        text: systemPrompt,
        cache_control: { type: "ephemeral" as const },
      },
    ],
    messages: [{ role: "user", content: userPrompt }],
  }));

  const payload = extractArtDirectedPayload(textFromMessage(msg));
  const nextRaw = payload.slides[0];
  if (!nextRaw) throw new Error("The designer returned no slide.");

  const nextSpec = normalizeSlideSpec(
    nextRaw as unknown as Record<string, unknown>,
    input.slideIndex,
    input.slideCount,
  );

  // Resolve photo: prefer writer's new pick if explicit, else keep existing photo if still valid, else match library
  let resolvedPhoto: ResolvedSlidePhoto = { assetId: null, slidePhoto: null };
  if (PHOTO_ARCHETYPES.has(nextSpec.archetype)) {
    const requestedId =
      nextSpec.photoAssetId ?? input.photo?.id ?? input.previousSpec.photoAssetId ?? null;
    const matchedAsset =
      requestedId != null
        ? eligibleById.get(requestedId) ?? allAssets.find((a) => a.id === requestedId)
        : null;
    if (matchedAsset && fs.existsSync(libraryFilePath(matchedAsset.filename))) {
      resolvedPhoto = {
        assetId: matchedAsset.id,
        slidePhoto: {
          path: libraryFilePath(matchedAsset.filename),
          focalX: nextSpec.focalX ?? matchedAsset.focalX ?? undefined,
          focalY: nextSpec.focalY ?? matchedAsset.focalY ?? undefined,
          zoom: nextSpec.zoom ?? undefined,
        },
      };
    } else if (input.photo && fs.existsSync(input.photo.path)) {
      resolvedPhoto = {
        assetId: input.photo.id ?? null,
        slidePhoto: {
          path: input.photo.path,
          focalX: nextSpec.focalX ?? undefined,
          focalY: nextSpec.focalY ?? undefined,
          zoom: nextSpec.zoom ?? undefined,
        },
      };
    } else {
      resolvedPhoto = await resolvePhotoForSlide({
        spec: nextSpec,
        eligible,
        byId: eligibleById,
        usedIds: new Set(),
        folderPaths,
        fallbackPhotos: [],
        makePhoto: input.makePhoto,
        topic: input.topic,
      });
    }
  }

  const rec = await compileAndRenderOne({
    spec: nextSpec,
    slideIndex: input.slideIndex,
    slideCount: input.slideCount,
    system,
    aspectRatio,
    width,
    height,
    brand,
    logoPath: input.logoPath ?? null,
    logoReserve,
    resolvedPhoto,
  });

  return {
    slide: {
      html: rec.html,
      archetypeSpec: JSON.stringify(rec.spec),
      renderFilename: rec.renderFilename,
      photo: rec.spec.photoScene ?? "",
      photoScenes: rec.spec.photoScene ? [rec.spec.photoScene] : [],
      photoAssetId: rec.assetId,
      photoAssetIds: rec.assetId != null ? [rec.assetId] : [],
      violations: rec.violations,
    },
    usage: {
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
      cacheCreationInputTokens: msg.usage.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: msg.usage.cache_read_input_tokens ?? 0,
    },
  };
}
