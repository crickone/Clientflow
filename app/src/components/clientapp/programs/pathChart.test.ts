// app/src/components/clientapp/programs/pathChart.test.ts
// Run: npm test -- src/components/clientapp/programs/pathChart.test.ts
//
// The geometry behind the smooth actual-only lift chart with one flat target line.
import assert from "node:assert/strict";
import { PAD, pathGeometry, smoothPathGeometry } from "./pathGeometry";

const W = 280;
const H = 128;
const chart = {
  lift: "squat" as const,
  label: "Squat",
  soFar: [
    { week: 1, kg: 100 },
    { week: 5, kg: 105 },
    { week: 8, kg: 107.5 },
  ],
  planned: [
    { week: 8, kg: 107.5 },
    { week: 9, kg: 90 }, // simulated deload dip should NOT distort the actual curve or add jagged steps
    { week: 12, kg: 112.5 },
  ],
  nowKg: 107.5,
  endKg: 112.5,
};

const g = smoothPathGeometry(chart, 12, W, H);
assert.equal(g.yMin <= 100 && g.yMax >= 112.5, true, "y range covers actual values and block target");
assert.equal(g.points.length, 3, "plots only the 3 actual recorded points, zero synthetic step corners");
assert.ok(g.points[2]!.y < g.points[0]!.y, "higher weight sits higher on chart (smaller y)");
assert.ok(g.curvePath.startsWith("M") && g.curvePath.includes("C"), "draws a smooth cubic Bezier curve");
assert.ok(g.areaPath.startsWith("M") && g.areaPath.endsWith("Z"), "closes translucent fill down to baseline");
assert.equal(g.targetKg, 112.5, "single flat target matches block end weight");
assert.ok(g.targetY !== null && g.targetY < g.points[2]!.y, "flat target sits cleanly above current weight");

// Every plotted point stays inside the viewBox.
assert.ok(
  g.points.every((p) => p.x >= PAD.left && p.x <= W - PAD.right && p.y >= 0 && p.y <= H),
  "every point sits inside the viewBox",
);

// Legacy pathGeometry returns a flat 2-point horizontal target line (same Y at both ends).
const legacy = pathGeometry(chart, 12, W, H);
const targetPts = legacy.planned.split(" ").map((pair) => pair.split(",").map(Number) as [number, number]);
assert.equal(targetPts.length, 2, "target line is a single flat horizontal segment");
assert.equal(targetPts[0]![1], targetPts[1]![1], "target line is completely flat");

// Day one: 1 actual point draws no curve (just the dot + flat target line).
const day1 = smoothPathGeometry(
  { ...chart, soFar: [{ week: 1, kg: 100 }], planned: [{ week: 1, kg: 100 }, { week: 12, kg: 110 }], nowKg: 100, endKg: 110 },
  12,
  W,
  H,
);
assert.equal(day1.points.length, 1);
assert.equal(day1.curvePath, "", "no line segment with a single point");
assert.equal(day1.areaPath, "");
assert.equal(day1.targetKg, 110);
assert.ok(day1.targetY !== null);

// Flat line (start == target) still gets a valid range with no NaN.
const flat = smoothPathGeometry(
  { ...chart, soFar: [{ week: 1, kg: 100 }], planned: [{ week: 1, kg: 100 }], nowKg: 100, endKg: 100 },
  12,
  W,
  H,
);
assert.ok(flat.yMax > flat.yMin, "a flat line has a non-empty range");

// One-week programs do not divide by zero.
const one = smoothPathGeometry({ ...chart, soFar: [{ week: 1, kg: 100 }], planned: [{ week: 1, kg: 100 }], endKg: 100 }, 1, W, H);
assert.ok(Number.isFinite(one.points[0]!.x) && Number.isFinite(one.points[0]!.y));

// Round 2 starts at left edge (PAD.left).
const round2 = smoothPathGeometry(
  { ...chart, soFar: [{ week: 5, kg: 100 }, { week: 7, kg: 105 }], planned: [{ week: 7, kg: 105 }, { week: 8, kg: 110 }], endKg: 110 },
  8,
  W,
  H,
  5,
);
assert.equal(round2.points[0]!.x, PAD.left, "first week of round sits at PAD.left");

console.log("programs/pathChart: ok");
