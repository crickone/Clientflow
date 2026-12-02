import {
  evaluateAutonomy,
  type AutonomyEvaluation,
  type AutonomyPolicy,
} from "@/lib/adonis/autonomyPolicy";

export interface ServiceCapacityInput {
  serviceName: string;
  /** Booked appointments/class seats over the next 7 days. */
  bookedSlots7d: number;
  /** Total sellable capacity slots over the next 7 days. */
  totalSlots7d: number;
  /** Open slots specifically within the next 48 hours. */
  openSlots48h: number;
  /** Number of warm bundle holders / recent clients eligible for slot-fill outreach. */
  warmAudienceCount: number;
}

export interface AdSetPerformanceInput {
  adSetId: string;
  adSetName: string;
  serviceName: string;
  dailyBudgetCents: number;
  spendCents7d: number;
  conversions7d: number;
  revenueCents7d: number;
  targetCpaCents: number;
}

export type ClosedLoopActionKind =
  | "scale_ad_budget"
  | "trim_ad_budget"
  | "slot_fill_outreach";

export interface ClosedLoopRecommendation {
  kind: ClosedLoopActionKind;
  priority: number; // higher = act sooner
  serviceName: string;
  title: string;
  rationale: string;
  /** Present for ad budget shifts. */
  adSetId?: string;
  proposedDailyBudgetCents?: number;
  deltaCents?: number;
  deltaPct?: number;
  /** Present for slot-fill outreach. */
  openSlots48h?: number;
  warmAudienceCount?: number;
  /** Evaluated through the tenant's AutonomyPolicy. */
  autonomy: AutonomyEvaluation;
}

export function utilizationRate(booked: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(1, booked / total));
}

/**
 * Closed-loop optimization model coupling live room/class utilization, Meta
 * ad-set economics (CPA & ROAS), warm member pool, and the tenant's
 * Graduated Autonomy Policy. Pure & deterministic.
 */
export function buildClosedLoopRecommendations(input: {
  capacities: ServiceCapacityInput[];
  adSets: AdSetPerformanceInput[];
  policy: AutonomyPolicy;
  alreadyShiftedTodayCents?: number;
}): ClosedLoopRecommendation[] {
  const recs: ClosedLoopRecommendation[] = [];
  const capByService = new Map(
    input.capacities.map((c) => [c.serviceName.trim().toLowerCase(), c]),
  );

  let cumulativeShift = Math.max(0, input.alreadyShiftedTodayCents ?? 0);

  // 1. Evaluate active Meta Ad Sets against real room/timetable utilization + CPA.
  for (const ad of input.adSets) {
    if (ad.dailyBudgetCents <= 0) continue;
    const cap = capByService.get(ad.serviceName.trim().toLowerCase());
    const util = cap ? utilizationRate(cap.bookedSlots7d, cap.totalSlots7d) : 0.5;
    const cpaCents = ad.conversions7d > 0 ? Math.round(ad.spendCents7d / ad.conversions7d) : null;
    const roas = ad.spendCents7d > 0 ? ad.revenueCents7d / ad.spendCents7d : 0;

    // Case A: Room is nearly full (>= 90%) — trim spend so we don't buy leads for sold-out slots.
    if (cap && cap.totalSlots7d > 0 && util >= 0.9) {
      const trimPct = Math.min(20, Math.max(10, input.policy.dailyAdShiftCapPct || 15));
      const deltaCents = -Math.round((ad.dailyBudgetCents * trimPct) / 100);
      const proposed = Math.max(500, ad.dailyBudgetCents + deltaCents);
      const autonomy = evaluateAutonomy({
        domain: "ad_budget_shift",
        policy: input.policy,
        confidence: 0.92,
        adSpendDelta: {
          deltaPct: -trimPct,
          deltaCents,
          alreadyShiftedTodayCents: cumulativeShift,
        },
      });
      cumulativeShift += Math.abs(deltaCents);
      recs.push({
        kind: "trim_ad_budget",
        priority: 90,
        serviceName: ad.serviceName,
        adSetId: ad.adSetId,
        title: `Trim ${ad.adSetName} by ${trimPct}% (${Math.round(util * 100)}% full)`,
        rationale: `${ad.serviceName} is at ${Math.round(util * 100)}% capacity for the next 7 days (${cap.bookedSlots7d}/${cap.totalSlots7d} slots). Reducing spend prevents paying Meta for leads you cannot book.`,
        proposedDailyBudgetCents: proposed,
        deltaCents,
        deltaPct: -trimPct,
        autonomy,
      });
      continue;
    }

    // Case B: Poor economics (spent >= 1.5x target CPA with 0 conversions, or CPA > 1.4x target) -> trim.
    const zeroConvOverspend = ad.conversions7d === 0 && ad.spendCents7d >= ad.targetCpaCents * 1.5;
    const highCpa = cpaCents !== null && cpaCents > ad.targetCpaCents * 1.4 && roas < 2;
    if (zeroConvOverspend || highCpa) {
      const trimPct = Math.min(20, Math.max(10, input.policy.dailyAdShiftCapPct || 15));
      const deltaCents = -Math.round((ad.dailyBudgetCents * trimPct) / 100);
      const proposed = Math.max(500, ad.dailyBudgetCents + deltaCents);
      const autonomy = evaluateAutonomy({
        domain: "ad_budget_shift",
        policy: input.policy,
        confidence: 0.89,
        adSpendDelta: {
          deltaPct: -trimPct,
          deltaCents,
          alreadyShiftedTodayCents: cumulativeShift,
        },
      });
      cumulativeShift += Math.abs(deltaCents);
      recs.push({
        kind: "trim_ad_budget",
        priority: 85,
        serviceName: ad.serviceName,
        adSetId: ad.adSetId,
        title: `Trim underperforming ${ad.adSetName} by ${trimPct}%`,
        rationale: zeroConvOverspend
          ? `Spent €${(ad.spendCents7d / 100).toFixed(0)} in 7 days with 0 recorded bookings/sales.`
          : `7-day CPA (€${((cpaCents ?? 0) / 100).toFixed(0)}) is above target (€${(ad.targetCpaCents / 100).toFixed(0)}).`,
        proposedDailyBudgetCents: proposed,
        deltaCents,
        deltaPct: -trimPct,
        autonomy,
      });
      continue;
    }

    // Case C: Open capacity (< 65% full) AND efficient acquisition (CPA <= target or ROAS >= 3) -> scale!
    const efficient =
      (cpaCents !== null && cpaCents <= ad.targetCpaCents) || (ad.conversions7d >= 2 && roas >= 3);
    if (util < 0.65 && efficient) {
      const maxPct = input.policy.dailyAdShiftCapPct > 0 ? input.policy.dailyAdShiftCapPct : 15;
      const scalePct = Math.min(15, maxPct);
      const rawDelta = Math.round((ad.dailyBudgetCents * scalePct) / 100);
      const cappedDelta =
        input.policy.dailyAdShiftCapCents > 0
          ? Math.min(rawDelta, Math.max(0, input.policy.dailyAdShiftCapCents - cumulativeShift))
          : rawDelta;
      if (cappedDelta >= 200) {
        const effectivePct = Math.round((cappedDelta / ad.dailyBudgetCents) * 100);
        const autonomy = evaluateAutonomy({
          domain: "ad_budget_shift",
          policy: input.policy,
          confidence: 0.91,
          adSpendDelta: {
            deltaPct: effectivePct,
            deltaCents: cappedDelta,
            alreadyShiftedTodayCents: cumulativeShift,
          },
        });
        cumulativeShift += cappedDelta;
        recs.push({
          kind: "scale_ad_budget",
          priority: 80,
          serviceName: ad.serviceName,
          adSetId: ad.adSetId,
          title: `Scale ${ad.adSetName} by +${effectivePct}% to fill open rooms`,
          rationale: `${ad.serviceName} has open capacity (${Math.round(util * 100)}% booked) while acquiring bookings efficiently (${ad.conversions7d} in 7d, ROAS ${roas.toFixed(1)}x).`,
          proposedDailyBudgetCents: ad.dailyBudgetCents + cappedDelta,
          deltaCents: cappedDelta,
          deltaPct: effectivePct,
          autonomy,
        });
      }
    }
  }

  // 2. Evaluate near-term 48h unfilled slots for zero-ad-cost WhatsApp slot-fill outreach.
  for (const cap of input.capacities) {
    if (cap.openSlots48h < 2 || cap.warmAudienceCount <= 0) continue;
    const autonomy = evaluateAutonomy({
      domain: "slot_fill_outreach",
      policy: input.policy,
      confidence: 0.9,
      outboundText: `Hi, we have ${cap.openSlots48h} ${cap.serviceName} openings over the next 48 hours. Reply if you would like us to reserve one for you.`,
    });
    recs.push({
      kind: "slot_fill_outreach",
      priority: 95,
      serviceName: cap.serviceName,
      title: `Fill ${cap.openSlots48h} open ${cap.serviceName} slots (48h)`,
      rationale: `${cap.warmAudienceCount} warm clients/bundle holders match ${cap.serviceName}. Reaching out fills rooms with zero extra ad spend.`,
      openSlots48h: cap.openSlots48h,
      warmAudienceCount: cap.warmAudienceCount,
      autonomy,
    });
  }

  return recs.sort((a, b) => b.priority - a.priority);
}
