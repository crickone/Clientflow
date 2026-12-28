/**
 * Brand-kit archetype compiler for Content Studio social posts and carousels.
 *
 * Pure module (zero runtime / DB / server-only imports) so it can be unit-tested
 * directly and shared across generation, vision QA patching, and slide redesign.
 *
 * 19 genuinely distinct visual compositions across Cover, Interior, Closing, and
 * Single-Post silhouettes — varying photo placement (full-bleed, top split,
 * bottom split, vertical 50/50 side split, panoramic mid-band, magazine inset,
 * floating card overlay, pure type), visual chrome (borderless minimal, bold
 * color-block split, editorial rule, two-column compare, giant 200px stat hero),
 * and ground rhythm (dark, light, signature) while locking every colour, contrast
 * ratio, font, logo reserve, and safe zone to the tenant's DesignSystem.
 */

import type { DesignSystem } from "./parse";
import { PHOTO_TOKEN } from "./photoSlots";
import { safeZone } from "./safeZones";

export type SlideArchetypeId =
  // ── Cover & Single-Post Heroes (6 distinct silhouettes + standalone poster) ──
  | "photo-poster-cover"
  | "split-hero-cover"
  | "top-headline-photo-cover"
  | "inset-photo-editorial"
  | "photo-side-split"
  | "editorial-statement-cover"
  | "single-poster"
  // ── Interior / Body Slides (10 distinct silhouettes) ─────────────────────────
  | "big-stat-callout"
  | "photo-band-middle"
  | "pull-quote-minimal"
  | "side-by-side-compare"
  | "numbered-list"
  | "comparison-cards"
  | "dossier-callout"
  | "myth-vs-fact"
  | "review-spotlight"
  | "schedule-hours"
  // ── Closing / CTA Slides (3 distinct silhouettes) ────────────────────────────
  | "framed-photo-cta"
  | "bold-cta-card"
  | "photo-overlay-cta";

export const SLIDE_ARCHETYPE_IDS: readonly SlideArchetypeId[] = [
  "photo-poster-cover",
  "split-hero-cover",
  "top-headline-photo-cover",
  "inset-photo-editorial",
  "photo-side-split",
  "editorial-statement-cover",
  "single-poster",
  "big-stat-callout",
  "photo-band-middle",
  "pull-quote-minimal",
  "side-by-side-compare",
  "numbered-list",
  "comparison-cards",
  "dossier-callout",
  "myth-vs-fact",
  "review-spotlight",
  "schedule-hours",
  "framed-photo-cta",
  "bold-cta-card",
  "photo-overlay-cta",
] as const;

export const PHOTO_ARCHETYPES: ReadonlySet<SlideArchetypeId> = new Set([
  "photo-poster-cover",
  "split-hero-cover",
  "top-headline-photo-cover",
  "inset-photo-editorial",
  "photo-side-split",
  "single-poster",
  "photo-band-middle",
  "framed-photo-cta",
  "photo-overlay-cta",
]);

/** Archetypes whose photo slot is clearly landscape-oriented (helpful for photo matching). */
export const LANDSCAPE_PHOTO_ARCHETYPES: ReadonlySet<SlideArchetypeId> = new Set([
  "split-hero-cover",
  "top-headline-photo-cover",
  "inset-photo-editorial",
  "photo-band-middle",
  "framed-photo-cta",
]);

/** Archetypes whose photo slot is tall/vertical (portrait shots shine here). */
export const PORTRAIT_PHOTO_ARCHETYPES: ReadonlySet<SlideArchetypeId> = new Set([
  "photo-side-split",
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
  /** Bold lead-in line inside the callout box, CTA button, or footer band. */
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
  /** Oversized display stat/metric for `big-stat-callout` (e.g. "8 MAX", "12 MIN", "60 SEC", "€50"). */
  stat?: string;
  /** Short uppercase descriptor right under/beside `stat` (e.g. "PEOPLE PER GROUP"). */
  statLabel?: string;
  /** Which side holds the photograph on `photo-side-split` ("left" | "right"). */
  photoSide?: "left" | "right";
  /** Structured rows/cards/columns for `numbered-list`, `comparison-cards`, `side-by-side-compare`, `schedule-hours`. */
  items?: ArchetypeListItem[];
  /** Highlighted callout / CTA box for `dossier-callout`, `framed-photo-cta`, `bold-cta-card`, `photo-overlay-cta`, `schedule-hours`, `single-poster`. */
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

  const darkCandidate =
    sortedByLum.find((v) => relativeLuminance(v.hex) < 0.18) ??
    allSortedByLum.find((v) => relativeLuminance(v.hex) < 0.18);
  const darkGround = darkCandidate?.hex ?? "#141414";

  const lightCandidate =
    [...sortedByLum].reverse().find((v) => relativeLuminance(v.hex) > 0.65) ??
    [...allSortedByLum].reverse().find((v) => relativeLuminance(v.hex) > 0.65);
  const lightGround = lightCandidate?.hex ?? "#f7f7f4";

  const signatureCandidate = groundValues.find(
    (v) =>
      v.hex.toLowerCase() !== darkGround.toLowerCase() &&
      v.hex.toLowerCase() !== lightGround.toLowerCase() &&
      relativeLuminance(v.hex) > 0.08 &&
      relativeLuminance(v.hex) < 0.85,
  );
  const signatureGround = signatureCandidate?.hex ?? null;

  // ALWAYS prefer the brand's own highest-contrast palette value meeting >= 4.5:1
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

  const secondaryTypeVal = values.find(
    (v) =>
      v.role === "type" &&
      !neverType.has(v.key) &&
      v.hex.toLowerCase() !== inkOnLight.toLowerCase() &&
      v.hex.toLowerCase() !== inkOnDark.toLowerCase() &&
      contrastRatio(v.hex, lightGround) >= 4.2,
  );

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

  let accentOnLight = accent;
  if (contrastRatio(accentOnLight, lightGround) < 2.8) {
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
    displayFont === "Anton"
      ? 400
      : Math.min(700, Math.max(400, system.type?.display?.weight ?? 600));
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
 * Resolve surface colour tokens for a requested ground ("dark" | "light" | "signature"),
 * cleanly falling back when a 2-ground brand has no signature ground.
 */
function resolveSurface(
  kit: BrandKitPalette,
  requested: "dark" | "light" | "signature" | undefined,
  fallback: "dark" | "light" | "signature",
): {
  mode: "dark" | "light" | "signature";
  bg: string;
  onDark: boolean;
  ink: string;
  bodyInk: string;
  muted: string;
  rule: string;
  emphasis: string;
  useUnderlineEmphasis: boolean;
} {
  let mode = requested ?? fallback;
  if (mode === "signature" && !kit.signatureGround) {
    mode = fallback === "dark" ? "dark" : "light";
  }

  if (mode === "signature" && kit.signatureGround) {
    const sigDark = relativeLuminance(kit.signatureGround) < 0.35;
    const emphCandidate = sigDark ? kit.inkOnSignature : kit.emphasisOnLight;
    const emphReadable = contrastRatio(emphCandidate, kit.signatureGround) >= 4.0;
    return {
      mode: "signature",
      bg: kit.signatureGround,
      onDark: sigDark,
      ink: kit.inkOnSignature,
      bodyInk: rgba(kit.inkOnSignature, 0.88),
      muted: rgba(kit.inkOnSignature, 0.72),
      rule: rgba(kit.inkOnSignature, 0.22),
      emphasis: emphReadable ? emphCandidate : kit.inkOnSignature,
      useUnderlineEmphasis: kit.displayUpper && (!emphReadable || emphCandidate.toLowerCase() === kit.inkOnSignature.toLowerCase()),
    };
  }

  if (mode === "dark") {
    return {
      mode: "dark",
      bg: kit.darkGround,
      onDark: true,
      ink: kit.inkOnDark,
      bodyInk: rgba(kit.inkOnDark, 0.88),
      muted: kit.mutedOnDark,
      rule: kit.ruleOnDark,
      emphasis: kit.emphasisOnDark,
      useUnderlineEmphasis: false,
    };
  }

  return {
    mode: "light",
    bg: kit.lightGround,
    onDark: false,
    ink: kit.inkOnLight,
    bodyInk: mixHex(kit.inkOnLight, kit.lightGround, 0.16),
    muted: kit.mutedOnLight,
    rule: kit.ruleOnLight,
    emphasis: kit.emphasisOnLight,
    useUnderlineEmphasis: kit.lightEmphasisStyle === "underline",
  };
}

/**
 * Gently moderates heavy desaturation on archetype photo slides so real clinic/gym
 * photography keeps natural warmth and skin tones while preserving monochrome (0).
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

  const logoBottom = logoReserve ? logoReserve.top + logoReserve.height + 16 : padTop + 44;
  const topBarH = Math.max(44, logoBottom - padTop);
  const logoClearLeft = logoReserve
    ? Math.max(0, logoReserve.left + logoReserve.width + 24 - padX)
    : 0;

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
  borderColorOverride?: string;
  leftColorOverride?: string;
  rightColorOverride?: string;
}): string {
  const { frame, kit, onDark, left, right, highlightLeft, highlightRight, uppercase = true } = opts;
  const borderColor = opts.borderColorOverride ?? (onDark ? kit.ruleOnDark : kit.ruleOnLight);
  const leftColor =
    opts.leftColorOverride ??
    (highlightLeft
      ? onDark
        ? kit.emphasisOnDark
        : kit.inkOnLight
      : onDark
        ? kit.mutedOnDark
        : kit.mutedOnLight);
  const rightColor =
    opts.rightColorOverride ??
    (highlightRight
      ? onDark
        ? kit.emphasisOnDark
        : kit.inkOnLight
      : onDark
        ? kit.mutedOnDark
        : kit.inkOnLight);
  const textTransform = uppercase ? "text-transform:uppercase;letter-spacing:0.12em;" : "letter-spacing:0em;";
  const fontSize = uppercase ? 19 : 21;

  return (
    `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${frame.innerW}px;padding-top:20px;border-top:1.5px solid ${borderColor};">` +
    `<div style="font-family:${kit.bodyFont};font-size:${fontSize}px;font-weight:${highlightLeft ? 700 : 600};${textTransform}color:${leftColor};">${esc(left)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:${fontSize}px;font-weight:${highlightRight ? 700 : 600};${textTransform}color:${rightColor};">${esc(right)}</div>` +
    `</div>`
  );
}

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
  mainColorOverride?: string;
  emphasisColorOverride?: string;
  useUnderlineOverride?: boolean;
}): string {
  const { kit, heading, accentLine, onDark, baseSize, scaleY, maxWidth } = opts;
  const isCondensed = kit.displayFont === "Anton";
  const size = headlineFontSize(baseSize, heading, accentLine, scaleY, isCondensed);
  const mainColor = opts.mainColorOverride ?? (onDark ? kit.inkOnDark : kit.inkOnLight);
  const leading = isCondensed ? 1.0 : 1.05;
  const tracking = isCondensed ? "0.01em" : "-0.03em";
  const upperCss = kit.displayUpper ? "text-transform:uppercase;" : "";
  const weight = isCondensed ? 400 : kit.displayWeight;

  const useUnderline =
    opts.useUnderlineOverride !== undefined
      ? opts.useUnderlineOverride
      : !onDark && kit.lightEmphasisStyle === "underline";
  const emphColor =
    opts.emphasisColorOverride ?? (onDark ? kit.emphasisOnDark : kit.emphasisOnLight);

  const accentHtml = accentLine
    ? useUnderline
      ? `<div style="display:flex;flex-direction:column;align-items:flex-start;margin-top:4px;">` +
        `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${weight};line-height:${leading};letter-spacing:${tracking};${upperCss}color:${mainColor};padding-bottom:6px;border-bottom:7px solid ${kit.accent};">${esc(accentLine)}</div>` +
        `</div>`
      : `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${weight};line-height:${leading};letter-spacing:${tracking};${upperCss}color:${emphColor};margin-top:4px;">${esc(accentLine)}</div>`
    : "";

  return (
    `<div style="display:flex;flex-direction:column;width:${maxWidth}px;">` +
    `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${weight};line-height:${leading};letter-spacing:${tracking};${upperCss}color:${mainColor};">${esc(heading)}</div>` +
    accentHtml +
    `</div>`
  );
}

// ─── Cover & Single-Post Archetypes ──────────────────────────────────────────

/** 1 & 7. Full-bleed dark-scrimmed hero poster, headline anchored low. */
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
    renderTopBar({ frame, kit, onDark: true, counter, showRule: false }) +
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

/** 2. Clean 52/48 horizontal split: un-scrimmed bright photo TOP + solid brand block BOTTOM! */
function compileSplitHeroCover(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isSingle);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle);
  const hasPhoto = opts.hasPhoto !== false;
  const [sr, sg, sb] = kit.scrimRgb;

  // Prefer signature ground (sage!) or light paper so this feels totally distinct from dark photo-poster-cover
  const defaultGround = kit.signatureGround ? "signature" : "light";
  const surface = resolveSurface(kit, spec.ground, defaultGround);

  const photoH = frame.isStory
    ? Math.round(frame.height * 0.44)
    : frame.isSquare
      ? Math.round(frame.height * 0.48)
      : Math.round(frame.height * 0.51);
  const panelH = frame.height - photoH;

  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 72 : 84) : frame.isSquare ? 54 : 64;
  const bodySize = Math.round(28 * frame.scaleY);

  return (
    `<div style="display:flex;flex-direction:column;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};overflow:hidden;font-family:${kit.bodyFont};">` +
    // Top bright photo half with only a gentle top-edge scrim behind the logo & counter
    `<div style="display:flex;position:relative;width:${frame.width}px;height:${photoH}px;background:${kit.darkGround};overflow:hidden;">` +
    (hasPhoto
      ? `<img src="${PHOTO_TOKEN}" style="position:absolute;top:0;left:0;width:${frame.width}px;height:${photoH}px;object-fit:cover;" />`
      : "") +
    `<div style="display:flex;position:absolute;top:0;left:0;width:${frame.width}px;height:${Math.round(photoH * 0.36)}px;background:linear-gradient(180deg, rgba(${sr},${sg},${sb},0.62) 0%, rgba(${sr},${sg},${sb},0) 100%);"></div>` +
    `<div style="display:flex;position:relative;width:${frame.width}px;padding:${frame.padTop}px ${frame.padX}px 0 ${frame.padX}px;">` +
    renderTopBar({ frame, kit, onDark: true, counter, showRule: false, counterColor: kit.inkOnDark }) +
    `</div>` +
    `</div>` +
    // Bottom clean brand field separated by a crisp accent bar
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${panelH}px;background:${surface.bg};border-top:5px solid ${kit.accent};padding:${frame.isSquare ? 28 : 40}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;">` +
    `<div style="display:flex;flex-direction:column;width:${frame.innerW}px;">` +
    (spec.kicker
      ? `<div style="font-family:${kit.bodyFont};font-size:18px;font-weight:700;letter-spacing:0.15em;text-transform:uppercase;color:${surface.muted};margin-bottom:14px;">${esc(spec.kicker)}</div>`
      : "") +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.42;color:${surface.bodyInk};margin-top:20px;width:${frame.innerW}px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: !isSingle,
      highlightLeft: isSingle,
      uppercase: !isSingle,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>` +
    `</div>`
  );
}

/** 3. Inverted split: solid brand headline panel TOP + clean edge-to-edge photo BOTTOM! */
function compileTopHeadlinePhotoCover(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isSingle);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle);
  const hasPhoto = opts.hasPhoto !== false;
  const [sr, sg, sb] = kit.scrimRgb;

  const surface = resolveSurface(kit, spec.ground, "light");
  const topH = frame.isStory
    ? Math.round(frame.height * 0.52)
    : frame.isSquare
      ? Math.round(frame.height * 0.5)
      : Math.round(frame.height * 0.47);
  const photoH = frame.height - topH;

  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 72 : 84) : frame.isSquare ? 54 : 64;
  const bodySize = Math.round(28 * frame.scaleY);

  return (
    `<div style="display:flex;flex-direction:column;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};overflow:hidden;font-family:${kit.bodyFont};">` +
    // Top solid brand editorial panel
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${topH}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.isSquare ? 24 : 34}px ${frame.padX}px;">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;margin-top:auto;width:${frame.innerW}px;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.42;color:${surface.bodyInk};margin-top:18px;width:${frame.innerW}px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    `</div>` +
    // Bottom edge-to-edge photograph with clean bottom scrim strip for footer inside safe zone
    `<div style="display:flex;position:relative;width:${frame.width}px;height:${photoH}px;background:${kit.darkGround};border-top:5px solid ${kit.accent};overflow:hidden;">` +
    (hasPhoto
      ? `<img src="${PHOTO_TOKEN}" style="position:absolute;top:0;left:0;width:${frame.width}px;height:${photoH}px;object-fit:cover;" />`
      : "") +
    `<div style="display:flex;position:absolute;bottom:0;left:0;width:${frame.width}px;height:${frame.padBottom + 124}px;background:linear-gradient(180deg, rgba(${sr},${sg},${sb},0) 0%, rgba(${sr},${sg},${sb},0.72) 55%, rgba(${sr},${sg},${sb},0.94) 100%);"></div>` +
    `<div style="display:flex;flex-direction:column;justify-content:flex-end;position:relative;width:${frame.width}px;height:${photoH}px;padding:0 ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;">` +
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
    `</div>` +
    `</div>`
  );
}

/** 4. Magazine / Editorial Inset Cover: wide paper/signature margins around a crisp framed photo. */
function compileInsetPhotoEditorial(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isSingle);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle);
  const hasPhoto = opts.hasPhoto !== false;

  const surface = resolveSurface(kit, spec.ground, "light");
  const photoH = frame.isStory ? 440 : frame.isSquare ? 360 : 510;
  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 72 : 84) : frame.isSquare ? 54 : 64;
  const bodySize = Math.round(28 * frame.scaleY);

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:14px 0;">` +
    (hasPhoto
      ? `<div style="display:flex;width:${frame.innerW}px;height:${photoH}px;overflow:hidden;border:1.5px solid ${surface.rule};margin-bottom:${frame.isSquare ? 24 : 34}px;">` +
        `<img src="${PHOTO_TOKEN}" style="width:${frame.innerW}px;height:${photoH}px;object-fit:cover;" />` +
        `</div>`
      : "") +
    `<div style="display:flex;width:82px;height:4px;background:${kit.accent};margin-bottom:20px;"></div>` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.44;color:${surface.bodyInk};margin-top:18px;width:${frame.innerW}px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: !isSingle,
      highlightLeft: isSingle,
      uppercase: !isSingle,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

/** 5. Asymmetric Vertical 48/52 Side Split: full-height photo on one side, crisp brand panel on the other! */
function compilePhotoSideSplit(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const isClosing = opts.slideIndex === opts.slideCount - 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle || isClosing);
  const hasPhoto = opts.hasPhoto !== false;
  const [sr, sg, sb] = kit.scrimRgb;

  const photoSide: "left" | "right" = spec.photoSide ?? (opts.slideIndex % 2 === 1 ? "left" : "right");
  const defaultGround = kit.signatureGround && opts.slideIndex % 2 === 0 ? "signature" : "dark";
  const surface = resolveSurface(kit, spec.ground, defaultGround);

  const photoW = Math.round(frame.width * 0.46); // 497px
  const panelW = frame.width - photoW; // 583px
  const padLeft = photoSide === "left" ? 44 : frame.padX;
  const padRight = photoSide === "left" ? frame.padX : 44;
  const textW = panelW - padLeft - padRight;
  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 68 : 78) : frame.isSquare ? 48 : 56;
  const bodySize = Math.round(27 * frame.scaleY);

  // If photo is on the RIGHT, the top-left logo sits over the text panel, so reserve topBarH in the text panel!
  const topClear = photoSide === "right" ? frame.topBarH + 24 : 24;

  const photoCol =
    `<div style="display:flex;position:relative;width:${photoW}px;height:${frame.height}px;background:${kit.darkGround};overflow:hidden;">` +
    (hasPhoto
      ? `<img src="${PHOTO_TOKEN}" style="position:absolute;top:0;left:0;width:${photoW}px;height:${frame.height}px;object-fit:cover;" />`
      : "") +
    (photoSide === "left"
      ? `<div style="display:flex;position:absolute;top:0;left:0;width:${photoW}px;height:${Math.round(frame.height * 0.24)}px;background:linear-gradient(180deg, rgba(${sr},${sg},${sb},0.64) 0%, rgba(${sr},${sg},${sb},0) 100%);"></div>`
      : "") +
    `</div>`;

  const borderSide = photoSide === "left" ? `border-left:5px solid ${kit.accent};` : `border-right:5px solid ${kit.accent};`;
  const textCol =
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${panelW}px;height:${frame.height}px;background:${surface.bg};${borderSide}padding:${frame.padTop}px ${padRight}px ${frame.padBottom}px ${padLeft}px;">` +
    `<div style="display:flex;flex-direction:row;justify-content:${photoSide === "right" ? "flex-end" : "space-between"};align-items:center;height:${topClear}px;width:${textW}px;">` +
    (counter
      ? `<div style="font-family:${kit.bodyFont};font-size:18px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:${surface.muted};">${esc(counter)}</div>`
      : `<div style="display:flex;width:1px;height:1px;"></div>`) +
    `</div>` +
    `<div style="display:flex;flex-direction:column;justify-content:center;flex:1;width:${textW}px;padding:16px 0;">` +
    `<div style="display:flex;width:72px;height:4px;background:${kit.accent};margin-bottom:22px;"></div>` +
    (spec.kicker
      ? `<div style="font-family:${kit.bodyFont};font-size:18px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${surface.muted};margin-bottom:14px;">${esc(spec.kicker)}</div>`
      : "") +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: textW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.45;color:${surface.bodyInk};margin-top:22px;width:${textW}px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${textW}px;padding-top:18px;border-top:1.5px solid ${surface.rule};">` +
    `<div style="font-family:${kit.bodyFont};font-size:18px;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;color:${surface.ink};">${esc(footR)}</div>` +
    `</div>` +
    `</div>`;

  return (
    `<div style="display:flex;flex-direction:row;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};overflow:hidden;font-family:${kit.bodyFont};">` +
    (photoSide === "left" ? photoCol + textCol : textCol + photoCol) +
    `</div>`
  );
}

/** 6. Pure Typographic Statement Poster (NO photo): massive bold display type on signature / dark / paper! */
function compileEditorialStatementCover(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isSingle);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle);

  const defaultGround = kit.signatureGround ? "signature" : "dark";
  const surface = resolveSurface(kit, spec.ground, defaultGround);

  const displayBase = kit.displayFont === "Anton" ? 124 : 92;
  const bodySize = Math.round(32 * frame.scaleY);

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:24px 0;">` +
    `<div style="display:flex;width:120px;height:5px;background:${kit.accent};margin-bottom:32px;"></div>` +
    (spec.kicker
      ? `<div style="font-family:${kit.bodyFont};font-size:20px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${surface.muted};margin-bottom:20px;">${esc(spec.kicker)}</div>`
      : "") +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: displayBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.45;color:${surface.bodyInk};margin-top:34px;width:${Math.min(frame.innerW, 840)}px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: !isSingle,
      highlightLeft: isSingle,
      uppercase: !isSingle,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

// ─── Interior / Body Archetypes ──────────────────────────────────────────────

/** 8. Giant Oversized Stat / Metric Hero (180-210px display number!). */
function compileBigStatCallout(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isSingle);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle);

  const surface = resolveSurface(kit, spec.ground, "dark");
  const statText = (spec.stat || spec.heading).trim();
  const statLen = statText.length;
  const statBase =
    statLen <= 4 ? 210 : statLen <= 7 ? 172 : statLen <= 11 ? 132 : 98;
  const statSize = Math.round(statBase * frame.scaleY);
  const statColor = surface.onDark
    ? kit.emphasisOnDark
    : surface.useUnderlineEmphasis
      ? kit.accentOnLight
      : surface.emphasis;

  const subTitle = spec.stat ? spec.heading : spec.accentLine || "";
  const bodySize = Math.round(31 * frame.scaleY);

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:18px 0;">` +
    `<div style="font-family:${kit.displayFont};font-size:${statSize}px;font-weight:${kit.displayWeight};line-height:0.94;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.04em"};${kit.displayUpper ? "text-transform:uppercase;" : ""}color:${statColor};">${esc(statText)}</div>` +
    (spec.statLabel
      ? `<div style="font-family:${kit.bodyFont};font-size:21px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${surface.muted};margin-top:16px;">${esc(spec.statLabel)}</div>`
      : "") +
    `<div style="display:flex;width:110px;height:4px;background:${kit.accent};margin-top:32px;margin-bottom:28px;"></div>` +
    (subTitle
      ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(42 * frame.scaleY)}px;font-weight:700;letter-spacing:-0.02em;line-height:1.18;color:${surface.ink};width:${frame.innerW}px;">${esc(subTitle)}</div>`
      : "") +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.46;color:${surface.bodyInk};margin-top:18px;width:${Math.min(frame.innerW, 860)}px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: !isSingle,
      highlightLeft: isSingle,
      uppercase: !isSingle,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

/** 9. 3-Tier Editorial Sandwich: Headline TOP + Edge-to-Edge Panoramic Photo Strip MIDDLE + Takeaway BOTTOM! */
function compilePhotoBandMiddle(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isSingle);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isSingle);
  const hasPhoto = opts.hasPhoto !== false;

  const surface = resolveSurface(kit, spec.ground, "light");
  const bandH = frame.isStory ? 420 : frame.isSquare ? 310 : 410;
  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 68 : 78) : frame.isSquare ? 50 : 58;
  const bodySize = Math.round(29 * frame.scaleY);

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};overflow:hidden;font-family:${kit.bodyFont};">` +
    `<div style="display:flex;flex-direction:column;padding:${frame.padTop}px ${frame.padX}px 22px ${frame.padX}px;width:${frame.width}px;">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;margin-top:20px;width:${frame.innerW}px;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    `</div>` +
    `</div>` +
    // Full-bleed panoramic strip bleeding off left and right edges!
    (hasPhoto
      ? `<div style="display:flex;width:${frame.width}px;height:${bandH}px;overflow:hidden;border-top:3px solid ${kit.accent};border-bottom:3px solid ${kit.accent};">` +
        `<img src="${PHOTO_TOKEN}" style="width:${frame.width}px;height:${bandH}px;object-fit:cover;" />` +
        `</div>`
      : `<div style="display:flex;width:${frame.width}px;height:4px;background:${kit.accent};"></div>`) +
    `<div style="display:flex;flex-direction:column;justify-content:space-between;flex:1;padding:28px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;width:${frame.width}px;">` +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.45;color:${surface.bodyInk};width:${frame.innerW}px;">${esc(spec.body)}</div>`
      : `<div style="display:flex;width:1px;height:1px;"></div>`) +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: !isSingle,
      highlightLeft: isSingle,
      uppercase: !isSingle,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>` +
    `</div>`
  );
}

/** 10. Ultra-Quiet Editorial Pause Slide: borderless minimalist core insight with generous whitespace. */
function compilePullQuoteMinimal(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const defaultGround = kit.signatureGround ? "signature" : "light";
  const surface = resolveSurface(kit, spec.ground, defaultGround);
  const quoteText = spec.body ? `${spec.heading} ${spec.body}` : spec.heading;
  const statementSize = Math.round(
    (quoteText.length > 160 ? 38 : quoteText.length > 100 ? 44 : 52) * frame.scaleY,
  );

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:row;align-items:stretch;flex:1;padding:60px 0;width:${frame.innerW}px;">` +
    `<div style="display:flex;width:6px;background:${kit.accent};margin-right:38px;"></div>` +
    `<div style="display:flex;flex-direction:column;justify-content:center;width:${frame.innerW - 44}px;">` +
    (spec.kicker
      ? `<div style="font-family:${kit.bodyFont};font-size:19px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${surface.muted};margin-bottom:24px;">${esc(spec.kicker)}</div>`
      : "") +
    `<div style="font-family:${kit.bodyFont};font-size:${statementSize}px;font-weight:600;letter-spacing:-0.025em;line-height:1.3;color:${surface.ink};">${esc(spec.heading)}</div>` +
    (spec.accentLine
      ? `<div style="font-family:${kit.bodyFont};font-size:${statementSize}px;font-weight:600;letter-spacing:-0.025em;line-height:1.3;color:${surface.emphasis};margin-top:8px;">${esc(spec.accentLine)}</div>`
      : "") +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(30 * frame.scaleY)}px;font-weight:400;line-height:1.48;color:${surface.bodyInk};margin-top:28px;">${esc(spec.body)}</div>`
      : "") +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: true,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

/** 11. True 2-Column Side-by-Side Comparison Grid (Left vs Right!). */
function compileSideBySideCompare(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const surface = resolveSurface(kit, spec.ground, "light");
  const pair = (spec.items ?? []).slice(0, 2);
  const gap = 24;
  const colW = Math.floor((frame.innerW - gap) / 2);
  const colPad = 30;
  const colTextW = colW - colPad * 2;
  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 70 : 82) : frame.isSquare ? 52 : 62;

  const colsHtml = pair
    .map((item, idx) => {
      const isRight = idx === 1;
      const colBg = isRight ? kit.signatureGround ?? kit.darkGround : kit.cardLightBg;
      const isDarkCol = isRight && !kit.signatureGround;
      const ink = isRight
        ? kit.signatureGround
          ? kit.inkOnSignature
          : kit.inkOnDark
        : kit.inkOnLight;
      const bodyInk = isDarkCol ? rgba(kit.inkOnDark, 0.88) : ink;
      const topBar = isRight ? kit.accent : kit.inkOnLight;
      const labelText = item.label || (idx === 0 ? "OPTION 01" : "OPTION 02");
      const labelColor = isDarkCol ? kit.emphasisOnDark : kit.mutedOnLight;

      return (
        `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${colW}px;background:${colBg};border:1.5px solid ${isDarkCol ? rgba(kit.accent, 0.35) : rgba(kit.inkOnLight, 0.16)};border-top:7px solid ${topBar};padding:${colPad}px;">` +
        `<div style="display:flex;flex-direction:column;width:${colTextW}px;">` +
        `<div style="font-family:${kit.bodyFont};font-size:17px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${labelColor};margin-bottom:16px;">${esc(labelText)}</div>` +
        `<div style="font-family:${kit.bodyFont};font-size:${frame.isSquare ? 30 : 33}px;font-weight:700;letter-spacing:-0.02em;line-height:1.18;color:${ink};margin-bottom:18px;">${esc(item.title)}</div>` +
        `<div style="font-family:${kit.bodyFont};font-size:${frame.isSquare ? 24 : 27}px;font-weight:400;line-height:1.45;color:${bodyInk};">${esc(item.detail)}</div>` +
        `</div>` +
        (item.meta
          ? `<div style="font-family:${kit.bodyFont};font-size:22px;font-weight:700;color:${isDarkCol ? kit.emphasisOnDark : ink};padding-top:18px;margin-top:24px;border-top:1px solid ${rgba(ink, 0.2)};">${esc(item.meta)}</div>`
          : `<div style="display:flex;width:1px;height:1px;"></div>`) +
        `</div>`
      );
    })
    .join("");

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: true,
      ruleColor: kit.accent,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:18px 0;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    `<div style="display:flex;flex-direction:row;align-items:stretch;gap:${gap}px;margin-top:${frame.isSquare ? 24 : 36}px;width:${frame.innerW}px;">` +
    colsHtml +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: true,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

/** 12. Clean Numbered Rows (now supports light, dark, AND signature grounds!). */
function compileNumberedList(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const surface = resolveSurface(kit, spec.ground, "light");
  const numColor = surface.onDark
    ? kit.emphasisOnDark
    : surface.mode === "signature"
      ? surface.ink
      : kit.accentOnLight;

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
        `<div style="display:flex;flex-direction:row;align-items:flex-start;width:${frame.innerW}px;padding:${rowPadY}px 0;border-top:1.5px solid ${surface.rule};">` +
        `<div style="font-family:${kit.displayFont};font-size:${compact ? 42 : 48}px;font-weight:${kit.displayWeight};line-height:1;color:${numColor};width:${numW}px;margin-right:26px;padding-top:2px;">${esc(badge)}</div>` +
        `<div style="display:flex;flex-direction:column;width:${textColW}px;">` +
        `<div style="font-family:${kit.bodyFont};font-size:${termSize}px;font-weight:700;letter-spacing:-0.01em;line-height:1.22;color:${surface.ink};margin-bottom:8px;">${esc(item.title)}</div>` +
        `<div style="font-family:${kit.bodyFont};font-size:${detailSize}px;font-weight:400;line-height:1.42;color:${surface.bodyInk};">${esc(item.detail)}</div>` +
        `</div>` +
        `</div>`
      );
    })
    .join("");

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: true,
      ruleColor: surface.onDark ? kit.ruleOnDark : surface.ink,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:space-between;padding:${compact ? 24 : 34}px 0 ${compact ? 14 : 22}px 0;width:${frame.innerW}px;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:space-around;margin-top:${compact ? 16 : 24}px;width:${frame.innerW}px;">` +
    rowsHtml +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: true,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

/** 13. Stacked Contrasting Feature Cards. */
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
      const isSecond = idx % 2 === 1;
      const cardBg = isSecond ? kit.signatureGround ?? kit.darkGround : kit.cardLightBg;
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

/** 14. Editorial Deep-Dive + Highlighted Callout Box. */
function compileDossierCallout(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const surface = resolveSurface(kit, spec.ground, "light");
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, false);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, false);

  const headBase = kit.displayFont === "Anton" ? 90 : 70;
  const bodySize = Math.round(31 * frame.scaleY);

  const calloutBg = surface.onDark
    ? rgba(kit.inkOnDark, 0.07)
    : surface.mode === "signature"
      ? kit.cardLightBg
      : kit.signatureGround ?? kit.cardLightBg;
  const calloutInk = surface.onDark
    ? kit.inkOnDark
    : surface.mode === "signature"
      ? kit.inkOnLight
      : kit.signatureGround
        ? kit.inkOnSignature
        : kit.inkOnLight;
  const calloutTitleColor = surface.onDark ? kit.emphasisOnDark : calloutInk;

  const calloutHtml = spec.callout?.body
    ? `<div style="display:flex;flex-direction:column;gap:10px;width:${frame.innerW}px;background:${calloutBg};border:1.5px solid ${surface.onDark ? rgba(kit.accent, 0.45) : rgba(kit.inkOnLight, 0.16)};border-left:7px solid ${kit.accent};padding:32px 36px;margin-top:34px;">` +
      (spec.callout.title
        ? `<div style="font-family:${kit.bodyFont};font-size:28px;font-weight:700;line-height:1.3;color:${calloutTitleColor};">${esc(spec.callout.title)}</div>`
        : "") +
      `<div style="font-family:${kit.bodyFont};font-size:28px;font-weight:400;line-height:1.45;color:${calloutInk};">${esc(spec.callout.body)}</div>` +
      `</div>`
    : "";

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: true,
      ruleColor: surface.onDark ? kit.ruleOnDark : kit.accent,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:24px 0;">` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    `<div style="display:flex;width:96px;height:4px;background:${kit.accent};margin-top:28px;margin-bottom:28px;"></div>` +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.48;color:${surface.bodyInk};width:${frame.innerW}px;">${esc(spec.body)}</div>`
      : "") +
    calloutHtml +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: true,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

/** 15. Real 5-Star Google Review Spotlight. */
function compileReviewSpotlight(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const surface = resolveSurface(kit, spec.ground, "dark");
  const starColor = surface.onDark ? kit.emphasisOnDark : kit.accentOnLight;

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
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker || source,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:24px 0;">` +
    `<div style="font-family:${kit.bodyFont};font-size:34px;letter-spacing:0.16em;color:${starColor};margin-bottom:26px;">${stars}</div>` +
    (spec.heading && spec.review?.quote
      ? `<div style="font-family:${kit.displayFont};font-size:${Math.round((kit.displayFont === "Anton" ? 56 : 44) * frame.scaleY)}px;font-weight:${kit.headlineWeight};line-height:1.06;${kit.displayUpper ? "text-transform:uppercase;" : ""}color:${surface.emphasis};margin-bottom:24px;">${esc(spec.heading)}</div>`
      : "") +
    `<div style="font-family:${kit.bodyFont};font-size:${quoteSize}px;font-weight:500;line-height:1.42;letter-spacing:-0.015em;color:${surface.ink};width:${frame.innerW}px;">&ldquo;${esc(quote)}&rdquo;</div>` +
    `<div style="display:flex;width:88px;height:4px;background:${kit.accent};margin-top:34px;margin-bottom:22px;"></div>` +
    `<div style="font-family:${kit.bodyFont};font-size:28px;font-weight:700;color:${surface.ink};">${esc(reviewer)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:21px;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:${surface.muted};margin-top:6px;">${esc(source)}</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightRight: true,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.muted,
      rightColorOverride: surface.ink,
    }) +
    `</div>`
  );
}

/** 16. Split Myth vs Reality Panels. */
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

/** 17. Opening Hours / Schedule Grid. */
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

// ─── Closing / CTA Archetypes ────────────────────────────────────────────────

/** 18. Dark ground + bordered landscape photo + headline + CTA box / signature footer band. */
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

/** 19. Pure Typographic Closing Card on full Signature or Dark ground (NO photo — bold CTA pill!). */
function compileBoldCtaCard(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, true);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, true);

  const defaultGround = kit.signatureGround ? "signature" : "dark";
  const surface = resolveSurface(kit, spec.ground, defaultGround);
  const headBase = kit.displayFont === "Anton" ? 112 : 84;
  const bodySize = Math.round(31 * frame.scaleY);

  // Contrasting solid action button/pill block
  const pillBg = surface.onDark ? kit.emphasisOnDark : kit.darkGround;
  const pillInk = surface.onDark
    ? contrastRatio(kit.darkGround, pillBg) >= 4.5
      ? kit.darkGround
      : "#111111"
    : kit.inkOnDark;
  const actionLabel = spec.callout?.title || spec.callout?.body || "Book your session";
  const actionDetail = spec.callout?.title ? spec.callout?.body : spec.callout?.sub || "";

  return (
    `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${frame.width}px;height:${frame.height}px;background:${surface.bg};padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;font-family:${kit.bodyFont};">` +
    renderTopBar({
      frame,
      kit,
      onDark: surface.onDark,
      counter,
      kicker: spec.kicker,
      showRule: false,
      counterColor: surface.muted,
    }) +
    `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${frame.innerW}px;padding:20px 0;">` +
    `<div style="display:flex;width:110px;height:5px;background:${kit.accent};margin-bottom:30px;"></div>` +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: surface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: frame.innerW,
      mainColorOverride: surface.ink,
      emphasisColorOverride: surface.emphasis,
      useUnderlineOverride: surface.useUnderlineEmphasis,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.45;color:${surface.bodyInk};margin-top:26px;width:${Math.min(frame.innerW, 840)}px;">${esc(spec.body)}</div>`
      : "") +
    `<div style="display:flex;flex-direction:column;align-items:flex-start;margin-top:38px;gap:16px;width:${frame.innerW}px;">` +
    `<div style="display:flex;background:${pillBg};padding:22px 36px;">` +
    `<div style="font-family:${kit.bodyFont};font-size:27px;font-weight:700;letter-spacing:-0.01em;color:${pillInk};">${esc(actionLabel)}</div>` +
    `</div>` +
    (actionDetail
      ? `<div style="font-family:${kit.bodyFont};font-size:26px;font-weight:500;line-height:1.4;color:${surface.ink};">${esc(actionDetail)}</div>`
      : "") +
    `</div>` +
    `</div>` +
    renderFooterBar({
      frame,
      kit,
      onDark: surface.onDark,
      left: footL,
      right: footR,
      highlightLeft: true,
      highlightRight: false,
      uppercase: false,
      borderColorOverride: surface.rule,
      leftColorOverride: surface.ink,
      rightColorOverride: surface.muted,
    }) +
    `</div>`
  );
}

/** 20. Full-Bleed Photo + Floating Solid Brand-Colour Card over the lower half! */
function compilePhotoOverlayCta(
  spec: ArchetypeSlideSpec,
  kit: BrandKitPalette,
  frame: FrameMetrics,
  opts: CompileArchetypeOptions,
): string {
  const isSingle = opts.slideCount === 1;
  const isClosing = opts.slideIndex === opts.slideCount - 1;
  const counter = counterLabel(opts.slideIndex, opts.slideCount);
  const footL = spec.footerLeft ?? defaultFooterLeft(opts.brand, isClosing || isSingle);
  const footR = spec.footerRight ?? defaultFooterRight(opts.brand, opts.slideIndex, opts.slideCount, isClosing || isSingle);
  const hasPhoto = opts.hasPhoto !== false;
  const [sr, sg, sb] = kit.scrimRgb;

  const cardSurface = resolveSurface(kit, spec.ground, kit.signatureGround ? "signature" : "light");
  const cardPadX = 44;
  const cardPadY = frame.isSquare ? 32 : 40;
  const cardInnerW = frame.innerW - cardPadX * 2;
  const headBase = kit.displayFont === "Anton" ? (frame.isSquare ? 68 : 78) : frame.isSquare ? 48 : 56;
  const bodySize = Math.round(27 * frame.scaleY);

  return (
    `<div style="display:flex;position:relative;width:${frame.width}px;height:${frame.height}px;background:${kit.darkGround};overflow:hidden;font-family:${kit.bodyFont};">` +
    (hasPhoto
      ? `<img src="${PHOTO_TOKEN}" style="position:absolute;top:0;left:0;width:${frame.width}px;height:${frame.height}px;object-fit:cover;" />`
      : "") +
    `<div style="display:flex;position:absolute;top:0;left:0;width:${frame.width}px;height:${frame.height}px;background:linear-gradient(180deg, rgba(${sr},${sg},${sb},0.65) 0%, rgba(${sr},${sg},${sb},0.12) 38%, rgba(${sr},${sg},${sb},0.42) 100%);"></div>` +
    `<div style="display:flex;flex-direction:column;justify-content:space-between;position:relative;width:${frame.width}px;height:${frame.height}px;padding:${frame.padTop}px ${frame.padX}px ${frame.padBottom}px ${frame.padX}px;">` +
    renderTopBar({ frame, kit, onDark: true, counter, showRule: false, counterColor: kit.inkOnDark }) +
    // Floating solid brand card anchored near the bottom
    `<div style="display:flex;flex-direction:column;width:${frame.innerW}px;background:${cardSurface.bg};border-top:6px solid ${kit.accent};padding:${cardPadY}px ${cardPadX}px;">` +
    (spec.kicker
      ? `<div style="font-family:${kit.bodyFont};font-size:18px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${cardSurface.muted};margin-bottom:12px;">${esc(spec.kicker)}</div>`
      : "") +
    renderHeadlineBlock({
      kit,
      heading: spec.heading,
      accentLine: spec.accentLine,
      onDark: cardSurface.onDark,
      baseSize: headBase,
      scaleY: frame.scaleY,
      maxWidth: cardInnerW,
      mainColorOverride: cardSurface.ink,
      emphasisColorOverride: cardSurface.emphasis,
      useUnderlineOverride: cardSurface.useUnderlineEmphasis,
    }) +
    (spec.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:400;line-height:1.44;color:${cardSurface.bodyInk};margin-top:16px;width:${cardInnerW}px;">${esc(spec.body)}</div>`
      : "") +
    (spec.callout?.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${bodySize}px;font-weight:600;line-height:1.4;color:${cardSurface.ink};margin-top:16px;width:${cardInnerW}px;">${esc(spec.callout.title ? `${spec.callout.title} ${spec.callout.body}` : spec.callout.body)}</div>`
      : "") +
    `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${cardInnerW}px;margin-top:24px;padding-top:18px;border-top:1.5px solid ${cardSurface.rule};">` +
    `<div style="font-family:${kit.bodyFont};font-size:20px;font-weight:700;color:${cardSurface.ink};">${esc(footL)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:20px;font-weight:500;color:${cardSurface.muted};">${esc(footR)}</div>` +
    `</div>` +
    `</div>` +
    `</div>` +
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
    case "split-hero-cover":
      return compileSplitHeroCover(spec, kit, frame, opts);
    case "top-headline-photo-cover":
      return compileTopHeadlinePhotoCover(spec, kit, frame, opts);
    case "inset-photo-editorial":
      return compileInsetPhotoEditorial(spec, kit, frame, opts);
    case "photo-side-split":
      return compilePhotoSideSplit(spec, kit, frame, opts);
    case "editorial-statement-cover":
      return compileEditorialStatementCover(spec, kit, frame, opts);
    case "big-stat-callout":
      return compileBigStatCallout(spec, kit, frame, opts);
    case "photo-band-middle":
      return compilePhotoBandMiddle(spec, kit, frame, opts);
    case "pull-quote-minimal":
      return compilePullQuoteMinimal(spec, kit, frame, opts);
    case "side-by-side-compare":
      return compileSideBySideCompare(spec, kit, frame, opts);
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
    case "bold-cta-card":
      return compileBoldCtaCard(spec, kit, frame, opts);
    case "photo-overlay-cta":
      return compilePhotoOverlayCta(spec, kit, frame, opts);
    default:
      return compileDossierCallout(spec, kit, frame, opts);
  }
}

/**
 * Concise menu of all 20 distinct archetypes for the AI creative director prompt.
 */
export function describeArchetypesForPrompt(hasPhotography: boolean): string {
  const photoTag = hasPhotography ? "[USES REAL PHOTO]" : "[DARK/BRAND GROUND]";
  return [
    "SLIDE ARCHETYPES (20 structurally distinct visual layouts — NEVER repeat the same archetype back-to-back, and vary grounds across dark / light / signature):",
    "",
    "COVER & SINGLE-POST HEROES:",
    `1. "photo-poster-cover" ${photoTag}: Full-bleed dark-scrimmed photo hero with big display heading + accentLine anchored low, crisp body lead, and swipe footer.`,
    `2. "split-hero-cover" ${photoTag}: Clean 50/50 horizontal split — bright un-scrimmed landscape photo on TOP, solid signature/light brand color panel on BOTTOM with heading + accentLine + body.`,
    `3. "top-headline-photo-cover" ${photoTag}: Inverted split — crisp solid brand panel on TOP with big heading + body, bright edge-to-edge photo filling the BOTTOM half.`,
    `4. "inset-photo-editorial" ${photoTag}: Luxury magazine page — warm paper/signature ground with a generous framed photo in the middle and bold editorial headline + body beneath.`,
    `5. "photo-side-split" ${photoTag}: Asymmetric vertical 46/54 side-by-side split — full-height photo on one side (set "photoSide": "left" or "right"), solid dark/signature panel on the other with stacked display headline + body.`,
    '6. "editorial-statement-cover" [NO PHOTO]: Pure typographic pattern-interrupt poster on signature, dark, or light ground — massive oversized display typography with bold accent bar and clean lead.',
    `7. "single-poster" ${photoTag}: Standalone 1-slide full-bleed photo poster with optional bordered callout box and contact footer.`,
    "",
    "INTERIOR / CONTENT SLIDES:",
    '8. "big-stat-callout" [NO PHOTO]: Giant 180-210px metric/number hero! Set "stat" (e.g. "8 MAX", "12 MIN", "60 SEC", "€50"), "statLabel" (short caps label), "heading" (short takeaway), and concise "body". Massive visual contrast in any carousel.',
    `9. "photo-band-middle" ${photoTag}: 3-tier editorial sandwich — crisp heading on TOP, full-bleed panoramic 1080px photo slicing edge-to-edge across the MIDDLE, concise body takeaway on BOTTOM.`,
    '10. "pull-quote-minimal" [NO PHOTO]: Ultra-quiet minimalist pause slide on signature/light/dark ground — vertical accent bar beside ONE memorable large sentence ("heading" + optional "accentLine"/"body"). Zero boxes or clutter.',
    '11. "side-by-side-compare" [NO PHOTO]: True 2-column LEFT vs RIGHT comparison cards using 2 entries in "items" ("label", "title", "detail", optional "meta"). Great for A vs B, Before vs After, or two options.',
    '12. "numbered-list" [NO PHOTO]: Clean light, dark, or signature ground with heading + accentLine and 3 (max 4) numbered rows in "items" ("title" + crisp 1-sentence "detail").',
    '13. "comparison-cards" [NO PHOTO]: Light ground with 2 (max 3) stacked contrasting horizontal cards in "items" ("title", optional "meta" like "60 min · €80", and concise "detail").',
    '14. "dossier-callout" [NO PHOTO]: Editorial deep-dive on light, dark, or signature ground with heading, accent rule, body, and bordered "callout" box ("title" + "body").',
    '15. "myth-vs-fact" [NO PHOTO]: Contrasting split panel opposing a common misconception ("mythFact.myth") with plain-spoken truth ("mythFact.fact").',
    '16. "review-spotlight" [NO PHOTO]: 5-star review card using "review" ("quote", "reviewer", "source", "rating"). ONLY use with a REAL Google review from the live business snapshot.',
    '17. "schedule-hours" [NO PHOTO]: Clean timetable / opening-hours grid with 3 to 6 "items" ("title" = day/date, "meta" = hours or "Closed") and signature footer band.',
    "",
    "CLOSING / CTA SLIDES:",
    `18. "framed-photo-cta" ${photoTag}: Dark ground with framed landscape photo, closing heading + accentLine, bordered CTA box / signature footer band.`,
    '19. "bold-cta-card" [NO PHOTO]: Pure typographic closing poster on signature or dark ground — huge CTA heading, high-contrast solid action button ("callout.title") + detail ("callout.body"), and contact footer.',
    `20. "photo-overlay-cta" ${photoTag}: Full-bleed moody photo with a crisp solid brand-colored floating card over the lower half carrying the closing heading, CTA, and contact line.`,
  ].join("\n");
}
