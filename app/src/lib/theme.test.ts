// Run: npm test -- src/lib/theme.test.ts
import assert from "node:assert/strict";

import {
  coerceThemeMode,
  resolveThemeVars,
  themeCss,
  themeForMode,
  THEME_MODES,
} from "./theme";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relLuminance(fgHex);
  const l2 = relLuminance(bgHex);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (light + 0.05) / (dark + 0.05);
}

function toMap(pairs: Array<[string, string]>): Map<string, string> {
  return new Map(pairs);
}

// 1. Default mode stays Obsidian (dark).
assert.equal(coerceThemeMode(undefined), "dark");
assert.equal(coerceThemeMode("invalid"), "dark");
assert.equal(coerceThemeMode("light"), "light");

// 2. THEME_MODES exposes explicit foreground ink separate from Clinical Cobalt accent.
assert.equal(THEME_MODES.dark.bg.toLowerCase(), "#0b0c0e");
assert.equal(THEME_MODES.dark.accent.toLowerCase(), "#5b95ff");
assert.equal(THEME_MODES.dark.ink.toLowerCase(), "#f5f6f7");
assert.equal(THEME_MODES.light.bg.toLowerCase(), "#f6f5f2");
assert.equal(THEME_MODES.light.accent.toLowerCase(), "#2563eb");
assert.equal(THEME_MODES.light.ink.toLowerCase(), "#111315");

// 3. Obsidian (dark) palette tokens & WCAG AA contrast (>= 4.5:1).
const darkVars = toMap(resolveThemeVars(themeForMode("dark")));
assert.equal(darkVars.get("--bg")?.toLowerCase(), "#0b0c0e");
assert.equal(darkVars.get("--surface-1")?.toLowerCase(), "#131519");
assert.equal(darkVars.get("--surface-2")?.toLowerCase(), "#1a1d23");
assert.equal(darkVars.get("--sidebar-bg")?.toLowerCase(), "#0e1013");
assert.equal(darkVars.get("--accent")?.toLowerCase(), "#5b95ff");
assert.equal(darkVars.get("--accent-contrast")?.toLowerCase(), "#071226");
assert.equal(darkVars.get("color-scheme"), "dark");

for (const inkKey of ["--text-primary", "--text-secondary", "--text-tertiary"] as const) {
  const ink = darkVars.get(inkKey)!;
  assert.ok(ink.startsWith("#"), `Obsidian ${inkKey} should be a solid hex token`);
  for (const bgKey of ["--bg", "--surface-1", "--surface-2"] as const) {
    const ratio = contrastRatio(ink, darkVars.get(bgKey)!);
    assert.ok(ratio >= 4.5, `Obsidian ${inkKey} (${ink}) on ${bgKey} (${darkVars.get(bgKey)}) contrast ${ratio.toFixed(2)} < 4.5`);
  }
}
assert.ok(
  contrastRatio(darkVars.get("--accent-contrast")!, darkVars.get("--accent")!) >= 4.5,
  "Obsidian primary button text must meet WCAG AA on Clinical Cobalt",
);

// 4. Daylight (light) palette: lifted pure white cards on Warm Alabaster + WCAG AA contrast.
const lightVars = toMap(resolveThemeVars(themeForMode("light")));
assert.equal(lightVars.get("--bg")?.toLowerCase(), "#f6f5f2");
assert.equal(lightVars.get("--surface-1")?.toLowerCase(), "#ffffff");
assert.equal(lightVars.get("--surface-2")?.toLowerCase(), "#efece6");
assert.equal(lightVars.get("--sidebar-bg")?.toLowerCase(), "#f1efea");
assert.equal(lightVars.get("--accent")?.toLowerCase(), "#2563eb");
assert.equal(lightVars.get("--accent-contrast")?.toLowerCase(), "#ffffff");
assert.equal(lightVars.get("color-scheme"), "light");

for (const inkKey of ["--text-primary", "--text-secondary", "--text-tertiary"] as const) {
  const ink = lightVars.get(inkKey)!;
  assert.ok(ink.startsWith("#"), `Daylight ${inkKey} should be a solid hex token`);
  for (const bgKey of ["--bg", "--surface-1", "--surface-2"] as const) {
    const ratio = contrastRatio(ink, lightVars.get(bgKey)!);
    assert.ok(ratio >= 4.5, `Daylight ${inkKey} (${ink}) on ${bgKey} (${lightVars.get(bgKey)}) contrast ${ratio.toFixed(2)} < 4.5`);
  }
}
assert.ok(
  contrastRatio(lightVars.get("--accent-contrast")!, lightVars.get("--accent")!) >= 4.5,
  "Daylight primary button text must meet WCAG AA on Clinical Cobalt",
);

// 5. Custom tenant light palette lifts surface-1 toward white instead of darkening into grey.
const customLight = toMap(resolveThemeVars({ bg: "#f4f1ea", accent: "#c4622d", headingFont: "helvetica-now" }));
assert.ok(
  relLuminance(customLight.get("--surface-1")!) > relLuminance("#f4f1ea"),
  "Custom light theme surface-1 must be lighter than the canvas",
);

// 6. Custom tenant accent contrast picks whichever ink achieves higher contrast.
const midBlue = toMap(resolveThemeVars({ bg: "#0b1020", accent: "#5b95ff", headingFont: "helvetica-now" }));
assert.ok(
  contrastRatio(midBlue.get("--accent-contrast")!, "#5b95ff") >= 4.5,
  "Custom mid-tone accent must pick AA-compliant contrast ink",
);

// 7. themeCss serializes valid :root block with mode tokens.
const css = themeCss(themeForMode("dark"));
assert.ok(css.startsWith(":root{") && css.endsWith("}"));
assert.ok(css.includes("--accent:#5B95FF;") || css.includes("--accent:#5b95ff;"));

console.log("theme.test.ts: all checks passed.");
