// Run: npm test -- src/lib/clientapp/milestones.test.ts
import assert from "node:assert/strict";

import { buildMilestoneSummary } from "./milestones";

// 1. Brand-new member with < 3 workouts and no deltas -> null.
assert.equal(
  buildMilestoneSummary({
    businessName: "Optimal Health",
    memberFirstName: "Ciara",
    totalWorkouts: 1,
    streakWeeks: 1,
    strengthGainPct: null,
    muscleDeltaKg: null,
    bodyFatDeltaPct: null,
  }),
  null,
);

// 2. Meaningful strength gain takes headline + builds up to 3 stats.
const strong = buildMilestoneSummary({
  businessName: "Inspire Fitness",
  memberFirstName: "Sean",
  totalWorkouts: 18,
  streakWeeks: 6,
  strengthGainPct: 12.4,
  muscleDeltaKg: 0.9,
  bodyFatDeltaPct: -1.3,
});
assert.ok(strong);
assert.equal(strong.eyebrow, "STRENGTH MILESTONE");
assert.equal(strong.headline, "+12% estimated strength");
assert.equal(strong.stats.length, 3);
assert.deepEqual(strong.stats[0], { label: "Workouts", value: "18" });
assert.deepEqual(strong.stats[1], { label: "Streak", value: "6w" });
assert.deepEqual(strong.stats[2], { label: "Strength", value: "+12%" });

// 3. InBody muscle gain surfaces cleanly even without strength tracking.
const body = buildMilestoneSummary({
  businessName: "Optimal Health",
  memberFirstName: "Niamh",
  totalWorkouts: 4,
  streakWeeks: 0,
  strengthGainPct: null,
  muscleDeltaKg: 1.4,
  bodyFatDeltaPct: -1.8,
});
assert.ok(body);
assert.equal(body.eyebrow, "BODY COMPOSITION");
assert.equal(body.headline, "+1.4 kg skeletal muscle");
assert.equal(body.stats.some((s) => s.label === "Muscle" && s.value === "+1.4 kg"), true);

// 4. Pure workout count milestone when workouts >= 3.
const steady = buildMilestoneSummary({
  businessName: "Healthwise Studio",
  memberFirstName: "Alex",
  totalWorkouts: 5,
  streakWeeks: 1,
  strengthGainPct: null,
  muscleDeltaKg: null,
  bodyFatDeltaPct: null,
});
assert.ok(steady);
assert.equal(steady.headline, "5 workouts logged");

console.log("milestones.test.ts: all checks passed.");
