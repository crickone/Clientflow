// Run: npm test -- src/lib/video/styleModel.test.ts
import assert from "node:assert/strict";

import {
  CAPTION_STYLES,
  COLOR_GRADES,
  DEFAULT_VIDEO_EDIT_CONFIG,
  cropObjectPosition,
  cropXExpression,
  findColorGrade,
  hexToAssBgr,
  hexToAssBgrWithAlpha,
  normalizeHexColor,
  normalizeVideoEditConfig,
  parseVideoEditConfig,
  parseVisionSummary,
  segmentZoomFactor,
  voiceEnhanceFilterChain,
} from "./styleModel";

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

// ── Colour grades & caption styles ─────────────────────────────────────────
assert.strictEqual(COLOR_GRADES.length, 6, "six colour grade presets");
passed++;
assert.strictEqual(findColorGrade("none").ffmpegFilter, "", "none has empty ffmpeg filter");
passed++;
assert.strictEqual(findColorGrade("none").cssFilter, "none", "none has css filter none");
passed++;
for (const g of COLOR_GRADES) {
  if (g.id !== "none") {
    ok(`grade ${g.id} has non-empty ffmpegFilter`, g.ffmpegFilter.length > 0);
    ok(`grade ${g.id} has non-empty cssFilter`, g.cssFilter.length > 0 && g.cssFilter !== "none");
    ok(`grade ${g.id} never uses drawtext`, !g.ffmpegFilter.includes("drawtext"));
  }
}
assert.strictEqual(findColorGrade("unknown_grade").id, "none", "unknown grade falls back to none");
passed++;
assert.strictEqual(CAPTION_STYLES.length, 6, "six caption style presets (including Brand Auto)");
passed++;
assert.strictEqual(CAPTION_STYLES[0].id, "brand", "Brand (Auto) is the primary caption style");
passed++;
assert.strictEqual(DEFAULT_VIDEO_EDIT_CONFIG.captionStyle, "brand", "default captionStyle is brand");
passed++;

// ── hexToAssBgr & hexToAssBgrWithAlpha ─────────────────────────────────────
assert.strictEqual(hexToAssBgr("#ff6a32"), "&H00326AFF&", "#ff6a32 -> &H00326AFF&");
passed++;
assert.strictEqual(hexToAssBgrWithAlpha("#f2f3ed", "56"), "&H56EDF3F2&", "alpha BGR conversion works");
passed++;
assert.strictEqual(hexToAssBgr("#5B95FF"), "&H00FF955B&", "#5B95FF -> &H00FF955B&");
passed++;
assert.strictEqual(hexToAssBgr("#f0a"), "&H00AA00FF&", "3-digit shorthand expands correctly");
passed++;
assert.strictEqual(hexToAssBgr(null, "#1f6e5c"), "&H005C6E1F&", "null falls back to fallback hex");
passed++;
assert.strictEqual(hexToAssBgr("not-a-hex", "#ff6a32"), "&H00326AFF&", "invalid hex uses fallback");
passed++;
assert.strictEqual(normalizeHexColor("#ABC"), "#aabbcc", "normalizeHexColor expands shorthand");
passed++;
assert.strictEqual(normalizeHexColor("invalid"), null, "normalizeHexColor rejects garbage");
passed++;

// ── segmentZoomFactor ──────────────────────────────────────────────────────
assert.strictEqual(segmentZoomFactor(0, true), 1.0, "even segment 0 is 1.0x");
passed++;
assert.strictEqual(segmentZoomFactor(1, true), 1.08, "odd segment 1 is 1.08x");
passed++;
assert.strictEqual(segmentZoomFactor(2, true, 4), 1.0, "even segment 2 is 1.0x");
passed++;
assert.strictEqual(segmentZoomFactor(3, true, 4), 1.08, "odd segment 3 is 1.08x");
passed++;
assert.strictEqual(segmentZoomFactor(1, false), 1.0, "disabled punchInZoom stays 1.0x");
passed++;
assert.strictEqual(segmentZoomFactor(1, true, 1), 1.0, "single segment stays 1.0x");
passed++;

// ── cropXExpression & cropObjectPosition ───────────────────────────────────
assert.strictEqual(cropXExpression(0), "(iw-ow)/2", "centered crop expression");
passed++;
assert.strictEqual(cropXExpression(-1), "(iw-ow)*0.000", "far-left crop expression");
passed++;
assert.strictEqual(cropXExpression(1), "(iw-ow)*1.000", "far-right crop expression");
passed++;
assert.strictEqual(cropXExpression(0.5), "(iw-ow)*0.750", "right-biased crop expression");
passed++;
assert.strictEqual(cropXExpression(5), "(iw-ow)*1.000", "out-of-range +5 clamps to +1");
passed++;
assert.strictEqual(cropXExpression(-5), "(iw-ow)*0.000", "out-of-range -5 clamps to -1");
passed++;
assert.strictEqual(cropObjectPosition(0), "50.0% 50%", "centered CSS objectPosition");
passed++;
assert.strictEqual(cropObjectPosition(-1), "0.0% 50%", "left CSS objectPosition");
passed++;
assert.strictEqual(cropObjectPosition(1), "100.0% 50%", "right CSS objectPosition");
passed++;

// ── voiceEnhanceFilterChain ────────────────────────────────────────────────
const voiceChain = voiceEnhanceFilterChain();
ok("voice chain uses highpass", voiceChain.includes("highpass=f=80"));
ok("voice chain uses afftdn", voiceChain.includes("afftdn=nf=-25"));
ok("voice chain uses acompressor", voiceChain.includes("acompressor="));
ok("voice chain uses loudnorm", voiceChain.includes("loudnorm=I=-14:TP=-1.5:LRA=11"));

// ── normalizeVideoEditConfig & parseVideoEditConfig ────────────────────────
const fromNull = parseVideoEditConfig(null);
assert.deepEqual(fromNull, DEFAULT_VIDEO_EDIT_CONFIG, "null json returns default config");
passed++;
const fromCorrupt = parseVideoEditConfig("{bad json");
assert.deepEqual(fromCorrupt, DEFAULT_VIDEO_EDIT_CONFIG, "corrupt json falls back cleanly");
passed++;

const normalized = normalizeVideoEditConfig({
  colorGrade: "warm_luxury",
  captionStyle: "pill_box",
  captionAccentHex: "#5B95FF",
  voiceEnhance: false,
  musicAutoDuck: false,
  punchInZoom: false,
  brollTransition: "cut",
  hookTitle: "  Stop Doing This  ",
  hookDurationSec: 42,
  lowerThird: { title: "Dr Jane", subtitle: "Physio", startSec: -3, durationSec: 99 },
  endCard: { enabled: true, headline: "Book Now", cta: "Start", contact: "test.ie", durationSec: 0.2 },
  cropOffsetX: -2.5,
  autoStoryCut: true,
});
assert.strictEqual(normalized.colorGrade, "warm_luxury");
assert.strictEqual(normalized.captionStyle, "pill_box");
assert.strictEqual(normalized.captionAccentHex, "#5b95ff");
assert.strictEqual(normalized.voiceEnhance, false);
assert.strictEqual(normalized.musicAutoDuck, false);
assert.strictEqual(normalized.punchInZoom, false);
assert.strictEqual(normalized.brollTransition, "cut");
assert.strictEqual(normalized.hookTitle, "Stop Doing This");
assert.strictEqual(normalized.hookDurationSec, 10, "hookDurationSec clamped to max 10");
assert.deepEqual(normalized.lowerThird, {
  title: "Dr Jane",
  subtitle: "Physio",
  startSec: 0,
  durationSec: 15,
});
assert.deepEqual(normalized.endCard, {
  enabled: true,
  headline: "Book Now",
  cta: "Start",
  contact: "test.ie",
  durationSec: 1.5,
});
assert.strictEqual(normalized.cropOffsetX, -1, "cropOffsetX clamped to -1");
assert.strictEqual(normalized.autoStoryCut, true);
passed += 12;

const blankLowerThird = normalizeVideoEditConfig({ lowerThird: { title: "   " } });
assert.strictEqual(blankLowerThird.lowerThird, null, "empty lower third title collapses to null");
passed++;

// ── parseVisionSummary ─────────────────────────────────────────────────────
const vs = parseVisionSummary(
  JSON.stringify({ summary: "Athlete doing kettlebell swings", tags: ["Gym", "Kettlebell"], bestStartSec: 2.4, cropOffsetX: 0.25 }),
);
assert.deepEqual(vs, {
  summary: "Athlete doing kettlebell swings",
  tags: ["gym", "kettlebell"],
  bestStartSec: 2.4,
  cropOffsetX: 0.25,
});
passed++;
assert.strictEqual(parseVisionSummary(null), null, "null vision summary returns null");
passed++;

console.log(`styleModel.test.ts: all ${passed} assertions passed`);
