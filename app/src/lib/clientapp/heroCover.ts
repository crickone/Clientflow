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

/**
 * Equipment and treatment room photography matched by therapy modality.
 * Note: HIFEM / PEMF intentionally uses equipment-only chair imagery (never athlete shots).
 */
const THERAPY_PHOTO_RULES: { match: RegExp; files: string[] }[] = [
  { match: /hbot|hyperbaric|oxygen/i, files: ["hbot-chamber-open.jpg", "hbot.jpg", "door-hyperbaric.jpg"] },
  { match: /infrared|red\s*light|photobiomod/i, files: ["infrared-bed-lit.jpg", "infrared-bed-open.jpg", "infrared.jpg"] },
  { match: /pemf|hifem|pelvic|chair|emsella/i, files: ["hifem-chair.jpg", "hifem-chair-room.jpg", "hifem.jpg"] },
  { match: /lava\s*shell/i, files: ["massage-lavashell-kit.jpg", "massage-lavashell-back.jpg", "massage-room.jpg"] },
  { match: /reflexology|foot/i, files: ["massage-foot.jpg", "massage-room.jpg"] },
  { match: /facial|sculpt|collagen|skin/i, files: ["massage-facial-tools.jpg", "massage-room.jpg"] },
  { match: /lymphatic/i, files: ["massage-leg-stretch.jpg", "massage-room.jpg", "massage.jpg"] },
  { match: /sports|deep\s*tissue/i, files: ["massage-back.jpg", "massage-room.jpg", "massage.jpg"] },
  { match: /pamper|oncology|indian\s*head|cupping|swedish|massage/i, files: ["massage-room.jpg", "massage.jpg", "corridor-massage-door.jpg"] },
];

const THERAPY_FALLBACK_FILES = ["reception.jpg", "room.jpg", "lounge-sofa.jpg", "waiting-room-wide.jpg"];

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

/**
 * Resolve a verified local equipment/treatment photo URL for a clinic therapy.
 * Returns null if the tenant has no matching static asset (UI renders a crisp
 * architectural backdrop instead of a broken image).
 */
export function resolveTherapyPhoto(tenantId: number, therapyName: string): string | null {
  const tenant = getTenantById(tenantId);
  if (!tenant?.slug) return null;
  for (const rule of THERAPY_PHOTO_RULES) {
    if (rule.match.test(therapyName)) {
      const hit = firstExistingAsset(tenant.slug, rule.files);
      if (hit) return hit;
    }
  }
  return firstExistingAsset(tenant.slug, THERAPY_FALLBACK_FILES);
}
