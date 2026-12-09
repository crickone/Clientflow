import "server-only";

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import sharp from "sharp";
import { eq } from "drizzle-orm";

import { assertAiAllowed, meterAndChargeFlat } from "@/lib/ai/usage";
import { db, schema } from "@/lib/db";
import { getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import { getLibraryAsset, libraryFilePath } from "@/lib/image/library";
import { signRenderToken } from "@/lib/social/renderToken";
import { hasAudioStream, probe } from "@/lib/video/ffmpeg";
import {
  getAssets,
  getProject,
  updateProjectFields,
  uploadDir,
} from "@/lib/video/projects";
import { parseTimeline, updateBroll } from "@/lib/video/timeline";
import {
  falEditVideo,
  FAL_V2V_MODEL_ID,
  isFalVideoConfigured,
  v2vCostCents,
} from "./falVideoClient";
import {
  isRunwayConfigured,
  runwayEditVideo,
  RUNWAY_V2V_MODEL_ID,
  runwayV2vCostCents,
} from "./runwayClient";

const ffmpegPath: string = (ffmpegStatic as unknown as string) || "ffmpeg";

export type V2VProvider = "kling_o1" | "runway_aleph" | "auto";
export type ResolvedV2VProvider = "kling_o1" | "runway_aleph";

export interface V2VEditInput {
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

export function resolveV2vProvider(provider: V2VProvider): ResolvedV2VProvider | null {
  if (provider === "kling_o1") {
    return isFalVideoConfigured() ? "kling_o1" : null;
  }
  if (provider === "runway_aleph") {
    return isRunwayConfigured() ? "runway_aleph" : null;
  }
  // "auto": prefer Kling O1 when FAL_KEY is set (supports keep_audio + @Image1
  // references natively), else fall back to Runway Gen-4 Aleph.
  if (isFalVideoConfigured()) return "kling_o1";
  if (isRunwayConfigured()) return "runway_aleph";
  return null;
}

export function v2vProviderConfigured(provider: V2VProvider = "auto"): boolean {
  return resolveV2vProvider(provider) !== null;
}

export function estimateV2vCostCents(provider: V2VProvider, durationSec: number): number {
  const resolved = resolveV2vProvider(provider) ?? (provider === "runway_aleph" ? "runway_aleph" : "kling_o1");
  return resolved === "runway_aleph"
    ? runwayV2vCostCents(durationSec)
    : v2vCostCents(durationSec);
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
    typeof sourceDurationSec === "number" && Number.isFinite(sourceDurationSec) && sourceDurationSec > 0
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
  return { startSec: s, endSec: e, durationSec: Number(Math.max(0.1, e - s).toFixed(3)) };
}

function transposeFor(rotation: number | undefined): string {
  const r = (((Number(rotation) || 0) % 360) + 360) % 360;
  if (r === 90) return "transpose=1,";
  if (r === 180) return "transpose=1,transpose=1,";
  if (r === 270) return "transpose=2,";
  return "";
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args);
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`));
        return;
      }
      resolve();
    });
  });
}

async function loadReferenceDataUris(ids: number[] | undefined): Promise<string[]> {
  if (!ids || ids.length === 0) return [];
  const out: string[] = [];
  for (const id of ids.slice(0, 4)) {
    const row = getLibraryAsset(id);
    if (!row || (row.kind && row.kind !== "image")) continue;
    const filePath = libraryFilePath(row.filename);
    if (!fs.existsSync(filePath)) continue;
    const buf = await sharp(filePath)
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    out.push(`data:image/jpeg;base64,${buf.toString("base64")}`);
  }
  return out;
}

/**
 * Metered, non-destructive generative video-to-video orchestrator.
 *
 * Contract:
 *   assertAiAllowed -> normalize/trim temp input MP4 -> mint 15-min signed URL
 *   -> falEditVideo (Kling O1) or runwayEditVideo (Gen-4 Aleph) -> persist as a
 *   brand-new video_assets row (sourceAssetId pointing at the parent clip,
 *   never overwriting original footage) -> meterAndChargeFlat -> unlink temp
 *   staging file in `finally`.
 *
 * Runs detached (1-4 min per clip); never throws to the caller.
 */
export function runVideoToVideoEdit(input: V2VEditInput): void {
  const tenantId = getCurrentTenant().id;
  void runWithTenant(tenantId, async () => {
    const fail = (message: string) => {
      db.update(schema.videoAssets)
        .set({ genStatus: "failed", genError: message.slice(0, 300) })
        .where(eq(schema.videoAssets.id, input.outputAssetId))
        .run();
    };

    let tempPath: string | null = null;

    try {
      // 1. Cap + kill-switch check FIRST before touching ffmpeg or external APIs.
      assertAiAllowed(tenantId);

      // 2. Resolve source clip on disk.
      const assets = getAssets(input.projectId);
      const sourceAsset = assets.find((a) => a.id === input.sourceAssetId);
      if (!sourceAsset || !sourceAsset.filename) {
        throw new Error("Source video clip not found.");
      }
      const projectDir = uploadDir(input.projectId);
      const sourcePath = path.join(projectDir, sourceAsset.filename);
      if (!fs.existsSync(sourcePath)) {
        throw new Error("Source video file is missing on disk.");
      }

      const resolved = resolveV2vProvider(input.provider);
      if (!resolved) {
        throw new Error(
          "AI video transform isn't configured (FAL_KEY or RUNWAY_API_KEY missing).",
        );
      }
      const genProvider = resolved === "kling_o1" ? "fal_kling_o1" : "runway_aleph";

      // 3. Normalize & trim [startSec, endSec] into temporary v2v-in-<hex>.mp4.
      const slice = clampV2vSlice(
        input.startSec,
        input.endSec,
        sourceAsset.durationSeconds,
      );
      const tempName = `v2v-in-${crypto.randomBytes(8).toString("hex")}.mp4`;
      tempPath = path.join(projectDir, tempName);

      const includeAudio = input.keepAudio && (await hasAudioStream(sourcePath));
      const vf = `${transposeFor(sourceAsset.rotation)}scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=24,format=yuv420p`;

      await runFfmpeg([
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
        ...(includeAudio ? ["-c:a", "aac", "-b:a", "128k", "-ar", "44100"] : ["-an"]),
        tempPath,
      ]);

      // 4. Mint a 15-minute signed URL so the provider can fetch the staged clip.
      const token = signRenderToken(
        { tenantId, filename: `e-${input.projectId}-${tempName}` },
        15 * 60 * 1000,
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

      db.update(schema.videoAssets)
        .set({
          genProvider,
          genPrompt: input.prompt,
          sourceAssetId: input.sourceAssetId,
        })
        .where(eq(schema.videoAssets.id, input.outputAssetId))
        .run();

      // 6. Run generative V2V call through sanctioned provider client.
      const aspectRatio = getProject(input.projectId)?.aspectRatio ?? "9:16";
      const mp4 =
        resolved === "kling_o1"
          ? await falEditVideo({
              videoUrl: signedVideoUrl,
              prompt: input.prompt,
              imageDataUris: referenceDataUris.length > 0 ? referenceDataUris : undefined,
              keepAudio: input.keepAudio,
            })
          : await runwayEditVideo({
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

      let durationSeconds: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      try {
        const p = await probe(dest);
        durationSeconds = p.durationSeconds || null;
        width = p.width;
        height = p.height;
      } catch {
        // Probe failure shouldn't lose the clip.
      }

      db.update(schema.videoAssets)
        .set({
          filename,
          sizeBytes: mp4.length,
          durationSeconds,
          width,
          height,
          genStatus: "ready",
          genProvider,
          sourceAssetId: input.sourceAssetId,
          genError: null,
        })
        .where(eq(schema.videoAssets.id, input.outputAssetId))
        .run();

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
      const billedDuration = durationSeconds ?? slice.durationSec;
      const model =
        resolved === "kling_o1" ? FAL_V2V_MODEL_ID : RUNWAY_V2V_MODEL_ID;
      const cents =
        resolved === "kling_o1"
          ? v2vCostCents(billedDuration)
          : runwayV2vCostCents(billedDuration);
      meterAndChargeFlat(tenantId, "video", model, cents);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[content-studio] v2v transform failed for asset ${input.outputAssetId}:`,
        err,
      );
      fail(message);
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
