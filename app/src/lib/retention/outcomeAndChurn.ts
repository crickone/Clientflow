/**
 * Automated Outcome Proof Reports & Predictive Churn Interception.
 * Pure, deterministic scoring models with zero hidden black-box heuristics.
 */

export interface OutcomeProofInput {
  memberName: string;
  businessName: string;
  windowDays: number;
  sessionsAttended: number;
  workoutsLogged: number;
  muscleDeltaKg: number | null;
  bodyFatDeltaPct: number | null;
  hrvDeltaMs: number | null;
  restingHrDeltaBpm: number | null;
  strengthGainPct: number | null;
}

export interface OutcomeProofReport {
  headline: string;
  verifiableHighlights: string[];
  engagementScore: number; // 0..100
  summaryLine: string;
}

function round1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/**
 * Correlate real member attendance/training with objective InBody and wearable
 * outcomes to generate an honest ROI proof summary.
 */
export function buildOutcomeProofReport(input: OutcomeProofInput): OutcomeProofReport {
  const totalTouchpoints = Math.max(0, input.sessionsAttended) + Math.max(0, input.workoutsLogged);
  const targetPerMonth = 8;
  const expected = Math.max(1, (input.windowDays / 30) * targetPerMonth);
  const engagementScore = Math.min(100, Math.round((totalTouchpoints / expected) * 100));

  const highlights: string[] = [];
  if (input.sessionsAttended > 0) {
    highlights.push(
      `Attended ${input.sessionsAttended} studio session${input.sessionsAttended === 1 ? "" : "s"} in the last ${input.windowDays} days`,
    );
  }
  if (input.workoutsLogged > 0) {
    highlights.push(
      `Logged ${input.workoutsLogged} workout${input.workoutsLogged === 1 ? "" : "s"} in the app`,
    );
  }
  if (input.muscleDeltaKg !== null && input.muscleDeltaKg >= 0.2) {
    highlights.push(`+${round1(input.muscleDeltaKg)} kg skeletal muscle mass (InBody)`);
  }
  if (input.bodyFatDeltaPct !== null && input.bodyFatDeltaPct <= -0.3) {
    highlights.push(`${round1(input.bodyFatDeltaPct)}% body fat change (InBody)`);
  }
  if (input.strengthGainPct !== null && input.strengthGainPct >= 2) {
    highlights.push(`+${Math.round(input.strengthGainPct)}% average estimated 1RM strength`);
  }
  if (input.hrvDeltaMs !== null && input.hrvDeltaMs >= 3) {
    highlights.push(`+${Math.round(input.hrvDeltaMs)} ms overnight HRV improvement`);
  }
  if (input.restingHrDeltaBpm !== null && input.restingHrDeltaBpm <= -2) {
    highlights.push(`${Math.round(input.restingHrDeltaBpm)} bpm resting heart rate reduction`);
  }

  const headline =
    highlights.length > 0
      ? `${input.memberName}'s ${input.windowDays}-day progress at ${input.businessName}`
      : `${input.memberName}'s ${input.windowDays}-day check-in`;

  const summaryLine =
    highlights.length >= 2
      ? `Measurable progress across ${highlights.length} tracked outcomes.`
      : totalTouchpoints > 0
        ? `Building momentum with ${totalTouchpoints} recorded session${totalTouchpoints === 1 ? "" : "s"}.`
        : "No recent sessions recorded yet — schedule a check-in to get started.";

  return {
    headline,
    verifiableHighlights: highlights,
    engagementScore,
    summaryLine,
  };
}

export interface ChurnRiskInput {
  daysSinceLastVisit: number | null;
  visitsLast30d: number;
  visitsPrior30d: number;
  noShowsLast14d: number;
  unusedExpiringCredits: number;
  hasActiveMembership: boolean;
  /** True when the client already has an upcoming appointment or class booked. */
  hasUpcomingBooking?: boolean;
  /** True when the client holds an active package or membership. */
  hasActivePlan?: boolean;
}

export type ChurnBand = "low" | "medium" | "high";

export interface ChurnRiskAssessment {
  score: number; // 0..100
  band: ChurnBand;
  signals: string[];
  recommendedAction: string;
}

/**
 * Explainable predictive churn score for proactive operator/Adonis retention.
 */
export function scoreMemberChurnRisk(input: ChurnRiskInput): ChurnRiskAssessment {
  let score = 0;
  const signals: string[] = [];

  const hasPlan = input.hasActivePlan ?? input.hasActiveMembership;

  // 1. Attendance recency (skipped when the client already has an upcoming booking)
  if (!input.hasUpcomingBooking) {
    if (input.daysSinceLastVisit === null) {
      if (hasPlan) {
        score += 35;
        signals.push("Active plan with no recorded visits yet");
      }
    } else if (input.daysSinceLastVisit >= 21) {
      score += 45;
      signals.push(`No visit in ${input.daysSinceLastVisit} days`);
    } else if (input.daysSinceLastVisit >= 12) {
      score += 25;
      signals.push(`${input.daysSinceLastVisit} days since last visit`);
    }
  }

  // 2. Sharp frequency drop vs personal prior-30d baseline
  if (input.visitsPrior30d >= 4 && input.visitsLast30d <= Math.floor(input.visitsPrior30d * 0.4)) {
    score += 25;
    signals.push(`Visits dropped from ${input.visitsPrior30d} to ${input.visitsLast30d} this month`);
  } else if (input.visitsPrior30d >= 3 && input.visitsLast30d < input.visitsPrior30d) {
    score += 10;
    signals.push("Slight dip in monthly visit frequency");
  }

  // 3. Recent no-shows / late misses
  if (input.noShowsLast14d >= 2) {
    score += 20;
    signals.push(`${input.noShowsLast14d} missed bookings in the last 14 days`);
  } else if (input.noShowsLast14d === 1) {
    score += 8;
    signals.push("1 missed booking in the last 14 days");
  }

  // 4. Unused prepaid credits nearing expiry
  if (input.unusedExpiringCredits > 0) {
    score += 15;
    signals.push(`${input.unusedExpiringCredits} unused session credit${input.unusedExpiringCredits === 1 ? "" : "s"} expiring soon`);
  }

  score = Math.min(100, Math.max(0, score));
  const band: ChurnBand = score >= 60 ? "high" : score >= 30 ? "medium" : "low";

  let recommendedAction = "Keep current cadence. No intervention needed.";
  if (band === "high") {
    recommendedAction = input.unusedExpiringCredits > 0
      ? "Send personal WhatsApp check-in with 1-tap booking link to use expiring credits."
      : "Send personal coach check-in and offer a frictionless re-entry session this week.";
  } else if (band === "medium") {
    recommendedAction = "Share a quick progress highlight and suggest two open times for next week.";
  }

  return { score, band, signals, recommendedAction };
}
