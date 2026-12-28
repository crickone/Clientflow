// Run: npm test -- src/lib/video/reelStyles.test.ts
import assert from "node:assert/strict";

import {
  buildXfadePlan,
  focalCropExpressions,
  focalKenBurnsExpr,
  formatReelMediaCatalogForPrompt,
  pickReelStyle,
  rememberRecentReelStyles,
} from "./reelStyles";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

// 1. Consecutive reels rotate styles without repeating
let recent: string[] = [];
const picked: string[] = [];
for (let i = 0; i < 4; i++) {
  const s = pickReelStyle({
    topic: `Strength training tip ${i}`,
    venueType: "gym",
    hasRealReviews: true,
    recentStyles: recent,
    random: () => 0,
  });
  picked.push(s.id);
  recent = rememberRecentReelStyles(recent, s.id);
}
check("4 consecutive reels produce 4 distinct reel styles", new Set(picked).size === 4);

// 2. Topic overrides
const xmas = pickReelStyle({
  topic: "Christmas opening hours for next week",
  venueType: "clinic",
  hasRealReviews: true,
  recentStyles: [],
});
check("holiday/hours topic selects announcement_card", xmas.id === "announcement_card");

const rev = pickReelStyle({
  topic: "Share a real 5-star Google review from a client",
  venueType: "clinic",
  hasRealReviews: true,
  recentStyles: [],
});
check("review topic with reviews selects proof_spotlight", rev.id === "proof_spotlight");

// 3. Exact duration-preserving xfade math
const xfade = buildXfadePlan([3.0, 4.2, 3.8, 3.0], "fade", 0.4);
check("totalDurationSec matches exact sum of target durations", xfade.totalDurationSec === 14);
check("non-final clips padded by +fadeSec while last clip is unpadded",
  xfade.renderDurations[0] === 3.4 &&
    xfade.renderDurations[1] === 4.6 &&
    xfade.renderDurations[2] === 4.2 &&
    xfade.renderDurations[3] === 3.0,
);
check("xfade filter chain has N-1 steps ending in [vout]",
  xfade.filters.length === 3 &&
    xfade.filters[0].includes("offset=3.000") &&
    xfade.filters[1].includes("offset=7.200") &&
    xfade.filters[2].includes("offset=11.000") &&
    xfade.filters[2].endsWith("[vout]"),
);

// Short clip clamping
const shortXfade = buildXfadePlan([1.0, 1.0], "smoothleft", 0.5);
check("short clip clamps fade duration safely below 0.36s", shortXfade.fadeSec <= 0.35);

// 4. Focal crop & Ken Burns expressions clamp safely and single-quote commas for FFmpeg
const crop = focalCropExpressions(0.25, 0.3);
check(
  "focalCropExpressions encodes exact normalised focal X and Y with FFmpeg single-quoting",
  crop.xExpr.startsWith("'") &&
    crop.xExpr.endsWith("'") &&
    crop.yExpr.startsWith("'") &&
    crop.yExpr.endsWith("'") &&
    crop.xExpr.includes("iw*0.25") &&
    crop.yExpr.includes("ih*0.3"),
);

const kb = focalKenBurnsExpr({ motion: "zoom_in", focalX: 0.62, focalY: 0.35, frames: 90 });
check("focalKenBurnsExpr anchors zoom_in on focal point", kb.includes("iw*0.62") && kb.includes("ih*0.35"));

// 5. Catalog formatter orders videos ahead of photos and includes tags
const catalog = formatReelMediaCatalogForPrompt([
  {
    kind: "photo",
    assetId: 10,
    filename: "bed.jpg",
    label: "Bed",
    category: "Infrared",
    durationSeconds: null,
    width: 1600,
    height: 1066,
    aiDescription: "Warm glowing red light bed",
    aiTags: ["infrared", "red-light"],
    aiQuality: 5,
  },
  {
    kind: "video",
    assetId: 20,
    filename: "hbot.mp4",
    label: "Chamber",
    category: "HBOT",
    durationSeconds: 6.4,
    width: 1080,
    height: 1920,
    aiDescription: "Client relaxing inside hyperbaric chamber",
    aiTags: ["hbot", "chamber"],
    aiQuality: 5,
  },
]);
check("catalog puts video #20 ahead of photo #10 and includes vision description",
  catalog.indexOf("#20") < catalog.indexOf("#10") &&
    catalog.includes("hyperbaric chamber") &&
    catalog.includes("red-light"),
);

console.log(`\nreelStyles: ${passed} checks passed`);
