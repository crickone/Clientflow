// Run: npm test -- src/lib/retention/outcomeAndChurn.test.ts
import assert from "node:assert/strict";

import { buildOutcomeProofReport, scoreMemberChurnRisk } from "./outcomeAndChurn";

// 1. Outcome Proof Report correlates sessions with objective biometric changes
const report = buildOutcomeProofReport({
  memberName: "Aoife",
  businessName: "Inspire Studio",
  windowDays: 60,
  sessionsAttended: 18,
  workoutsLogged: 14,
  muscleDeltaKg: 1.1,
  bodyFatDeltaPct: -1.6,
  hrvDeltaMs: 7,
  restingHrDeltaBpm: -4,
  strengthGainPct: 11,
});
assert.equal(report.engagementScore, 100);
assert.ok(report.verifiableHighlights.length >= 6);
assert.ok(report.verifiableHighlights.some((h) => h.includes("+1.1 kg skeletal muscle")));
assert.ok(report.verifiableHighlights.some((h) => h.includes("-4 bpm resting heart rate")));

// 2. High churn risk: 26 days quiet + sharp drop + expiring credits
const high = scoreMemberChurnRisk({
  daysSinceLastVisit: 26,
  visitsLast30d: 1,
  visitsPrior30d: 10,
  noShowsLast14d: 1,
  unusedExpiringCredits: 3,
  hasActiveMembership: true,
});
assert.equal(high.band, "high");
assert.ok(high.score >= 70);
assert.ok(high.signals.length >= 3);
assert.ok(high.recommendedAction.includes("expiring credits"));

// 3. Healthy active member -> low churn risk
const low = scoreMemberChurnRisk({
  daysSinceLastVisit: 2,
  visitsLast30d: 11,
  visitsPrior30d: 10,
  noShowsLast14d: 0,
  unusedExpiringCredits: 0,
  hasActiveMembership: true,
});
assert.equal(low.band, "low");
assert.equal(low.score, 0);

console.log("outcomeAndChurn.test.ts: all checks passed.");
