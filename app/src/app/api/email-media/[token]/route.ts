import fs from "node:fs";
import sharp from "sharp";

import { resolveOwnedLibraryFile } from "@/lib/image/library";
import { isImageExt } from "@/lib/image/libraryPolicy";
import { getDesignSystemForTenant } from "@/lib/design/system";
import { verifyEmailMediaToken } from "@/lib/marketing/emailMediaToken";
import { mediaSecurityHeaders } from "@/lib/api/mediaSecurityHeaders";

export const dynamic = "force-dynamic";

const MAX_CACHE_ENTRIES = 120;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;

type MediaCacheState = {
  entries: Map<string, Buffer>;
  totalBytes: number;
  inFlight: Map<string, Promise<Buffer>>;
};

const gMedia = globalThis as unknown as { __adonisEmailMediaCache?: MediaCacheState };
const mediaCache: MediaCacheState =
  gMedia.__adonisEmailMediaCache ??
  (gMedia.__adonisEmailMediaCache = {
    entries: new Map<string, Buffer>(),
    totalBytes: 0,
    inFlight: new Map<string, Promise<Buffer>>(),
  });

function getCachedMedia(key: string): Buffer | undefined {
  const hit = mediaCache.entries.get(key);
  if (!hit) return undefined;
  mediaCache.entries.delete(key);
  mediaCache.entries.set(key, hit);
  return hit;
}

function putCachedMedia(key: string, buf: Buffer): void {
  if (buf.length > MAX_CACHE_BYTES / 4) return;
  const prev = mediaCache.entries.get(key);
  if (prev) {
    mediaCache.totalBytes -= prev.length;
    mediaCache.entries.delete(key);
  }
  while (
    mediaCache.entries.size >= MAX_CACHE_ENTRIES ||
    mediaCache.totalBytes + buf.length > MAX_CACHE_BYTES
  ) {
    const oldestKey = mediaCache.entries.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestBuf = mediaCache.entries.get(oldestKey);
    mediaCache.entries.delete(oldestKey);
    if (oldestBuf) mediaCache.totalBytes -= oldestBuf.length;
  }
  mediaCache.entries.set(key, buf);
  mediaCache.totalBytes += buf.length;
}

function jpegResponse(out: Buffer): Response {
  return new Response(new Uint8Array(out), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(out.length),
      "Cache-Control": "public, max-age=31536000, immutable",
      ...mediaSecurityHeaders(),
    },
  });
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Public, HMAC-signed photo endpoint for delivered editorial emails.
 * Resizes Photo Library images into crisp retina JPEG (1200px hero / 640px card)
 * and optionally applies the studio's Brand Design System photo grade so
 * email imagery matches the studio's website and social aesthetic.
 * Rendered buffers are LRU-cached in memory with in-flight deduplication so
 * email blasts only run libvips once per unique image/grade/width.
 */
export async function GET(
  _req: Request,
  props: { params: Promise<{ token: string }> },
) {
  const { token } = await props.params;
  let decoded: string;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const claim = verifyEmailMediaToken(decoded);
  if (!claim) return new Response("Not found", { status: 404 });

  const owned = resolveOwnedLibraryFile(
    { id: claim.assetId },
    { tenantId: claim.tenantId, kind: "image" },
  );
  if (!owned || !isImageExt(owned.asset.filename)) {
    return new Response("Not found", { status: 404 });
  }
  const filePath = owned.filePath;

  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(filePath).mtimeMs;
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const photoGrade = claim.graded
    ? (getDesignSystemForTenant(claim.tenantId)?.photo ?? null)
    : null;
  const gradeKey = photoGrade
    ? `${photoGrade.brightness}:${photoGrade.saturate}:${photoGrade.contrast}:${photoGrade.wash?.hex ?? ""}:${photoGrade.wash?.alpha ?? 0}`
    : "raw";
  const cacheKey = `${claim.tenantId}:${claim.assetId}:${claim.width}:${gradeKey}:${mtimeMs}`;

  const cached = getCachedMedia(cacheKey);
  if (cached) return jpegResponse(cached);

  try {
    let job = mediaCache.inFlight.get(cacheKey);
    if (!job) {
      job = (async () => {
        let pipeline = sharp(filePath)
          .rotate()
          .resize({
            width: claim.width,
            height: Math.round(claim.width * 0.72),
            fit: "cover",
            position: "attention",
            withoutEnlargement: true,
          });

        if (photoGrade) {
          pipeline = pipeline.modulate({
            brightness: Math.max(0.6, Math.min(1.4, photoGrade.brightness)),
            saturation: Math.max(0.2, Math.min(1.6, photoGrade.saturate)),
          });
          const c = Math.max(0.6, Math.min(1.4, photoGrade.contrast));
          if (Math.abs(c - 1) > 0.01) {
            pipeline = pipeline.linear(c, 128 * (1 - c));
          }
          const washRgb = photoGrade.wash ? parseHexRgb(photoGrade.wash.hex) : null;
          if (washRgb && photoGrade.wash && photoGrade.wash.alpha > 0) {
            const alpha = Math.max(0.01, Math.min(0.25, photoGrade.wash.alpha));
            const { data: baseBuf, info } = await pipeline.toBuffer({ resolveWithObject: true });
            const overlay = await sharp({
              create: {
                width: info.width,
                height: info.height,
                channels: 4,
                background: { r: washRgb.r, g: washRgb.g, b: washRgb.b, alpha },
              },
            })
              .png()
              .toBuffer();
            return sharp(baseBuf)
              .composite([{ input: overlay, blend: "over" }])
              .jpeg({ quality: 84, progressive: true, mozjpeg: true })
              .toBuffer();
          }
        }

        return pipeline.jpeg({ quality: 84, progressive: true, mozjpeg: true }).toBuffer();
      })();
      mediaCache.inFlight.set(cacheKey, job);
      job.finally(() => {
        if (mediaCache.inFlight.get(cacheKey) === job) {
          mediaCache.inFlight.delete(cacheKey);
        }
      });
    }

    const out = await job;
    putCachedMedia(cacheKey, out);
    return jpegResponse(out);
  } catch (err) {
    console.error("[email-media] failed to render image:", err);
    return new Response("Not found", { status: 404 });
  }
}
