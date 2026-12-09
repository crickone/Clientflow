import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";

import { assertAiAllowed, meterAndChargeFlat } from "@/lib/ai/usage";
import { db, schema } from "@/lib/db";
import type { VideoAsset } from "@/lib/db/schema";
import { getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import { resolveOwnedLibraryFile } from "@/lib/image/library";
import { renderTokensConfigured, signRenderToken } from "@/lib/social/renderToken";
import {
  hasAudioStream,
  probe,
  runFfmpeg,
  transposeFor,
  type ProbeResult,
  type RunFfmpegOptions,
} from "@/lib/video/ffmpeg";
import {
  ensureUploadDir,
  getProject,
  updateProjectFields,
} from "@/lib/video/projects";
import { getReadyAssets } from "@/lib/video/readyAssets";
import { parseTimeline, updateBroll } from "@/lib/video/timeline";
import {
  analyzeVideoClip,
  type AnalyzeClipInput,
  type AnalyzeClipResult,
} from "./analyzeClip";
import { describeMotionPrompt } from "./describeMotion";
import {
  falEditVideo,
  falGenerateVideo,
  FAL_V2V_MODEL_ID,
  isFalVideoConfigured,
  v2vCostCents,
  videoCostCents,
  VIDEO_MODEL_ID,
} from "./falVideoClient";
import { MOTION_PRESETS, type MotionPreset } from "./motionPresets";
import {
  isRunwayConfigured,
  runwayCostCents,
  runwayEditVideo,
  runwayGenerateVideo,
  RUNWAY_MODEL_ID,
  RUNWAY_V2V_MODEL_ID,
  runwayV2vCostCents,
} from "./runwayClient";

/**
 * Single deep module owning generative video asset jobs (image-to-video B-roll
 * and non-destructive video-to-video clip transforms):
 *   - provider availability, routing, and flat per-clip cost quoting
 *   - preflight validation + upfront `assertAiAllowed` before any DB row exists
 *   - atomic `"generating"` asset creation and unified ready/failed transitions
 *   - injectable adapter seam for deterministic boundary testing
 *   - awaitable execution (`executeBrollGenerationJob`, `executeV2VJob`) and
 *     detached background launch (`startBrollGenerationJobs`, `startV2VJob`)
 *
 * All provider HTTP traffic remains strictly inside `falVideoClient.ts` and
 * `runwayClient.ts` so `meteredGuard.test.ts` stays enforced.
 */

export const MAX_BROLL_BATCH = 6;
const MAX_GEN_ERROR_LEN = 300;
const SIGNED_V2V_TTL_MS = 15 * 60 * 1000;

export type BrollGenProvider = "fal_kling_26" | "runway_gen4";
export type V2VGenProvider = "fal_kling_o1" | "runway_aleph";
export type GenerativeVideoProvider = BrollGenProvider | V2VGenProvider;

export type V2VProvider = "kling_o1" | "runway_aleph" | "auto";
export type ResolvedV2VProvider = "kling_o1" | "runway_aleph";

export class VideoJobError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
    this.name = "VideoJobError";
  }
}

export interface GenerativeVideoAdapters {
  fal: {
    isConfigured: () => boolean;
    generateBroll: (input: {
      imageBytes: Buffer;
      imageMime: string;
      prompt: string;
      durationSec: 5 | 10;
      tailImageBytes?: Buffer;
      tailImageMime?: string;
      generateAudio?: boolean;
    }) => Promise<Buffer>;
    editVideo: (input: {
      videoUrl: string;
      prompt: string;
      imageDataUris?: string[];
      keepAudio?: boolean;
    }) => Promise<Buffer>;
  };
  runway: {
    isConfigured: () => boolean;
    generateBroll: (input: {
      imageBytes: Buffer;
      imageMime: string;
      prompt: string;
      durationSec: 5 | 10;
      aspectRatio: string;
    }) => Promise<Buffer>;
    editVideo: (input: {
      videoUri: string;
      prompt: string;
      aspectRatio: string;
      referenceImageDataUris?: string[];
    }) => Promise<Buffer>;
  };
  describeMotion: (
    input: { imageBytes: Buffer; imageMime: string; preset: MotionPreset },
    tenantId: number,
  ) => Promise<string>;
  analyzeVision: (input: AnalyzeClipInput) => Promise<AnalyzeClipResult>;
  probe: (filePath: string) => Promise<ProbeResult>;
  hasAudioStream: (filePath: string) => Promise<boolean>;
  ffmpeg: (args: string[], opts?: RunFfmpegOptions | string) => Promise<void>;
  assertAllowed: (tenantId: number) => void;
  meter: (
    tenantId: number,
    agentKey: string,
    model: string,
    costCents: number,
  ) => void;
  renderTokensConfigured: () => boolean;
  signToken: (
    payload: { tenantId: number; filename: string },
    ttlMs?: number,
  ) => string | null;
  schedule: (task: () => Promise<void>) => void;
}

export interface PartialGenerativeVideoAdapters {
  fal?: Partial<GenerativeVideoAdapters["fal"]>;
  runway?: Partial<GenerativeVideoAdapters["runway"]>;
  describeMotion?: GenerativeVideoAdapters["describeMotion"];
  analyzeVision?: GenerativeVideoAdapters["analyzeVision"];
  probe?: GenerativeVideoAdapters["probe"];
  hasAudioStream?: GenerativeVideoAdapters["hasAudioStream"];
  ffmpeg?: GenerativeVideoAdapters["ffmpeg"];
  assertAllowed?: GenerativeVideoAdapters["assertAllowed"];
  meter?: GenerativeVideoAdapters["meter"];
  renderTokensConfigured?: GenerativeVideoAdapters["renderTokensConfigured"];
  signToken?: GenerativeVideoAdapters["signToken"];
  schedule?: GenerativeVideoAdapters["schedule"];
}

export interface VideoJobOptions {
  tenantId?: number;
  adapters?: PartialGenerativeVideoAdapters;
}

const DEFAULT_ADAPTERS: GenerativeVideoAdapters = {
  fal: {
    isConfigured: isFalVideoConfigured,
    generateBroll: (input) => falGenerateVideo(input),
    editVideo: (input) => falEditVideo(input),
  },
  runway: {
    isConfigured: isRunwayConfigured,
    generateBroll: (input) => runwayGenerateVideo(input),
    editVideo: (input) => runwayEditVideo(input),
  },
  describeMotion: describeMotionPrompt,
  analyzeVision: analyzeVideoClip,
  probe,
  hasAudioStream,
  ffmpeg: runFfmpeg,
  assertAllowed: assertAiAllowed,
  meter: meterAndChargeFlat,
  renderTokensConfigured,
  signToken: signRenderToken,
  schedule: (task) => {
    void task();
  },
};

function resolveAdapters(
  overrides?: PartialGenerativeVideoAdapters,
): GenerativeVideoAdapters {
  if (!overrides) return DEFAULT_ADAPTERS;
  return {
    fal: { ...DEFAULT_ADAPTERS.fal, ...overrides.fal },
    runway: { ...DEFAULT_ADAPTERS.runway, ...overrides.runway },
    describeMotion: overrides.describeMotion ?? DEFAULT_ADAPTERS.describeMotion,
    analyzeVision: overrides.analyzeVision ?? DEFAULT_ADAPTERS.analyzeVision,
    probe: overrides.probe ?? DEFAULT_ADAPTERS.probe,
    hasAudioStream: overrides.hasAudioStream ?? DEFAULT_ADAPTERS.hasAudioStream,
    ffmpeg: overrides.ffmpeg ?? DEFAULT_ADAPTERS.ffmpeg,
    assertAllowed: overrides.assertAllowed ?? DEFAULT_ADAPTERS.assertAllowed,
    meter: overrides.meter ?? DEFAULT_ADAPTERS.meter,
    renderTokensConfigured:
      overrides.renderTokensConfigured ?? DEFAULT_ADAPTERS.renderTokensConfigured,
    signToken: overrides.signToken ?? DEFAULT_ADAPTERS.signToken,
    schedule: overrides.schedule ?? DEFAULT_ADAPTERS.schedule,
  };
}

// ─── Provider Availability, Routing & Flat Cost Quotes ────────────────────────

export interface BrollProviderAvailability {
  falKling26: boolean;
  runwayGen4: boolean;
}

export interface V2VProviderAvailability {
  klingO1: boolean;
  runwayAleph: boolean;
  tokensConfigured: boolean;
}

export function getBrollProviderAvailability(
  overrides?: PartialGenerativeVideoAdapters,
): BrollProviderAvailability {
  const adapters = resolveAdapters(overrides);
  return {
    falKling26: adapters.fal.isConfigured(),
    runwayGen4: adapters.runway.isConfigured(),
  };
}

export function getV2VProviderAvailability(
  overrides?: PartialGenerativeVideoAdapters,
): V2VProviderAvailability {
  const adapters = resolveAdapters(overrides);
  return {
    klingO1: adapters.fal.isConfigured(),
    runwayAleph: adapters.runway.isConfigured(),
    tokensConfigured: adapters.renderTokensConfigured(),
  };
}

export interface BrollQuoteInput {
  durationSec: 5 | 10;
  count?: number;
  hasTailPhoto?: boolean;
  generateAudio?: boolean;
}

export interface BrollJobQuote {
  genProvider: BrollGenProvider;
  modelId: string;
  unitCostCents: number;
  estimatedCostCents: number;
  requiresFal: boolean;
}

export function quoteBrollJob(
  input: BrollQuoteInput,
  overrides?: PartialGenerativeVideoAdapters,
): BrollJobQuote {
  const adapters = resolveAdapters(overrides);
  const count = Math.max(1, input.count ?? 1);
  const requiresFal = Boolean(input.hasTailPhoto || input.generateAudio);
  const falReady = adapters.fal.isConfigured();
  const runwayReady = adapters.runway.isConfigured();

  if (requiresFal && !falReady) {
    throw new VideoJobError(
      "Two-photo transitions and native AI audio require fal.ai (FAL_KEY missing).",
      400,
    );
  }
  if (!runwayReady && !falReady) {
    throw new VideoJobError(
      "Video generation isn't configured (FAL_KEY or RUNWAY_API_KEY missing).",
      400,
    );
  }

  const useRunway = !requiresFal && runwayReady;
  const genProvider: BrollGenProvider = useRunway ? "runway_gen4" : "fal_kling_26";
  const modelId = useRunway ? RUNWAY_MODEL_ID : VIDEO_MODEL_ID;
  const unitCostCents = useRunway
    ? runwayCostCents(input.durationSec)
    : videoCostCents(input.durationSec, Boolean(input.generateAudio));

  return {
    genProvider,
    modelId,
    unitCostCents,
    estimatedCostCents: unitCostCents * count,
    requiresFal,
  };
}

export function resolveV2vProvider(
  provider: V2VProvider,
  overrides?: PartialGenerativeVideoAdapters,
): ResolvedV2VProvider | null {
  const adapters = resolveAdapters(overrides);
  if (provider === "kling_o1") {
    return adapters.fal.isConfigured() ? "kling_o1" : null;
  }
  if (provider === "runway_aleph") {
    return adapters.runway.isConfigured() ? "runway_aleph" : null;
  }
  // "auto": prefer Kling O1 when FAL_KEY is set (supports keep_audio + @Image1
  // references natively), else fall back to Runway Gen-4 Aleph.
  if (adapters.fal.isConfigured()) return "kling_o1";
  if (adapters.runway.isConfigured()) return "runway_aleph";
  return null;
}

export function v2vProviderConfigured(
  provider: V2VProvider = "auto",
  overrides?: PartialGenerativeVideoAdapters,
): boolean {
  return resolveV2vProvider(provider, overrides) !== null;
}

export function v2vGenProviderKey(provider: ResolvedV2VProvider): V2VGenProvider {
  return provider === "kling_o1" ? "fal_kling_o1" : "runway_aleph";
}

export function v2vModelIdFor(provider: ResolvedV2VProvider): string {
  return provider === "kling_o1" ? FAL_V2V_MODEL_ID : RUNWAY_V2V_MODEL_ID;
}

export function v2vCostCentsFor(
  provider: ResolvedV2VProvider,
  durationSec: number,
): number {
  return provider === "runway_aleph"
    ? runwayV2vCostCents(durationSec)
    : v2vCostCents(durationSec);
}

export function estimateV2vCostCents(
  provider: V2VProvider,
  durationSec: number,
  overrides?: PartialGenerativeVideoAdapters,
): number {
  const resolved =
    resolveV2vProvider(provider, overrides) ??
    (provider === "runway_aleph" ? "runway_aleph" : "kling_o1");
  return v2vCostCentsFor(resolved, durationSec);
}

export interface V2VJobQuote {
  provider: ResolvedV2VProvider;
  genProvider: V2VGenProvider;
  modelId: string;
  estimatedCostCents: number;
}

export function quoteV2VJob(
  input: { provider: V2VProvider; durationSec: number },
  overrides?: PartialGenerativeVideoAdapters,
): V2VJobQuote {
  const resolved = resolveV2vProvider(input.provider, overrides);
  if (!resolved) {
    const message =
      input.provider === "kling_o1"
        ? "Kling O1 Edit isn't configured (FAL_KEY missing)."
        : input.provider === "runway_aleph"
          ? "Runway Gen-4 Aleph isn't configured (RUNWAY_API_KEY missing)."
          : "AI video transform isn't configured (FAL_KEY or RUNWAY_API_KEY missing).";
    throw new VideoJobError(message, 400);
  }
  return {
    provider: resolved,
    genProvider: v2vGenProviderKey(resolved),
    modelId: v2vModelIdFor(resolved),
    estimatedCostCents: v2vCostCentsFor(resolved, input.durationSec),
  };
}

/**
 * Clamp a requested V2V edit slice cleanly to [2s, 10s] within the clip bounds.
 * Clips shorter than 2s keep their full available duration.
 */
export function clampV2vSlice(
  rawStartSec: number,
  rawEndSec: number,
  sourceDurationSec?: number | null,
): { startSec: number; endSec: number; durationSec: number } {
  const total =
    typeof sourceDurationSec === "number" &&
    Number.isFinite(sourceDurationSec) &&
    sourceDurationSec > 0
      ? sourceDurationSec
      : null;

  let start = Number.isFinite(rawStartSec) ? Math.max(0, rawStartSec) : 0;
  let end = Number.isFinite(rawEndSec) ? Math.max(start, rawEndSec) : start + 5;

  if (total !== null) {
    if (total <= 2) {
      start = 0;
      end = total;
    } else {
      start = Math.min(start, Math.max(0, total - 2));
      end = Math.min(total, end);
      if (end - start < 2) {
        end = Math.min(total, start + 2);
        if (end - start < 2) {
          start = Math.max(0, end - 2);
        }
      }
      if (end - start > 10) {
        end = start + 10;
      }
    }
  } else {
    if (end - start < 2) end = start + 2;
    if (end - start > 10) end = start + 10;
  }

  const s = Number(start.toFixed(3));
  const e = Number(end.toFixed(3));
  return {
    startSec: s,
    endSec: e,
    durationSec: Number(Math.max(0.1, e - s).toFixed(3)),
  };
}

// ─── Atomic Asset Job Row Lifecycle ───────────────────────────────────────────

/**
 * Atomically insert a `"generating"` video asset row in a single DB statement
 * (never split across insert + follow-up update).
 */
export function createGeneratingAsset(input: {
  projectId: number;
  kind?: "broll";
  originalName: string;
  genPrompt: string;
  genProvider: GenerativeVideoProvider;
  sourceAssetId?: number | null;
}): VideoAsset {
  const [row] = db
    .insert(schema.videoAssets)
    .values({
      projectId: input.projectId,
      kind: input.kind ?? "broll",
      filename: "",
      originalName: input.originalName,
      mimeType: "video/mp4",
      sizeBytes: 0,
      durationSeconds: null,
      width: null,
      height: null,
      rotation: 0,
      metaRotation: 0,
      suggestedRotation: 0,
      genStatus: "generating",
      genPrompt: input.genPrompt,
      genError: null,
      genProvider: input.genProvider,
      sourceAssetId: input.sourceAssetId ?? null,
    })
    .returning()
    .all();
  return row;
}

export function updateGeneratingAssetMetadata(
  assetId: number,
  patch: {
    genPrompt?: string;
    genProvider?: GenerativeVideoProvider;
    sourceAssetId?: number | null;
  },
): void {
  const set: Partial<typeof schema.videoAssets.$inferInsert> = {};
  if (patch.genPrompt !== undefined) set.genPrompt = patch.genPrompt;
  if (patch.genProvider !== undefined) set.genProvider = patch.genProvider;
  if (patch.sourceAssetId !== undefined) set.sourceAssetId = patch.sourceAssetId;
  if (Object.keys(set).length === 0) return;
  db.update(schema.videoAssets)
    .set(set)
    .where(eq(schema.videoAssets.id, assetId))
    .run();
}

export function markAssetReady(
  assetId: number,
  ready: {
    filename: string;
    sizeBytes: number;
    durationSeconds: number | null;
    width: number | null;
    height: number | null;
    genProvider: GenerativeVideoProvider;
    sourceAssetId?: number | null;
  },
): void {
  db.update(schema.videoAssets)
    .set({
      filename: ready.filename,
      sizeBytes: ready.sizeBytes,
      durationSeconds: ready.durationSeconds,
      width: ready.width,
      height: ready.height,
      genStatus: "ready",
      genProvider: ready.genProvider,
      genError: null,
      ...(ready.sourceAssetId !== undefined
        ? { sourceAssetId: ready.sourceAssetId }
        : {}),
    })
    .where(eq(schema.videoAssets.id, assetId))
    .run();
}

export function markAssetFailed(assetId: number, message: string): void {
  db.update(schema.videoAssets)
    .set({
      genStatus: "failed",
      genError: message.slice(0, MAX_GEN_ERROR_LEN),
    })
    .where(eq(schema.videoAssets.id, assetId))
    .run();
}

// ─── Shared Execution Helpers ─────────────────────────────────────────────────

async function probeSafely(
  filePath: string,
  probeFn: (filePath: string) => Promise<ProbeResult>,
): Promise<{
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
}> {
  try {
    const p = await probeFn(filePath);
    return {
      durationSeconds: p.durationSeconds || null,
      width: p.width,
      height: p.height,
    };
  } catch {
    // A probe failure should not lose a completed clip; the timeline falls back.
    return { durationSeconds: null, width: null, height: null };
  }
}

async function loadReferenceDataUris(
  ids: number[] | undefined,
): Promise<string[]> {
  if (!ids || ids.length === 0) return [];
  const out: string[] = [];
  for (const id of ids.slice(0, 4)) {
    const owned = resolveOwnedLibraryFile({ id }, { kind: "image", requireDisk: true });
    if (!owned) continue;
    const buf = await sharp(owned.filePath)
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    out.push(`data:image/jpeg;base64,${buf.toString("base64")}`);
  }
  return out;
}

// ─── B-Roll Image-to-Video Jobs ───────────────────────────────────────────────

export interface BrollJobInput {
  assetId: number;
  projectId: number;
  libraryAssetId: number;
  /** Optional closing-frame photo ID for a seamless two-photo transition (Kling 2.6 Pro). */
  tailLibraryAssetId?: number;
  /** Optional synchronized AI ambient sound / SFX (Kling 2.6 Pro). */
  generateAudio?: boolean;
  /** The operator's own words, when they wrote any. */
  prompt?: string;
  /** Which motion the operator picked -- drives the AI-written prompt. */
  preset: MotionPreset;
  durationSec: 5 | 10;
}

export interface VideoJobExecutionResult {
  ok: boolean;
  assetId: number;
  filename?: string;
  genProvider?: GenerativeVideoProvider;
  chargedCents?: number;
  error?: string;
}

/**
 * Execute one B-roll generation job to completion and return its structured
 * outcome. Never rejects: failures transition the asset row to `"failed"`
 * without charging.
 */
export async function executeBrollGenerationJob(
  input: BrollJobInput,
  opts?: VideoJobOptions,
): Promise<VideoJobExecutionResult> {
  const tenantId = opts?.tenantId ?? getCurrentTenant().id;
  const adapters = resolveAdapters(opts?.adapters);

  return runWithTenant(tenantId, async () => {
    try {
      // Defense-in-depth cap check before touching provider APIs.
      adapters.assertAllowed(tenantId);

      const quote = quoteBrollJob(
        {
          durationSec: input.durationSec,
          hasTailPhoto: Boolean(input.tailLibraryAssetId),
          generateAudio: Boolean(input.generateAudio),
        },
        opts?.adapters,
      );

      const source = resolveOwnedLibraryFile(
        { id: input.libraryAssetId },
        { requireDisk: true },
      );
      if (!source) throw new Error("Source photo not found.");
      const imageBytes = fs.readFileSync(source.filePath);
      const imageMime = source.asset.mimeType || "image/jpeg";

      let tailImageBytes: Buffer | undefined;
      let tailImageMime: string | undefined;
      if (input.tailLibraryAssetId) {
        const tailSource = resolveOwnedLibraryFile(
          { id: input.tailLibraryAssetId },
          { requireDisk: true },
        );
        if (!tailSource) throw new Error("End photo not found.");
        tailImageBytes = fs.readFileSync(tailSource.filePath);
        tailImageMime = tailSource.asset.mimeType || "image/jpeg";
      }

      let prompt =
        input.prompt?.trim() ||
        (await adapters.describeMotion(
          { imageBytes, imageMime, preset: input.preset },
          tenantId,
        ));
      if (!input.prompt?.trim() && tailImageBytes) {
        prompt = `${prompt} Smoothly transition camera and subject motion from the opening frame into the closing frame.`;
      }

      updateGeneratingAssetMetadata(input.assetId, {
        genPrompt: prompt,
        genProvider: quote.genProvider,
      });

      const aspectRatio = getProject(input.projectId)?.aspectRatio ?? "9:16";
      const mp4 =
        quote.genProvider === "runway_gen4"
          ? await adapters.runway.generateBroll({
              imageBytes,
              imageMime,
              prompt,
              durationSec: input.durationSec,
              aspectRatio,
            })
          : await adapters.fal.generateBroll({
              imageBytes,
              imageMime,
              prompt,
              durationSec: input.durationSec,
              tailImageBytes,
              tailImageMime,
              generateAudio: Boolean(input.generateAudio),
            });

      const filename = `aibroll-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.mp4`;
      const dest = path.join(ensureUploadDir(input.projectId), filename);
      fs.writeFileSync(dest, mp4);

      const probed = await probeSafely(dest, adapters.probe);
      markAssetReady(input.assetId, {
        filename,
        sizeBytes: mp4.length,
        durationSeconds: probed.durationSeconds,
        width: probed.width,
        height: probed.height,
        genProvider: quote.genProvider,
      });

      // Charge only once the clip actually landed on disk.
      adapters.meter(tenantId, "video", quote.modelId, quote.unitCostCents);

      return {
        ok: true,
        assetId: input.assetId,
        filename,
        genProvider: quote.genProvider,
        chargedCents: quote.unitCostCents,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[content-studio] b-roll generation failed for ${input.assetId}:`,
        err,
      );
      markAssetFailed(input.assetId, message);
      return { ok: false, assetId: input.assetId, error: message };
    }
  });
}

export interface StartBrollGenerationInput {
  projectId: number;
  libraryAssetIds: number[];
  tailLibraryAssetId?: number | null;
  generateAudio?: boolean;
  prompt?: string;
  preset?: MotionPreset;
  durationSec?: 5 | 10;
}

export interface StartBrollGenerationResult {
  assetIds: number[];
  estimatedCostCents: number;
  provider: BrollGenProvider;
  jobs: BrollJobInput[];
}

/**
 * Preflight a batch of AI B-roll generations, enforce the AI spend cap BEFORE
 * inserting any placeholder DB rows, atomically create `"generating"` rows,
 * and schedule detached execution.
 */
export function startBrollGenerationJobs(
  input: StartBrollGenerationInput,
  opts?: VideoJobOptions,
): StartBrollGenerationResult {
  const tenantId = opts?.tenantId ?? getCurrentTenant().id;
  const adapters = resolveAdapters(opts?.adapters);

  return runWithTenant(tenantId, () => {
    const project =
      Number.isInteger(input.projectId) && input.projectId > 0
        ? getProject(input.projectId)
        : null;
    if (!project) {
      throw new VideoJobError("Project not found.", 404);
    }

    const ids = Array.isArray(input.libraryAssetIds)
      ? input.libraryAssetIds
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0)
      : [];
    if (ids.length === 0) {
      throw new VideoJobError("Pick at least one photo to animate.", 400);
    }
    if (ids.length > MAX_BROLL_BATCH) {
      throw new VideoJobError(
        `You can generate up to ${MAX_BROLL_BATCH} clips at a time.`,
        400,
      );
    }

    let tailLibraryAssetId: number | undefined;
    if (input.tailLibraryAssetId !== undefined && input.tailLibraryAssetId !== null) {
      const parsedTail = Number(input.tailLibraryAssetId);
      if (!Number.isInteger(parsedTail) || parsedTail <= 0) {
        throw new VideoJobError("End photo ID is invalid.", 400);
      }
      if (ids.length !== 1) {
        throw new VideoJobError(
          "Two-photo transition expects exactly one start photo and one end photo.",
          400,
        );
      }
      const tailOwned = resolveOwnedLibraryFile(
        { id: parsedTail },
        { requireDisk: false },
      );
      if (!tailOwned) {
        throw new VideoJobError("End photo could not be found.", 400);
      }
      tailLibraryAssetId = parsedTail;
    }

    const durationSec: 5 | 10 = Number(input.durationSec) === 10 ? 10 : 5;
    const preset: MotionPreset =
      input.preset === "camera" || input.preset === "pan" ? input.preset : "action";
    const generateAudio = Boolean(input.generateAudio);
    const customPrompt =
      typeof input.prompt === "string" && input.prompt.trim()
        ? input.prompt.trim().slice(0, 400)
        : undefined;

    const quote = quoteBrollJob(
      {
        durationSec,
        count: ids.length,
        hasTailPhoto: tailLibraryAssetId !== undefined,
        generateAudio,
      },
      opts?.adapters,
    );

    const sources = ids
      .map((libraryAssetId) => ({
        libraryAssetId,
        owned: resolveOwnedLibraryFile({ id: libraryAssetId }, { requireDisk: false }),
      }))
      .filter(
        (entry): entry is { libraryAssetId: number; owned: NonNullable<typeof entry.owned> } =>
          Boolean(entry.owned),
      );
    if (sources.length === 0) {
      throw new VideoJobError("None of those photos could be found.", 400);
    }

    // Enforce AI spend cap UPFRONT before creating any "generating" rows.
    adapters.assertAllowed(tenantId);

    ensureUploadDir(project.id);
    const labelPrefix = tailLibraryAssetId ? "AI transition" : "AI b-roll";
    const assetIds: number[] = [];
    const jobs: BrollJobInput[] = [];

    for (const { libraryAssetId, owned } of sources) {
      const asset = createGeneratingAsset({
        projectId: project.id,
        kind: "broll",
        originalName: `${labelPrefix} · ${owned.asset.originalName}`,
        genPrompt: customPrompt ?? MOTION_PRESETS[preset],
        genProvider: quote.genProvider,
      });
      assetIds.push(asset.id);
      const job: BrollJobInput = {
        assetId: asset.id,
        projectId: project.id,
        libraryAssetId,
        tailLibraryAssetId,
        generateAudio,
        prompt: customPrompt,
        preset,
        durationSec,
      };
      jobs.push(job);
      adapters.schedule(() =>
        executeBrollGenerationJob(job, {
          tenantId,
          adapters: opts?.adapters,
        }).then(() => undefined),
      );
    }

    return {
      assetIds,
      estimatedCostCents: assetIds.length * quote.unitCostCents,
      provider: quote.genProvider,
      jobs,
    };
  });
}

// ─── Video-to-Video (V2V) Transform Jobs ──────────────────────────────────────

export interface V2VJobInput {
  /** The newly created 'generating' video_assets row ID that will hold the edited MP4. */
  outputAssetId: number;
  projectId: number;
  sourceAssetId: number;
  /** Slice of the source clip to edit (clamped cleanly to <= 10s, >= 2s). */
  startSec: number;
  endSec: number;
  prompt: string;
  keepAudio: boolean;
  provider: V2VProvider;
  /** Optional Media Library photo IDs for @Image1..@Image4 visual guidance. */
  referenceLibraryAssetIds?: number[];
  /** Base public origin (e.g. https://app.adonisagent.ie) for signed clip fetch. */
  publicOrigin: string;
  /** Optional B-roll insert index in timeline to auto-swap once ready. */
  replaceBrollIndex?: number | null;
}

/**
 * Execute one non-destructive Video-to-Video transform job to completion and
 * return its structured outcome. Never rejects: failures transition the output
 * asset row to `"failed"` without charging, and temporary staged clips are
 * always cleaned up in `finally`.
 */
export async function executeV2VJob(
  input: V2VJobInput,
  opts?: VideoJobOptions,
): Promise<VideoJobExecutionResult> {
  const tenantId = opts?.tenantId ?? getCurrentTenant().id;
  const adapters = resolveAdapters(opts?.adapters);

  return runWithTenant(tenantId, async () => {
    let tempPath: string | null = null;

    try {
      // 1. Cap + kill-switch check FIRST before touching ffmpeg or external APIs.
      adapters.assertAllowed(tenantId);

      // 2. Resolve ready source clip on disk.
      const sourceAsset = getReadyAssets(input.projectId).find(
        (a) => a.id === input.sourceAssetId,
      );
      if (!sourceAsset) {
        throw new Error("Source video clip not found.");
      }
      const projectDir = ensureUploadDir(input.projectId);
      const sourcePath = path.join(projectDir, sourceAsset.filename);
      if (!fs.existsSync(sourcePath)) {
        throw new Error("Source video file is missing on disk.");
      }

      const slice = clampV2vSlice(
        input.startSec,
        input.endSec,
        sourceAsset.durationSeconds,
      );
      const quote = quoteV2VJob(
        { provider: input.provider, durationSec: slice.durationSec },
        opts?.adapters,
      );

      // 3. Normalize & trim [startSec, endSec] into temporary v2v-in-<hex>.mp4.
      const tempName = `v2v-in-${crypto.randomBytes(8).toString("hex")}.mp4`;
      tempPath = path.join(projectDir, tempName);

      const includeAudio =
        input.keepAudio && (await adapters.hasAudioStream(sourcePath));
      const vf = `${transposeFor(sourceAsset.rotation)}scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=24,format=yuv420p`;

      await adapters.ffmpeg(
        [
          "-y",
          "-noautorotate",
          "-ss",
          String(slice.startSec),
          "-i",
          sourcePath,
          "-t",
          String(slice.durationSec),
          "-vf",
          vf,
          "-c:v",
          "libx264",
          "-preset",
          "fast",
          "-crf",
          "20",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          ...(includeAudio
            ? ["-c:a", "aac", "-b:a", "128k", "-ar", "44100"]
            : ["-an"]),
          tempPath,
        ],
        { stderrLimit: 500 },
      );

      // 4. Mint a 15-minute signed URL so the provider can fetch the staged clip.
      const token = adapters.signToken(
        { tenantId, filename: `e-${input.projectId}-${tempName}` },
        SIGNED_V2V_TTL_MS,
      );
      if (!token) {
        throw new Error(
          "Signed media URLs aren't configured (SOCIAL_TOKEN_SECRET missing).",
        );
      }
      const origin = input.publicOrigin.replace(/\/+$/, "");
      const signedVideoUrl = `${origin}/api/social/video/${encodeURIComponent(token)}`;

      // 5. Load optional reference images (up to 4, resized to max 1024px).
      const referenceDataUris = await loadReferenceDataUris(
        input.referenceLibraryAssetIds,
      );

      updateGeneratingAssetMetadata(input.outputAssetId, {
        genProvider: quote.genProvider,
        genPrompt: input.prompt,
        sourceAssetId: input.sourceAssetId,
      });

      // 6. Run generative V2V call through sanctioned provider client.
      const aspectRatio = getProject(input.projectId)?.aspectRatio ?? "9:16";
      const mp4 =
        quote.provider === "kling_o1"
          ? await adapters.fal.editVideo({
              videoUrl: signedVideoUrl,
              prompt: input.prompt,
              imageDataUris:
                referenceDataUris.length > 0 ? referenceDataUris : undefined,
              keepAudio: input.keepAudio,
            })
          : await adapters.runway.editVideo({
              videoUri: signedVideoUrl,
              prompt: input.prompt,
              aspectRatio,
              referenceImageDataUris:
                referenceDataUris.length > 0 ? referenceDataUris : undefined,
            });

      // 7. Save result to a brand-new file (original clip untouched).
      const filename = `aiv2v-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.mp4`;
      const dest = path.join(projectDir, filename);
      fs.writeFileSync(dest, mp4);

      const probed = await probeSafely(dest, adapters.probe);
      markAssetReady(input.outputAssetId, {
        filename,
        sizeBytes: mp4.length,
        durationSeconds: probed.durationSeconds,
        width: probed.width,
        height: probed.height,
        genProvider: quote.genProvider,
        sourceAssetId: input.sourceAssetId,
      });

      // Optional timeline auto-swap if requested by caller.
      if (
        typeof input.replaceBrollIndex === "number" &&
        Number.isInteger(input.replaceBrollIndex) &&
        input.replaceBrollIndex >= 0
      ) {
        try {
          const proj = getProject(input.projectId);
          const tl = parseTimeline(proj?.timelineJson);
          if (tl && input.replaceBrollIndex < tl.brollInserts.length) {
            const next = updateBroll(tl, input.replaceBrollIndex, {
              brollAssetId: input.outputAssetId,
              brollStartSec: 0,
            });
            updateProjectFields(input.projectId, {
              timelineJson: JSON.stringify(next),
            });
          }
        } catch {
          // Non-fatal: the clip is already saved in the B-roll tray.
        }
      }

      // 8. Meter flat cost once the edited clip has landed.
      const billedDuration = probed.durationSeconds ?? slice.durationSec;
      const cents = v2vCostCentsFor(quote.provider, billedDuration);
      adapters.meter(tenantId, "video", quote.modelId, cents);

      return {
        ok: true,
        assetId: input.outputAssetId,
        filename,
        genProvider: quote.genProvider,
        chargedCents: cents,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[content-studio] v2v transform failed for asset ${input.outputAssetId}:`,
        err,
      );
      markAssetFailed(input.outputAssetId, message);
      return { ok: false, assetId: input.outputAssetId, error: message };
    } finally {
      // 9. Always remove temporary staged input clip.
      if (tempPath && fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Best-effort cleanup.
        }
      }
    }
  });
}

export interface StartV2VInput {
  projectId: number;
  sourceAssetId: number;
  prompt: string;
  startSec?: number | null;
  endSec?: number | null;
  keepAudio?: boolean;
  provider?: V2VProvider;
  referenceLibraryAssetIds?: number[];
  publicOrigin: string;
  replaceBrollIndex?: number | null;
}

export interface StartV2VResult {
  assetId: number;
  estimatedCostCents: number;
  provider: ResolvedV2VProvider;
  genProvider: V2VGenProvider;
  slice: { startSec: number; endSec: number; durationSec: number };
  job: V2VJobInput;
}

/**
 * Preflight a non-destructive Video-to-Video transform, verify the source clip
 * is ready, enforce the AI spend cap BEFORE inserting any placeholder row,
 * atomically create the `"generating"` row, and schedule detached execution.
 */
export function startV2VJob(
  input: StartV2VInput,
  opts?: VideoJobOptions,
): StartV2VResult {
  const tenantId = opts?.tenantId ?? getCurrentTenant().id;
  const adapters = resolveAdapters(opts?.adapters);

  return runWithTenant(tenantId, () => {
    const project =
      Number.isInteger(input.projectId) && input.projectId > 0
        ? getProject(input.projectId)
        : null;
    if (!project) {
      throw new VideoJobError("Project not found.", 404);
    }

    if (!v2vProviderConfigured("auto", opts?.adapters)) {
      throw new VideoJobError(
        "AI video transform isn't configured (FAL_KEY or RUNWAY_API_KEY missing).",
        400,
      );
    }
    if (!adapters.renderTokensConfigured()) {
      throw new VideoJobError(
        "Signed media URLs aren't configured (SOCIAL_TOKEN_SECRET missing).",
        400,
      );
    }

    const sourceAssetId = Number(input.sourceAssetId);
    if (!Number.isInteger(sourceAssetId) || sourceAssetId <= 0) {
      throw new VideoJobError("Select a valid source clip to transform.", 400);
    }

    const source = getReadyAssets(project.id).find((a) => a.id === sourceAssetId);
    if (!source) {
      throw new VideoJobError("Source clip not found or not ready yet.", 404);
    }

    const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
    if (prompt.length < 3 || prompt.length > 500) {
      throw new VideoJobError(
        "Enter a transform prompt between 3 and 500 characters.",
        400,
      );
    }

    const provider: V2VProvider =
      input.provider === "kling_o1" || input.provider === "runway_aleph"
        ? input.provider
        : "auto";

    const rawStart =
      input.startSec !== undefined && input.startSec !== null
        ? Number(input.startSec)
        : 0;
    const defaultEnd = Math.min(
      source.durationSeconds ?? rawStart + 5,
      (Number.isFinite(rawStart) ? Math.max(0, rawStart) : 0) + 5,
    );
    const rawEnd =
      input.endSec !== undefined && input.endSec !== null
        ? Number(input.endSec)
        : defaultEnd;
    const slice = clampV2vSlice(rawStart, rawEnd, source.durationSeconds);

    const quote = quoteV2VJob(
      { provider, durationSec: slice.durationSec },
      opts?.adapters,
    );

    const referenceLibraryAssetIds = Array.isArray(input.referenceLibraryAssetIds)
      ? input.referenceLibraryAssetIds
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0)
          .slice(0, 4)
      : undefined;

    const keepAudio = input.keepAudio === undefined ? true : Boolean(input.keepAudio);
    const replaceBrollIndex =
      typeof input.replaceBrollIndex === "number" &&
      Number.isInteger(input.replaceBrollIndex) &&
      input.replaceBrollIndex >= 0
        ? input.replaceBrollIndex
        : null;

    // Enforce AI cap up front so we never create dead generating rows when over cap.
    adapters.assertAllowed(tenantId);

    ensureUploadDir(project.id);
    const outputAsset = createGeneratingAsset({
      projectId: project.id,
      kind: "broll",
      originalName: `AI edit · ${source.originalName}`,
      genPrompt: prompt,
      genProvider: quote.genProvider,
      sourceAssetId: source.id,
    });

    const job: V2VJobInput = {
      outputAssetId: outputAsset.id,
      projectId: project.id,
      sourceAssetId: source.id,
      startSec: slice.startSec,
      endSec: slice.endSec,
      prompt,
      keepAudio,
      provider,
      referenceLibraryAssetIds,
      publicOrigin: input.publicOrigin.replace(/\/+$/, ""),
      replaceBrollIndex,
    };

    adapters.schedule(() =>
      executeV2VJob(job, {
        tenantId,
        adapters: opts?.adapters,
      }).then(() => undefined),
    );

    return {
      assetId: outputAsset.id,
      estimatedCostCents: quote.estimatedCostCents,
      provider: quote.provider,
      genProvider: quote.genProvider,
      slice,
      job,
    };
  });
}
