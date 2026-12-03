import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";

import { getTenantDbById } from "@/lib/db/tenant";
import { imageLibraryAssets } from "@/lib/db/schema";
import { libraryFilePath } from "@/lib/image/library";
import { getDesignSystemForTenant } from "@/lib/design/system";
import { verifyEmailMediaToken } from "@/lib/marketing/emailMediaToken";
import { mediaSecurityHeaders } from "@/lib/api/mediaSecurityHeaders";

export const dynamic = "force-dynamic";

const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);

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
 */
export async function GET(
  _req: Request,
  props: { params: Promise<{ token: string }> },
) {
  const { token } = await props.params;
  const claim = verifyEmailMediaToken(decodeURIComponent(token));
  if (!claim) return new Response("Not found", { status: 404 });

  let asset: { filename: string; kind: string | null } | undefined;
  try {
    asset = getTenantDbById(claim.tenantId)
      .select({ filename: imageLibraryAssets.filename, kind: imageLibraryAssets.kind })
      .from(imageLibraryAssets)
      .where(eq(imageLibraryAssets.id, claim.assetId))
      .get();
  } catch {
    return new Response("Not found", { status: 404 });
  }
  if (!asset || asset.kind === "video" || asset.kind === "file") {
    return new Response("Not found", { status: 404 });
  }
  const ext = path.extname(asset.filename).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) return new Response("Not found", { status: 404 });

  const filePath = libraryFilePath(asset.filename);
  if (!fs.existsSync(filePath)) return new Response("Not found", { status: 404 });

  try {
    let pipeline = sharp(filePath)
      .rotate()
      .resize({
        width: claim.width,
        height: Math.round(claim.width * 0.72),
        fit: "cover",
        position: "attention",
        withoutEnlargement: true,
      });

    if (claim.graded) {
      const photoGrade = getDesignSystemForTenant(claim.tenantId)?.photo ?? null;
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
          const out = await sharp(baseBuf)
            .composite([{ input: overlay, blend: "over" }])
            .jpeg({ quality: 84, progressive: true, mozjpeg: true })
            .toBuffer();
          return new Response(new Uint8Array(out), {
            headers: {
              "Content-Type": "image/jpeg",
              "Content-Length": String(out.length),
              "Cache-Control": "public, max-age=31536000, immutable",
              ...mediaSecurityHeaders(),
            },
          });
        }
      }
    }

    const out = await pipeline.jpeg({ quality: 84, progressive: true, mozjpeg: true }).toBuffer();
    return new Response(new Uint8Array(out), {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(out.length),
        "Cache-Control": "public, max-age=31536000, immutable",
        ...mediaSecurityHeaders(),
      },
    });
  } catch (err) {
    console.error("[email-media] failed to render image:", err);
    return new Response("Not found", { status: 404 });
  }
}
