import "server-only";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { getCurrentTenant, getTenantDbById } from "./db/tenant";
import { settings } from "./db/schema";
import { isVenueType, type VenueType } from "./vocabulary";
import {
  DEFAULT_BODY_FONT_ID,
  DEFAULT_HEADING_FONT_ID,
} from "@/lib/image/fonts";
import {
  BODY_FONTS,
  DEFAULT_BODY_FONT,
  DEFAULT_THEME,
  findClientAppPreset,
  HEADING_FONTS,
  isHexColor,
  type RadiusStyle,
  type ThemeConfig,
} from "@/lib/theme";
import { applyRollout, GAA_CLUB_DEFAULT_MODULES, parseFeatureFlags, type FeatureFlags } from "@/lib/features";
import { listPlatformFlags } from "@/lib/platform/flags";

export type { VenueType };

export interface OpeningHour {
  dow: number; // 0=Sun..6=Sat
  closed: boolean;
  open?: string; // "HH:mm"
  close?: string;
}

export interface ClinicSettings {
  openingHours: OpeningHour[];
  bufferMinutes: number;
}

const DEFAULTS: ClinicSettings = {
  openingHours: [
    { dow: 0, closed: true },
    { dow: 1, closed: false, open: "08:00", close: "20:00" },
    { dow: 2, closed: false, open: "08:00", close: "20:00" },
    { dow: 3, closed: false, open: "08:00", close: "20:00" },
    { dow: 4, closed: false, open: "08:00", close: "20:00" },
    { dow: 5, closed: false, open: "08:00", close: "20:00" },
    { dow: 6, closed: false, open: "09:00", close: "16:00" },
  ],
  bufferMinutes: 0,
};

export function readKey<T>(key: string, fallback: T): T {
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

/**
 * Read a settings key for an EXPLICIT tenant (not the request-scoped one). Used
 * by background jobs (schedulers) that have no request/cookie context.
 */
export function readKeyForTenant<T>(tenantId: number, key: string, fallback: T): T {
  try {
    const tdb = getTenantDbById(tenantId);
    const row = tdb.select().from(settings).where(eq(settings.key, key)).get();
    if (!row) return fallback;
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function getSettings(): ClinicSettings {
  return {
    openingHours: readKey("opening_hours", DEFAULTS.openingHours),
    bufferMinutes: Number(readKey("buffer_minutes", DEFAULTS.bufferMinutes)),
  };
}

export function setKey(key: string, value: unknown) {
  const json = JSON.stringify(value);
  db.insert(settings)
    .values({ key, value: json })
    .onConflictDoUpdate({ target: settings.key, set: { value: json } })
    .run();
}

export function deleteKey(key: string) {
  db.delete(settings).where(eq(settings.key, key)).run();
}

/**
 * Branding logo filename, stored relative to data/branding/. Used by the
 * Content Studio intro/outro cards. Null when no logo has been uploaded.
 */
export function getBrandingLogoFilename(): string | null {
  const v = readKey<string | null>("branding_logo_filename", null);
  return typeof v === "string" && v.length > 0 ? v : null;
}

/**
 * Per-tenant "house style" half of every AI post-image prompt (see
 * lib/ai/image/prompt.ts buildImagePrompt). Null/empty = caller falls back to
 * defaultImageStyle(getBusinessProfile()).
 */
export function getBrandImageStyle(): string | null {
  const v = readKey<string | null>("brand_image_style", null);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Venue type drives the user-facing vocabulary (Clients/Therapies vs
 * Members/Classes vs Players/Fixtures). The internal data model is shared.
 */
export function getVenueType(): VenueType {
  const v = readKey<string>("venue_type", "clinic");
  return isVenueType(v) ? v : "clinic";
}

export function setVenueType(v: VenueType) {
  setKey("venue_type", v);
}

/**
 * Scheduling model for this account. Clinics book 1:1 "Appointments"; gyms and
 * GAA clubs run group "Timetable" sessions. Defaults from venue type when unset.
 */
import { isSchedulingMode, type SchedulingMode } from "@/lib/scheduling/mode";

export type { SchedulingMode };

export function getSchedulingMode(): SchedulingMode {
  const v = readKey<string>("scheduling_mode", "");
  if (isSchedulingMode(v)) return v;
  const venue = getVenueType();
  return venue === "gym" || venue === "gaa_club" ? "timetable" : "appointments";
}

export function setSchedulingMode(m: SchedulingMode) {
  setKey("scheduling_mode", m);
}

/**
 * Account-level default fonts for Content Studio. New designs and any slide
 * without an explicit override render with these. Stored as font option ids
 * (see src/lib/image/fonts.ts); fall back to the global defaults when unset.
 */
export function getBrandFontIds(): { heading: string; body: string } {
  return {
    heading: readKey<string>("brand_heading_font", DEFAULT_HEADING_FONT_ID),
    body: readKey<string>("brand_body_font", DEFAULT_BODY_FONT_ID),
  };
}

export function setBrandFontIds(input: { heading: string; body: string }) {
  setKey("brand_heading_font", input.heading);
  setKey("brand_body_font", input.body);
}

/**
 * Per-tenant app theme (page background + accent). The rest of the token
 * palette is derived from these two colours (see @/lib/theme). Unset → the
 * default dark-premium theme.
 */
function themeFromRaw(raw: Partial<ThemeConfig> | null): ThemeConfig {
  const validHeading = new Set(HEADING_FONTS.map((f) => f.id));
  const validBody = new Set(BODY_FONTS.map((f) => f.id));
  const preset = findClientAppPreset(raw?.presetId);
  const bg = raw && isHexColor(raw.bg) ? raw.bg : preset ? preset.bg : DEFAULT_THEME.bg;
  // Keep presetId only when bg still matches the preset; a custom bg uses dynamic surface derivation.
  const keepPreset = preset && bg.toLowerCase() === preset.bg.toLowerCase() ? preset : null;
  const radiusStyle: RadiusStyle | undefined =
    raw?.radiusStyle === "sharp" || raw?.radiusStyle === "balanced" || raw?.radiusStyle === "rounded"
      ? raw.radiusStyle
      : undefined;
  return {
    bg,
    accent: raw && isHexColor(raw.accent) ? raw.accent : keepPreset ? keepPreset.accent : DEFAULT_THEME.accent,
    headingFont:
      raw && typeof raw.headingFont === "string" && validHeading.has(raw.headingFont)
        ? raw.headingFont
        : DEFAULT_THEME.headingFont,
    ...(raw && typeof raw.bodyFont === "string" && validBody.has(raw.bodyFont) && raw.bodyFont !== DEFAULT_BODY_FONT
      ? { bodyFont: raw.bodyFont }
      : {}),
    ...(radiusStyle ? { radiusStyle } : {}),
    ...(keepPreset ? { presetId: keepPreset.id } : {}),
  };
}

/**
 * Extract a suggested `{ bg, accent, directionId }` from the business's saved
 * Content Studio `design_direction` palette so `/my-app` can offer 1-click brand sync.
 */
export function getBrandDirectionAppPalette(): {
  directionId: string;
  bg: string;
  accent: string;
  presetId?: string;
} | null {
  const raw = readKey<{ directionId?: string; palette?: Record<string, string> } | null>("design_direction", null);
  if (!raw?.palette || typeof raw.palette !== "object") return null;
  const p = raw.palette;
  if (raw.directionId === "sage-field") {
    return {
      directionId: "sage-field",
      bg: isHexColor(p.plaster) ? p.plaster.toUpperCase() : "#F2F3ED",
      accent: isHexColor(p["deep-green"]) ? p["deep-green"].toUpperCase() : "#4E5B40",
      presetId: "sage-field",
    };
  }
  const bg = p.plaster || p.paper || p.canvas || p.bg || p.ink || p.charcoal || "";
  const accent = p["deep-green"] || p.accent || p.gold || p.timber || p.primary || "";
  if (!isHexColor(bg) || !isHexColor(accent)) return null;
  return {
    directionId: raw.directionId || "custom",
    bg: bg.toUpperCase(),
    accent: accent.toUpperCase(),
  };
}

export function getTheme(): ThemeConfig {
  return themeFromRaw(readKey<Partial<ThemeConfig> | null>("theme", null));
}

/** Theme for an explicit tenant (background jobs). */
export function getThemeForTenant(tenantId: number): ThemeConfig {
  return themeFromRaw(readKeyForTenant<Partial<ThemeConfig> | null>(tenantId, "theme", null));
}

export function setTheme(cfg: ThemeConfig) {
  setKey("theme", cfg);
}

export function clearTheme() {
  deleteKey("theme");
}

// ─── Module flags (Platform Console v2, slice 4) ─────────────────────────────

export const FEATURES_KEY = "features";

/**
 * Which modules this business has. An unset key means every module is on,
 * which is how every tenant behaved before flags existed -- see
 * @/lib/features for the catalog and the "unset means on" rule.
 */
function applyVenueFeatureDefaults(flags: FeatureFlags, venueType: VenueType): FeatureFlags {
  if (venueType === "gaa_club") {
    // GAA clubs start with a clean GAA-focused module set; explicit stored
    // overrides (e.g. an admin turning Content Studio or Leads ON) always win.
    return { ...GAA_CLUB_DEFAULT_MODULES, ...flags };
  }
  // GAA Squads & Fixtures is off by default for clinics/gyms unless explicitly switched on.
  if (flags.gaa === undefined) {
    return { ...flags, gaa: false };
  }
  return flags;
}

export function getFeatureFlags(): FeatureFlags {
  // Throws for the no-tenant case (bare/public paths) before any rollout is read.
  const own = getOwnFeatureFlags();
  const venueType = getVenueType();
  const tenantId = getCurrentTenant().id;
  let platform: ReturnType<typeof listPlatformFlags>;
  try {
    platform = listPlatformFlags();
  } catch (err) {
    // The control-DB read of platform flags failed. Fail open to the business's own flags.
    console.error("[features] platform rollout unavailable:", err);
    return applyVenueFeatureDefaults(own, venueType);
  }
  return applyVenueFeatureDefaults(applyRollout(own, platform, tenantId), venueType);
}

/** For background work and the platform console, which have no request scope. */
export function getFeatureFlagsForTenant(tenantId: number): FeatureFlags {
  return applyVenueFeatureDefaults(
    applyRollout(getOwnFeatureFlagsForTenant(tenantId), listPlatformFlags(), tenantId),
    getVenueTypeForTenant(tenantId),
  );
}

/**
 * The business's OWN stored exceptions, without the platform rollout. This is
 * what setFeatureFlags writes back, so a read-modify-write must start here:
 * starting from the effective flags would persist rollout-derived `false`
 * values as the business's own switches.
 */
export function getOwnFeatureFlags(): FeatureFlags {
  return parseFeatureFlags(readKey<unknown>(FEATURES_KEY, null));
}

export function getOwnFeatureFlagsForTenant(tenantId: number): FeatureFlags {
  return parseFeatureFlags(readKeyForTenant<unknown>(tenantId, FEATURES_KEY, null));
}

export function setFeatureFlags(flags: FeatureFlags): void {
  setKey(FEATURES_KEY, parseFeatureFlags(flags));
}

/** Venue type for an EXPLICIT tenant — the platform console has no request scope. */
export function getVenueTypeForTenant(tenantId: number): VenueType {
  const v = readKeyForTenant<string>(tenantId, "venue_type", "clinic");
  return isVenueType(v) ? v : "clinic";
}

/** Scheduling mode for an EXPLICIT tenant, with the same venue-type default as getSchedulingMode. */
export function getSchedulingModeForTenant(tenantId: number): SchedulingMode {
  const v = readKeyForTenant<string>(tenantId, "scheduling_mode", "");
  if (isSchedulingMode(v)) return v;
  const venue = getVenueTypeForTenant(tenantId);
  return venue === "gym" || venue === "gaa_club" ? "timetable" : "appointments";
}
