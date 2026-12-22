/**
 * Resolve a tenant's visual video identity (end card ground, hook banner
 * surface, ink colours, accent, caption highlight, fonts, default caption
 * style, and default colour grade) directly from their authored DesignSystem
 * first, falling back cleanly to Settings -> Appearance (`theme`) and venue
 * type when no DesignSystem is configured.
 *
 * Pure module (zero runtime imports) so both server rendering (`overlays.ts`,
 * `render.ts`, `libraryReel.ts`) and unit tests can share one source of truth.
 */

import type { DesignSystem } from "@/lib/design/parse";
import { contrastRatio, defaultTypeValue, relativeLuminance } from "@/lib/design/validate";
import {
  normalizeHexColor,
  type CaptionStyleId,
  type ColorGradeId,
} from "@/lib/video/styleModel";
import type { VenueType } from "@/lib/vocabulary";

export interface VideoBrandStyle {
  /** True when the brand's primary design ground is light (e.g. Optimal Health Plaster #f2f3ed). */
  isLightEditorial: boolean;
  /** Primary card & end-card ground hex. */
  surfaceHex: string;
  /** Secondary tonal ground / subtle band hex. */
  tintHex: string;
  /** Primary readable text colour on `surfaceHex`. */
  inkHex: string;
  /** Secondary/eyebrow text colour on `surfaceHex`. */
  mutedInkHex: string;
  /** Primary brand accent for hairlines, progress bar, and fills. */
  accentHex: string;
  /** Active-word caption tint on top of video footage (high-legibility, respects neverType). */
  captionAccentHex: string;
  /** Heading font family name (e.g. "Inter", "Playfair Display", "Anton"). */
  headingFont: string;
  /** Body / caption font family name (e.g. "Inter", "Manrope"). */
  bodyFont: string;
  /** Default caption treatment suited to the brand's editorial vs athletic character. */
  defaultCaptionStyle: CaptionStyleId;
  /** Default FFmpeg colour grade suited to the brand. */
  defaultColorGrade: ColorGradeId;
  /** Whether the tenant has an explicit DesignSystem driving this style. */
  fromDesignSystem: boolean;
}

function findValueHex(system: DesignSystem, key: string): string | null {
  return system.values.find((v) => v.key === key)?.hex ?? null;
}

function isLightHex(hex: string): boolean {
  const lum = relativeLuminance(hex);
  return !Number.isNaN(lum) && lum > 0.45;
}

/**
 * Pick a high-legibility caption highlight colour for dark-shadowed white
 * captions sitting over real video footage:
 * - Respects `system.rules.neverType` when a legible alternative exists (e.g.
 *   Optimal Health forbids Timber as text and has soft Sage #c7d2bb which
 *   reads cleanly on video!).
 * - Prefers bright/light-enough accents (>= 4.5:1 against near-black #111111)
 *   so active words pop cleanly without muddy dark text on footage.
 */
function resolveCaptionAccent(
  system: DesignSystem,
  accentHex: string,
  tintHex: string,
  isLightEditorial: boolean,
): string {
  const neverType = new Set(system.rules.neverType);
  const accentVal = system.values.find((v) => v.hex.toLowerCase() === accentHex.toLowerCase());
  const accentAllowedAsText = !accentVal || !neverType.has(accentVal.key);

  if (accentAllowedAsText) {
    const onDark = contrastRatio(accentHex, "#121212");
    if (!Number.isNaN(onDark) && onDark >= 4.2) {
      return accentHex;
    }
  }

  // Prefer the brand's signature secondary ground (e.g. Sage #c7d2bb for Optimal Health)
  // if it sits crisply over dark-shadowed footage.
  const tintOnDark = contrastRatio(tintHex, "#121212");
  if (!Number.isNaN(tintOnDark) && tintOnDark >= 5.0) {
    return tintHex;
  }

  // Fallback: any light non-reserved value with clean legibility over footage
  const lightCandidate = system.values.find(
    (v) =>
      v.role !== "reserved" &&
      !neverType.has(v.key) &&
      contrastRatio(v.hex, "#121212") >= 6.0,
  );
  if (lightCandidate) return lightCandidate.hex;

  return isLightEditorial ? "#e6ebe0" : accentHex;
}

export function resolveVideoBrandStyle(opts: {
  designSystem?: DesignSystem | null;
  theme?: { bg?: string | null; accent?: string | null; headingFont?: string | null } | null;
  venueType?: VenueType | string | null;
}): VideoBrandStyle {
  const { designSystem, theme, venueType } = opts;
  const isAthletic = venueType === "gym" || venueType === "gaa_club";

  if (designSystem) {
    // Sort grounds by share descending to identify the brand's primary & secondary grounds.
    const sortedGrounds = [...designSystem.grounds].sort((a, b) => b.share - a.share);
    const primaryGroundHex =
      (sortedGrounds[0] && findValueHex(designSystem, sortedGrounds[0].value)) ||
      designSystem.values.find((v) => v.role === "ground")?.hex ||
      "#101318";
    const secondaryGroundHex =
      (sortedGrounds[1] && findValueHex(designSystem, sortedGrounds[1].value)) ||
      primaryGroundHex;

    // For athletic/dark-poster styles with both dark and light grounds (e.g.
    // Inspire's Evidence: 50% paper / 50% black), prefer the dark poster ground
    // for video overlays & end cards; for calm/clinic/editorial systems whose
    // largest ground is light (e.g. Optimal Health's Sage Field: 50% plaster,
    // 33% sage, 17% ink), use their signature light editorial ground!
    const darkGround = sortedGrounds
      .map((g) => findValueHex(designSystem, g.value))
      .find((h): h is string => Boolean(h && !isLightHex(h)));
    const lightGround = sortedGrounds
      .map((g) => findValueHex(designSystem, g.value))
      .find((h): h is string => Boolean(h && isLightHex(h)));

    const isLightEditorial = isAthletic
      ? !darkGround && isLightHex(primaryGroundHex)
      : Boolean(lightGround && isLightHex(primaryGroundHex));

    const surfaceHex = isLightEditorial
      ? (lightGround ?? primaryGroundHex)
      : (darkGround ?? primaryGroundHex);

    const tintHex =
      sortedGrounds
        .map((g) => findValueHex(designSystem, g.value))
        .find((h): h is string => Boolean(h && h.toLowerCase() !== surfaceHex.toLowerCase())) ??
      secondaryGroundHex;

    const bestType = defaultTypeValue(designSystem, surfaceHex);
    const inkHex = bestType?.hex ?? (isLightEditorial ? "#1f1f1d" : "#ffffff");

    // Pick a secondary muted ink from the system's type values (e.g. Deep Green #5e6b4e on Plaster)
    const neverType = new Set(designSystem.rules.neverType);
    const secondaryType = designSystem.values.find(
      (v) =>
        v.role === "type" &&
        v.hex.toLowerCase() !== inkHex.toLowerCase() &&
        !neverType.has(v.key) &&
        contrastRatio(v.hex, surfaceHex) >= 4.0,
    );
    const mutedInkHex =
      secondaryType?.hex ?? (isLightEditorial ? "#595952" : "#b8bcc4");

    const accentHex =
      designSystem.values.find((v) => v.role === "accent")?.hex ??
      normalizeHexColor(theme?.accent) ??
      "#b0844f";

    const captionAccentHex = resolveCaptionAccent(
      designSystem,
      accentHex,
      tintHex,
      isLightEditorial,
    );

    const headingFont =
      !isLightEditorial && designSystem.altFont
        ? designSystem.altFont
        : designSystem.font;
    const bodyFont = designSystem.bodyFont ?? designSystem.font;

    const defaultCaptionStyle: CaptionStyleId = isLightEditorial
      ? "editorial_minimal"
      : isAthletic
        ? "bold_highlight"
        : "editorial_minimal";

    const defaultColorGrade: ColorGradeId = isAthletic
      ? "high_contrast_gym"
      : isLightEditorial
        ? "clean_clinical"
        : "natural_film";

    return {
      isLightEditorial,
      surfaceHex,
      tintHex,
      inkHex,
      mutedInkHex,
      accentHex,
      captionAccentHex,
      headingFont,
      bodyFont,
      defaultCaptionStyle,
      defaultColorGrade,
      fromDesignSystem: true,
    };
  }

  // Fallback when no DesignSystem is set yet
  const accentHex = normalizeHexColor(theme?.accent) ?? "#5b95ff";
  const headingFont = theme?.headingFont?.trim() || "Inter";
  return {
    isLightEditorial: false,
    surfaceHex: "#0d1016",
    tintHex: "#161b24",
    inkHex: "#ffffff",
    mutedInkHex: "#b4bac6",
    accentHex,
    captionAccentHex: accentHex,
    headingFont,
    bodyFont: "Inter",
    defaultCaptionStyle: isAthletic ? "bold_highlight" : "editorial_minimal",
    defaultColorGrade: isAthletic ? "high_contrast_gym" : "clean_clinical",
    fromDesignSystem: false,
  };
}
