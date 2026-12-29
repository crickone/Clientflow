// Pure theme model — no server-only imports, so both the server (layout
// injection) and the client (live theme toggle) can use it.
//
// Staff app chrome uses two hand-tuned ADONIS modes — Obsidian (dark, default)
// and Daylight (light) — paired with Clinical Cobalt as the single reserved
// brand accent. Customer-facing surfaces (client app /app, campaign landings,
// emails) pass a per-tenant `{ bg, accent, headingFont }` config through the
// custom derivation path in `resolveThemeVars`.

export type RadiusStyle = "sharp" | "balanced" | "rounded";

export interface ThemeConfig {
  bg: string; // page canvas hex, e.g. "#0B0C0E"
  accent: string; // accent hex, e.g. "#5B95FF"
  headingFont: string; // id from HEADING_FONTS below
  /** Optional body font id from BODY_FONTS below (defaults to Geist). */
  bodyFont?: string;
  /** Optional member-app corner style ("sharp" | "balanced" | "rounded"). */
  radiusStyle?: RadiusStyle;
  /** Set by `themeForMode` so staff chrome receives the hand-tuned mode table. */
  mode?: ThemeMode;
  /** Optional curated client-app preset id (see `CLIENT_APP_PRESETS`). */
  presetId?: string;
}

export interface ClientAppPreset {
  id: string;
  name: string;
  tagline: string;
  dark: boolean;
  bg: string;
  surface1: string;
  surface2: string;
  surface3: string;
  sidebarBg: string;
  fieldBg: string;
  fieldBgFocus: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  accent: string;
  accentHover: string;
  accentInk: string;
  accentContrast: string;
}

/**
 * Six hand-tuned perceptual tenant presets for the customer-facing client app
 * (`/app`), campaign landings, and client emails. Every surface ladder and
 * foreground ink pair is contrast-verified (WCAG AA >= 4.5:1) in `theme.test.ts`.
 */
export const CLIENT_APP_PRESETS: ClientAppPreset[] = [
  {
    id: "obsidian-performance",
    name: "Obsidian Performance",
    tagline: "Deep slate and cobalt for strength and athletic clubs",
    dark: true,
    bg: "#0B0C0E",
    surface1: "#131519",
    surface2: "#1A1D23",
    surface3: "#232730",
    sidebarBg: "#0E1013",
    fieldBg: "#171A20",
    fieldBgFocus: "#1E222A",
    textPrimary: "#F5F6F7",
    textSecondary: "#A4ABB5",
    textTertiary: "#7F8794",
    accent: "#5B95FF",
    accentHover: "#74A6FF",
    accentInk: "#88B4FF",
    accentContrast: "#071226",
  },
  {
    id: "warm-clinical",
    name: "Warm Clinical",
    tagline: "Ivory surfaces and deep teal for physio, recovery and longevity clinics",
    dark: false,
    bg: "#F6F4EF",
    surface1: "#FFFFFF",
    surface2: "#ECE8DF",
    surface3: "#E2DDD2",
    sidebarBg: "#F1EEE7",
    fieldBg: "#FFFFFF",
    fieldBgFocus: "#FFFFFF",
    textPrimary: "#141817",
    textSecondary: "#47514E",
    textTertiary: "#596461",
    accent: "#1F6E5C",
    accentHover: "#18594A",
    accentInk: "#17594A",
    accentContrast: "#FFFFFF",
  },
  {
    id: "botanical-wellness",
    name: "Botanical Wellness",
    tagline: "Deep pine and fresh mint for contrast studios, saunas and Pilates",
    dark: true,
    bg: "#0D1412",
    surface1: "#141F1C",
    surface2: "#1B2A26",
    surface3: "#243631",
    sidebarBg: "#101916",
    fieldBg: "#172420",
    fieldBgFocus: "#1E2F2A",
    textPrimary: "#F2F7F5",
    textSecondary: "#A5BAB2",
    textTertiary: "#88A198",
    accent: "#34D399",
    accentHover: "#52DFAA",
    accentInk: "#5EE6B4",
    accentContrast: "#062018",
  },
  {
    id: "editorial-light",
    name: "Editorial Light",
    tagline: "Warm alabaster and terracotta clay for boutique wellness studios",
    dark: false,
    bg: "#F7F5F2",
    surface1: "#FFFFFF",
    surface2: "#EFEAE3",
    surface3: "#E5DFD6",
    sidebarBg: "#F2EFE9",
    fieldBg: "#FFFFFF",
    fieldBgFocus: "#FFFFFF",
    textPrimary: "#181512",
    textSecondary: "#544C45",
    textTertiary: "#635A52",
    accent: "#B84B27",
    accentHover: "#9E3E1E",
    accentInk: "#9E3E1E",
    accentContrast: "#FFFFFF",
  },
  {
    id: "sage-field",
    name: "Sage Field",
    tagline: "Soft plaster and deep sage green for recovery and wellness clinics",
    dark: false,
    bg: "#F2F3ED",
    surface1: "#FFFFFF",
    surface2: "#E6ECE0",
    surface3: "#D8E2CE",
    sidebarBg: "#EBEEE6",
    fieldBg: "#FFFFFF",
    fieldBgFocus: "#FFFFFF",
    textPrimary: "#24231F",
    textSecondary: "#4A4E43",
    textTertiary: "#585E4F",
    accent: "#4E5B40",
    accentHover: "#3F4B33",
    accentInk: "#435036",
    accentContrast: "#FFFFFF",
  },
  {
    id: "athletic-carbon",
    name: "Athletic Carbon",
    tagline: "Carbon slate and solar copper for high-output training spaces",
    dark: true,
    bg: "#0D0F12",
    surface1: "#15181D",
    surface2: "#1D2128",
    surface3: "#262B34",
    sidebarBg: "#101318",
    fieldBg: "#181C22",
    fieldBgFocus: "#20252D",
    textPrimary: "#F5F6F8",
    textSecondary: "#A7AFBA",
    textTertiary: "#8993A1",
    accent: "#F0823E",
    accentHover: "#F5985E",
    accentInk: "#F6A16B",
    accentContrast: "#180C04",
  },
  {
    id: "monochrome-minimal",
    name: "Monochrome Minimal",
    tagline: "Quiet luxury obsidian and brushed silver for private member clubs",
    dark: true,
    bg: "#0A0A0B",
    surface1: "#141416",
    surface2: "#1C1C20",
    surface3: "#26262B",
    sidebarBg: "#0F0F11",
    fieldBg: "#17171A",
    fieldBgFocus: "#202024",
    textPrimary: "#FAFAFA",
    textSecondary: "#A8A8B2",
    textTertiary: "#8C8C98",
    accent: "#E4E4E7",
    accentHover: "#FFFFFF",
    accentInk: "#F4F4F5",
    accentContrast: "#0A0A0B",
  },
];

export function findClientAppPreset(id?: string | null): ClientAppPreset | null {
  if (!id) return null;
  return CLIENT_APP_PRESETS.find((p) => p.id === id) ?? null;
}

export function themeForPreset(
  presetId: string,
  opts?: { accent?: string; headingFont?: string },
): ThemeConfig {
  const preset = findClientAppPreset(presetId) ?? CLIENT_APP_PRESETS[0];
  return {
    bg: preset.bg,
    accent: opts?.accent && isHexColor(opts.accent) ? opts.accent : preset.accent,
    headingFont: opts?.headingFont ?? DEFAULT_HEADING_FONT,
    presetId: preset.id,
  };
}

/**
 * Selectable UI heading fonts. `cssVar` is the next/font CSS variable loaded on
 * the document (see app/fonts.ts). Choosing one repoints `--font-heading`.
 */
export const HEADING_FONTS: { id: string; label: string; cssVar: string }[] = [
  { id: "helvetica-now", label: "Geist (Default)", cssVar: "--font-display" },
  { id: "preon", label: "Preon (Adonis)", cssVar: "--font-preon" },
  { id: "space-grotesk", label: "Space Grotesk", cssVar: "--font-space-grotesk" },
  { id: "familjen", label: "Familjen Grotesk", cssVar: "--font-familjen" },
  { id: "bebas", label: "Bebas Neue", cssVar: "--font-bebas" },
  { id: "nebula", label: "Nebula", cssVar: "--font-nebula" },
  { id: "clash", label: "Clash Display", cssVar: "--font-clash" },
  { id: "playfair", label: "Playfair Display", cssVar: "--font-playfair" },
  { id: "manrope", label: "Manrope", cssVar: "--font-manrope" },
  { id: "inter", label: "Inter", cssVar: "--font-inter" },
];
export const DEFAULT_HEADING_FONT = "helvetica-now";

export const BODY_FONTS: { id: string; label: string; cssVar: string }[] = [
  { id: "geist", label: "Geist (Default)", cssVar: "--font-geist" },
  { id: "inter", label: "Inter", cssVar: "--font-inter" },
  { id: "manrope", label: "Manrope", cssVar: "--font-manrope" },
  { id: "hanken", label: "Hanken Grotesk", cssVar: "--font-hanken" },
];
export const DEFAULT_BODY_FONT = "geist";

export const CLIENT_APP_HEADING_FONTS: { id: string; label: string; sample: string; cssVar: string }[] = [
  { id: "clash", label: "Clash Display", sample: "ATHLETIC GEOMETRIC", cssVar: "--font-clash" },
  { id: "helvetica-now", label: "Geist", sample: "CLEAN MODERN", cssVar: "--font-geist" },
  { id: "playfair", label: "Playfair Display", sample: "EDITORIAL SERIF", cssVar: "--font-playfair" },
  { id: "bebas", label: "Bebas Neue", sample: "CONDENSED BOLD", cssVar: "--font-bebas" },
  { id: "space-grotesk", label: "Space Grotesk", sample: "SHARP TECH", cssVar: "--font-space-grotesk" },
  { id: "manrope", label: "Manrope", sample: "CONTEMPORARY", cssVar: "--font-manrope" },
  { id: "inter", label: "Inter", sample: "SWISS NEUTRAL", cssVar: "--font-inter" },
  { id: "familjen", label: "Familjen Grotesk", sample: "STUDIO GROTESQUE", cssVar: "--font-familjen" },
];

export const RADIUS_STYLES: { id: RadiusStyle; label: string; detail: string }[] = [
  { id: "sharp", label: "Sharp", detail: "Crisp 6-8px" },
  { id: "balanced", label: "Balanced", detail: "Grounded 8-10px" },
  { id: "rounded", label: "Soft", detail: "Smooth 12-16px" },
];

function headingCssVar(id: string): string {
  if (id === "helvetica-now") return "--font-geist";
  const f = HEADING_FONTS.find((x) => x.id === id) ?? HEADING_FONTS[0];
  return f.cssVar;
}

function bodyCssVar(id?: string): string {
  const f = BODY_FONTS.find((x) => x.id === id) ?? BODY_FONTS[0];
  return f.cssVar;
}

export const DEFAULT_THEME: ThemeConfig = {
  bg: "#000000",
  accent: "#5B95FF",
  headingFont: DEFAULT_HEADING_FONT,
};

/**
 * App Obsidian (OLED dark, default) / Cream (warm paper light) mode — persisted
 * per browser in the `ui-theme` cookie (read server-side in layout.tsx so SSR
 * matches on first paint) and mirrored onto `<html data-theme>`.
 */
export type ThemeMode = "dark" | "light";
export const THEME_MODE_COOKIE = "ui-theme";

export interface ThemeModeSummary {
  bg: string;
  ink: string;
  accent: string;
}

export const THEME_MODES: Record<ThemeMode, ThemeModeSummary> = {
  dark: { bg: "#000000", ink: "#F7F7F8", accent: "#5B95FF" },
  light: { bg: "#F3EFE8", ink: "#1D1C1A", accent: "#2563EB" },
};

/** Coerce an untrusted value (cookie / localStorage) to a mode; default Obsidian (dark). */
export function coerceThemeMode(v: unknown): ThemeMode {
  return v === "light" ? "light" : "dark";
}

/** The full ThemeConfig for an app chrome mode. */
export function themeForMode(
  mode: ThemeMode,
  headingFont: string = DEFAULT_HEADING_FONT,
): ThemeConfig {
  const m = THEME_MODES[mode];
  return { bg: m.bg, accent: m.accent, headingFont, mode };
}

/** Ready-made colour pairs for tenant customer-facing surfaces. */
export const THEME_PRESETS: { name: string; theme: { bg: string; accent: string } }[] = [
  { name: "Obsidian · Cobalt", theme: { bg: "#0B0C0E", accent: "#5B95FF" } },
  { name: "Warm Alabaster · Cobalt", theme: { bg: "#F6F5F2", accent: "#2563EB" } },
  { name: "Charcoal · Copper", theme: { bg: "#0C0D10", accent: "#F0823E" } },
  { name: "Charcoal · Gold", theme: { bg: "#0E0F12", accent: "#D4AF37" } },
  { name: "Ink · Violet", theme: { bg: "#0E0C16", accent: "#A366E6" } },
  { name: "Slate · Emerald", theme: { bg: "#0B1210", accent: "#2DD4BF" } },
  { name: "Onyx · Cyan", theme: { bg: "#08100F", accent: "#06B6D4" } },
  { name: "Espresso · Amber", theme: { bg: "#100B08", accent: "#F59E0B" } },
  { name: "Graphite · Rose", theme: { bg: "#0F0D0E", accent: "#F43F5E" } },
  { name: "Warm Sand · Terracotta", theme: { bg: "#F4F1EA", accent: "#C4622D" } },
];

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function isHexColor(v: unknown): v is string {
  return typeof v === "string" && HEX_RE.test(v.trim());
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

function parseHex(hex: string): RGB {
  let h = hex.trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function toHex({ r, g, b }: RGB): string {
  const c = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}
function mix(a: RGB, b: RGB, t: number): RGB {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}
const WHITE: RGB = { r: 255, g: 255, b: 255 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };
const DARK_INK: RGB = { r: 7, g: 18, b: 38 }; // #071226 — high-contrast ink on mid/light accents
function lighten(c: RGB, t: number) {
  return mix(c, WHITE, t);
}
function darken(c: RGB, t: number) {
  return mix(c, BLACK, t);
}
function rgba(c: RGB, a: number) {
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${a})`;
}
/** Perceived luminance 0..1 (sRGB relative). */
function luminance(c: RGB): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrastRatioRgb(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function headingFontStack(headingFont?: string): string {
  const id = headingFont ?? DEFAULT_HEADING_FONT;
  const fallback = id === "playfair" ? "Georgia, serif" : "var(--font-geist), sans-serif";
  return `var(${headingCssVar(id)}), ${fallback}`;
}

function bodyFontStack(bodyFont?: string): string {
  return `var(${bodyCssVar(bodyFont)}), var(--font-geist), system-ui, sans-serif`;
}

/** Hand-tuned ADONIS chrome palettes (Obsidian OLED dark + Cream paper light). */
function resolveModeVars(mode: ThemeMode, headingFont?: string): Array<[string, string]> {
  if (mode === "light") {
    return [
      ["--bg", "#F3EFE8"],
      ["--surface-1", "#FAF8F5"],
      ["--surface-2", "#EAE5DC"],
      ["--surface-3", "#E0D9CD"],
      ["--sidebar-bg", "#EEE9E0"],
      ["--grid", "rgba(29, 28, 26, 0.035)"],
      ["--hairline", "rgba(29, 28, 26, 0.08)"],
      ["--hairline-strong", "rgba(29, 28, 26, 0.17)"],
      ["--field-bg", "#FCFBF9"],
      ["--field-bg-focus", "#FFFFFF"],
      ["--field-border", "rgba(29, 28, 26, 0.16)"],
      ["--text-primary", "#1D1C1A"],
      ["--text-secondary", "#514E49"],
      ["--text-tertiary", "#5D5A54"],
      ["--accent", "#2563EB"],
      ["--accent-hover", "#1D4ED8"],
      ["--accent-ink", "#1D4ED8"],
      ["--accent-contrast", "#FFFFFF"],
      ["--accent-soft", "rgba(37, 99, 235, 0.09)"],
      ["--accent-ring", "rgba(37, 99, 235, 0.25)"],
      ["--accent-glow", "0 0 0 1px rgba(37, 99, 235, 0.24)"],
      ["--success", "#15803D"],
      ["--success-soft", "rgba(21, 128, 61, 0.10)"],
      ["--info", "#1D4ED8"],
      ["--info-soft", "rgba(29, 78, 216, 0.10)"],
      ["--warning", "#B45309"],
      ["--warning-soft", "rgba(180, 83, 9, 0.10)"],
      ["--danger", "#DC2626"],
      ["--danger-soft", "rgba(220, 38, 38, 0.10)"],
      ["--shadow-1", "0 1px 2px rgba(41, 36, 29, 0.05), 0 8px 20px -12px rgba(41, 36, 29, 0.10)"],
      ["--shadow-2", "0 18px 44px -18px rgba(41, 36, 29, 0.18)"],
      ["--glass", "rgba(250, 248, 245, 0.86)"],
      ["--fw-display", "540"],
      ["--fw-body", "420"],
      ["--font-heading", headingFontStack(headingFont)],
      ["color-scheme", "light"],
    ];
  }

  return [
    ["--bg", "#000000"],
    ["--surface-1", "#0E0E10"],
    ["--surface-2", "#161618"],
    ["--surface-3", "#202024"],
    ["--sidebar-bg", "#09090B"],
    ["--grid", "rgba(255, 255, 255, 0.035)"],
    ["--hairline", "rgba(255, 255, 255, 0.075)"],
    ["--hairline-strong", "rgba(255, 255, 255, 0.16)"],
    ["--field-bg", "#111113"],
    ["--field-bg-focus", "#17171A"],
    ["--field-border", "rgba(255, 255, 255, 0.13)"],
    ["--text-primary", "#F7F7F8"],
    ["--text-secondary", "#A6A6AE"],
    ["--text-tertiary", "#84848E"],
    ["--accent", "#5B95FF"],
    ["--accent-hover", "#74A6FF"],
    ["--accent-ink", "#88B4FF"],
    ["--accent-contrast", "#071226"],
    ["--accent-soft", "rgba(91, 149, 255, 0.14)"],
    ["--accent-ring", "rgba(91, 149, 255, 0.30)"],
    ["--accent-glow", "0 0 0 1px rgba(91, 149, 255, 0.28)"],
    ["--success", "#3FB950"],
    ["--success-soft", "rgba(63, 185, 80, 0.13)"],
    ["--info", "#60A5FA"],
    ["--info-soft", "rgba(96, 165, 250, 0.13)"],
    ["--warning", "#E5B449"],
    ["--warning-soft", "rgba(229, 180, 73, 0.13)"],
    ["--danger", "#F85149"],
    ["--danger-soft", "rgba(248, 81, 73, 0.13)"],
    ["--shadow-1", "0 1px 0 rgba(255, 255, 255, 0.03) inset, 0 8px 24px -12px rgba(0, 0, 0, 0.72)"],
    ["--shadow-2", "0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 24px 60px -24px rgba(0, 0, 0, 0.88)"],
    ["--glass", "rgba(14, 14, 16, 0.82)"],
    ["--fw-display", "480"],
    ["--fw-body", "390"],
    ["--font-heading", headingFontStack(headingFont)],
    ["color-scheme", "dark"],
  ];
}

function resolvePresetVars(preset: ClientAppPreset, cfg: ThemeConfig): Array<[string, string]> {
  const dark = preset.dark;
  const fg = parseHex(preset.textPrimary);
  const customAccent = isHexColor(cfg.accent) && cfg.accent.toLowerCase() !== preset.accent.toLowerCase();
  const accentHex = customAccent ? cfg.accent : preset.accent;
  const accent = parseHex(accentHex);

  let accentHoverHex = preset.accentHover;
  let accentInkHex = preset.accentInk;
  let accentContrastHex = preset.accentContrast;
  if (customAccent) {
    accentHoverHex = toHex(dark ? lighten(accent, 0.12) : darken(accent, 0.1));
    // Ensure readable text ink on surface1 by stepping toward foreground until >= 4.5:1 if needed.
    const surface1Rgb = parseHex(preset.surface1);
    let inkRgb = dark ? lighten(accent, 0.16) : darken(accent, 0.12);
    for (let step = 1; step <= 6 && contrastRatioRgb(inkRgb, surface1Rgb) < 4.5; step++) {
      inkRgb = dark ? lighten(inkRgb, 0.18) : darken(inkRgb, 0.18);
    }
    accentInkHex = toHex(inkRgb);
    accentContrastHex = toHex(
      contrastRatioRgb(DARK_INK, accent) >= contrastRatioRgb(WHITE, accent) ? DARK_INK : WHITE,
    );
  }

  const surface1Rgb = parseHex(preset.surface1);

  return [
    ["--bg", preset.bg],
    ["--surface-1", preset.surface1],
    ["--surface-2", preset.surface2],
    ["--surface-3", preset.surface3],
    ["--sidebar-bg", preset.sidebarBg],
    ["--grid", rgba(fg, 0.04)],
    ["--hairline", rgba(fg, dark ? 0.08 : 0.09)],
    ["--hairline-strong", rgba(fg, dark ? 0.18 : 0.18)],
    ["--field-bg", preset.fieldBg],
    ["--field-bg-focus", preset.fieldBgFocus],
    ["--field-border", rgba(fg, dark ? 0.14 : 0.18)],
    ["--text-primary", preset.textPrimary],
    ["--text-secondary", preset.textSecondary],
    ["--text-tertiary", preset.textTertiary],
    ["--accent", accentHex],
    ["--accent-hover", accentHoverHex],
    ["--accent-ink", accentInkHex],
    ["--accent-contrast", accentContrastHex],
    ["--accent-soft", rgba(accent, dark ? 0.15 : 0.1)],
    ["--accent-ring", rgba(accent, dark ? 0.35 : 0.28)],
    ["--accent-glow", `0 0 0 1px ${rgba(accent, dark ? 0.35 : 0.28)}, 0 6px 24px -6px ${rgba(accent, dark ? 0.4 : 0.3)}`],
    ["--success", dark ? "#3FB950" : "#15803D"],
    ["--success-soft", dark ? "rgba(63, 185, 80, 0.14)" : "rgba(21, 128, 61, 0.10)"],
    ["--info", dark ? "#60A5FA" : "#1D4ED8"],
    ["--info-soft", dark ? "rgba(96, 165, 250, 0.14)" : "rgba(29, 78, 216, 0.10)"],
    ["--warning", dark ? "#E5B449" : "#B45309"],
    ["--warning-soft", dark ? "rgba(229, 180, 73, 0.14)" : "rgba(180, 83, 9, 0.10)"],
    ["--danger", dark ? "#F85149" : "#DC2626"],
    ["--danger-soft", dark ? "rgba(248, 81, 73, 0.14)" : "rgba(220, 38, 38, 0.10)"],
    [
      "--shadow-1",
      dark
        ? "0 1px 0 rgba(255, 255, 255, 0.03) inset, 0 8px 24px -12px rgba(0, 0, 0, 0.60)"
        : "0 1px 2px rgba(17, 19, 21, 0.05), 0 6px 20px -10px rgba(17, 19, 21, 0.08)",
    ],
    [
      "--shadow-2",
      dark
        ? "0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 24px 60px -24px rgba(0, 0, 0, 0.78)"
        : "0 18px 48px -16px rgba(17, 19, 21, 0.16)",
    ],
    ["--glass", rgba(surface1Rgb, dark ? 0.8 : 0.86)],
    ["--font-heading", headingFontStack(cfg.headingFont)],
    ...(cfg.bodyFont ? ([["--font-body", bodyFontStack(cfg.bodyFont)]] as Array<[string, string]>) : []),
    ["color-scheme", dark ? "dark" : "light"],
  ];
}

/**
 * Derive the full CSS-variable palette. Hand-tuned ADONIS modes (`themeForMode`)
 * emit exact contrast-verified palettes; curated client-app presets emit their
 * perceptual surface ladder; arbitrary tenant `{ bg, accent }` pairs derive
 * lifted surfaces and AA-optimal contrast.
 */
export function resolveThemeVars(cfg: ThemeConfig): Array<[string, string]> {
  if (cfg.mode) {
    return resolveModeVars(cfg.mode, cfg.headingFont);
  }
  const preset = findClientAppPreset(cfg.presetId);
  if (preset && (!isHexColor(cfg.bg) || cfg.bg.toLowerCase() === preset.bg.toLowerCase())) {
    return resolvePresetVars(preset, cfg);
  }

  const bgHex = isHexColor(cfg.bg) ? cfg.bg : DEFAULT_THEME.bg;
  const accentHex = isHexColor(cfg.accent) ? cfg.accent : DEFAULT_THEME.accent;
  const bg = parseHex(bgHex);
  const accent = parseHex(accentHex);
  const dark = luminance(bg) < 0.4;

  const fg: RGB = dark ? { r: 245, g: 246, b: 247 } : { r: 17, g: 19, b: 21 };

  // Dark canvases step lighter; light canvases lift surface-1 toward pure white
  // instead of stacking darker grey cards on a grey background.
  const surface1 = dark ? lighten(bg, 0.05) : luminance(bg) < 0.96 ? WHITE : darken(bg, 0.03);
  const surface2 = dark ? lighten(bg, 0.1) : darken(bg, 0.04);
  const surface3 = dark ? lighten(bg, 0.15) : darken(bg, 0.08);
  const sidebarBg = dark ? lighten(bg, 0.02) : darken(bg, 0.02);

  const accentHover = dark ? lighten(accent, 0.12) : darken(accent, 0.1);
  const accentInk = dark ? lighten(accent, 0.18) : darken(accent, 0.12);

  // Pick whichever button ink achieves the higher WCAG contrast ratio on accent.
  const accentContrast: RGB =
    contrastRatioRgb(DARK_INK, accent) >= contrastRatioRgb(WHITE, accent) ? DARK_INK : WHITE;

  return [
    ["--bg", bgHex],
    ["--surface-1", toHex(surface1)],
    ["--surface-2", toHex(surface2)],
    ["--surface-3", toHex(surface3)],
    ["--sidebar-bg", toHex(sidebarBg)],
    ["--grid", rgba(fg, 0.04)],
    ["--hairline", rgba(fg, dark ? 0.08 : 0.1)],
    ["--hairline-strong", rgba(fg, dark ? 0.18 : 0.2)],
    ["--field-bg", toHex(dark ? lighten(bg, 0.08) : WHITE)],
    ["--field-bg-focus", toHex(dark ? lighten(bg, 0.12) : WHITE)],
    ["--field-border", rgba(fg, dark ? 0.14 : 0.2)],
    ["--text-primary", rgba(fg, dark ? 0.96 : 0.95)],
    ["--text-secondary", rgba(fg, dark ? 0.72 : 0.72)],
    ["--text-tertiary", rgba(fg, dark ? 0.58 : 0.62)],
    ["--accent", accentHex],
    ["--accent-hover", toHex(accentHover)],
    ["--accent-ink", toHex(accentInk)],
    ["--accent-contrast", toHex(accentContrast)],
    ["--accent-soft", rgba(accent, dark ? 0.15 : 0.1)],
    ["--accent-ring", rgba(accent, dark ? 0.35 : 0.28)],
    ["--accent-glow", `0 0 0 1px ${rgba(accent, 0.35)}, 0 6px 24px -6px ${rgba(accent, 0.4)}`],
    ["--glass", rgba(surface1, dark ? 0.78 : 0.84)],
    ["--font-heading", headingFontStack(cfg.headingFont)],
    ...(cfg.bodyFont ? ([["--font-body", bodyFontStack(cfg.bodyFont)]] as Array<[string, string]>) : []),
    ["color-scheme", dark ? "dark" : "light"],
  ];
}

/** Build a `:root{}` CSS rule string for server-side injection. */
export function themeCss(cfg: ThemeConfig): string {
  const body = resolveThemeVars(cfg)
    .map(([k, v]) => `${k}:${v};`)
    .join("");
  return `:root{${body}}`;
}
