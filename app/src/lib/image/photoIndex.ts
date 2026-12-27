import "server-only";

import fs from "node:fs";
import sharp from "sharp";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { ImageLibraryAsset } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { meteredCreate, type MeterContext } from "@/lib/ai/metered";
import { MODELS } from "@/lib/ai/modelRegistry";
import { AiCapError } from "@/lib/ai/usage";
import { libraryFilePath, listLibraryAssets } from "@/lib/image/library";
import { parsePhotoVisionJson } from "@/lib/image/photoIndex.parse";

const VISION_TAG_PROMPT = `Inspect this real business photo for social media carousel/post graphics.
Return ONLY valid JSON with these exact keys:
{
  "description": "One concise factual sentence describing what is clearly shown (subject, equipment/room, people, lighting). Never guess brand names.",
  "tags": ["3 to 8 short lowercase keywords, e.g. hbot, chamber, infrared, red-light, massage, gym, squat-rack, coaching, kettlebell, lounge, team"],
  "focalX": 0.5,
  "focalY": 0.45,
  "quality": 4
}

Rules for focalX / focalY (0.0 to 1.0):
- Put (focalX, focalY) on the main subject (person's face/torso, equipment center, or room focal point) so smart cropping keeps the subject framed and avoids clutter like bins, empty walls, or awkward corners.

Rules for quality (1 to 5 integer):
- 5: crisp, well-lit, clean framing, ideal hero photo for social posts.
- 4: strong usable real photo.
- 3: decent usable photo with minor framing/lighting imperfections.
- 2: dark, cluttered, awkward crop, or hard to read.
- 1: blurry, accidental shot, screenshot/document, or unusable for social graphics.`;

/**
 * Run a lightweight vision pass (Haiku 4.5 on a 512px JPEG thumbnail) for one
 * library image and persist its description, tags, focal point, and quality score.
 */
export async function indexLibraryAsset(
  assetId: number,
  meter: MeterContext,
): Promise<ImageLibraryAsset | null> {
  const row = db
    .select()
    .from(schema.imageLibraryAssets)
    .where(eq(schema.imageLibraryAssets.id, assetId))
    .get();
  if (!row || row.kind !== "image") return null;

  const filePath = libraryFilePath(row.filename);
  if (!fs.existsSync(filePath)) return null;

  let thumb: Buffer;
  try {
    thumb = await sharp(filePath)
      .rotate()
      .resize(512, 512, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer();
  } catch (err) {
    console.warn(`[photo-index] sharp failed on asset ${assetId}:`, err);
    return null;
  }

  const msg = await meteredCreate(meter, () => ({
    model: MODELS.haiku,
    max_tokens: 280,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: "image/jpeg",
              data: thumb.toString("base64"),
            },
          },
          { type: "text", text: VISION_TAG_PROMPT },
        ],
      },
    ],
  }));

  const text = msg.content
    .filter((b) => b.type === "text")
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("\n");

  const parsed = parsePhotoVisionJson(text);
  const now = new Date();
  if (!parsed) {
    // Stamp aiIndexedAt so we don't endlessly retry an unreadable image
    db.update(schema.imageLibraryAssets)
      .set({ aiIndexedAt: now })
      .where(eq(schema.imageLibraryAssets.id, assetId))
      .run();
    return row;
  }

  const [updated] = db
    .update(schema.imageLibraryAssets)
    .set({
      aiDescription: parsed.description,
      aiTags: JSON.stringify(parsed.tags),
      focalX: parsed.focalX,
      focalY: parsed.focalY,
      aiQuality: parsed.quality,
      aiIndexedAt: now,
    })
    .where(eq(schema.imageLibraryAssets.id, assetId))
    .returning()
    .all();

  return updated ?? row;
}

/**
 * Opportunistically vision-index a bounded batch of unindexed non-excluded
 * library photos before post generation. Runs up to 3 in parallel and never
 * throws on individual failures or cap exhaustion so generation can continue.
 */
export async function ensureLibraryIndexed(
  tenantId: number,
  opts: { limit?: number; agentKey?: string } = {},
): Promise<number> {
  const limit = opts.limit ?? 12;
  const agentKey = opts.agentKey ?? "carousel";
  const unindexed = listLibraryAssets()
    .filter((a) => a.kind === "image" && !a.excludeFromAi && a.aiIndexedAt == null)
    .slice(0, limit);

  if (unindexed.length === 0) return 0;

  let indexed = 0;
  let capHit = false;
  const concurrency = 3;

  for (let i = 0; i < unindexed.length && !capHit; i += concurrency) {
    const batch = unindexed.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (asset) => {
        if (capHit) return;
        try {
          const res = await indexLibraryAsset(asset.id, { tenantId, agentKey });
          if (res?.aiDescription) indexed++;
        } catch (err) {
          if (err instanceof AiCapError) {
            capHit = true;
            return;
          }
          console.warn(`[photo-index] failed to index asset ${asset.id}:`, err);
        }
      }),
    );
  }

  return indexed;
}

/**
 * Detached background indexing triggered right after a user uploads new photos
 * into the Content Library. Zero latency added to the upload request.
 */
export function queuePhotoIndexing(tenantId: number, assetIds: number[]): void {
  const ids = assetIds.filter((n) => Number.isInteger(n) && n > 0).slice(0, 20);
  if (ids.length === 0) return;

  void runWithTenant(tenantId, async () => {
    const concurrency = 2;
    for (let i = 0; i < ids.length; i += concurrency) {
      const slice = ids.slice(i, i + concurrency);
      let stop = false;
      await Promise.all(
        slice.map(async (id) => {
          try {
            await indexLibraryAsset(id, { tenantId, agentKey: "carousel" });
          } catch (err) {
            if (err instanceof AiCapError) {
              stop = true;
              return;
            }
            console.warn(`[photo-index] background upload index failed for #${id}:`, err);
          }
        }),
      );
      if (stop) break;
    }
  });
}
