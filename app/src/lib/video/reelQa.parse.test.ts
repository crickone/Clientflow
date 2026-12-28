// Run: npm test -- src/lib/video/reelQa.parse.test.ts
import assert from "node:assert/strict";

import { extractReelQaReport } from "./reelQa.parse";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

const ok = extractReelQaReport('<qa>{"approved":true,"patches":[]}</qa>', 5);
check("approved QA report returns empty patches", ok.approved && ok.patches.length === 0);

const fix = extractReelQaReport(
  `<qa>{"approved":false,"patches":[{"sceneIndex":1,"reason":"Face cut off on left edge","focalX":0.32,"focalY":0.35},{"sceneIndex":2,"reason":"Dark blurry clip — swap to red light shot","assetId":44,"text":"Twelve calm minutes — zero downtime."},{"sceneIndex":99,"assetId":12}]}</qa>`,
  4,
);
check("parses valid patches and ignores out-of-range index", !fix.approved && fix.patches.length === 2);
check("clamps focal coordinates cleanly", fix.patches[0].focalX === 0.32 && fix.patches[0].focalY === 0.35);
check("strips em dashes from patched text", !fix.patches[1].text!.includes("—"));
check("preserves replacement assetId", fix.patches[1].assetId === 44);

console.log(`\nreelQa.parse: ${passed} checks passed`);
