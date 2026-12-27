/**
 * Brand-kit archetype compiler for Content Studio social posts and carousels.
 *
 * Pure module (zero runtime / DB / server-only imports) so it can be unit-tested
 * directly and shared across generation, vision QA patching, and slide redesign.
 *
 * Why structured archetypes compiled to Satori HTML instead of raw model-written HTML:
 * 1. Typography, margins, contrast, logo clearance, safe zones, and visual rhythm
 *    are enforced by tested layout code rather than hoped for in a prompt.
 * 2. Every compiled slide is standard Satori HTML with `{{PHOTO}}` slots, so it
 *    renders through the existing `renderDesignedSlide` pipeline (~150ms/slide,
 *    no Chromium needed) and stays 100% compatible with click-to-edit text
 *    (`hitMap.ts` + `slide-text/route.ts`), instant photo swaps (`photo/route.ts`),
 *    logo stamping, and PNG export.
 * 3. Adapts automatically to ANY tenant's `DesignSystem` (Optimal Health's Sage Field,
 *    Inspire's Black/Paper/Gold Anton system, Editorial, Clinical, Swiss, Warm, Bold,
 *    Evidence, or any custom palette) using WCAG luminance & contrast checks.
 */

import type { DesignSystem } from "./parse";
import { PHOTO_TOKEN } from "./photoSlots";
import { safeZone } from "./safeZones";

export type SlideArchetypeId =
  | "photo-poster-cover"
  | "numbered-list"
  | "comparison-cards"
  | "dossier-callout"
  | "review-spotlight"
  | "myth-vs-fact"
  | "schedule-hours"
  | "framed-photo-cta"
  | "single-poster";

export const SLIDE_ARCHETYPE_IDS: readonly SlideArchetypeId[] = [
  "photo-poster-cover",
  "numbered-list",
  "comparison-cards",
  "dossier-callout",
  "review-spotlight",
  "myth-vs-fact",
  "schedule-hours",
  "framed-photo-cta",
  "single-poster",
] as const;

export const PHOTO_ARCHETYPES: ReadonlySet<SlideArchetypeId> = new Set([
  "photo-poster-cover",
  "framed-photo-cta",
  "single-poster",
]);

export interface ArchetypeListItem {
  /** Optional short badge/number (e.g. "01", "Mon to Thu"). Auto-numbered if omitted. */
  label?: string;
  /** Bold item title (e.g. "Small groups capped at 8.", "Hyperbaric Oxygen"). */
  title: string;
  /** Concise plain-spoken detail (1 to 2 short sentences). */
  detail: string;
  /** Optional right-aligned metadata (e.g. "60 min · €80", "10am to 4pm"). */
  meta?: string;
}

export interface ArchetypeCallout {
  /** Bold lead-in line inside the callout box or footer band. */
  title?: string;
  /** Main callout / CTA text. */
  body: string;
  /** Optional secondary CTA line (e.g. booking URL or phone line). */
  sub?: string;
}

export interface ArchetypeMythFact {
  mythLabel?: string;
  myth: string;
  factLabel?: string;
  fact: string;
}

export interface ArchetypeReview {
  quote: string;
  reviewer: string;
  source?: string;
  rating?: number;
}

export interface ArchetypeSlideSpec {
  archetype: SlideArchetypeId;
  /** Preferred ground; falls back to each archetype's natural default if omitted. */
  ground?: "dark" | "light" | "signature";
  /** Short section label shown in the top bar or above the headline. */
  kicker?: string;
  /** Primary headline text (no em/en dashes). */
  heading: string;
  /** Optional emphasis line stacked immediately below `heading` in the brand accent/emphasis colour. */
  accentLine?: string;
  /** Short lead paragraph or explanatory note. */
  body?: string;
  /** Structured rows/cards for `numbered-list`, `comparison-cards`, and `schedule-hours`. */
  items?: ArchetypeListItem[];
  /** Highlighted callout / CTA box for `dossier-callout`, `framed-photo-cta`, `schedule-hours`, `single-poster`. */
  callout?: ArchetypeCallout;
  /** Split myth-vs-fact payload for `myth-vs-fact`. */
  mythFact?: ArchetypeMythFact;
  /** Verbatim Google review payload for `review-spotlight`. */
  review?: ArchetypeReview;
  /** Optional override for footer left text. */
  footerLeft?: string;
  /** Optional override for footer right text. */
  footerRight?: string;
  /** Chosen real photo library asset ID (for photo archetypes). */
  photoAssetId?: number | null;
  /** Fallback visual scene brief when no matching library photo exists. */
  photoScene?: string;
  /** Smart crop focal point X (0..1, default 0.5). */
  focalX?: number | null;
  /** Smart crop focal point Y (0..1, default 0.5). */
  focalY?: number | null;
  /** Optional subtle crop zoom (1..1.35) to keep distracting edges out. */
  zoom?: number | null;
}

export interface BrandFooterMeta {
  businessName: string;
  shortLocation?: string;
  website?: string;
  phone?: string;
}

export interface LogoReserveBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface BrandKitPalette {
  darkGround: string;
  lightGround: string;
  signatureGround: string | null;
  inkOnLight: string;
  inkOnDark: string;
  inkOnSignature: string;
  mutedOnLight: string;
  mutedOnDark: string;
  accent: string;
  accentOnLight: string;
  emphasisOnDark: string;
  emphasisOnLight: string;
  /** On light grounds where the accent lacks text contrast (e.g. gold on warm paper),
   *  we render the emphasis line in dark ink with a thick accent underline instead. */
  lightEmphasisStyle: "color" | "underline";
  cardLightBg: string;
  ruleOnLight: string;
  ruleOnDark: string;
  scrimRgb: [number, number, number];
  displayFont: string;
  bodyFont: string;
  displayUpper: boolean;
  displayWeight: number;
  headlineWeight: number;
  margin: number;
}

export interface CompileArchetypeOptions {
  system: DesignSystem;
  slideIndex: number;
  slideCount: number;
  width: number;
  height: number;
  brand: BrandFooterMeta;
  logoReserve?: LogoReserveBox | null;
  hasPhoto?: boolean;
}

// ─── Pure colour & typography helpers ────────────────────────────────────────

const DISPLAY_ONLY_FONTS = new Set(["Anton", "Playfair Display", "Fraunces"]);

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [17, 17, 17];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function darkenHex(hex: string, factor: number): string {
  const [r, g, b] = parseHex(hex);
  return toHex(r * factor, g * factor, b * factor);
}

function mixHex(hexA: string, hexB: string, t: number): string {
  const [r1, g1, b1] = parseHex(hexA);
  const [r2, g2, b2] = parseHex(hexB);
  return toHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/**
 * Strip AI em/en dashes deterministically so generated graphics never display
 * "—" or "–" even if a model slips one in.
 */
export function stripAiDashes(text: string): string {
  return text
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/,\s*,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function esc(text: string | null | undefined): string {
  if (!text) return "";
  return stripAiDashes(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanWebsite(website?: string): string {
  if (!website) return "";
  return website
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "")
    .trim();
}

/**
 * Resolve a contrast-checked, brand-authentic palette from ANY `DesignSystem`.
 */
export function resolveBrandKit(system: DesignSystem): BrandKitPalette {
  const values = system.values ?? [];
  const neverType = new Set(system.rules?.neverType ?? []);
  const byKey = new Map(values.map((v) => [v.key, v]));

  const groundValues = (system.grounds ?? [])
    .map((g) => byKey.get(g.value))
    .filter((v): v is NonNullable<typeof v> => Boolean(v));
  const nonReserved = values.filter((v) => v.role !== "reserved");
  const pool = groundValues.length > 0 ? groundValues : nonReserved;

  const sortedByLum = [...pool].sort(
    (a, b) => relativeLuminance(a.hex) - relativeLuminance(b.hex),
  );
  const allSortedByLum = [...nonReserved].sort(
    (a, b) => relativeLuminance(a.hex) - relativeLuminance(b.hex),
  );

  // Darkest ground (prefer actual ground < 0.16 luminance, else darkest non-reserved value)
  const darkCandidate =
    sortedByLum.find((v) => relativeLuminance(v.hex) < 0.18) ??
    allSortedByLum.find((v) => relativeLuminance(v.hex) < 0.18);
  const darkGround = darkCandidate?.hex ?? "#141414";

  // Lightest ground
  const lightCandidate =
    [...sortedByLum].reverse().find((v) => relativeLuminance(v.hex) > 0.65) ??
    [...allSortedByLum].reverse().find((v) => relativeLuminance(v.hex) > 0.65);
  const lightGround = lightCandidate?.hex ?? "#f7f7f4";

  // Mid/tinted signature ground (e.g. sage #c7d2bb, mist #dfe7e4, tint #e6dccb, terracotta #a34a2a)
  const signatureCandidate = groundValues.find(
    (v) =>
      v.hex.toLowerCase() !== darkGround.toLowerCase() &&
      v.hex.toLowerCase() !== lightGround.toLowerCase() &&
      relativeLuminance(v.hex) > 0.08 &&
      relativeLuminance(v.hex) < 0.85,
  );
  const signatureGround = signatureCandidate?.hex ?? null;

  // Type candidates allowed by rules.neverType: ALWAYS prefer the brand's own
  // highest-contrast palette value that meets WCAG body contrast (>= 4.5:1),
  // only falling back to generic black/white when no palette value qualifies.
  const allowedType = nonReserved.filter((v) => !neverType.has(v.key));
  const bestTextOn = (bg: string, fallbackDark: string, fallbackLight: string) => {
    let bestBrand: string | null = null;
    let bestBrandRatio = 0;
    for (const v of allowedType) {
      const r = contrastRatio(v.hex, bg);
      if (r > bestBrandRatio) {
        bestBrand = v.hex;
        bestBrandRatio = r;
      }
    }
    if (bestBrand && bestBrandRatio >= 4.5) return bestBrand;
    return relativeLuminance(bg) > 0.4 ? fallbackDark : fallbackLight;
  };

  const inkOnLight = bestTextOn(lightGround, "#111111", "#ffffff");
  const inkOnDark = bestTextOn(darkGround, "#111111", "#ffffff");
  const inkOnSignature = signatureGround
    ? bestTextOn(signatureGround, inkOnLight, inkOnDark)
    : inkOnLight;

  const accentVal = values.find((v) => v.role === "accent");
  const accent = accentVal?.hex ?? "#b0844f";

  // Secondary chromatic type (e.g. Optimal Health deep-green #5e6b4e, Clinical deep teal #0f3b3a)
  const secondaryTypeVal = values.find(
    (v) =>
      v.role === "type" &&
      !neverType.has(v.key) &&
      v.hex.toLowerCase() !== inkOnLight.toLowerCase() &&
      v.hex.toLowerCase() !== inkOnDark.toLowerCase() &&
      contrastRatio(v.hex, lightGround) >= 4.2,
  );

  // Emphasis line color on dark ground:
  // 1) Accent if allowed as type & contrast >= 3.5 on dark (Inspire gold #d4af37 -> 10.1:1!)
  // 2) Else signatureGround if contrast >= 4.5 on dark (Optimal Health sage #c7d2bb -> 10.0:1!)
  // 3) Else inkOnDark
  let emphasisOnDark = inkOnDark;
  if (
    accentVal &&
    !neverType.has(accentVal.key) &&
    contrastRatio(accentVal.hex, darkGround) >= 3.5
  ) {
    emphasisOnDark = accentVal.hex;
  } else if (signatureGround && contrastRatio(signatureGround, darkGround) >= 4.5) {
    emphasisOnDark = signatureGround;
  }

  // Emphasis line color on light ground:
  // 1) Accent if allowed as type & contrast >= 4.2 on light (e.g. Editorial deep red, Clinical teal)
  // 2) Else distinct chromatic secondary type (e.g. Optimal Health deep-green #5e6b4e -> 5.2:1!)
  // 3) Else underline style (e.g. Inspire gold on paper -> ink headline with crisp gold underline!)
  const isChromatic = (hex: string) => {
    const [r, g, b] = parseHex(hex);
    return Math.max(r, g, b) - Math.min(r, g, b) >= 18;
  };
  let emphasisOnLight = inkOnLight;
  let lightEmphasisStyle: "color" | "underline" = "underline";
  if (
    accentVal &&
    !neverType.has(accentVal.key) &&
    contrastRatio(accentVal.hex, lightGround) >= 4.2
  ) {
    emphasisOnLight = accentVal.hex;
    lightEmphasisStyle = "color";
  } else if (secondaryTypeVal && isChromatic(secondaryTypeVal.hex)) {
    emphasisOnLight = secondaryTypeVal.hex;
    lightEmphasisStyle = "color";
  }

  // Readable accent tint for numbers (01, 02, 03) on light ground
  let accentOnLight = accent;
  if (contrastRatio(accentOnLight, lightGround) < 2.8) {
    // Darken bright gold/yellow gently so numbers read clearly while keeping the hue
    for (const f of [0.85, 0.72, 0.6, 0.5]) {
      const candidate = darkenHex(accent, f);
      if (contrastRatio(candidate, lightGround) >= 3.0) {
        accentOnLight = candidate;
        break;
      }
    }
  }
  if (neverType.has(accentVal?.key ?? "") && secondaryTypeVal) {
    accentOnLight = secondaryTypeVal.hex;
  }

  const mutedOnLight =
    secondaryTypeVal && contrastRatio(secondaryTypeVal.hex, lightGround) >= 4.2
      ? secondaryTypeVal.hex
      : mixHex(inkOnLight, lightGround, 0.34);

  const mutedOnDark = rgba(inkOnDark, 0.76);

  const displayFont = system.font || "Inter";
  const bodyFont =
    system.bodyFont ?? (DISPLAY_ONLY_FONTS.has(displayFont) ? "Inter" : displayFont);
  const displayUpper = Boolean(system.type?.display?.upper || displayFont === "Anton");
  const displayWeight =
    displayFont === "Anton" ? 400 : Math.min(700, Math.max(400, system.type?.display?.weight ?? 600));
  const headlineWeight =
    displayFont === "Anton"
      ? 400
      : Math.min(700, Math.max(400, system.type?.headline?.weight ?? 600));

  const cardLightBg = relativeLuminance(lightGround) > 0.96 ? "#f3f4f1" : "#ffffff";

  return {
    darkGround,
    lightGround,
    signatureGround,
    inkOnLight,
    inkOnDark,
    inkOnSignature,
    mutedOnLight,
    mutedOnDark,
    accent,
    accentOnLight,
    emphasisOnDark,
    emphasisOnLight,
    lightEmphasisStyle,
    cardLightBg,
    ruleOnLight: rgba(inkOnLight, 0.18),
    ruleOnDark: rgba(inkOnDark, 0.2),
    scrimRgb: parseHex(darkGround),
    displayFont,
    bodyFont,
    displayUpper,
    displayWeight,
    headlineWeight,
    margin: Math.max(64, Math.min(80, system.grid?.margin || 72)),
  };
}

/**
 * Gently moderates heavy desaturation on archetype photo slides so real clinic/gym
 * photography keeps natural warmth and skin tones while still respecting monochrome
 * systems (saturate === 0 stays monochrome).
 */
export function archetypePhotoGrade(
  system: DesignSystem,
): { saturate: number; contrast: number; brightness: number } | null {
  const p = system.photo;
  if (!p) return null;
  const saturate = p.saturate === 0 ? 0 : Math.max(0.8, p.saturate);
  return {
    saturate,
    contrast: Math.max(0.95, Math.min(1.12, p.contrast)),
    brightness: Math.max(0.94, Math.min(1.06, p.brightness)),
  };
}

// ─── Layout geometry & shared building blocks ────────────────────────────────

interface FrameMetrics {
  width: number;
  height: number;
  padX: number;
  padTop: number;
  padBottom: number;
  innerW: number;
  /** Space reserved in top bar so the stamped logo never collides with counter/kicker. */
  topBarH: number;
  logoClearLeft: number;
  isSquare: boolean;
  isStory: boolean;
  scaleY: number;
}

function frameMetrics(
  width: number,
  height: number,
  kit: BrandKitPalette,
  logoReserve?: LogoReserveBox | null,
): FrameMetrics {
  const zone = safeZone(width, height);
  const padX = Math.max(kit.margin, zone.left + 6);
  const padTop = Math.max(66, zone.top + 4);
  const padBottom = Math.max(66, zone.bottom + 4);
  const innerW = width - padX * 2;
  const isSquare = height <= width * 1.05;
  const isStory = height / width >= 1.7;
  const usableH = height - padTop - padBottom;
  const scaleY = isSquare ? 0.84 : isStory ? 0.88 : 1;

  // When a logo is stamped in top-left, push the top-bar bottom cleanly below it
  // and keep any right-aligned counter/kicker clear of the logo's right edge.
  const logoBottom = logoReserve ? logoReserve.top + logoReserve.height + 16 : padTop + 44;
  const topBarH = Math.max(44, logoBottom - padTop);
  const logoClearLeft = logoReserve ? Math.max(0, logoReserve.left + logoReserve.width + 24 - padX) : 0;

  // Guard against absurdly tall logo boxes eating the canvas
  const cappedTopBarH = Math.min(topBarH, Math.round(usableH * 0.16));

  return {
    width,
    height,
    padX,
    padTop,
    padBottom,
    innerW,
    topBarH: cappedTopBarH,
    logoClearLeft,
    isSquare,
    isStory,
    scaleY,
  };
}

function counterLabel(index: number, count: number): string {
  if (count <= 1) return "";
  const a = String(index + 1).padStart(2, "0");
  const b = String(count).padStart(2, "0");
  return `${a} / ${b}`;
}

function defaultFooterLeft(brand: BrandFooterMeta, isClosing: boolean): string {
  const site = cleanWebsite(brand.website);
  if (isClosing && site) return site;
  const name = brand.businessName.trim();
  if (brand.shortLocation && !name.toLowerCase().includes(brand.shortLocation.toLowerCase())) {
    return `${name} · ${brand.shortLocation}`;
  }
  return name || site || "";
}

function defaultFooterRight(
  brand: BrandFooterMeta,
  slideIndex: number,
  slideCount: number,
  isClosing: boolean,
): string {
  if (!isClosing && slideCount > 1 && slideIndex < slideCount - 1) {
    return "SWIPE →";
  }
  const bits = [brand.shortLocation, brand.phone].filter(Boolean);
  if (bits.length > 0) return bits.join(" · ");
  return cleanWebsite(brand.website) || "";
}

function renderTopBar(opts: {
  frame: FrameMetrics;
  kit: BrandKitPalette;
  onDark: boolean;
  counter: string;
  kicker?: string;
  showRule: boolean;
  ruleColor?: string;
  counterColor?: string;
}): string {
  const { frame, kit, onDark, counter, kicker, showRule } = opts;
  const labelText = [counter, kicker ? stripAiDashes(kicker).toUpperCase() : ""]
    .filter(Boolean)
    .join(" · ");
  const textColor =
    opts.counterColor ?? (onDark ? kit.emphasisOnDark : kit.mutedOnLight);
  const borderCss = showRule
    ? `border-bottom:${onDark ? "1.5px" : "2px"} solid ${opts.ruleColor ?? (onDark ? kit.ruleOnDark : kit.accent)};padding-bottom:18px;`
    : "";

  return (
    `<div style="display:flex;flex-direction:row;justify-content:flex-end;align-items:center;width:${frame.innerW}px;height:${frame.topBarH}px;padding-left:${frame.logoClearLeft}px;${borderCss}">` +
    (labelText
      ? `<div style="font-family:${kit.bodyFont};font-size:19px;font-weight:600;letter-spacing:0.13em;text-transform:uppercase;color:${textColor};text-align:right;line-height:1.2;">${esc(labelText)}</div>`
      : `<div style="display:flex;width:1px;height:1px;"></div>`) +
    `</div>`
  );
}

function renderFooterBar(opts: {
  frame: FrameMetrics;
  kit: BrandKitPalette;
  onDark: boolean;
  left: string;
  right: string;
  highlightLeft?: boolean;
  highlightRight?: boolean;
  uppercase?: boolean;
}): string {
  const { frame, kit, onDark, left, right, highlightLeft, highlightRight, uppercase = true } = opts;
  const borderColor = onDark ? kit.ruleOnDark : kit.ruleOnLight;
  const leftColor = highlightLeft
    ? onDark
      ? kit.emphasisOnDark
      : kit.inkOnLight
    : onDark
      ? kit.mutedOnDark
      : kit.mutedOnLight;
  const rightColor = highlightRight
    ? onDark
      ? kit.emphasisOnDark
      : kit.inkOnLight
    : onDark
      ? kit.mutedOnDark
      : kit.inkOnLight;
  const textTransform = uppercase ? "text-transform:uppercase;letter-spacing:0.12em;" : "letter-spacing:0em;";
  const fontSize = uppercase ? 19 : 21;

  return (
    `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${frame.innerW}px;padding-top:20px;border-top:1.5px solid ${borderColor};">` +
    `<div style="font-family:${kit.bodyFont};font-size:${fontSize}px;font-weight:${highlightLeft ? 700 : 600};${textTransform}color:${leftColor};">${esc(left)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:${fontSize}px;font-weight:${highlightRight ? 700 : 600};${textTransform}color:${rightColor};">${esc(right)}</div>` +
    `</div>`
  );
}

/**
 * Split a long headline cleanly into balanced lines only when needed, and apply
 * a smart size reduction if a headline is longer than typical so it never wraps
 * into 5+ lines or clips.
 */
function headlineFontSize(
  baseSize: number,
  text: string,
  accentLine: string | undefined,
  scaleY: number,
  isCondensed: boolean,
): number {
  const combinedLen = text.length + (accentLine ? accentLine.length : 0);
  let factor = 1;
  if (isCondensed) {
    if (combinedLen > 62) factor = 0.78;
    else if (combinedLen > 46) factor = 0.88;
  } else {
    if (combinedLen > 60) factor = 0.78;
    else if (combinedLen > 44) factor = 0.88;
  }
  return Math.round(baseSize * factor * scaleY);
}

function renderHeadlineBlock(opts: {
  kit: BrandKitPalette;
  heading: string;
  accentLine?: string;
  onDark: boolean;
  baseSize: number;
  scaleY: number;
  maxWidth: number;
}): string {
  const { kit, heading, accentLine, onDark, baseSize, scaleY, maxWidth } = opts;
  const isCondensed = kit.displayFont === "Anton";
  const size = headlineFontSize(baseSize, heading, accentLine, scaleY, isCondensed);
  const mainColor = onDark ? kit.inkOnDark : kit.inkOnLight;
  const leading = isCondensed ? 1.0 : 1.05;
  const tracking = isCondensed ? "0.01em" : "-0.03em";
  const upperCss = kit.displayUpper ? "text-transform:uppercase;" : "";
  const weight = isCondensed ? 400 : kit.displayWeight;

  const accentHtml = accentLine
    ? onDark
      ? `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${weight};line-height:${leading};letter-spacing:${tracking};${upperCss}color:${kit.emphasisOnDark};margin-top:4px;">${esc(accentLine)}</div>`
      : kit.lightEmphasisStyle === "color"
        ? `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${weight};line-height:${leading};letter-spacing:${tracking};${upperCss}color:${kit.emphasisOnLight};margin-top:4px;">${esc(accentLine)}</div>`
        : `<div style="display:flex;flex-direction:column;align-items:flex-start;margin-top:4px;">` +
          `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${weight};line-height:${leading};letter-spacing:${tracking};${upperCss}color:${kit.inkOnLight};padding-bottom:6px;border-bottom:7px solid ${kit.accent};">${esc(accentLine)}</div>` +
          `</div>`
    : "";

  return (
    `<div style="display:flex;flex-direction:column;width:${maxWidth}px;">` +
    `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${weight};line-height:${leading};letter-spacing:${tracking};${upperCss}color:${mainColor};">${esc(heading)}</div>` +
    accentHtml +
    `</div>`
  );
}

// ─── Individual Archetype Compilers ──────────────────────────────────────────

function compilePhotoPoster(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
  isSingle: boolean,
): string {
  const [sr, sg, sb] = kit.scrimRgb;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isSingle);
  const footR =
    spec.footerRight ??
    defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle);

  const hasPhoto = opts.hasPhoto !== false;
  const bgImg = hasPhoto
    ? `<img src="${PHOTO_TOKEN}" style="position:absolute;top:0;left:0;width:${frame.width}px;height:${frame.height}px;object-fit:cover;" />`
    : "";

  // Rich multi-stop editorial scrim that keeps top logo crisp, lets the middle of
  // the real photograph shine through, and gives WCAG AAA legibility under the headline.
  const scrim =
    `<div style="display:flex;position:absolute;top:0;left:0;width:${frame.width}px;height:${frame.height}px;` +
    `background:linear-gradient(180deg, rgba(${sr},${sg},${sb},0.74) 0%, rgba(${sr},${sg},${sb},0.28) 32%, rgba(${sr},${sg},${sb},0.80) 60%, rgba(${sr},${sg},${sb},0.97) 100%);"></div>`;

  const displayBase = kit.displayFont === "Anton" ? 108 : 84;
  const bodySize = Math.round(31 * frame.scaleY);

  const kickerHtml = spec.kicker
    ? `<div style="font-family:${kit.bodyFont};font-size:20px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:${kit.emphasisOnDark};margin-bottom:14px;">${esc(spec.kicker)}</div>`
    : "";

  const leadHtml = spec.body
    ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.44;color:${rgba(kit.inkOnDark, 0.9)};margin-top:26px;width:${Math.min(frame.innerW, 860)}px;">${esc(spec.body)}</div>`
    : "";

  const calloutHtml =
    isSingle && spec.callout?.body
      ? `<div style="display:flex;flex-direction:column;gap:6px;margin-top:26px;padding:22px 28px;border:1.5px solid ${kit.accent};background:${rgba(kit.darkGround, 0.72)};width:${frame.innerW}px;">` +
        (spec.callout.title
          ? `<div style="font-family:${kit.bodyFont};font-size:26px;font-weight:700;color:${kit.emphasisOnDark};line-height:1.3;">${esc(spec.callout.title)}</div>`
          : "") +
        `<div style="font-family:${kit.bodyFont};font-size:25px;font-weight:400;color:${kit.inkOnDark};line-height:1.4;">${esc(spec.callout.body)}</div>` +
        `</div>`
      : "";

  return (
    `<div style="display:flex;position:relative;width:${frame.width}px;height:${frame.height}px;background:${kit.darkGround};overflow:hidden;font-family:${kit.bodyFont};">` +
    bgImg +
    scrim +
    `<div style="display:flex;flex-direction:column;justify-content:space-between;position:relative;width:${frame.width}px;height:${frame.height}px;padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;">` +
    renderTopBar({
      frame,
      kit,
      onDark: true,
      counter,
      showRule: false,
    }) +
    `<div style="display:flex;flex-direction:column;margin-top:auto;padding-bottom:${Math.round(42 * frame.scaleY)}px;width:${frame.innerW}px;">` +
    `<div style="display:flex;width:104px;height:4px;background:${kit.accent};margin-bottom:26px;"></div>` +
    kickerHtml +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: true,
      baseSize: displayBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
    }) +
    leadHtml +
    calloutHtml +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: true,
      left: footL,
      right: footR,
      highlightRight: !isSingle,
      highlightLeft: isSingle,
      uppercase: !isSingle,
    }) +
    `</div>` +
    `</div>`
  );
}

function compileNumberedList(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const onDark = spec.ground === "dark";
  const bg = onDark ? kit.darkGround : kit.lightGround;
  const textPrimary = onDark ? kit.inkOnDark : kit.inkOnLight;
  const textSecondary = onDark ? rgba(kit.inkOnDark, 0.84) : mixHex(kit.inkOnLight, kit.lightGround, 0.16);
  const numColor = onDark ? kit.emphasisOnDark : kit.accentOnLight;
  const borderColor = onDark ? kit.ruleOnDark : kit.ruleOnLight;

  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const items = (spec.items ?? []).slice(0, frame.isSquare ? 3 : 4);
  const compact = items.length >= 4 || frame.isSquare;
  const headBase = kit.displayFont === "Anton" ? (compact ? 78 : 88) : compact ? 60 : 68;
  const termSize = compact ? 30 : 33;
  const detailSize = compact ? 27 : 29;
  const rowPadY = compact ? 20 : 26;
  const numW = 66;
  const textColW = frame.innerW - numW - 26;

  const rowsHtml = items
    .map((item, idx) => {
      const badge = item.label?.trim() || String(idx + 1).padStart(2, "0");
      return (
        `<div style="display:flex;flex-direction:row;align-items:flex-start;width:${frame.innerW}px;padding:${rowPadY}px 0;border-top:1.5px solid ${borderColor};">` +
        `<div style="font-family:${kit.displayFont};font-size:${compact ? 42 : 48}px;font-weight:${kit.displayWeight};line-height:1;color:${numColor};width:${numW}px;margin-right:26px;padding-top:2px;">${esc(badge)}</div>` +
        `<div style="display:flex;flex-direction:column;width:${textColW}px;">` +
        `<div style="font-family:${kit.bodyFont};font-size:${termSize}px;font-weight:700;letter-spacing:-0.01em;line-height:1.22;color:${textPrimary};margin-bottom:8px;">${esc(item.title)}</div>` +
        `<div style="font-family:${kit.bodyFont};font-size:${detailSize}px;font-weight:400;line-height:1.42;color:${textSecondary};">${esc(item.detail)}</div>` +
        `</div>` +
        `</div>`
      );
    })
    .join("");

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark,
      counter,
      kicker: spec.kicker,
      showRule: true,
      ruleColor: onDark ? kit.ruleOnDark : kit.inkOnLight,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:space-between;padding:${compact ? 24 : 34}px 0 ${compact ? 14 : 22}px 0;width:${frame.innerW}px;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:space-around;margin-top:${compact ? 16 : 24}px;width:${frame.innerW}px;">` +
    rowsHtml +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark,
      left: footL,
      right: footR,
      highlightRight: true,
    }) +
    `</div>`
  );
}

function compileComparisonCards(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const cards = (spec.items ?? []).slice(0, 3);
  const compact = cards.length >= 3 || frame.isSquare;
  const headBase = kit.displayFont === "Anton" ? (compact ? 74 : 84) : compact ? 58 : 66;
  const cardPadY = compact ? 24 : 34;
  const cardPadX = compact ? 30 : 38;
  const cardTitleSize = compact ? 31 : 35;
  const cardBodySize = compact ? 26 : 29;
  const cardInnerW = frame.innerW - cardPadX * 2 - 7;

  const cardsHtml = cards
    .map((card, idx) => {
      // Alternate card 1 (crisp white + accent/secondary left rule) and card 2 (signature ground or dark accent card!)
      const isSecond = idx % 2 === 1;
      const cardBg = isSecond
        ? kit.signatureGround ?? kit.darkGround
        : kit.cardLightBg;
      const isDarkCard = isSecond && !kit.signatureGround;
      const ink = isSecond
        ? kit.signatureGround
          ? kit.inkOnSignature
          : kit.inkOnDark
        : kit.inkOnLight;
      const bodyInk = isDarkCard ? rgba(kit.inkOnDark, 0.88) : ink;
      const metaColor = isDarkCard
        ? kit.emphasisOnDark
        : isSecond
          ? ink
          : kit.emphasisOnLight === kit.inkOnLight
            ? kit.accentOnLight
            : kit.emphasisOnLight;
      const leftBar = isSecond
        ? kit.signatureGround
          ? kit.inkOnSignature
          : kit.accent
        : kit.emphasisOnLight === kit.inkOnLight
          ? kit.accent
          : kit.emphasisOnLight;
      const borderCol = isDarkCard ? rgba(kit.accent, 0.35) : rgba(kit.inkOnLight, 0.16);

      return (
        `<div style="display:flex;flex-direction:column;width:${frame.innerW}px;background:${cardBg};border:1.5px solid ${borderCol};border-left:7px solid ${leftBar};padding:${cardPadY}px ${cardPadX}px;">` +
        `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:baseline;width:${cardInnerW}px;margin-bottom:14px;">` +
        `<div style="font-family:${kit.bodyFont};font-size:${cardTitleSize}px;font-weight:700;letter-spacing:-0.02em;line-height:1.18;color:${ink};">${esc(card.title)}</div>` +
        (card.meta
          ? `<div style="font-family:${kit.bodyFont};font-size:24px;font-weight:600;color:${metaColor};margin-left:16px;">${esc(card.meta)}</div>`
          : "") +
        `</div>` +
        `<div style="font-family:${kit.bodyFont};font-size:${cardBodySize}px;font-weight:400;line-height:1.44;color:${bodyInk};width:${cardInnerW}px;">${esc(card.detail)}</div>` +
        `</div>`
      );
    })
    .join("");

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${kit.lightGround};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: false,
      counter,
      kicker: spec.kicker,
      showRule: true,
      ruleColor: kit.accent,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:20px 0;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: false,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
    }) +
    `<div style="display:flex;flex-direction:column;gap:${compact ? 20 : 26}px;margin-top:${compact ? 26 : 34}px;width:${frame.innerW}px;">` +
    cardsHtml +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: false,
      left: footL,
      right: footR,
      highlightRight: true,
    }) +
    `</div>`
  );
}

function compileDossierCallout(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const onDark = spec.ground === "dark";
  const bg = onDark ? kit.darkGround : kit.lightGround;
  const ink = onDark ? kit.inkOnDark : kit.inkOnLight;
  const bodyColor = onDark ? rgba(kit.inkOnDark, 0.88) : mixHex(kit.inkOnLight, kit.lightGround, 0.12);
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const headBase = kit.displayFont === "Anton" ? 90 : 70;
  const bodySize = Math.round(31 * frame.scaleY);

  const calloutBg = onDark
    ? rgba(kit.inkOnDark, 0.06)
    : kit.signatureGround ?? kit.cardLightBg;
  const calloutInk = onDark
    ? kit.inkOnDark
    : kit.signatureGround
      ? kit.inkOnSignature
      : kit.inkOnLight;
  const calloutTitleColor = onDark ? kit.emphasisOnDark : calloutInk;

  const calloutHtml = spec.callout?.body
    ? `<div style="display:flex;flex-direction:column;gap:10px;width:${frame.innerW}px;background:${calloutBg};border:1.5px solid ${onDark ? rgba(kit.accent, 0.45) : rgba(kit.inkOnLight, 0.16)};border-left:7px solid ${kit.accent};padding:32px 36px;margin-top:34px;">` +
      (spec.callout.title
        ? `<div style="font-family:${kit.bodyFont};font-size:28px;font-weight:700;line-height:1.3;color:${calloutTitleColor};">${esc(spec.callout.title)}</div>`
        : "") +
      `<div style="font-family:${kit.bodyFont};font-size:28px;font-weight:400;line-height:1.45;color:${calloutInk};">${esc(spec.callout.body)}</div>` +
      `</div>`
    : "";

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark,
      counter,
      kicker: spec.kicker,
      showRule: true,
      ruleColor: onDark ? kit.ruleOnDark : kit.accent,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:24px 0;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
    }) +
    `<div style="display:flex;width:96px;height:4px;background:${kit.accent};margin-top:28px;margin-bottom:28px;"></div>` +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.48;color:${bodyColor};width:${frame.innerW}px;">${esc(spec.body)}</div>`
      : "") +
    calloutHtml +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark,
      left: footL,
      right: footR,
      highlightRight: true,
    }) +
    `</div>`
  );
}

function compileReviewSpotlight(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const useSignature = spec.ground === "signature" && Boolean(kit.signatureGround);
  const onDark = !useSignature && spec.ground !== "light";
  const bg = useSignature ? kit.signatureGround! : onDark ? kit.darkGround : kit.lightGround;
  const ink = useSignature ? kit.inkOnSignature : onDark ? kit.inkOnDark : kit.inkOnLight;
  const muted = useSignature ? rgba(kit.inkOnSignature, 0.72) : onDark ? kit.mutedOnDark : kit.mutedOnLight;
  const starColor = onDark ? kit.emphasisOnDark : kit.accentOnLight;

  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const rating = Math.max(1, Math.min(5, Math.round(spec.review?.rating ?? 5)));
  const stars = "★".repeat(rating);
  const quote = spec.review?.quote || spec.body || spec.heading;
  const reviewer = spec.review?.reviewer || "Verified Member";
  const source = spec.review?.source || "Google Review";

  const quoteLen = quote.length;
  const quoteSize = Math.round(
    (quoteLen > 210 ? 31 : quoteLen > 140 ? 36 : 42) * frame.scaleY,
  );

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark,
      counter,
      kicker: spec.kicker || source,
      showRule: true,
      ruleColor: onDark ? kit.ruleOnDark : kit.ruleOnLight,
      counterColor: onDark ? kit.emphasisOnDark : muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:24px 0;">` +
    `<div style="font-family:${kit.bodyFont};font-size:34px;letter-spacing:0.16em;color:${starColor};margin-bottom:26px;">${stars}</div>` +
    (spec.heading && spec.review?.quote
      ? `<div style="font-family:${kit.displayFont};font-size:${Math.round((kit.displayFont === "Anton" ? 56 : 44) * frame.scaleY)}px;font-weight:${kit.headlineWeight};line-height:1.06;${kit.displayUpper ? "text-transform:uppercase;" : ""}color:${onDark ? kit.emphasisOnDark : kit.emphasisOnLight};margin-bottom:24px;">${esc(spec.heading)}</div>`
      : "") +
    `<div style="font-family:${kit.bodyFont};font-size:${quoteSize}px;font-weight:500;line-height:1.42;letter-spacing:-0.015em;color:${ink};width:${frame.innerW}px;">&ldquo;${esc(quote)}&rdquo;</div>` +
    `<div style="display:flex;width:88px;height:4px;background:${kit.accent};margin-top:34px;margin-bottom:22px;"></div>` +
    `<div style="font-family:${kit.bodyFont};font-size:28px;font-weight:700;color:${ink};">${esc(reviewer)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:21px;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:${muted};margin-top:6px;">${esc(source)}</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark,
      left: footL,
      right: footR,
      highlightRight: true,
    }) +
    `</div>`
  );
}

function compileMythVsFact(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const mythLabel = spec.mythFact?.mythLabel || "THE MYTH";
  const mythText = spec.mythFact?.myth || spec.heading;
  const factLabel = spec.mythFact?.factLabel || "THE REALITY";
  const factText = spec.mythFact?.fact || spec.body || "";

  const factBg = kit.signatureGround ?? kit.darkGround;
  const factIsDark = !kit.signatureGround;
  const factInk = kit.signatureGround ? kit.inkOnSignature : kit.inkOnDark;
  const factLabelColor = factIsDark ? kit.emphasisOnDark : kit.inkOnSignature;
  const headBase = kit.displayFont === "Anton" ? 76 : 60;

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${kit.lightGround};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: false,
      counter,
      kicker: spec.kicker || "MYTH VS REALITY",
      showRule: true,
      ruleColor: kit.accent,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;gap:${frame.isSquare ? 22 : 28}px;width:${frame.innerW}px;padding:18px 0;">` +
    (spec.heading && spec.mythFact?.myth
      ? renderHeadlineBlock({
          kit,
          heading: spec.heading,
          accentLine: spec.accentLine,
          onDark: false,
          baseSize: headBase,
          scaleY: frame.scaleY,
          maxWidth: frame.innerW,
        })
      : "") +
    `<div style="display:flex;flex-direction:column;gap:14px;width:${frame.innerW}px;background:${kit.cardLightBg};border:1.5px solid ${kit.ruleOnLight};border-left:7px solid ${kit.mutedOnLight};padding:${frame.isSquare ? 26 : 34}px 36px;">` +
    `<div style="font-family:${kit.bodyFont};font-size:18px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${kit.mutedOnLight};">${esc(mythLabel)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:${Math.round(31 * frame.scaleY)}px;font-weight:600;line-height:1.38;color:${kit.inkOnLight};">${esc(mythText)}</div>` +
    `</div>` +
    `<div style="display:flex;flex-direction:column;gap:14px;width:${frame.innerW}px;background:${factBg};border:1.5px solid ${factIsDark ? rgba(kit.accent, 0.4) : rgba(kit.inkOnLight, 0.16)};border-left:7px solid ${factIsDark ? kit.accent : kit.inkOnSignature};padding:${frame.isSquare ? 28 : 38}px 36px;">` +
    `<div style="font-family:${kit.bodyFont};font-size:18px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${factLabelColor};">${esc(factLabel)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:${Math.round(31 * frame.scaleY)}px;font-weight:500;line-height:1.42;color:${factInk};">${esc(factText)}</div>` +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: false,
      left: footL,
      right: footR,
      highlightRight: true,
    }) +
    `</div>`
  );
}

function compileScheduleHours(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isClosing = opts.slideIndex === opts.slideCount - 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isClosing);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isClosing);

  const rows = (spec.items ?? []).slice(0, frame.isSquare ? 5 : 6);
  const compact = rows.length >= 5 || frame.isSquare;
  const headBase = kit.displayFont === "Anton" ? (compact ? 76 : 86) : compact ? 58 : 66;
  const rowPadY = compact ? 16 : 22;

  const rowsHtml = rows
    .map((row) => {
      const rightVal = row.meta || row.detail;
      const isClosed = /closed/i.test(rightVal);
      return (
        `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:baseline;width:${frame.innerW}px;padding:${rowPadY}px 0;border-bottom:1.5px solid ${kit.ruleOnLight};">` +
        `<div style="font-family:${kit.bodyFont};font-size:${compact ? 27 : 30}px;font-weight:600;color:${kit.inkOnLight};">${esc(row.title)}</div>` +
        `<div style="font-family:${kit.bodyFont};font-size:${compact ? 26 : 29}px;font-weight:${isClosed ? 500 : 700};color:${isClosed ? kit.mutedOnLight : kit.emphasisOnLight === kit.inkOnLight ? kit.inkOnLight : kit.emphasisOnLight};">${esc(rightVal)}</div>` +
        `</div>`
      );
    })
    .join("");

  const bandBg = kit.signatureGround ?? kit.darkGround;
  const bandIsDark = !kit.signatureGround;
  const bandInk = kit.signatureGround ? kit.inkOnSignature : kit.inkOnDark;

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${kit.lightGround};font-family:${kit.bodyFont};">` +
    `<div style="display:flex;flex-direction:column;flex:1;padding:${frame.padTop}px ${frame.padX}px 28px ${frame.padX}px;">` +
    renderTopBar({
      frame,
      kit,
      onDark: false,
      counter,
      kicker: spec.kicker || "OPENING HOURS",
      showRule: true,
      ruleColor: kit.accent,
    }) +
    `<div style="display:flex;flex-direction:column;margin-top:${compact ? 22 : 32}px;width:${frame.innerW}px;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: false,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:27px;font-weight:400;line-height:1.42;color:${kit.mutedOnLight};margin-top:16px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    `<div style="display:flex;flex-direction:column;margin-top:${compact ? 22 : 30}px;border-top:1.5px solid ${kit.ruleOnLight};width:${frame.innerW}px;">` +
    rowsHtml +
    `</div>` +
    `</div>` +
    `<div style="display:flex;flex-direction:column;gap:14px;width:${frame.width}px;background:${bandBg};border-top:3px solid ${kit.accent};padding:30px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;">` +
    (spec.callout?.body
      ? `<div style="font-family:${kit.bodyFont};font-size:26px;font-weight:600;line-height:1.36;color:${bandInk};">${esc(spec.callout.title ? `${spec.callout.title} ${spec.callout.body}` : spec.callout.body)}</div>`
      : "") +
    `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${frame.innerW}px;padding-top:${spec.callout?.body ? 14 : 0}px;${spec.callout?.body ? `border-top:1px solid ${rgba(bandInk, 0.22)};` : ""}">` +
    `<div style="font-family:${kit.bodyFont};font-size:21px;font-weight:700;color:${bandIsDark ? kit.emphasisOnDark : bandInk};">${esc(footL)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:21px;font-weight:500;color:${bandInk};">${esc(footR)}</div>` +
    `</div>` +
    `</div>` +
    `</div>`
  );
}

function compileFramedPhotoCta(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, true);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, true);
  const hasPhoto = opts.hasPhoto !== false;
  const hasSignatureBand = Boolean(kit.signatureGround);

  const photoH = hasPhoto
    ? frame.isSquare
      ? hasSignatureBand
        ? 260
        : 290
      : hasSignatureBand
        ? 370
        : 400
    : 0;
  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 78 : 90) : frame.isSquare ? 56 : 64;

  const photoFrame = hasPhoto
    ? `<div style="display:flex;width:${frame.innerW}px;height:${photoH}px;overflow:hidden;border:1.5px solid ${rgba(kit.accent, 0.52)};margin-top:${frame.isSquare ? 22 : 30}px;">` +
      `<img src="${PHOTO_TOKEN}" style="width:${frame.innerW}px;height:${photoH}px;object-fit:cover;" />` +
      `</div>`
    : "";

  // Variant A: Brand has a signature ground (e.g. Optimal Health Sage #c7d2bb) ->
  // Dark ink upper with framed photo + headline + note, anchored by a signature footer band!
  if (hasSignatureBand) {
    const bandBg = kit.signatureGround!;
    const bandInk = kit.inkOnSignature;
    const ctaTitle = spec.callout?.title || spec.callout?.body || "";
    const ctaSub = spec.callout?.title ? spec.callout?.body : spec.callout?.sub || "";

    return (
      `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${kit.darkGround};font-family:${kit.bodyFont};">` +
      `<div style="display:flex;flex-direction:column;padding:${frame.padTop}px ${frame.padX}px 24px ${frame.padX}px;width:${frame.width}px;">` +
      renderTopBar({
        frame,
        kit,
        onDark: true,
        counter,
        kicker: spec.kicker,
        showRule: true,
        ruleColor: kit.ruleOnDark,
      }) +
      photoFrame +
      `<div style="display:flex;flex-direction:column;margin-top:${frame.isSquare ? 24 : 34}px;width:${frame.innerW}px;">` +
      renderHeadlineBlock({
        kit,
        heading: spec.heading,
        accentLine: spec.accentLine,
        onDark: true,
        baseSize: headBase,
        scaleY: frame.scaleY,
        maxWidth: frame.innerW,
      }) +
      (spec.body
        ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(28 * frame.scaleY)}px;font-weight:400;line-height:1.44;color:${rgba(kit.inkOnDark, 0.88)};margin-top:18px;width:${frame.innerW}px;">${esc(spec.body)}</div>`
        : "") +
      `</div>` +
      `</div>` +
      `<div style="display:flex;flex-direction:column;gap:14px;width:${frame.width}px;background:${bandBg};border-top:3px solid ${kit.accent};padding:${frame.isSquare ? 26 : 32}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;">` +
      `<div style="display:flex;flex-direction:column;gap:6px;width:${frame.innerW}px;">` +
      (ctaTitle
        ? `<div style="font-family:${kit.bodyFont};font-size:${frame.isSquare ? 25 : 27}px;font-weight:600;letter-spacing:-0.015em;line-height:1.34;color:${bandInk};">${esc(ctaTitle)}</div>`
        : "") +
      (ctaSub
        ? `<div style="font-family:${kit.bodyFont};font-size:${frame.isSquare ? 22 : 24}px;font-weight:400;line-height:1.38;color:${bandInk};">${esc(ctaSub)}</div>`
        : "") +
      `</div>` +
      `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${frame.innerW}px;padding-top:16px;border-top:1px solid ${rgba(bandInk, 0.22)};">` +
      `<div style="font-family:${kit.bodyFont};font-size:21px;font-weight:600;color:${bandInk};">${esc(footL)}</div>` +
      `<div style="font-family:${kit.bodyFont};font-size:21px;font-weight:500;color:${bandInk};">${esc(footR)}</div>` +
      `</div>` +
      `</div>` +
      `</div>`
    );
  }

  // Variant B: Two-ground high-contrast brand (e.g. Inspire Black + Gold) ->
  // Dark matte ground, framed photo with accent border, display headline, bordered CTA box, crisp footer!
  const ctaTitle = spec.callout?.title || "";
  const ctaBody = spec.callout?.body || spec.body || "";

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${kit.darkGround};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    `<div style="display:flex;flex-direction:column;width:${frame.innerW}px;">` +
    renderTopBar({
      frame,
      kit,
      onDark: true,
      counter,
      kicker: spec.kicker,
      showRule: true,
      ruleColor: kit.ruleOnDark,
    }) +
    photoFrame +
    `<div style="display:flex;flex-direction:column;gap:${frame.isSquare ? 20 : 26}px;margin-top:${frame.isSquare ? 24 : 34}px;width:${frame.innerW}px;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: true,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
    }) +
    (ctaTitle || ctaBody
      ? `<div style="display:flex;flex-direction:column;gap:8px;width:${frame.innerW}px;border:1.5px solid ${kit.accent};padding:${frame.isSquare ? 22 : 26}px 30px;">` +
        (ctaTitle
          ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(28 * frame.scaleY)}px;font-weight:700;line-height:1.34;color:${kit.emphasisOnDark};">${esc(ctaTitle)}</div>`
          : "") +
        (ctaBody
          ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(28 * frame.scaleY)}px;font-weight:400;line-height:1.42;color:${kit.inkOnDark};">${esc(ctaBody)}</div>`
          : "") +
        `</div>`
      : "") +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: true,
      left: footL,
      right: footR,
      highlightLeft: true,
      highlightRight: false,
      uppercase: false,
    }) +
    `</div>`
  );
}

// ─── Public Compiler Entrypoint ──────────────────────────────────────────────

export function compileArchetypeSlide(
  spec: ArchetypeSlideSpec,
  opts: CompileArchetypeOptions,
): string {
  const kit = resolveBrandKit(opts.system);
  const frame = frameMetrics(opts.width, opts.height, kit, opts.logoReserve);

  switch (spec.archetype) {
    case "photo-poster-cover":
      return compilePhotoPoster(spec, kit, frame, opts, false);
    case "single-poster":
      return compilePhotoPoster(spec, kit, frame, opts, true);
    case "numbered-list":
      return compileNumberedList(spec, kit, frame, opts);
    case "comparison-cards":
      return compileComparisonCards(spec, kit, frame, opts);
    case "dossier-callout":
      return compileDossierCallout(spec, kit, frame, opts);
    case "review-spotlight":
      return compileReviewSpotlight(spec, kit, frame, opts);
    case "myth-vs-fact":
      return compileMythVsFact(spec, kit, frame, opts);
    case "schedule-hours":
      return compileScheduleHours(spec, kit, frame, opts);
    case "framed-photo-cta":
      return compileFramedPhotoCta(spec, kit, frame, opts);
    default:
      return compileDossierCallout(spec, kit, frame, opts);
  }
}

/**
 * Concise menu of archetypes for the AI creative director prompt.
 */
export function describeArchetypesForPrompt(hasPhotography: boolean): string {
  return [
    "SLIDE ARCHETYPES (pick the best visual archetype for each slide — NEVER repeat the same archetype back-to-back):",
    hasPhotography
      ? '1. "photo-poster-cover" [USES REAL PHOTO]: Full-bleed dark-scrimmed photo cover with accent bar, bold display heading + accentLine, crisp 1-2 sentence body lead, and swipe footer. Best for Slide 1 of carousels.'
      : '1. "photo-poster-cover" [DARK COVER]: Bold dark cover with accent bar, display heading + accentLine, crisp lead, and swipe footer.',
    '2. "numbered-list" [NO PHOTO]: Clean light (or dark) editorial slide with bold heading + accentLine and 3 (or 4 max) numbered rows in `items` (`title` + concise 1-sentence `detail`). Best for steps, reasons, or coaching principles.',
    '3. "comparison-cards" [NO PHOTO]: Light ground with bold heading + accentLine and 2 (max 3) stacked high-contrast cards in `items` (`title`, optional `meta` like "60 min · €80", and crisp 1-2 sentence `detail`). Best for comparing 2 therapies, classes, or options.',
    '4. "dossier-callout" [NO PHOTO]: Light or dark editorial slide with bold heading + accentLine, short explanatory `body`, and a bordered `callout` box (`title` + `body`). Best for explaining one mechanism or key takeaway cleanly.',
    '5. "review-spotlight" [NO PHOTO]: High-contrast dark or signature-ground 5-star review card using `review` (`quote`, `reviewer`, `source`, `rating`). ONLY use with a REAL Google review from the live business context — NEVER invent a review.',
    '6. "myth-vs-fact" [NO PHOTO]: Clean split panel contrasting a common misconception (`mythFact.myth`) against plain-spoken truth (`mythFact.fact`).',
    '7. "schedule-hours" [NO PHOTO]: Clean timetable / opening-hours card with 3 to 6 `items` (`title` = day/date, `meta` = hours or "Closed") and a signature footer band (`callout.body`). Best for holiday hours, bank holidays, or timetable announcements.',
    hasPhotography
      ? '8. "framed-photo-cta" [USES REAL PHOTO]: Dark ground with a framed landscape real photo, bold closing heading + accentLine, clear `callout` (`title` + `body` CTA/details), and branded contact footer. Best for the final slide of a carousel.'
      : '8. "framed-photo-cta" [DARK CLOSING CTA]: Dark closing card with bold heading + accentLine, clear `callout` CTA, and branded contact footer.',
    hasPhotography
      ? '9. "single-poster" [USES REAL PHOTO]: Standalone 1-slide graphic with full-bleed photo, crisp heading + accentLine, short `body`, optional `callout`, and contact footer. Best for single-image posts.'
      : '9. "single-poster" [STANDALONE POST]: Standalone 1-slide dark poster with crisp heading + accentLine, short `body`, optional `callout`, and contact footer.',
  ].join("\n");
}
