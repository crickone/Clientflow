// Run: npm test -- src/lib/theme.test.ts
import assert from "node:assert/strict";

import {
  CLIENT_APP_PRESETS,
  coerceThemeMode,
  resolveThemeVars,
  themeCss,
  themeForMode,
  themeForPreset,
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
assert.equal(THEME_MODES.dark.bg.toLowerCase(), "#000000");
assert.equal(THEME_MODES.dark.accent.toLowerCase(), "#5b95ff");
assert.equal(THEME_MODES.dark.ink.toLowerCase(), "#f7f7f8");
assert.equal(THEME_MODES.light.bg.toLowerCase(), "#f3efe8");
assert.equal(THEME_MODES.light.accent.toLowerCase(), "#2563eb");
assert.equal(THEME_MODES.light.ink.toLowerCase(), "#1d1c1a");

// 3. Obsidian (OLED dark) palette tokens & WCAG AA contrast (>= 4.5:1).
const darkVars = toMap(resolveThemeVars(themeForMode("dark")));
assert.equal(darkVars.get("--bg")?.toLowerCase(), "#000000");
assert.equal(darkVars.get("--surface-1")?.toLowerCase(), "#0e0e10");
assert.equal(darkVars.get("--surface-2")?.toLowerCase(), "#161618");
assert.equal(darkVars.get("--sidebar-bg")?.toLowerCase(), "#09090b");
assert.equal(darkVars.get("--accent")?.toLowerCase(), "#5b95ff");
assert.equal(darkVars.get("--accent-contrast")?.toLowerCase(), "#071226");
assert.equal(darkVars.get("--fw-display"), "480");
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

// 4. Cream (warm paper light) palette: lifted paper cards + espresso ink + WCAG AA contrast.
const lightVars = toMap(resolveThemeVars(themeForMode("light")));
assert.equal(lightVars.get("--bg")?.toLowerCase(), "#f3efe8");
assert.equal(lightVars.get("--surface-1")?.toLowerCase(), "#faf8f5");
assert.equal(lightVars.get("--surface-2")?.toLowerCase(), "#eae5dc");
assert.equal(lightVars.get("--sidebar-bg")?.toLowerCase(), "#eee9e0");
assert.equal(lightVars.get("--accent")?.toLowerCase(), "#2563eb");
assert.equal(lightVars.get("--accent-contrast")?.toLowerCase(), "#ffffff");
assert.equal(lightVars.get("--fw-display"), "540");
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

// 7. Curated Client App Presets: every single preset meets WCAG AA across surfaces & accent ink.
assert.equal(CLIENT_APP_PRESETS.length, 6);
for (const preset of CLIENT_APP_PRESETS) {
  const vars = toMap(resolveThemeVars(themeForPreset(preset.id)));
  assert.equal(vars.get("--bg")?.toLowerCase(), preset.bg.toLowerCase());
  assert.equal(vars.get("color-scheme"), preset.dark ? "dark" : "light");
  for (const inkKey of ["--text-primary", "--text-secondary", "--text-tertiary"] as const) {
    const ink = vars.get(inkKey)!;
    assert.ok(ink.startsWith("#"), `${preset.id} ${inkKey} should be hex`);
    for (const bgKey of ["--bg", "--surface-1", "--surface-2"] as const) {
      const ratio = contrastRatio(ink, vars.get(bgKey)!);
      assert.ok(
        ratio >= 4.5,
        `Preset ${preset.id} ${inkKey} (${ink}) on ${bgKey} (${vars.get(bgKey)}) contrast ${ratio.toFixed(2)} < 4.5`,
      );
    }
  }
  const btnRatio = contrastRatio(vars.get("--accent-contrast")!, vars.get("--accent")!);
  assert.ok(btnRatio >= 4.5, `Preset ${preset.id} button contrast ${btnRatio.toFixed(2)} < 4.5`);
  const inkRatio = contrastRatio(vars.get("--accent-ink")!, vars.get("--surface-1")!);
  assert.ok(inkRatio >= 4.5, `Preset ${preset.id} accent-ink contrast on surface-1 ${inkRatio.toFixed(2)} < 4.5`);
}

// 8. Custom accent override on a curated preset keeps AA-compliant button ink & text ink.
const customOnWarm = toMap(resolveThemeVars(themeForPreset("warm-clinical", { accent: "#f59e0b" })));
assert.equal(customOnWarm.get("--bg")?.toLowerCase(), "#f6f4ef");
assert.equal(customOnWarm.get("--accent")?.toLowerCase(), "#f59e0b");
assert.ok(
  contrastRatio(customOnWarm.get("--accent-contrast")!, "#f59e0b") >= 4.5,
  "Custom amber accent on warm-clinical must choose AA contrast button ink",
);
assert.ok(
  contrastRatio(customOnWarm.get("--accent-ink")!, customOnWarm.get("--surface-1")!) >= 4.5,
  "Custom amber accent on warm-clinical must darken accent-ink to >= 4.5:1 on white card",
);

// 9. themeCss serializes valid :root block with mode tokens.
const css = themeCss(themeForMode("dark"));
assert.ok(css.startsWith(":root{") && css.endsWith("}"));
assert.ok(css.includes("--accent:#5B95FF;") || css.includes("--accent:#5b95ff;"));

console.log("theme.test.ts: all checks passed.");
