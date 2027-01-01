import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

import { guard } from "@/lib/api/guard";
import { mediaSecurityHeaders } from "@/lib/api/mediaSecurityHeaders";
import { processImageUpload } from "@/lib/image/processUpload";

import {
  ensureBrandingDir,
  isAllowedLogoExt,
  LOGO_BASENAME,
  resolveLogoPath,
  resolveLogoPathForTenant,
} from "@/lib/branding";
import { clientAppHost } from "@/lib/clientAppHost";
import {
  deleteKey,
  getBrandingLogoFilename,
  setKey,
} from "@/lib/settings";
import { ensureLogoShape, removeLogoShape } from "@/lib/logoShapeFile";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/**
 * Streams the current logo for preview in the settings page + img tags.
 * `?shape=1` streams its one-colour shape instead (see lib/logoShapeFile),
 * or 404 when the logo can't be made one-colour, so the caller shows the
 * original.
 */
export async function GET(req: Request) {
  // Public route (allow-listed in middleware): with no resolvable tenant
  // (logged out, forged cookie) there is no logo to serve — 404, never a
  // default tenant's file. resolveLogoPath throws TenantResolutionError in
  // that case since tenant resolution went fail-closed.
  let filePath: string | null;
  try {
    filePath = resolveLogoPath();
  } catch {
    filePath = null;
  }
  // Signed out on a business's own domain (the member app's login screen):
  // that business's logo.
  if (!filePath) {
    const onHost = clientAppHost();
    if (onHost) filePath = resolveLogoPathForTenant(onHost.tenantId);
  }
  if (!filePath) {
    return NextResponse.json(
      { ok: false, error: "No logo uploaded." },
      { status: 404 },
    );
  }
  const url = new URL(req.url);
  const wantShape = url.searchParams.get("shape") === "1";
  const versioned = Boolean(url.searchParams.get("v"));
  if (wantShape) {
    const shape = await ensureLogoShape(filePath);
    if (!shape) {
      return NextResponse.json({ ok: false, error: "No one-colour logo." }, { status: 404 });
    }
    filePath = shape;
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const stat = fs.statSync(filePath);
  const stream = fs.createReadStream(filePath);
  return new Response(stream as unknown as BodyInit, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(stat.size),
      // URLs carrying ?v=<mtime> or ?shape=1 are cache-busted on replacement,
      // so private browser caching avoids re-downloading the logo on every click.
      "Cache-Control": wantShape || versioned ? "private, max-age=86400" : "no-store",
      ...mediaSecurityHeaders(),
    },
  });
}

/**
 * Replaces the current logo. PNG/JPG/WEBP only. Stored as logo.<ext> inside
 * data/branding/. Any previous logo file with a different extension is
 * cleaned up so we never have stale fallbacks lying around.
 */
export async function POST(req: Request) {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  let form: FormData;
  try {
    form = await req.formData();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid form data.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { ok: false, error: "Logo file is required." },
      { status: 400 },
    );
  }
  if (file.size > 5 * 1024 * 1024) {
    return NextResponse.json(
      { ok: false, error: "Logo must be under 5 MB." },
      { status: 400 },
    );
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!isAllowedLogoExt(ext)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Logo must be a PNG, JPG, WEBP, or SVG image.",
      },
      { status: 400 },
    );
  }

  const dir = ensureBrandingDir();
  // Clear any prior logo file (different extension) so we don't leave stragglers.
  for (const entry of fs.readdirSync(dir)) {
    if (entry.startsWith(LOGO_BASENAME + ".")) {
      try {
        fs.unlinkSync(path.join(dir, entry));
      } catch {
        // best effort
      }
    }
  }

  const filename = `${LOGO_BASENAME}${ext}`;
  const dest = path.join(dir, filename);
  const rawBuf = Buffer.from(await file.arrayBuffer());
  // SVG is vector — store it verbatim (sharp would rasterise it, losing the
  // vector). It's served with the sandbox CSP in mediaSecurityHeaders() so an
  // embedded <script> can't execute, the chrome renders it via <img> (also
  // script-safe), and the video pipeline rasterises it on demand
  // (resolveRasterLogoPath). Raster logos still get downscale/re-encode (never
  // upscale; failure-safe — falls back to rawBuf untouched if sharp can't decode).
  let outBuf: Buffer = rawBuf;
  if (ext !== ".svg") {
    const { buffer: processedBuf } = await processImageUpload(
      rawBuf,
      MIME_BY_EXT[ext] ?? "application/octet-stream",
    );
    outBuf = processedBuf;
  }
  fs.writeFileSync(dest, outBuf);
  setKey("branding_logo_filename", filename);

  // Invalidate the cached intro/outro cards so they re-render with the new
  // logo on the next project render.
  invalidateCachedCards();

  return NextResponse.json({ ok: true, filename });
}

export async function DELETE() {
  const __auth = await guard("admin");
  if (__auth) return __auth;
  const filename = getBrandingLogoFilename();
  if (filename) {
    // resolveLogoPath() knows both the per-tenant dir and the legacy one.
    const full = resolveLogoPath();
    try {
      if (full && fs.existsSync(full)) fs.unlinkSync(full);
    } catch {
      // best effort
    }
    if (full) removeLogoShape(full);
    deleteKey("branding_logo_filename");
  }
  invalidateCachedCards();
  return NextResponse.json({ ok: true });
}

function invalidateCachedCards() {
  const cardsRoot = path.join(process.cwd(), "data", "cards");
  if (!fs.existsSync(cardsRoot)) return;
  for (const ratio of fs.readdirSync(cardsRoot)) {
    const sub = path.join(cardsRoot, ratio);
    if (!fs.statSync(sub).isDirectory()) continue;
    for (const file of fs.readdirSync(sub)) {
      try {
        fs.unlinkSync(path.join(sub, file));
      } catch {
        // best effort
      }
    }
  }
}
