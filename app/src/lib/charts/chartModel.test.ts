// Run: npm test -- src/lib/charts/chartModel.test.ts
import assert from "node:assert/strict";

import {
  computeBarWidths,
  formatCompactCurrency,
  formatCompactNumber,
  formatShortDateLabel,
  smoothSvgPath,
} from "./chartModel";

// 1. Compact formatters
assert.equal(formatCompactNumber(0), "0");
assert.equal(formatCompactNumber(272), "272");
assert.equal(formatCompactNumber(1450), "1.5k");
assert.equal(formatCompactNumber(18500), "18.5k");
assert.equal(formatCompactNumber(1_250_000), "1.3M");
assert.equal(formatCompactCurrency(272), "€272");
assert.equal(formatCompactCurrency(1760), "€1.8k");

// 2. Date label formatting
assert.equal(formatShortDateLabel("2026-12-02"), "2 Dec");
assert.equal(formatShortDateLabel("2026-01-15"), "15 Jan");
assert.equal(formatShortDateLabel("02"), "02");

// 3. Perceptual bar width scaling: balanced stays linear
const balanced = computeBarWidths([100, 50, 25]);
assert.equal(balanced.scaledPerceptually, false);
assert.deepEqual(balanced.widths, [100, 50, 25]);

// 4. Heavily skewed pipeline (like 1678 nurture + 27 new + 4 booked) engages perceptual scale
const skewed = computeBarWidths([27, 0, 2, 3, 6, 4, 184, 1678, 113, 36, 1, 383]);
assert.equal(skewed.scaledPerceptually, true);
assert.equal(skewed.widths[1], 0); // zero stays zero
assert.equal(skewed.widths[7], 100); // max stays 100%
assert.ok(skewed.widths[0]! >= 10, `27 leads should be clearly visible, got ${skewed.widths[0]}%`);
assert.ok(skewed.widths[5]! >= 4, `4 booked should be visible, got ${skewed.widths[5]}%`);
assert.ok(skewed.widths[7]! > skewed.widths[11]! && skewed.widths[11]! > skewed.widths[6]!);

// 5. Monotone cubic Bezier path
const path = smoothSvgPath([
  { x: 0, y: 100 },
  { x: 50, y: 20 },
  { x: 100, y: 80 },
  { x: 150, y: 20 },
]);
assert.ok(path.startsWith("M0.00,100.00 C"));
assert.equal(path.split(" C").length, 4); // 3 cubic segments for 4 points

console.log("chartModel.test.ts: all checks passed.");
