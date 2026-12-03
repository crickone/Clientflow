// Run: npm test -- src/lib/adonis/routinesModel.test.ts
import assert from "node:assert/strict";

import { DEFAULT_AUTONOMY_POLICY } from "./autonomyPolicy";
import { countRoutineTiers, ROUTINE_DEFINITIONS, TIER_OPTIONS } from "./routinesModel";

assert.equal(ROUTINE_DEFINITIONS.length, 8);
assert.equal(TIER_OPTIONS.length, 3);

const defaults = countRoutineTiers(DEFAULT_AUTONOMY_POLICY);
assert.deepEqual(defaults, { autopilot: 0, approve: 8, shadow: 0 });

const mixed = countRoutineTiers({
  ...DEFAULT_AUTONOMY_POLICY,
  tiers: {
    morning_brief: "autopilot",
    inbox_replies: "approve",
    slot_fill_outreach: "autopilot",
    churn_recovery: "approve",
    lead_rescue: "approve",
    review_replies: "autopilot",
    ad_budget_shift: "shadow",
    voice_booking: "approve",
  },
});
assert.deepEqual(mixed, { autopilot: 3, approve: 4, shadow: 1 });

const briefDef = ROUTINE_DEFINITIONS.find((d) => d.domain === "morning_brief");
assert.ok(briefDef?.scheduleSummary);
assert.ok(briefDef.scheduleSummary(DEFAULT_AUTONOMY_POLICY).includes("07:30"));

console.log("routinesModel.test.ts: all checks passed.");
