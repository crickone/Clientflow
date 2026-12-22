/**
 * Pure post-production style, look, audio, framing and motion-graphics model.
 *
 * Intentionally environment-agnostic (no `server-only`, no DB/Node imports) so
 * the browser live preview (`PreviewStage` / `Inspector`) and the server FFmpeg
 * renderer (`render.ts`) share the exact same defaults, presets, validation and
 * filter geometry.
 */

export type ColorGradeId =
  | "none"
  | "clean_clinical"
  | "warm_luxury"
  | "high_contrast_gym"
  | "natural_film"
  | "crisp_daylight";

export interface ColorGradePreset {
  id: ColorGradeId;
  label: string;
  description: string;
  /** FFmpeg video filter fragment (empty string for "none"). */
  ffmpegFilter: string;
  /** Matching browser CSS filter for live preview ("none" when ungraded). */
  cssFilter: string;
}

export const COLOR_GRADES: readonly ColorGradePreset[] = [
  {
    id: "none",
    label: "None",
    description: "Original camera colour with no grade applied.",
    ffmpegFilter: "",
    cssFilter: "none",
  },
  {
    id: "clean_clinical",
    label: "Clean Clinical",
    description: "Crisp bright editorial skin tones for clinics and recovery spaces.",
    ffmpegFilter:
      "eq=brightness=0.03:contrast=1.06:saturation=0.96,colorbalance=rs=-0.02:gs=0.01:bs=0.03,unsharp=3:3:0.35:3:3:0.0",
    cssFilter: "brightness(1.03) contrast(1.06) saturate(0.96) hue-rotate(-2deg)",
  },
  {
    id: "warm_luxury",
    label: "Warm Luxury",
    description: "Rich golden editorial grade with subtle vignette.",
    ffmpegFilter:
      "eq=brightness=0.02:contrast=1.08:saturation=1.08,colorbalance=rs=0.05:gs=0.02:bs=-0.04:rh=0.04:bh=-0.03,vignette=PI/6,unsharp=3:3:0.3:3:3:0.0",
    cssFilter: "brightness(1.02) contrast(1.08) saturate(1.08) sepia(0.12)",
  },
  {
    id: "high_contrast_gym",
    label: "High-Contrast Gym",
    description: "Punchy athletic contrast and sharp edge definition.",
    ffmpegFilter:
      "eq=contrast=1.15:saturation=1.12:brightness=-0.01,unsharp=5:5:0.5:3:3:0.0,vignette=PI/5",
    cssFilter: "brightness(0.99) contrast(1.15) saturate(1.12)",
  },
  {
    id: "natural_film",
    label: "Natural Film",
    description: "Soft lifted shadows with muted cinematic warmth.",
    ffmpegFilter:
      "eq=contrast=1.04:saturation=0.92:gamma=1.03,colorbalance=rs=0.03:gs=0.01:bs=-0.02:rm=0.02:bm=-0.02,vignette=PI/6",
    cssFilter: "brightness(1.02) contrast(1.04) saturate(0.92) sepia(0.06)",
  },
  {
    id: "crisp_daylight",
    label: "Crisp Daylight",
    description: "Clean vivid daylight lift with gentle sharpening.",
    ffmpegFilter:
      "eq=brightness=0.04:contrast=1.08:saturation=1.1,unsharp=3:3:0.4:3:3:0.0",
    cssFilter: "brightness(1.04) contrast(1.08) saturate(1.1)",
  },
] as const;

export const COLOR_GRADES_BY_ID: Record<ColorGradeId, ColorGradePreset> =
  COLOR_GRADES.reduce(
    (acc, preset) => {
      acc[preset.id] = preset;
      return acc;
    },
    {} as Record<ColorGradeId, ColorGradePreset>,
  );

const COLOR_GRADE_IDS = new Set<string>(COLOR_GRADES.map((g) => g.id));

export function isColorGradeId(v: unknown): v is ColorGradeId {
  return typeof v === "string" && COLOR_GRADE_IDS.has(v);
}

export function findColorGrade(id: string | null | undefined): ColorGradePreset {
  if (isColorGradeId(id)) return COLOR_GRADES_BY_ID[id];
  return COLOR_GRADES_BY_ID.none;
}

export type CaptionStyleId =
  | "brand"
  | "bold_highlight"
  | "editorial_minimal"
  | "pill_box"
  | "clean_lower"
  | "none";

export interface CaptionStyleMeta {
  id: CaptionStyleId;
  label: string;
  description: string;
}

export const CAPTION_STYLES: readonly CaptionStyleMeta[] = [
  {
    id: "brand",
    label: "Brand (Auto)",
    description:
      "Automatically matches your business design system — sleek typography, brand palette, and a subtle readability scrim.",
  },
  {
    id: "editorial_minimal",
    label: "Editorial Minimal",
    description: "Refined sentence-case typography with soft drop shadow.",
  },
  {
    id: "bold_highlight",
    label: "Bold Highlight",
    description: "Uppercase pop-in captions with the active word highlighted in brand accent.",
  },
  {
    id: "pill_box",
    label: "Pill Box",
    description: "Dark translucent backing box with accent highlight for bright backgrounds.",
  },
  {
    id: "clean_lower",
    label: "Clean Lower",
    description: "Compact lower-third broadcast subtitle bar.",
  },
  {
    id: "none",
    label: "Off",
    description: "No burned-in captions.",
  },
] as const;

const CAPTION_STYLE_IDS = new Set<string>(CAPTION_STYLES.map((s) => s.id));

export function isCaptionStyleId(v: unknown): v is CaptionStyleId {
  return typeof v === "string" && CAPTION_STYLE_IDS.has(v);
}

export type BrollTransitionId = "cut" | "dissolve";

export interface LowerThirdConfig {
  title: string;
  subtitle?: string;
  startSec: number;
  durationSec: number;
}

export interface EndCardConfig {
  enabled: boolean;
  headline: string;
  cta: string;
  contact: string;
  durationSec: number;
}

export interface VideoEditConfig {
  colorGrade: ColorGradeId;
  captionStyle: CaptionStyleId;
  /** Optional hex override like "#ff6a32"; null uses the tenant's live brand accent. */
  captionAccentHex: string | null;
  voiceEnhance: boolean;
  musicAutoDuck: boolean;
  punchInZoom: boolean;
  brollTransition: BrollTransitionId;
  hookTitle: string | null;
  hookDurationSec: number;
  lowerThird: LowerThirdConfig | null;
  endCard: EndCardConfig | null;
  /** Horizontal crop bias when reframing wider footage (-1 left .. 0 center .. +1 right). */
  cropOffsetX: number;
  /** When true, AI planning can reorder sentences hook-first and remove filler/retakes. */
  autoStoryCut?: boolean;
  /** When true (default), AI automatically pulls matching B-roll from the studio's library if the project has none. */
  autoPickLibraryBroll?: boolean;
  /** When true, renders a sleek brand-accent retention progress bar along the top edge. */
  progressBar?: boolean;
}

export const DEFAULT_VIDEO_EDIT_CONFIG: VideoEditConfig = {
  colorGrade: "none",
  captionStyle: "brand",
  captionAccentHex: null,
  voiceEnhance: true,
  musicAutoDuck: true,
  punchInZoom: true,
  brollTransition: "dissolve",
  hookTitle: null,
  hookDurationSec: 3,
  lowerThird: null,
  endCard: null,
  cropOffsetX: 0,
  autoStoryCut: false,
  autoPickLibraryBroll: true,
  progressBar: false,
};

export interface ClipVisionSummary {
  summary: string;
  tags: string[];
  bestStartSec: number;
  cropOffsetX?: number;
}

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Normalise a hex colour string to `#rrggbb`, or return null when invalid.
 */
export function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = HEX_COLOR_RE.exec(trimmed);
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  return `#${hex.toLowerCase()}`;
}

/**
 * Convert a CSS hex colour (`#RRGGBB` or `#RGB`) into ASS's `&H00BBGGRR&`
 * byte-reversed colour notation. Falls back cleanly when input is absent or
 * malformed.
 */
export function hexToAssBgr(
  hex: string | null | undefined,
  fallback = "#ff6a32",
): string {
  return hexToAssBgrWithAlpha(hex, "00", fallback);
}

/**
 * Convert a CSS hex colour (`#RRGGBB` or `#RGB`) into ASS `&HAA BB GG RR&`
 * notation (`00` = opaque, `FF` = transparent).
 */
export function hexToAssBgrWithAlpha(
  hex: string | null | undefined,
  alphaHex = "00",
  fallback = "#ffffff",
): string {
  const norm =
    normalizeHexColor(hex) ??
    normalizeHexColor(fallback) ??
    "#ffffff";
  const body = norm.slice(1).toUpperCase();
  const rr = body.slice(0, 2);
  const gg = body.slice(2, 4);
  const bb = body.slice(4, 6);
  const aa = alphaHex.toUpperCase().padStart(2, "0").slice(0, 2);
  return `&H${aa}${bb}${gg}${rr}&`;
}

/**
 * Alternating subtle zoom across jump-cut segments to disguise hard cuts.
 * Returns `1.0` on even segments, `1.08` on odd segments when `punchInZoom`
 * is enabled and there is more than one segment.
 */
export function segmentZoomFactor(
  segmentIndex: number,
  punchInZoom: boolean,
  segmentCount = 2,
): number {
  if (!punchInZoom || segmentCount <= 1) return 1.0;
  const idx = Number.isFinite(segmentIndex) ? Math.abs(Math.floor(segmentIndex)) : 0;
  return idx % 2 === 1 ? 1.08 : 1.0;
}

/**
 * FFmpeg horizontal `crop` x-offset expression for `crop=W:H:X:(ih-H)/2`.
 * `cropOffsetX` ranges from `-1` (left edge) through `0` (center) to `+1`
 * (right edge).
 */
export function cropXExpression(cropOffsetX: number): string {
  const clamped = clampNumber(cropOffsetX, -1, 1, 0);
  if (Math.abs(clamped) < 1e-4) return "(iw-ow)/2";
  const frac = (clamped + 1) / 2;
  return `(iw-ow)*${frac.toFixed(3)}`;
}

/**
 * Browser CSS `object-position` matching `cropXExpression(cropOffsetX)`.
 */
export function cropObjectPosition(cropOffsetX: number): string {
  const clamped = clampNumber(cropOffsetX, -1, 1, 0);
  const pct = ((clamped + 1) * 50).toFixed(1);
  return `${pct}% 50%`;
}

/**
 * Broadcast voice cleanup filter chain: high-pass rumble cut, FFT denoise,
 * gentle speech compression, and EBU R128 loudness normalisation (-14 LUFS).
 * Verified available in Railway Linux ffmpeg-static 7.0.2.
 */
export function voiceEnhanceFilterChain(): string {
  return "highpass=f=80,afftdn=nf=-25,acompressor=threshold=-18dB:ratio=3:attack=5:release=80:makeup=2,loudnorm=I=-14:TP=-1.5:LRA=11";
}

function clampNumber(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function normalizeLowerThird(raw: unknown): LowerThirdConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const title = cleanText(obj.title, 80);
  if (!title) return null;
  const subtitle = cleanText(obj.subtitle, 100);
  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    startSec: Number(clampNumber(obj.startSec, 0, 3600, 1.5).toFixed(2)),
    durationSec: Number(clampNumber(obj.durationSec, 1, 15, 4).toFixed(2)),
  };
}

function normalizeEndCard(raw: unknown): EndCardConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  return {
    enabled: Boolean(obj.enabled),
    headline: cleanText(obj.headline, 100),
    cta: cleanText(obj.cta, 50),
    contact: cleanText(obj.contact, 100),
    durationSec: Number(clampNumber(obj.durationSec, 1.5, 8, 3).toFixed(2)),
  };
}

/**
 * Validate and coerce any untrusted/partial input into a complete, safe
 * `VideoEditConfig`. Backwards-compatible when `raw` is null or undefined.
 */
export function normalizeVideoEditConfig(raw: unknown): VideoEditConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_VIDEO_EDIT_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const hookTitle = cleanText(obj.hookTitle, 120) || null;
  return {
    colorGrade: isColorGradeId(obj.colorGrade)
      ? obj.colorGrade
      : DEFAULT_VIDEO_EDIT_CONFIG.colorGrade,
    captionStyle: isCaptionStyleId(obj.captionStyle)
      ? obj.captionStyle
      : DEFAULT_VIDEO_EDIT_CONFIG.captionStyle,
    captionAccentHex: normalizeHexColor(obj.captionAccentHex),
    voiceEnhance:
      typeof obj.voiceEnhance === "boolean"
        ? obj.voiceEnhance
        : DEFAULT_VIDEO_EDIT_CONFIG.voiceEnhance,
    musicAutoDuck:
      typeof obj.musicAutoDuck === "boolean"
        ? obj.musicAutoDuck
        : DEFAULT_VIDEO_EDIT_CONFIG.musicAutoDuck,
    punchInZoom:
      typeof obj.punchInZoom === "boolean"
        ? obj.punchInZoom
        : DEFAULT_VIDEO_EDIT_CONFIG.punchInZoom,
    brollTransition:
      obj.brollTransition === "cut" || obj.brollTransition === "dissolve"
        ? obj.brollTransition
        : DEFAULT_VIDEO_EDIT_CONFIG.brollTransition,
    hookTitle,
    hookDurationSec: Number(
      clampNumber(obj.hookDurationSec, 1, 10, DEFAULT_VIDEO_EDIT_CONFIG.hookDurationSec).toFixed(2),
    ),
    lowerThird: normalizeLowerThird(obj.lowerThird),
    endCard: normalizeEndCard(obj.endCard),
    cropOffsetX: Number(clampNumber(obj.cropOffsetX, -1, 1, 0).toFixed(2)),
    autoStoryCut:
      typeof obj.autoStoryCut === "boolean"
        ? obj.autoStoryCut
        : DEFAULT_VIDEO_EDIT_CONFIG.autoStoryCut,
    autoPickLibraryBroll:
      typeof obj.autoPickLibraryBroll === "boolean"
        ? obj.autoPickLibraryBroll
        : DEFAULT_VIDEO_EDIT_CONFIG.autoPickLibraryBroll,
    progressBar:
      typeof obj.progressBar === "boolean"
        ? obj.progressBar
        : DEFAULT_VIDEO_EDIT_CONFIG.progressBar,
  };
}

/** Parse a stored `edit_config_json` column, returning safe defaults when null/corrupt. */
export function parseVideoEditConfig(json: string | null | undefined): VideoEditConfig {
  if (!json) return { ...DEFAULT_VIDEO_EDIT_CONFIG };
  try {
    return normalizeVideoEditConfig(JSON.parse(json));
  } catch {
    return { ...DEFAULT_VIDEO_EDIT_CONFIG };
  }
}

/** Parse a stored `video_assets.vision_summary` JSON column, or null when absent/invalid. */
export function parseVisionSummary(
  json: string | null | undefined,
): ClipVisionSummary | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    const summary = cleanText(raw.summary, 400);
    if (!summary) return null;
    const tags = Array.isArray(raw.tags)
      ? raw.tags
          .map((t) => cleanText(t, 40).toLowerCase())
          .filter(Boolean)
          .slice(0, 8)
      : [];
    const bestStartSec = Number(clampNumber(raw.bestStartSec, 0, 3600, 0).toFixed(2));
    const cropOffsetX =
      raw.cropOffsetX !== undefined && raw.cropOffsetX !== null
        ? Number(clampNumber(raw.cropOffsetX, -1, 1, 0).toFixed(2))
        : undefined;
    return {
      summary,
      tags,
      bestStartSec,
      ...(cropOffsetX !== undefined ? { cropOffsetX } : {}),
    };
  } catch {
    return null;
  }
}
