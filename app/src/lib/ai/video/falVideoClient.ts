import "server-only";

import { falErrorMessage } from "@/lib/ai/falErrors";

/**
 * The ONLY file that talks to fal.ai for VIDEO -- the sibling of
 * lib/ai/image/falClient.ts, and sanctioned in meteredGuard.test.ts for the
 * same reason: it is a reviewed provider chokepoint whose spend is metered by
 * its orchestrators (lib/ai/video/generateBroll.ts and
 * lib/ai/video/editClipV2V.ts -> meterAndChargeFlat), not an escape hatch.
 * Raw fetch on purpose, no SDK dependency.
 */

export const VIDEO_MODEL_ID = "fal:kling-2.6-pro-i2v";
export const FAL_MODEL = "fal-ai/kling-video/v2.6/pro/image-to-video";

export const FAL_V2V_MODEL_ID = "fal:kling-o1-v2v-edit";
export const FAL_V2V_MODEL = "fal-ai/kling-video/o1/video-to-video/edit";

/**
 * Kling 2.6 Pro bills per second of output ($0.07/s without audio, $0.14/s with
 * native generated audio): 35c for 5s, 70c for 10s (doubled when generateAudio
 * is enabled). Priced per generation the same way IMAGE_COST_CENTS prices an
 * image.
 */
export const VIDEO_COST_CENTS_PER_5S = 35;
export function videoCostCents(durationSec: 5 | 10, generateAudio = false): number {
  const base = durationSec === 10 ? VIDEO_COST_CENTS_PER_5S * 2 : VIDEO_COST_CENTS_PER_5S;
  return generateAudio ? base * 2 : base;
}

/**
 * Kling O1 Video-to-Video Edit bills ~$0.11/s, rounded cleanly to 5s / 10s
 * tiers: 55c for <=5s clips, 110c for >5s clips.
 */
export const V2V_COST_CENTS_PER_5S = 55;
export function v2vCostCents(durationSec: number): number {
  return durationSec > 5 ? V2V_COST_CENTS_PER_5S * 2 : V2V_COST_CENTS_PER_5S;
}

const QUEUE_BASE = "https://queue.fal.run";
/** Generation typically lands in 1-3 min; give it 6 before calling it failed. */
const MAX_WAIT_MS = 360_000;
const POLL_INTERVAL_MS = 5_000;

export function isVideoGenConfigured(): boolean {
  return !!process.env.FAL_KEY?.trim();
}

export function isFalVideoConfigured(): boolean {
  return isVideoGenConfigured();
}

export class VideoGenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoGenError";
  }
}

interface QueueSubmitResponse {
  request_id?: string;
  /**
   * fal returns the exact polling URLs. USE THESE rather than building them:
   * models with multi-segment paths do not resolve under hand-built
   * `/{model}/requests/{id}/status` URLs, which would 404 every poll until
   * timeout.
   */
  status_url?: string;
  response_url?: string;
}
interface QueueStatusResponse {
  status?: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
}
interface VideoResultResponse {
  video?: { url?: string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Shared fal.ai queue runner (submit -> poll status_url -> fetch response_url ->
 * download MP4 bytes). Used by both Kling 2.6 Pro image-to-video and Kling O1
 * video-to-video edit so polling resilience and error surfacing stay identical.
 */
async function runFalVideoQueue(
  modelPath: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
  waiter: (ms: number) => Promise<unknown>,
): Promise<Buffer> {
  const key = process.env.FAL_KEY?.trim();
  if (!key) {
    throw new VideoGenError("Video generation isn't configured (FAL_KEY missing).");
  }
  const auth = { Authorization: `Key ${key}` };

  try {
    // 1. Submit
    const submitRes = await fetchImpl(`${QUEUE_BASE}/${modelPath}`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120_000),
    });
    if (!submitRes.ok) {
      const text = await submitRes.text().catch(() => "");
      throw new VideoGenError(falErrorMessage("Video", submitRes.status, text));
    }
    const submitted = (await submitRes.json()) as QueueSubmitResponse;
    const requestId = submitted.request_id;
    if (!requestId) throw new VideoGenError("Video API returned no request id.");
    // Prefer the URLs fal handed back; the constructed forms are only a fallback.
    const statusUrl =
      submitted.status_url ?? `${QUEUE_BASE}/${modelPath}/requests/${requestId}/status`;
    const resultUrl =
      submitted.response_url ?? `${QUEUE_BASE}/${modelPath}/requests/${requestId}`;

    // 2. Poll until COMPLETED (or we give up)
    const deadline = Date.now() + MAX_WAIT_MS;
    let completed = false;
    let consecutiveErrors = 0;
    let lastError = "";
    while (Date.now() < deadline) {
      await waiter(POLL_INTERVAL_MS);
      const statusRes = await fetchImpl(statusUrl, {
        headers: auth,
        signal: AbortSignal.timeout(30_000),
      });
      if (!statusRes.ok) {
        // A blip is fine; a PERSISTENT error means we're polling the wrong
        // place (or the job is gone), and silently spinning until the deadline
        // just hides the real reason behind a timeout.
        lastError = `${statusRes.status}: ${(await statusRes.text().catch(() => "")).slice(0, 160)}`;
        if (++consecutiveErrors >= 3) {
          throw new VideoGenError(`Video status check failed -- ${lastError}`);
        }
        continue;
      }
      consecutiveErrors = 0;
      const status = (await statusRes.json()) as QueueStatusResponse;
      if (status.status === "COMPLETED") {
        completed = true;
        break;
      }
    }
    if (!completed) {
      throw new VideoGenError("Video generation timed out. Try again in a moment.");
    }

    // 3. Fetch the result, then download the file
    const resultRes = await fetchImpl(resultUrl, {
      headers: auth,
      signal: AbortSignal.timeout(60_000),
    });
    if (!resultRes.ok) {
      const text = await resultRes.text().catch(() => "");
      throw new VideoGenError(`Video result error ${resultRes.status}: ${text.slice(0, 200)}`);
    }
    const result = (await resultRes.json()) as VideoResultResponse;
    const url = result.video?.url;
    if (!url) throw new VideoGenError("Video API returned no video.");

    const fileRes = await fetchImpl(url, { signal: AbortSignal.timeout(180_000) });
    if (!fileRes.ok) {
      throw new VideoGenError(`Couldn't download the generated video (${fileRes.status}).`);
    }
    return Buffer.from(await fileRes.arrayBuffer());
  } catch (err) {
    if (err instanceof VideoGenError) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new VideoGenError(`Video generation failed: ${detail}`);
  }
}

/**
 * Animate a still photo (or a start-frame -> end-frame photo pair) into a short
 * clip via Kling v2.6 Pro and return the MP4 bytes.
 *
 * Source photos are passed as base64 data URIs rather than public URLs so
 * client media stays behind auth. Supports optional `tailImageBytes` for
 * two-photo transitions and optional `generateAudio` for synchronized ambient
 * sound / SFX.
 */
export async function falGenerateVideo(
  input: {
    imageBytes: Buffer;
    imageMime: string;
    prompt: string;
    durationSec: 5 | 10;
    tailImageBytes?: Buffer;
    tailImageMime?: string;
    generateAudio?: boolean;
  },
  fetchImpl: typeof fetch = fetch,
  waiter: (ms: number) => Promise<unknown> = sleep,
): Promise<Buffer> {
  const dataUri = `data:${input.imageMime};base64,${input.imageBytes.toString("base64")}`;
  const payload: Record<string, unknown> = {
    prompt: input.prompt,
    image_url: dataUri,
    duration: String(input.durationSec),
    generate_audio: Boolean(input.generateAudio),
  };
  if (input.tailImageBytes && input.tailImageBytes.length > 0) {
    const tailMime = input.tailImageMime || "image/jpeg";
    payload.tail_image_url = `data:${tailMime};base64,${input.tailImageBytes.toString("base64")}`;
  }
  return runFalVideoQueue(FAL_MODEL, payload, fetchImpl, waiter);
}

/**
 * Transform an existing video clip via Kling O1 Video-to-Video Edit and return
 * the edited MP4 bytes.
 *
 * Accepts a short-lived signed `videoUrl`, a natural-language edit prompt
 * (which may reference attached images via `@Image1`..`@Image4`), optional
 * reference `imageDataUris` (up to 4), and `keepAudio` (default true).
 */
export async function falEditVideo(
  input: {
    videoUrl: string;
    prompt: string;
    imageDataUris?: string[];
    keepAudio?: boolean;
  },
  fetchImpl: typeof fetch = fetch,
  waiter: (ms: number) => Promise<unknown> = sleep,
): Promise<Buffer> {
  const payload: Record<string, unknown> = {
    prompt: input.prompt,
    video_url: input.videoUrl,
    keep_audio: input.keepAudio ?? true,
    ...(input.imageDataUris?.length ? { image_urls: input.imageDataUris.slice(0, 4) } : {}),
  };
  return runFalVideoQueue(FAL_V2V_MODEL, payload, fetchImpl, waiter);
}
