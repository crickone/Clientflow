import "server-only";

import path from "node:path";

import type { TranscriptWord } from "@/lib/ai/transcribe";
import {
  configFor,
  groupBroadcastLines,
  groupIntoPhrases,
  type AspectRatio,
  type CaptionConfig,
  type CaptionPhrase,
} from "@/lib/video/captionPhrases";
import {
  hexToAssBgr,
  hexToAssBgrWithAlpha,
  type CaptionStyleId,
} from "@/lib/video/styleModel";
import type { VideoBrandStyle } from "@/lib/video/brandStyle";

const BASE_COLOUR = "&H00FFFFFF&";

// Re-exported so existing server importers (render.ts, cards.ts) are unchanged.
export { configFor };
export type { AspectRatio, CaptionConfig };

export interface CaptionFont {
  /** ASS Fontname value (must match the font's family name as libass sees it). */
  name: string;
  /** Label shown in the UI dropdown. */
  label: string;
  /** Filename inside FONTS_DIR (or PUBLIC_FONTS_DIR when sourceDir === "public"), or null for system font. */
  file: string | null;
  /** Optional sibling weight files to stage alongside `file`. */
  extraFiles?: string[];
  /** Directory root for bundled font files (defaults to "app"). */
  sourceDir?: "app" | "public";
}

/**
 * Source of bundled font files copied into the work directory before render
 * so libass can find them via the `fontsdir` option.
 */
export const FONTS_DIR = path.join(process.cwd(), "src", "app", "fonts");

/** Public fonts directory holding static TTF weights (e.g. Inter). */
export const PUBLIC_FONTS_DIR = path.join(process.cwd(), "public", "fonts");

/**
 * The font picker exposed to the user. System fonts (Arial Black, Impact,
 * Helvetica Neue, Georgia) are resolved by libass from the OS; bundled
 * TTF/OTF fonts are copied alongside captions.ass at render time.
 */
export const CAPTION_FONTS: CaptionFont[] = [
  { name: "Arial Black", label: "Arial Black (default)", file: null },
  { name: "Impact", label: "Impact", file: null },
  { name: "Helvetica Neue", label: "Helvetica Neue", file: null },
  { name: "Georgia", label: "Georgia (Editorial)", file: null },
  {
    name: "Inter",
    label: "Inter (Clean Sans)",
    file: "Inter-700.ttf",
    extraFiles: ["Inter-400.ttf", "Inter-500.ttf", "Inter-600.ttf"],
    sourceDir: "public",
  },
  {
    name: "Clash Display Variable",
    label: "Clash Display (Modern)",
    file: "ClashDisplay-Variable.ttf",
    sourceDir: "app",
  },
  { name: "Nebula", label: "Nebula (Brand)", file: "Nebula-Regular.otf", sourceDir: "app" },
  {
    name: "Nebula Hollow",
    label: "Nebula Hollow (Outline)",
    file: "Nebula-Hollow.otf",
    sourceDir: "app",
  },
];

export function findFont(name: string | null | undefined): CaptionFont {
  if (!name) return CAPTION_FONTS[0];
  return CAPTION_FONTS.find((f) => f.name === name) ?? CAPTION_FONTS[0];
}

/** Return absolute paths to every bundled font file that should be staged into `workDir`. */
export function captionFontSourcePaths(font: CaptionFont): string[] {
  if (!font.file) return [];
  const root = font.sourceDir === "public" ? PUBLIC_FONTS_DIR : FONTS_DIR;
  const files = [font.file, ...(font.extraFiles ?? [])];
  return files.map((f) => path.join(root, f));
}

function toAssTime(seconds: number): string {
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(Math.floor(s)).padStart(
    2,
    "0",
  )}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(input: string): string {
  return input
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\r?\n/g, " ")
    .trim();
}

export interface BuildAssOptions {
  style?: CaptionStyleId;
  accentHex?: string | null;
  brandStyle?: VideoBrandStyle | null;
}

/** ASS `[V4+ Styles]` colour value (`&HAABBGGRR` with no trailing `&`). */
function styleAssColour(
  hex: string | null | undefined,
  alphaHex = "00",
  fallback = "#ffffff",
): string {
  return hexToAssBgrWithAlpha(hex, alphaHex, fallback).replace(/&$/, "");
}

function styleDefinitionLine(
  style: CaptionStyleId,
  fontName: string,
  cfg: CaptionConfig,
  brandStyle?: VideoBrandStyle | null,
): { styleName: string; line: string } {
  switch (style) {
    case "brand": {
      const isLightEditorial = Boolean(brandStyle?.isLightEditorial);
      if (isLightEditorial) {
        // Sleek editorial caption: refined Inter, sentence case, soft warm-Plaster
        // upcoming words (~66% opacity) gliding smoothly into crisp 100% brand
        // highlight and settling cleanly at ~94% Plaster over the smooth scrim.
        const size = Math.round(cfg.fontSize * 0.58);
        const marginV = Math.round(cfg.marginVBottom * 0.72);
        const upcomingBase = styleAssColour(brandStyle?.surfaceHex ?? "#f2f3ed", "56", "#f2f3ed");
        return {
          styleName: "BrandEditorial",
          line: `Style: BrandEditorial,${fontName},${size},${upcomingBase},${upcomingBase},&H72000000,&H96000000,1,0,0,0,100,100,0.4,0,1,1.0,2.4,2,72,72,${marginV},1`,
        };
      }
      // Sleek dark/athletic brand caption: tight crisp uppercase, refined shadow
      // (no bloated 8px comic stroke), clean muted chalk popping to brand accent.
      const size = Math.round(cfg.fontSize * 0.72);
      const marginV = Math.round(cfg.marginVBottom * 0.82);
      const upcomingChalk = styleAssColour(brandStyle?.inkHex ?? "#ffffff", "38", "#ffffff");
      return {
        styleName: "BrandBold",
        line: `Style: BrandBold,${fontName},${size},${upcomingChalk},${upcomingChalk},&H54000000,&H8C000000,1,0,0,0,100,100,0.6,0,1,2.0,3.0,2,56,56,${marginV},1`,
      };
    }
    case "editorial_minimal": {
      const size = Math.round(cfg.fontSize * 0.62);
      const marginV = Math.round(cfg.marginVBottom * 0.72);
      return {
        styleName: "Editorial",
        line: `Style: Editorial,${fontName},${size},&H00FFFFFF,&H00FFFFFF,&H78000000,&H96000000,0,0,0,0,100,100,1.0,0,1,1.4,2.8,2,64,64,${marginV},1`,
      };
    }
    case "pill_box": {
      const size = Math.round(cfg.fontSize * 0.84);
      // BorderStyle=3 draws an opaque box behind the text using OutlineColour/BackColour
      // with padding controlled by Outline.
      return {
        styleName: "Pill",
        line: `Style: Pill,${fontName},${size},&H00FFFFFF,&H00FFFFFF,&H70000000,&H70000000,1,0,0,0,100,100,0,0,3,10,0,2,50,50,${cfg.marginVBottom},1`,
      };
    }
    case "clean_lower": {
      const size = Math.round(cfg.fontSize * 0.56);
      const marginV = Math.round(cfg.marginVBottom * 0.45);
      return {
        styleName: "Lower",
        line: `Style: Lower,${fontName},${size},&H00FFFFFF,&H00FFFFFF,&H60000000,&H60000000,0,0,0,0,100,100,0.5,0,3,10,0,2,70,70,${marginV},1`,
      };
    }
    case "bold_highlight":
    case "none":
    default:
      return {
        styleName: "Pop",
        line: `Style: Pop,${fontName},${cfg.fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,8,2,2,40,40,${cfg.marginVBottom},1`,
      };
  }
}

/**
 * Build an ASS subtitle track in the chosen caption style, coloured with the
 * tenant's live brand accent (or user override) rather than a hardcoded hue.
 *
 * Styles:
 * - `bold_highlight`: ALL CAPS pop-in with active-word accent scale pop.
 * - `editorial_minimal`: Sentence case, refined lighter weight, gentle accent tint.
 * - `pill_box`: Dark translucent box (`BorderStyle=3`, `Outline=10`), ALL CAPS, accent pop.
 * - `clean_lower`: Compact lower-third 1-2 line broadcast subtitle bar.
 * - `none`: Valid empty-dialogue ASS document.
 */
export function buildAssCaptions(
  words: TranscriptWord[],
  cfg: CaptionConfig,
  fontName: string = "Arial Black",
  opts: BuildAssOptions = {},
): string {
  const style: CaptionStyleId = opts.style ?? "brand";
  const brandStyle = opts.brandStyle ?? null;
  const accentAss = hexToAssBgr(
    opts.accentHex ?? brandStyle?.captionAccentHex,
    "#ff6a32",
  );
  const { styleName, line: styleLine } = styleDefinitionLine(
    style,
    fontName,
    cfg,
    brandStyle,
  );

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${cfg.width}`,
    `PlayResY: ${cfg.height}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    styleLine,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  if (style === "none") {
    return [...header, ""].join("\n");
  }

  const phrases =
    style === "clean_lower" ? groupBroadcastLines(words) : groupIntoPhrases(words);
  const events: string[] = [];

  for (let i = 0; i < phrases.length; i++) {
    const p = phrases[i];
    const next = phrases[i + 1];
    const start = p.start;
    const naturalEnd = next ? next.start : p.end + 0.25;
    const end = Math.max(naturalEnd, start + 0.2);

    const rawText = escapeAssText(p.text);
    if (!rawText) continue;

    let prefix = "";
    let body = "";
    if (style === "brand") {
      const isLightEditorial = Boolean(brandStyle?.isLightEditorial);
      if (isLightEditorial) {
        // Calm editorial glide: upcoming words sit softly in warm Plaster (~66%),
        // active word illuminates to 100% opaque Sage/Plaster highlight, then
        // settles cleanly at ~94% opaque warm Plaster.
        const crispActive = hexToAssBgr(
          opts.accentHex ?? brandStyle?.captionAccentHex ?? "#f2f3ed",
          "#f2f3ed",
        );
        prefix = "{\\fad(120,120)\\blur0.8}";
        body = buildWordHighlightBody(p, start, crispActive, {
          uppercase: false,
          scalePop: false,
          activeAlphaHex: "00",
          spokenColour: hexToAssBgr(brandStyle?.surfaceHex ?? "#f2f3ed", "#f2f3ed"),
          spokenAlphaHex: "10",
        });
      } else {
        // Sleek modern athletic caption: tight uppercase Chalk gliding into 100%
        // brand accent with restrained 1.05x lift, settling to 96% Chalk.
        prefix = "{\\fad(70,70)\\blur0.5}";
        body = buildWordHighlightBody(p, start, accentAss, {
          uppercase: true,
          scalePop: true,
          scalePct: 105,
          activeAlphaHex: "00",
          spokenColour: hexToAssBgr(brandStyle?.inkHex ?? "#ffffff", "#ffffff"),
          spokenAlphaHex: "0A",
        });
      }
    } else if (style === "bold_highlight") {
      prefix =
        "{\\fad(40,60)\\fscx80\\fscy80\\t(0,80,\\fscx112\\fscy112)\\t(80,180,\\fscx100\\fscy100)}";
      body = buildWordHighlightBody(p, start, accentAss, {
        uppercase: true,
        scalePop: true,
      });
    } else if (style === "pill_box") {
      prefix = "{\\fad(50,50)}";
      body = buildWordHighlightBody(p, start, accentAss, {
        uppercase: true,
        scalePop: false,
      });
    } else if (style === "editorial_minimal") {
      prefix = "{\\fad(90,90)}";
      body = buildWordHighlightBody(p, start, accentAss, {
        uppercase: false,
        scalePop: false,
      });
    } else {
      // clean_lower: calm broadcast lower-third bar, sentence case, no flash.
      prefix = "{\\fad(60,60)}";
      body = rawText;
    }

    events.push(
      `Dialogue: 0,${toAssTime(start)},${toAssTime(end)},${styleName},,0,0,0,,${prefix}${body}`,
    );
  }

  return [...header, ...events, ""].join("\n");
}

function buildWordHighlightBody(
  phrase: CaptionPhrase,
  dialogueStart: number,
  accentAss: string,
  opts: {
    uppercase: boolean;
    scalePop: boolean;
    scalePct?: number;
    baseColour?: string;
    spokenColour?: string;
    /** Optional inline ASS alpha hex ("00" opaque .. "FF" transparent) for active word. */
    activeAlphaHex?: string;
    /** Optional inline ASS alpha hex for word after it finishes speaking. */
    spokenAlphaHex?: string;
  },
): string {
  const formatWord = (s: string) => {
    const escaped = escapeAssText(s);
    return opts.uppercase ? escaped.toUpperCase() : escaped;
  };
  if (!phrase.words || phrase.words.length === 0) {
    return formatWord(phrase.text);
  }
  const restColour = opts.spokenColour ?? opts.baseColour ?? BASE_COLOUR;
  const activeAlpha = opts.activeAlphaHex ? `\\1a&H${opts.activeAlphaHex}&` : "";
  const spokenAlpha = opts.spokenAlphaHex ? `\\1a&H${opts.spokenAlphaHex}&` : "";
  const pop = opts.scalePct ?? 118;
  const off = (t: number) => Math.max(0, Math.round((t - dialogueStart) * 1000));
  const parts = phrase.words.map((w) => {
    const word = formatWord(w.text);
    if (!word) return "";
    const on = off(w.start);
    const done = Math.max(on + 60, off(w.end));
    if (opts.scalePop) {
      return (
        `{\\t(${on},${on + 60},\\1c${accentAss}${activeAlpha}\\fscx${pop}\\fscy${pop})` +
        `\\t(${done},${done + 80},\\1c${restColour}${spokenAlpha}\\fscx100\\fscy100)}${word}`
      );
    }
    return (
      `{\\t(${on},${on + 70},\\1c${accentAss}${activeAlpha})` +
      `\\t(${done},${done + 100},\\1c${restColour}${spokenAlpha})}${word}`
    );
  });
  return parts.filter(Boolean).join(" ");
}
