import "server-only";

import fs from "node:fs";
import path from "node:path";

import { getTenantById } from "@/lib/db/tenant";

/**
 * Curated architectural/facility hero photography per tenant public site directory.
 * Strictly avoids portrait/staff headshots and returns null when a tenant has no
 * verified static cover asset, letting the member app fall back cleanly to its
 * brand-accented obsidian studio backdrop.
 */
const HOME_HERO_CANDIDATES = [
  "gym-interior.jpg",
  "infrared-bed-lit.jpg",
  "gym-cardio.jpg",
  "hbot-chamber-open.jpg",
  "reception.jpg",
  "strength.jpg",
  "hero.jpg",
  "hero.webp",
];

const PROFILE_BANNER_CANDIDATES = [
  "gym-cardio.jpg",
  "reception.jpg",
  "waiting-room-wide.jpg",
  "gym-interior.jpg",
  "hbot-chamber-open.jpg",
];

function firstExistingAsset(slug: string, candidates: string[]): string | null {
  const safeSlug = path.basename(slug).toLowerCase();
  if (!safeSlug || !/^[a-z0-9-]+$/.test(safeSlug)) return null;
  const dir = path.join(process.cwd(), "public", "sites", safeSlug, "assets");
  if (!fs.existsSync(dir)) return null;
  for (const file of candidates) {
    if (fs.existsSync(path.join(dir, file))) {
      return `/sites/${safeSlug}/assets/${file}`;
    }
  }
  return null;
}

export interface ClientAppHeroCovers {
  homeHero: string | null;
  profileBanner: string | null;
}

export function getClientAppHeroCovers(tenantId: number): ClientAppHeroCovers {
  const tenant = getTenantById(tenantId);
  if (!tenant?.slug) return { homeHero: null, profileBanner: null };
  return {
    homeHero: firstExistingAsset(tenant.slug, HOME_HERO_CANDIDATES),
    profileBanner: firstExistingAsset(tenant.slug, PROFILE_BANNER_CANDIDATES),
  };
}
