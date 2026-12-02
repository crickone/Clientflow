// Pure theme model — no server-only imports, so both the server (layout
// injection) and the client (live theme toggle) can use it.
//
// Staff app chrome uses two hand-tuned ADONIS modes — Obsidian (dark, default)
// and Daylight (light) — paired with Clinical Cobalt as the single reserved
// brand accent. Customer-facing surfaces (client app /app, campaign landings,
// emails) pass a per-tenant `{ bg, accent, headingFont }` config through the
// custom derivation path in `resolveThemeVars`.

export interface ThemeConfig {
  bg: string; // page canvas hex, e.g. "#0B0C0E"
  accent: string; // accent hex, e.g. "#5B95FF"
  headingFont: string; // id from HEADING_FONTS below
  /** Set by `themeForMode` so staff chrome receives the hand-tuned mode table. */
  mode?: ThemeMode;
}

/**
 * Selectable UI heading fonts. `cssVar` is the next/font CSS variable loaded on
 * the document (see app/fonts.ts). Choosing one repoints `--font-heading`.
 */
export const HEADING_FONTS: { id: string; label: string; cssVar: string }[] = [
  { id: "helvetica-now", label: "Inter Tight", cssVar: "--font-display" },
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

function headingCssVar(id: string): string {
  const f = HEADING_FONTS.find((x) => x.id === id) ?? HEADING_FONTS[0];
  return f.cssVar;
}

export const DEFAULT_THEME: ThemeConfig = {
  bg: "#0B0C0E",
  accent: "#5B95FF",
  headingFont: DEFAULT_HEADING_FONT,
};

/**
 * App Obsidian (dark, default) / Daylight (light) mode — persisted per browser
 * in the `ui-theme` cookie (read server-side in layout.tsx so SSR matches on
 * first paint) and mirrored onto `<html data-theme>`.
 */
export type ThemeMode = "dark" | "light";
export const THEME_MODE_COOKIE = "ui-theme";

export interface ThemeModeSummary {
  bg: string;
  ink: string;
  accent: string;
}

export const THEME_MODES: Record<ThemeMode, ThemeModeSummary> = {
  dark: { bg: "#0B0C0E", ink: "#F5F6F7", accent: "#5B95FF" },
  light: { bg: "#F6F5F2", ink: "#111315", accent: "#2563EB" },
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
  return `var(${headingCssVar(headingFont ?? DEFAULT_HEADING_FONT)}), var(--font-inter-tight), var(--font-inter), sans-serif`;
}

/** Hand-tuned ADONIS chrome palettes (Obsidian dark + Daylight light). */
function resolveModeVars(mode: ThemeMode, headingFont?: string): Array<[string, string]> {
  if (mode === "light") {
    return [
      ["--bg", "#F6F5F2"],
      ["--surface-1", "#FFFFFF"],
      ["--surface-2", "#EFECE6"],
      ["--surface-3", "#E6E2D9"],
      ["--sidebar-bg", "#F1EFEA"],
      ["--grid", "rgba(17, 19, 21, 0.04)"],
      ["--hairline", "rgba(17, 19, 21, 0.09)"],
      ["--hairline-strong", "rgba(17, 19, 21, 0.18)"],
      ["--field-bg", "#FFFFFF"],
      ["--field-bg-focus", "#FFFFFF"],
      ["--field-border", "rgba(17, 19, 21, 0.18)"],
      ["--text-primary", "#111315"],
      ["--text-secondary", "#4D535B"],
      ["--text-tertiary", "#646B75"],
      ["--accent", "#2563EB"],
      ["--accent-hover", "#1D4ED8"],
      ["--accent-ink", "#1D4ED8"],
      ["--accent-contrast", "#FFFFFF"],
      ["--accent-soft", "rgba(37, 99, 235, 0.10)"],
      ["--accent-ring", "rgba(37, 99, 235, 0.28)"],
      ["--accent-glow", "0 0 0 1px rgba(37, 99, 235, 0.28), 0 6px 20px -6px rgba(37, 99, 235, 0.30)"],
      ["--success", "#15803D"],
      ["--success-soft", "rgba(21, 128, 61, 0.10)"],
      ["--info", "#1D4ED8"],
      ["--info-soft", "rgba(29, 78, 216, 0.10)"],
      ["--warning", "#B45309"],
      ["--warning-soft", "rgba(180, 83, 9, 0.10)"],
      ["--danger", "#DC2626"],
      ["--danger-soft", "rgba(220, 38, 38, 0.10)"],
      ["--shadow-1", "0 1px 2px rgba(17, 19, 21, 0.05), 0 6px 20px -10px rgba(17, 19, 21, 0.08)"],
      ["--shadow-2", "0 18px 48px -16px rgba(17, 19, 21, 0.16)"],
      ["--glass", "rgba(255, 255, 255, 0.84)"],
      ["--font-heading", headingFontStack(headingFont)],
      ["color-scheme", "light"],
    ];
  }

  return [
    ["--bg", "#0B0C0E"],
    ["--surface-1", "#131519"],
    ["--surface-2", "#1A1D23"],
    ["--surface-3", "#232730"],
    ["--sidebar-bg", "#0E1013"],
    ["--grid", "rgba(245, 246, 247, 0.04)"],
    ["--hairline", "rgba(245, 246, 247, 0.08)"],
    ["--hairline-strong", "rgba(245, 246, 247, 0.18)"],
    ["--field-bg", "#171A20"],
    ["--field-bg-focus", "#1E222A"],
    ["--field-border", "rgba(245, 246, 247, 0.14)"],
    ["--text-primary", "#F5F6F7"],
    ["--text-secondary", "#A4ABB5"],
    ["--text-tertiary", "#7F8794"],
    ["--accent", "#5B95FF"],
    ["--accent-hover", "#74A6FF"],
    ["--accent-ink", "#88B4FF"],
    ["--accent-contrast", "#071226"],
    ["--accent-soft", "rgba(91, 149, 255, 0.15)"],
    ["--accent-ring", "rgba(91, 149, 255, 0.35)"],
    ["--accent-glow", "0 0 0 1px rgba(91, 149, 255, 0.35), 0 6px 24px -6px rgba(91, 149, 255, 0.40)"],
    ["--success", "#3FB950"],
    ["--success-soft", "rgba(63, 185, 80, 0.14)"],
    ["--info", "#60A5FA"],
    ["--info-soft", "rgba(96, 165, 250, 0.14)"],
    ["--warning", "#E5B449"],
    ["--warning-soft", "rgba(229, 180, 73, 0.14)"],
    ["--danger", "#F85149"],
    ["--danger-soft", "rgba(248, 81, 73, 0.14)"],
    ["--shadow-1", "0 1px 0 rgba(255, 255, 255, 0.03) inset, 0 8px 24px -12px rgba(0, 0, 0, 0.60)"],
    ["--shadow-2", "0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 24px 60px -24px rgba(0, 0, 0, 0.78)"],
    ["--glass", "rgba(19, 21, 25, 0.78)"],
    ["--font-heading", headingFontStack(headingFont)],
    ["color-scheme", "dark"],
  ];
}

/**
 * Derive the full CSS-variable palette. Hand-tuned ADONIS modes (`themeForMode`)
 * emit exact contrast-verified palettes; arbitrary tenant `{ bg, accent }` pairs
 * (client app, campaign pages) derive lifted surfaces and AA-optimal contrast.
 */
export function resolveThemeVars(cfg: ThemeConfig): Array<[string, string]> {
  if (cfg.mode) {
    return resolveModeVars(cfg.mode, cfg.headingFont);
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
