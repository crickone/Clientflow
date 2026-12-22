// Run: npm test -- src/lib/video/brandStyle.test.ts
import assert from "node:assert/strict";

import { OPTIMAL_HEALTH_DESIGN_SYSTEM } from "@/lib/design/presets";
import { composeDesignSystem, withOverrides } from "@/lib/design/direction";
import { EVIDENCE } from "@/lib/design/directions";
import { resolveVideoBrandStyle } from "./brandStyle";

// 1. Optimal Health (Sage Field): calm light Plaster surface, Ink text, Timber
//    accent rules, Deep Green secondary text, Sage caption tint (never orange
//    theme leftover, never loud bold_highlight TikTok captions!)
{
  const style = resolveVideoBrandStyle({
    designSystem: OPTIMAL_HEALTH_DESIGN_SYSTEM,
    theme: { bg: "#F7F5F2", accent: "#B84B27", headingFont: "helvetica-now" },
    venueType: "clinic",
  });
  assert.equal(style.fromDesignSystem, true);
  assert.equal(style.isLightEditorial, true);
  assert.equal(style.surfaceHex, "#f2f3ed", "uses Plaster ground");
  assert.equal(style.tintHex, "#c7d2bb", "uses Sage tint");
  assert.equal(style.inkHex, "#24231f", "uses Ink primary text");
  assert.equal(style.mutedInkHex, "#5e6b4e", "uses Deep Green muted ink");
  assert.equal(style.accentHex, "#b0844f", "uses Timber accent instead of legacy #B84B27");
  assert.equal(style.captionAccentHex, "#c7d2bb", "respects neverType=['timber'] with calm Sage caption tint");
  assert.equal(style.headingFont, "Inter");
  assert.equal(style.defaultCaptionStyle, "editorial_minimal");
  assert.equal(style.defaultColorGrade, "clean_clinical");
}

// 2. Inspire (Evidence + Gold + Anton): dark poster ground, Chalk text, Gold accent
{
  const inspireSystem = composeDesignSystem(
    withOverrides(EVIDENCE, { font: "Anton" }),
    {
      paper: "#f7f7f4",
      black: "#0b0b0b",
      ink: "#111111",
      chalk: "#ffffff",
      volt: "#d4af37",
      azure: "#d4b03a",
      graphite: "#6b6b66",
    },
  );
  const style = resolveVideoBrandStyle({
    designSystem: inspireSystem,
    theme: { accent: "#000000" },
    venueType: "gym",
  });
  assert.equal(style.isLightEditorial, false);
  assert.equal(style.surfaceHex, "#0b0b0b");
  assert.equal(style.inkHex, "#ffffff");
  assert.equal(style.accentHex, "#d4af37");
  assert.equal(style.captionAccentHex, "#d4af37");
  assert.equal(style.headingFont, "Anton");
  assert.equal(style.bodyFont, "Inter");
  assert.equal(style.defaultCaptionStyle, "bold_highlight");
  assert.equal(style.defaultColorGrade, "high_contrast_gym");
}

// 3. Fallback when no DesignSystem is configured
{
  const style = resolveVideoBrandStyle({
    designSystem: null,
    theme: { accent: "#2f7f6f", headingFont: "Manrope" },
    venueType: "clinic",
  });
  assert.equal(style.fromDesignSystem, false);
  assert.equal(style.accentHex, "#2f7f6f");
  assert.equal(style.defaultCaptionStyle, "editorial_minimal");
}

console.log("video/brandStyle.test.ts: all assertions passed");
