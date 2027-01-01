import "server-only";

import fs from "node:fs";
import path from "node:path";
import { cache } from "react";

import { getBrandingLogoFilename, readKeyForTenant } from "@/lib/settings";
import { getCurrentTenant, getTenantById } from "@/lib/db/tenant";

const DATA_DIR = path.join(process.cwd(), "data");
const ALLOWED_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);
export const LOGO_BASENAME = "logo";

/**
 * Branding files live per tenant at `data/tenants/<slug>/branding/`, every
 * tenant alike — uploads always land here. The logo *filename* is already
 * per-tenant (stored in that tenant's settings).
 */
export function brandingDir(): string {
  const tenant = getCurrentTenant();
  return path.join(DATA_DIR, "tenants", tenant.slug, "branding");
}

/**
 * Where the original tenant's logo was written before branding went
 * per-tenant. resolveLogoPath() falls back to it by FILE PRESENCE — the
 * per-tenant dir is checked first — so that logo keeps working without a
 * slug special case and without moving a file on the production volume. The
 * moment a logo is re-uploaded it lands in the per-tenant dir and wins.
 */
const LEGACY_BRANDING_DIR = path.join(DATA_DIR, "branding");

export function ensureBrandingDir(): string {
  const dir = brandingDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function isAllowedLogoExt(ext: string): boolean {
  return ALLOWED_EXT.has(ext.toLowerCase());
}

/**
 * Resolve the on-disk path of the currently-configured logo (or null when no
 * logo has been uploaded / the file is missing). Used by the cards renderer
 * and the preview endpoint.
 */
export function resolveLogoPath(): string | null {
  return findLogo(brandingDir(), getBrandingLogoFilename());
}

/** resolveLogoPath for an explicit tenant (no session), e.g. the member app on the gym's own domain. */
export function resolveLogoPathForTenant(tenantId: number): string | null {
  const tenant = getTenantById(tenantId);
  if (!tenant) return null;
  const filename = readKeyForTenant<string | null>(tenantId, "branding_logo_filename", null);
  return findLogo(path.join(DATA_DIR, "tenants", tenant.slug, "branding"), typeof filename === "string" && filename ? filename : null);
}

function findLogo(dir: string, filename: string | null): string | null {
  if (!filename) return null;
  const safe = path.basename(filename);
  if (safe !== filename) return null;
  if (!isAllowedLogoExt(path.extname(safe))) return null;
  for (const d of [dir, LEGACY_BRANDING_DIR]) {
    const full = path.join(d, safe);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

/**
 * Logo path guaranteed to be a RASTER file, for consumers that can't read SVG
 * (the ffmpeg video pipeline). Raster uploads pass through unchanged; an SVG
 * logo is rasterised to a cached PNG (`logo.raster.png`, cleared alongside the
 * logo on upload/delete). Returns null when no logo is set or rasterisation
 * fails — the video then renders without a logo rather than crashing on an SVG.
 */
export async function resolveRasterLogoPath(): Promise<string | null> {
  const src = resolveLogoPath();
  if (!src) return null;
  if (path.extname(src).toLowerCase() !== ".svg") return src;
  try {
    const out = path.join(brandingDir(), `${LOGO_BASENAME}.raster.png`);
    const svgMtime = fs.statSync(src).mtimeMs;
    if (!fs.existsSync(out) || fs.statSync(out).mtimeMs < svgMtime) {
      const sharp = (await import("sharp")).default;
      await sharp(fs.readFileSync(src))
        .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
        .png()
        .toFile(out);
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * The logo to show in the app chrome (sidebar, login, marketing header).
 *
 * For now this is always the AdonisAgent Nebula wordmark — the Logo component
 * renders the wordmark when the src is null. The current branding upload only
 * chrome. When the tenant has uploaded a business logo it's shown at the top of
 * the app; otherwise the Logo component falls back to the AdonisAgent wordmark
 * (src === null). The `?v=<mtime>` cache-buster makes the sidebar pick up a
 * replaced logo. The same logo also drives the Content Studio intro/outro cards.
 */
export const getChromeLogoSrc = cache((): string | null => {
  const full = resolveLogoPath();
  if (!full) return null;
  let v = 0;
  try {
    v = fs.statSync(full).mtimeMs;
  } catch {
    return null;
  }
  return `/api/branding/logo?v=${v}`;
});

/**
 * getChromeLogoSrc for an explicit tenant. The logo route serves it to a
 * visitor with no session when the request is on that tenant's own domain.
 */
export function getChromeLogoSrcForTenant(tenantId: number): string | null {
  const full = resolveLogoPathForTenant(tenantId);
  if (!full) return null;
  let v = 0;
  try {
    v = fs.statSync(full).mtimeMs;
  } catch {
    return null;
  }
  return `/api/branding/logo?v=${v}`;
}

/**
 * Member-app logo URL for an explicit tenant (`/api/app/logo?t=<id>&v=<mtime>`).
 * Uses the client-session-only logo endpoint so a coach's staff cookie for another
 * business can never override the member app's logo or its business switcher icons.
 */
export function getClientAppLogoSrcForTenant(tenantId: number): string | null {
  const full = resolveLogoPathForTenant(tenantId);
  if (!full) return null;
  let v = 0;
  try {
    v = fs.statSync(full).mtimeMs;
  } catch {
    return null;
  }
  return `/api/app/logo?t=${tenantId}&v=${v}`;
}

/**
 * Mtime of the current logo, used as a cache-buster so the intro/outro
 * cards re-render when the logo is replaced.
 */
export function logoMtime(): number {
  const full = resolveLogoPath();
  if (!full) return 0;
  try {
    return fs.statSync(full).mtimeMs;
  } catch {
    return 0;
  }
}
