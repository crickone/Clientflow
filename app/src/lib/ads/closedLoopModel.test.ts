// Run: npm test -- src/lib/ads/closedLoopModel.test.ts
import assert from "node:assert/strict";

import { DEFAULT_AUTONOMY_POLICY, normalizeAutonomyPolicy } from "@/lib/adonis/autonomyPolicy";
import { buildClosedLoopRecommendations } from "./closedLoopModel";

const autoPolicy = normalizeAutonomyPolicy({
  tiers: {
    ...DEFAULT_AUTONOMY_POLICY.tiers,
    ad_budget_shift: "autopilot",
    slot_fill_outreach: "autopilot",
  },
  minConfidence: 0.85,
  dailyAdShiftCapPct: 20,
  dailyAdShiftCapCents: 10_000,
});

const recs = buildClosedLoopRecommendations({
  policy: autoPolicy,
  capacities: [
    // Low utilization + warm audience -> scale ads AND trigger 48h slot-fill
    { serviceName: "Hyperbaric Oxygen", bookedSlots7d: 8, totalSlots7d: 20, openSlots48h: 4, warmAudienceCount: 18 },
    // Nearly sold out -> trim ads
    { serviceName: "Reformer Pilates", bookedSlots7d: 19, totalSlots7d: 20, openSlots48h: 0, warmAudienceCount: 10 },
  ],
  adSets: [
    {
      adSetId: "adset_hbot",
      adSetName: "HBOT Intro Offer",
      serviceName: "Hyperbaric Oxygen",
      dailyBudgetCents: 5000,
      spendCents7d: 28000,
      conversions7d: 10,
      revenueCents7d: 140000,
      targetCpaCents: 3500,
    },
    {
      adSetId: "adset_reformer",
      adSetName: "Reformer Trial",
      serviceName: "Reformer Pilates",
      dailyBudgetCents: 4000,
      spendCents7d: 20000,
      conversions7d: 8,
      revenueCents7d: 80000,
      targetCpaCents: 3000,
    },
    {
      adSetId: "adset_bleeding",
      adSetName: "Cold Generic",
      serviceName: "Massage",
      dailyBudgetCents: 3000,
      spendCents7d: 12000,
      conversions7d: 0,
      revenueCents7d: 0,
      targetCpaCents: 3000,
    },
  ],
});

// Slot-fill comes first (priority 95)
assert.equal(recs[0]!.kind, "slot_fill_outreach");
assert.equal(recs[0]!.serviceName, "Hyperbaric Oxygen");
assert.equal(recs[0]!.autonomy.verdict, "execute_now");

// Sold-out Reformer trims ad spend (priority 90)
const trimSoldOut = recs.find((r) => r.adSetId === "adset_reformer");
assert.ok(trimSoldOut);
assert.equal(trimSoldOut.kind, "trim_ad_budget");
assert.ok((trimSoldOut.deltaCents ?? 0) < 0);
assert.equal(trimSoldOut.autonomy.verdict, "execute_now");

// Zero-conversion overspend trims ad spend (priority 85)
const trimCold = recs.find((r) => r.adSetId === "adset_bleeding");
assert.ok(trimCold);
assert.equal(trimCold.kind, "trim_ad_budget");

// Under-utilized efficient HBOT scales within daily cap (priority 80)
const scaleHbot = recs.find((r) => r.adSetId === "adset_hbot");
assert.ok(scaleHbot);
assert.equal(scaleHbot.kind, "scale_ad_budget");
assert.ok((scaleHbot.deltaCents ?? 0) > 0);
assert.ok((scaleHbot.deltaPct ?? 0) <= autoPolicy.dailyAdShiftCapPct);

// Default policy (approve tier) queues every action for operator sign-off
const approveRecs = buildClosedLoopRecommendations({
  policy: DEFAULT_AUTONOMY_POLICY,
  capacities: [{ serviceName: "Hyperbaric Oxygen", bookedSlots7d: 4, totalSlots7d: 20, openSlots48h: 3, warmAudienceCount: 9 }],
  adSets: [],
});
assert.equal(approveRecs.length, 1);
assert.equal(approveRecs[0]!.autonomy.verdict, "queue_approval");

console.log("closedLoopModel.test.ts: all checks passed.");
