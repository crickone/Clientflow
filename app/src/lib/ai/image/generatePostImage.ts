import "server-only";

import { assertAiAllowed, meterAndChargeFlat } from "@/lib/ai/usage";
import { ingestLibraryFile } from "@/lib/image/library";
import type { ImageLibraryAsset } from "@/lib/db/schema";
import { falGenerateImage, IMAGE_COST_CENTS, IMAGE_MODEL_ID } from "./falClient";
import { ASPECT_DIMS, type ImageAspect } from "./prompt";

/**
 * The ONE metered path for a post-image generation — the image counterpart of
 * meteredCreate's gate -> call -> meter contract:
 *   assertAiAllowed -> falGenerateImage -> save into the image library ->
 *   meterAndChargeFlat (flat IMAGE_COST_CENTS per image -- 3c on FLUX.2 Pro -- under agentKey).
 *
 * Returns the created library asset (downscaled/re-encoded through
 * processImageUpload inside ingestLibraryFile exactly like an uploaded photo) —
 * callers set it as a slide's backgroundAssetId. AiCapError and ImageGenError
 * propagate; callers decide (429 in the sync route, image_status='failed' in
 * the detached queue).
 */
export async function generatePostImage(
  input: { prompt: string; aspectRatio: ImageAspect; customDims?: { width: number; height: number } },
  meter: { tenantId: number; agentKey: string },
): Promise<ImageLibraryAsset> {
  assertAiAllowed(meter.tenantId);

  const dims = input.customDims ?? ASPECT_DIMS[input.aspectRatio] ?? ASPECT_DIMS["1:1"];
  const raw = await falGenerateImage({
    prompt: input.prompt,
    width: dims.width,
    height: dims.height,
  });

  const asset = await ingestLibraryFile({
    buffer: raw,
    mimeType: "image/jpeg",
    prefix: "generated",
    optimizeImage: true,
    width: dims.width,
    height: dims.height,
    label: `AI · ${input.prompt.slice(0, 60)}`,
    tenantId: meter.tenantId,
  });

  meterAndChargeFlat(meter.tenantId, meter.agentKey, IMAGE_MODEL_ID, IMAGE_COST_CENTS);
  return asset;
}
