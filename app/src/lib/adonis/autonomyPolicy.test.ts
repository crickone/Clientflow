// Run: npm test -- src/lib/adonis/autonomyPolicy.test.ts
import assert from "node:assert/strict";

import {
  checkClinicalGuardrail,
  DEFAULT_AUTONOMY_POLICY,
  evaluateAutonomy,
  HARD_MAX_AD_SHIFT_PCT,
  HARD_MAX_PROACTIVE_OUTREACH_PER_DAY,
  isWithinQuietHours,
  normalizeAutonomyPolicy,
} from "./autonomyPolicy";

// 1. Safe defaults: everything defaults to approve (never surprise-autopilot).
assert.equal(DEFAULT_AUTONOMY_POLICY.tiers.inbox_replies, "approve");
assert.equal(DEFAULT_AUTONOMY_POLICY.tiers.ad_budget_shift, "approve");
assert.equal(DEFAULT_AUTONOMY_POLICY.morningBriefTimeHm, "07:30");

// 2. Hard ceilings clamp untrusted policy edits.
const clamped = normalizeAutonomyPolicy({
  tiers: { ...DEFAULT_AUTONOMY_POLICY.tiers, ad_budget_shift: "autopilot" },
  dailyAdShiftCapPct: 95,
  dailyAdShiftCapCents: 999_999,
  minConfidence: 0.1,
  morningBriefTimeHm: "99:99",
});
assert.equal(clamped.dailyAdShiftCapPct, HARD_MAX_AD_SHIFT_PCT);
assert.equal(clamped.minConfidence, 0.5);
assert.equal(clamped.morningBriefTimeHm, "07:30");

// 3. Clinical guardrails always hold even in autopilot mode.
assert.equal(checkClinicalGuardrail("We have a 4pm massage slot free tomorrow.").flagged, false);
assert.equal(checkClinicalGuardrail("Our hyperbaric chamber cures cancer and replaces your doctor.").flagged, true);
assert.equal(checkClinicalGuardrail("I have severe chest pain after training today.").flagged, true);

const autoPolicy = normalizeAutonomyPolicy({
  tiers: {
    inbox_replies: "autopilot",
    slot_fill_outreach: "autopilot",
    churn_recovery: "autopilot",
    lead_rescue: "autopilot",
    review_replies: "autopilot",
    ad_budget_shift: "autopilot",
    voice_booking: "autopilot",
    morning_brief: "autopilot",
  },
  minConfidence: 0.85,
  dailyAdShiftCapPct: 20,
  dailyAdShiftCapCents: 10_000,
  dailyProactiveOutreachCap: 15,
});

const held = evaluateAutonomy({
  domain: "inbox_replies",
  policy: autoPolicy,
  confidence: 0.99,
  outboundText: "Stop taking your medication and try our recovery programme.",
});
assert.equal(held.verdict, "hold_for_human");
assert.ok(held.guardrailReasons.length > 0);

// 4. Autopilot executes clean high-confidence reply, downgrades low-confidence to approval.
const okSend = evaluateAutonomy({
  domain: "inbox_replies",
  policy: autoPolicy,
  confidence: 0.92,
  outboundText: "Hi Sarah, we have a Thursday 18:00 reformer slot open. Would you like me to hold it?",
});
assert.equal(okSend.verdict, "execute_now");

const lowConf = evaluateAutonomy({
  domain: "inbox_replies",
  policy: autoPolicy,
  confidence: 0.72,
  outboundText: "Sure, see you then!",
});
assert.equal(lowConf.verdict, "queue_approval");

// 5. Ad spend shift respects both percentage cap and cumulative daily cents cap.
const safeShift = evaluateAutonomy({
  domain: "ad_budget_shift",
  policy: autoPolicy,
  confidence: 0.95,
  adSpendDelta: { deltaPct: 15, deltaCents: 4000, alreadyShiftedTodayCents: 2000 },
});
assert.equal(safeShift.verdict, "execute_now");

const overPct = evaluateAutonomy({
  domain: "ad_budget_shift",
  policy: autoPolicy,
  confidence: 0.95,
  adSpendDelta: { deltaPct: 25, deltaCents: 4000 },
});
assert.equal(overPct.verdict, "queue_approval");

const overDailyCents = evaluateAutonomy({
  domain: "ad_budget_shift",
  policy: autoPolicy,
  confidence: 0.95,
  adSpendDelta: { deltaPct: 10, deltaCents: 5000, alreadyShiftedTodayCents: 6000 },
});
assert.equal(overDailyCents.verdict, "queue_approval");

// 6. Shadow mode logs cleanly without executing or approving.
const shadowPolicy = normalizeAutonomyPolicy({
  tiers: { ...DEFAULT_AUTONOMY_POLICY.tiers, slot_fill_outreach: "shadow" },
});
assert.equal(
  evaluateAutonomy({ domain: "slot_fill_outreach", policy: shadowPolicy }).verdict,
  "log_shadow",
);

// 7. 1-3 star Google reviews ALWAYS hold for human review even in autopilot mode.
const lowStar = evaluateAutonomy({
  domain: "review_replies",
  policy: autoPolicy,
  confidence: 0.99,
  reviewRating: 2,
  outboundText: "Thank you for your feedback, please reach out to us directly.",
});
assert.equal(lowStar.verdict, "hold_for_human");
assert.deepEqual(lowStar.guardrailReasons, ["low_star_review"]);

const fiveStar = evaluateAutonomy({
  domain: "review_replies",
  policy: autoPolicy,
  confidence: 0.95,
  reviewRating: 5,
  outboundText: "Thanks so much for visiting us, Mark!",
});
assert.equal(fiveStar.verdict, "execute_now");

// 8. Quiet hours and daily proactive outreach cap downgrade autopilot to queue_approval.
const lateNightUtc = Date.parse("2026-12-03T21:30:00Z"); // 21:30 Dublin GMT
const middayUtc = Date.parse("2026-12-03T13:00:00Z"); // 13:00 Dublin GMT
assert.equal(isWithinQuietHours(lateNightUtc, "20:00", "08:30"), true);
assert.equal(isWithinQuietHours(middayUtc, "20:00", "08:30"), false);

assert.equal(
  evaluateAutonomy({
    domain: "slot_fill_outreach",
    policy: autoPolicy,
    confidence: 0.95,
    nowMs: lateNightUtc,
    outboundText: "Hi, we have an open sauna slot tomorrow at 11:00.",
  }).verdict,
  "queue_approval",
);

assert.equal(
  evaluateAutonomy({
    domain: "churn_recovery",
    policy: autoPolicy,
    confidence: 0.95,
    nowMs: middayUtc,
    alreadySentProactiveToday: 15,
    outboundText: "Hi John, we haven't seen you in a few weeks.",
  }).verdict,
  "queue_approval",
);

assert.equal(
  normalizeAutonomyPolicy({ dailyProactiveOutreachCap: 999 }).dailyProactiveOutreachCap,
  HARD_MAX_PROACTIVE_OUTREACH_PER_DAY,
);

console.log("autonomyPolicy.test.ts: all checks passed.");
