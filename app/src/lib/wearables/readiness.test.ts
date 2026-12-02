// Run: npm test -- src/lib/wearables/readiness.test.ts
import assert from "node:assert/strict";

import { buildReadinessSnapshot } from "./readiness";

// 1. Empty array -> null.
assert.equal(buildReadinessSnapshot([]), null);

// 2. Steps-only without sleep/HRV/RHR/readiness -> null (never fabricates a recovery score from steps alone).
assert.equal(buildReadinessSnapshot([{ day: "2026-12-01", steps: 8200 }]), null);

// 3. Direct device readiness (Oura / Whoop) wins and classifies peak band.
const direct = buildReadinessSnapshot([
  { day: "2026-11-30", readiness: 72, sleepMinutes: 420, hrvMs: 58, restingHr: 54 },
  { day: "2026-12-01", readiness: 86, sleepMinutes: 465, hrvMs: 66, restingHr: 51, steps: 9400 },
]);
assert.ok(direct);
assert.equal(direct.source, "device");
assert.equal(direct.score, 86);
assert.equal(direct.band, "peak");
assert.equal(direct.day, "2026-12-01");
assert.equal(direct.metrics.sleep, "7h 45m");
assert.equal(direct.metrics.hrvMs, 66);
assert.equal(direct.metrics.restingHr, 51);
assert.equal(direct.metrics.steps, 9400);

// 4. Low direct readiness classifies recover band.
const low = buildReadinessSnapshot([{ day: "2026-12-01", readiness: 44, sleepMinutes: 310 }]);
assert.ok(low);
assert.equal(low.band, "recover");
assert.equal(low.score, 44);

// 5. Transparent estimate for Garmin/Fitbit/Polar when device readiness is absent.
const estimated = buildReadinessSnapshot([
  { day: "2026-11-28", sleepMinutes: 430, hrvMs: 55, restingHr: 56 },
  { day: "2026-11-29", sleepMinutes: 440, hrvMs: 58, restingHr: 55 },
  { day: "2026-11-30", sleepMinutes: 450, hrvMs: 60, restingHr: 54 },
  { day: "2026-12-01", sleepMinutes: 460, hrvMs: 68, restingHr: 52 },
]);
assert.ok(estimated);
assert.equal(estimated.source, "estimated");
assert.ok(estimated.score >= 80 && estimated.score <= 100, `Expected high recovery score, got ${estimated.score}`);
assert.equal(estimated.band, "peak");

// 6. Poor sleep + suppressed HRV produces lower recovery estimate.
const fatigued = buildReadinessSnapshot([
  { day: "2026-11-29", sleepScore: 84, hrvMs: 68, restingHr: 52 },
  { day: "2026-11-30", sleepScore: 82, hrvMs: 65, restingHr: 53 },
  { day: "2026-12-01", sleepScore: 46, hrvMs: 42, restingHr: 60 },
]);
assert.ok(fatigued);
assert.equal(fatigued.source, "estimated");
assert.ok(fatigued.score < 60, `Expected recover score < 60, got ${fatigued.score}`);
assert.equal(fatigued.band, "recover");

console.log("readiness.test.ts: all checks passed.");
