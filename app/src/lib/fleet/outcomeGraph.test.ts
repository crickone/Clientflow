// Run: npm test -- src/lib/fleet/outcomeGraph.test.ts
import assert from "node:assert/strict";

import {
  computeVerticalBenchmarks,
  MIN_COHORT_TENANTS,
  rankPlaybooksByOutcome,
} from "./outcomeGraph";

// 1. k-anonymity gate: cohorts below 5 tenants are suppressed completely.
const small = computeVerticalBenchmarks([
  { verticalId: "physio_chiro", leadConversionRate: 0.3, retention30dRate: 0.8, utilizationRate: 0.7, cpaCents: 2000 },
  { verticalId: "physio_chiro", leadConversionRate: 0.4, retention30dRate: 0.85, utilizationRate: 0.75, cpaCents: 1800 },
]);
assert.equal(small.length, 0);

// 2. Cohorts >= 5 tenants publish clean p25 / p50 / p75 percentiles.
const five = computeVerticalBenchmarks([
  { verticalId: "recovery_longevity", leadConversionRate: 0.2, retention30dRate: 0.7, utilizationRate: 0.5, cpaCents: 4000 },
  { verticalId: "recovery_longevity", leadConversionRate: 0.25, retention30dRate: 0.75, utilizationRate: 0.6, cpaCents: 3500 },
  { verticalId: "recovery_longevity", leadConversionRate: 0.3, retention30dRate: 0.8, utilizationRate: 0.7, cpaCents: 3000 },
  { verticalId: "recovery_longevity", leadConversionRate: 0.35, retention30dRate: 0.85, utilizationRate: 0.8, cpaCents: 2500 },
  { verticalId: "recovery_longevity", leadConversionRate: 0.4, retention30dRate: 0.9, utilizationRate: 0.9, cpaCents: 2000 },
]);
assert.equal(five.length, 1);
assert.equal(five[0]!.cohortSize, MIN_COHORT_TENANTS);
assert.equal(five[0]!.leadConversionRate.p50, 0.3);
assert.equal(five[0]!.cpaCents?.p25, 2500);
assert.equal(five[0]!.cpaCents?.p75, 3500);

// 3. Playbook ranking ignores tiny cohorts and orders by verified conversion rate.
const ranked = rankPlaybooksByOutcome([
  { playbookId: "reactivation-v1", version: "1.0", verticalId: "strength_gym", runs: 50, conversions: 10, distinctTenants: 6 },
  { playbookId: "reactivation-v2", version: "2.0", verticalId: "strength_gym", runs: 60, conversions: 21, distinctTenants: 7 },
  { playbookId: "noisy-outlier", version: "1.0", verticalId: "strength_gym", runs: 30, conversions: 29, distinctTenants: 2 },
]);
assert.equal(ranked.length, 2);
assert.equal(ranked[0]!.playbookId, "reactivation-v2");
assert.equal(ranked[0]!.conversionRate, 0.35);

console.log("outcomeGraph.test.ts: all checks passed.");
