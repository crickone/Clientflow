// Run: npm test -- src/lib/adonis/proactiveModel.test.ts
import assert from "node:assert/strict";

import { DEFAULT_AUTONOMY_POLICY, normalizeAutonomyPolicy } from "./autonomyPolicy";
import {
  buildProactivePushAlert,
  computeEarnedTrust,
  computeProactiveKpis30d,
  formatEurWhole,
  formatHoursSaved,
  isSafeForBatchApprove,
} from "./proactiveModel";

const NOW = Date.parse("2026-12-03T14:00:00Z");

// 1. Batch safety strictly excludes held items and non-pending items.
assert.equal(isSafeForBatchApprove({ status: "pending", guardrailReasons: [] }), true);
assert.equal(isSafeForBatchApprove({ status: "held", guardrailReasons: ["low_star_review"] }), false);
assert.equal(isSafeForBatchApprove({ status: "pending", guardrailReasons: ["clinical_emergency_or_red_flag"] }), false);
assert.equal(isSafeForBatchApprove({ status: "approved", guardrailReasons: [] }), false);

// 2. Earned Trust: requires >= 10 decided actions AND >= 90% unchanged approvals.
const trustRows = [
  // 9 approved + 1 edited = 10 decided, 90% unchanged -> ready for Autopilot!
  ...Array.from({ length: 9 }, () => ({
    domain: "slot_fill_outreach",
    status: "approved",
    decidedAt: NOW - 86_400_000,
    createdAt: NOW - 86_400_000,
  })),
  {
    domain: "slot_fill_outreach",
    status: "edited_approved",
    decidedAt: NOW - 86_400_000,
    createdAt: NOW - 86_400_000,
  },
  // Only 9 approved (sample < 10) -> not yet eligible
  ...Array.from({ length: 9 }, () => ({
    domain: "review_replies",
    status: "approved",
    decidedAt: NOW - 86_400_000,
    createdAt: NOW - 86_400_000,
  })),
  // 10 decided, 8 approved + 2 dismissed = 80% -> below 90% threshold
  ...Array.from({ length: 8 }, () => ({
    domain: "churn_recovery",
    status: "approved",
    decidedAt: NOW - 86_400_000,
    createdAt: NOW - 86_400_000,
  })),
  ...Array.from({ length: 2 }, () => ({
    domain: "churn_recovery",
    status: "dismissed",
    decidedAt: NOW - 86_400_000,
    createdAt: NOW - 86_400_000,
  })),
];

const trusts = computeEarnedTrust(trustRows, DEFAULT_AUTONOMY_POLICY, new Set(), NOW);
const slotTrust = trusts.find((t) => t.domain === "slot_fill_outreach")!;
const revTrust = trusts.find((t) => t.domain === "review_replies")!;
const churnTrust = trusts.find((t) => t.domain === "churn_recovery")!;

assert.equal(slotTrust.totalDecided, 10);
assert.equal(slotTrust.unchangedRate, 0.9);
assert.equal(slotTrust.readyForAutopilot, true);

assert.equal(revTrust.totalDecided, 9);
assert.equal(revTrust.readyForAutopilot, false);

assert.equal(churnTrust.unchangedRate, 0.8);
assert.equal(churnTrust.readyForAutopilot, false);

// Dismissed prompt or already-autopilot domain never prompts again.
const dismissed = computeEarnedTrust(trustRows, DEFAULT_AUTONOMY_POLICY, new Set(["slot_fill_outreach"]), NOW);
assert.equal(dismissed.find((t) => t.domain === "slot_fill_outreach")!.readyForAutopilot, false);

const alreadyAuto = computeEarnedTrust(
  trustRows,
  normalizeAutonomyPolicy({ tiers: { slot_fill_outreach: "autopilot" } }),
  new Set(),
  NOW,
);
assert.equal(alreadyAuto.find((t) => t.domain === "slot_fill_outreach")!.readyForAutopilot, false);

// 3. Strict 30d KPI separation: pending never inflates verified EUR.
const kpis = computeProactiveKpis30d(
  [
    {
      id: 1,
      domain: "slot_fill_outreach",
      status: "pending",
      targetLabel: "Aoife",
      title: "Fill sauna slot",
      expectedValueCents: 6500,
      verifiedValueCents: null,
      verifiedReason: null,
      verifiedAt: null,
      minutesSaved: 5,
      createdAt: NOW - 3600_000,
      executedAt: null,
    },
    {
      id: 2,
      domain: "churn_recovery",
      status: "approved",
      targetLabel: "Liam",
      title: "Check in with Liam",
      expectedValueCents: 8000,
      verifiedValueCents: 6400,
      verifiedReason: "Booked Sports massage on 2026-12-02 — €64",
      verifiedAt: NOW - 7200_000,
      minutesSaved: 5,
      createdAt: NOW - 86_400_000,
      executedAt: NOW - 86_400_000,
    },
    {
      id: 3,
      domain: "review_replies",
      status: "auto_executed",
      targetLabel: "Ciara",
      title: "Reply to 5-star review",
      expectedValueCents: 0,
      verifiedValueCents: null,
      verifiedReason: null,
      verifiedAt: null,
      minutesSaved: 3,
      createdAt: NOW - 86_400_000,
      executedAt: NOW - 86_400_000,
    },
    {
      id: 4,
      domain: "slot_fill_outreach",
      status: "shadow",
      targetLabel: "Niamh",
      title: "Shadow fill",
      expectedValueCents: 5000,
      verifiedValueCents: null,
      verifiedReason: null,
      verifiedAt: null,
      minutesSaved: 5,
      createdAt: NOW - 86_400_000,
      executedAt: null,
    },
  ],
  NOW,
);

assert.equal(kpis.verifiedValueCents, 6400);
assert.equal(kpis.pendingOpportunityCents, 6500);
assert.equal(kpis.minutesSaved, 8);
assert.equal(kpis.actionsExecuted, 2);
assert.equal(kpis.actionsShadowLogged, 1);
assert.equal(kpis.verifiedProofs.length, 1);
assert.equal(formatEurWhole(6400), "€64");
assert.equal(formatHoursSaved(90), "1.5h");

// 4. Bundled mobile push alert: zero spam on low-priority/shadow; held wins focus.
assert.equal(
  buildProactivePushAlert([
    { id: 1, status: "shadow", priority: 95, title: "Shadow item", expectedValueCents: 5000 },
    { id: 2, status: "pending", priority: 70, title: "Low prio review", expectedValueCents: 0 },
  ]),
  null,
);

const heldAlert = buildProactivePushAlert([
  { id: 10, status: "pending", priority: 90, title: "Fill sauna slot", expectedValueCents: 6400 },
  { id: 11, status: "held", priority: 95, title: "Reply to 2-star review", expectedValueCents: 0 },
]);
assert.ok(heldAlert);
assert.equal(heldAlert.focusId, 11);
assert.equal(heldAlert.href, "/adonis?tab=queue&focus=11");
assert.ok(heldAlert.body.includes("1 held"));

const batchAlert = buildProactivePushAlert([
  { id: 20, status: "pending", priority: 92, title: "Fill tomorrow 11:00 massage", expectedValueCents: 6400 },
  { id: 21, status: "pending", priority: 88, title: "Follow up quiet lead Niamh", expectedValueCents: 6400 },
]);
assert.ok(batchAlert);
assert.equal(batchAlert.focusId, 20);
assert.equal(batchAlert.title, "Adonis: 2 proposals ready");
assert.ok(batchAlert.body.includes("€128"));

console.log("proactiveModel.test.ts: all checks passed.");
