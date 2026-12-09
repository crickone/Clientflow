import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { eq } from "drizzle-orm";
import { assertAiAllowed, meterAndChargeFlat } from "@/lib/ai/usage";
import { db, schema } from "@/lib/db";
import { getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import { libraryFilePath, getLibraryAsset } from "@/lib/image/library";
import { probe } from "@/lib/video/ffmpeg";
import { getProject, uploadDir } from "@/lib/video/projects";
import { describeMotionPrompt } from "./describeMotion";
import {
  falGenerateVideo,
  isVideoGenConfigured,
  videoCostCents,
  VIDEO_MODEL_ID,
} from "./falVideoClient";
import type { MotionPreset } from "./motionPresets";
import {
  isRunwayConfigured,
  runwayCostCents,
  runwayGenerateVideo,
  RUNWAY_MODEL_ID,
} from "./runwayClient";

/**
 * The ONE metered path for AI b-roll -- the video counterpart of
 * generatePostImage's gate -> call -> meter contract:
 *   assertAiAllowed -> runwayGenerateVideo / falGenerateVideo -> save into the
 *   project's assets -> meterAndChargeFlat (flat per-clip cost under agentKey
 *   "video").
 *
 * IMAGE-TO-VIDEO on the client's OWN photos, deliberately: the clip is their
 * real space with motion added, not a text-prompted space that doesn't exist.
 * Supports optional two-photo transitions (start photo -> end photo) and native
 * Kling 2.6 synchronized ambient audio / SFX, both routed through fal.ai.
 *
 * Generation takes 1-3 minutes, so this is fire-and-forget like
 * runTranscription: the caller inserts a 'generating' asset row first and this
 * fills it in (or marks it 'failed'). Never throws to the caller.
 */
export function runBrollGeneration(input: {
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
}): void {
  const tenantId = getCurrentTenant().id;
  void runWithTenant(tenantId, async () => {
    const fail = (message: string) => {
      db.update(schema.videoAssets)
        .set({ genStatus: "failed", genError: message.slice(0, 300) })
        .where(eq(schema.videoAssets.id, input.assetId))
        .run();
    };
    try {
      // The cap is enforced BEFORE we call out, same as the image path.
      assertAiAllowed(tenantId);

      const requiresFal = Boolean(input.tailLibraryAssetId || input.generateAudio);
      if (requiresFal && !isVideoGenConfigured()) {
        throw new Error(
          "Two-photo transitions and native AI audio require fal.ai (FAL_KEY missing).",
        );
      }

      const useRunway = !requiresFal && isRunwayConfigured();
      if (!useRunway && !isVideoGenConfigured()) {
        throw new Error(
          "Video generation isn't configured (FAL_KEY or RUNWAY_API_KEY missing).",
        );
      }
      const genProvider = useRunway ? "runway_gen4" : "fal_kling_26";

      const source = getLibraryAsset(input.libraryAssetId);
      if (!source) throw new Error("Source photo not found.");
      const srcPath = libraryFilePath(source.filename);
      const imageBytes = fs.readFileSync(srcPath);

      let tailImageBytes: Buffer | undefined;
      let tailImageMime: string | undefined;
      if (input.tailLibraryAssetId) {
        const tailSource = getLibraryAsset(input.tailLibraryAssetId);
        if (!tailSource) throw new Error("End photo not found.");
        tailImageBytes = fs.readFileSync(libraryFilePath(tailSource.filename));
        tailImageMime = tailSource.mimeType || "image/jpeg";
      }

      // A prompt written FOR this photo beats a generic preset: naming the
      // actual subject, action and equipment is what makes an image-to-video
      // model produce usable footage instead of a zooming still. The operator's
      // own words always win; otherwise the vision model writes it (and falls
      // back to the preset if that call can't run).
      let prompt =
        input.prompt?.trim() ||
        (await describeMotionPrompt(
          { imageBytes, imageMime: source.mimeType || "image/jpeg", preset: input.preset },
          tenantId,
        ));
      if (!input.prompt?.trim() && tailImageBytes) {
        prompt = `${prompt} Smoothly transition camera and subject motion from the opening frame into the closing frame.`;
      }

      // Record what was actually used, so the operator can see it on the clip.
      db.update(schema.videoAssets)
        .set({ genPrompt: prompt, genProvider })
        .where(eq(schema.videoAssets.id, input.assetId))
        .run();

      const aspectRatio = getProject(input.projectId)?.aspectRatio ?? "9:16";
      const mp4 = useRunway
        ? await runwayGenerateVideo({
            imageBytes,
            imageMime: source.mimeType || "image/jpeg",
            prompt,
            durationSec: input.durationSec,
            aspectRatio,
          })
        : await falGenerateVideo({
            imageBytes,
            imageMime: source.mimeType || "image/jpeg",
            prompt,
            durationSec: input.durationSec,
            tailImageBytes,
            tailImageMime,
            generateAudio: Boolean(input.generateAudio),
          });

      const filename = `aibroll-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.mp4`;
      const dest = path.join(uploadDir(input.projectId), filename);
      fs.writeFileSync(dest, mp4);

      // Probe so the timeline knows the clip's real duration/dimensions.
      let durationSeconds: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      try {
        const p = await probe(dest);
        durationSeconds = p.durationSeconds || null;
        width = p.width;
        height = p.height;
      } catch {
        // A probe failure shouldn't lose the clip -- the timeline falls back.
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
          genError: null,
        })
        .where(eq(schema.videoAssets.id, input.assetId))
        .run();

      // Charge only once the clip actually landed, against whichever provider
      // actually produced it.
      meterAndChargeFlat(
        tenantId,
        "video",
        useRunway ? RUNWAY_MODEL_ID : VIDEO_MODEL_ID,
        useRunway
          ? runwayCostCents(input.durationSec)
          : videoCostCents(input.durationSec, Boolean(input.generateAudio)),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[content-studio] b-roll generation failed for ${input.assetId}:`, err);
      fail(message);
    }
  });
}
