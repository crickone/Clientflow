export interface MilestoneInput {
  businessName: string;
  memberFirstName: string;
  totalWorkouts: number;
  streakWeeks: number;
  /** Average estimated 1RM rise % across tracked lifts, or null. */
  strengthGainPct: number | null;
  /** Latest minus first InBody skeletal muscle mass (kg), or null. */
  muscleDeltaKg: number | null;
  /** Latest minus first InBody percent body fat (percentage points), or null. */
  bodyFatDeltaPct: number | null;
}

export interface MilestoneStat {
  label: string;
  value: string;
}

export interface MilestoneSummary {
  eyebrow: string;
  headline: string;
  subline: string;
  businessName: string;
  memberFirstName: string;
  stats: MilestoneStat[];
}

function round1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/**
 * Derive a truthful, shareable milestone proof summary from real member history.
 * Returns null until the member has real tracked progress to share.
 */
export function buildMilestoneSummary(input: MilestoneInput): MilestoneSummary | null {
  const {
    businessName,
    memberFirstName,
    totalWorkouts,
    streakWeeks,
    strengthGainPct,
    muscleDeltaKg,
    bodyFatDeltaPct,
  } = input;

  const hasStrength = strengthGainPct !== null && strengthGainPct >= 2;
  const hasMuscle = muscleDeltaKg !== null && muscleDeltaKg >= 0.4;
  const hasFatDrop = bodyFatDeltaPct !== null && bodyFatDeltaPct <= -0.5;
  const hasStreak = streakWeeks >= 2;
  const hasWorkouts = totalWorkouts >= 3;

  if (!hasStrength && !hasMuscle && !hasFatDrop && !hasStreak && !hasWorkouts) {
    return null;
  }

  // Pick the highest-signal headline.
  let eyebrow = "TRAINING MILESTONE";
  let headline = `${totalWorkouts} workouts logged`;
  let subline = "Consistent sessions tracked with real numbers.";

  if (hasStrength && strengthGainPct! >= 5) {
    eyebrow = "STRENGTH MILESTONE";
    headline = `+${Math.round(strengthGainPct!)}% estimated strength`;
    subline = "Average 1RM gain across tracked lifts.";
  } else if (hasMuscle) {
    eyebrow = "BODY COMPOSITION";
    headline = `+${round1(muscleDeltaKg!)} kg skeletal muscle`;
    subline = "Measured across your InBody scans.";
  } else if (hasFatDrop) {
    eyebrow = "BODY COMPOSITION";
    headline = `${round1(bodyFatDeltaPct!)}% body fat`;
    subline = "Measured across your InBody scans.";
  } else if (hasStreak && streakWeeks >= 4) {
    eyebrow = "CONSISTENCY STREAK";
    headline = `${streakWeeks}-week training streak`;
    subline = "Showing up every single week.";
  } else if (hasStrength) {
    eyebrow = "STRENGTH MILESTONE";
    headline = `+${Math.round(strengthGainPct!)}% estimated strength`;
    subline = "Average 1RM gain across tracked lifts.";
  } else if (hasStreak) {
    eyebrow = "CONSISTENCY STREAK";
    headline = `${streakWeeks}-week training streak`;
    subline = "Momentum built one session at a time.";
  }

  const stats: MilestoneStat[] = [];
  if (totalWorkouts > 0) {
    stats.push({ label: "Workouts", value: String(totalWorkouts) });
  }
  if (streakWeeks > 0) {
    stats.push({ label: "Streak", value: `${streakWeeks}w` });
  }
  if (hasStrength) {
    stats.push({ label: "Strength", value: `+${Math.round(strengthGainPct!)}%` });
  } else if (hasMuscle) {
    stats.push({ label: "Muscle", value: `+${round1(muscleDeltaKg!)} kg` });
  } else if (hasFatDrop) {
    stats.push({ label: "Body fat", value: `${round1(bodyFatDeltaPct!)}%` });
  }

  return {
    eyebrow,
    headline,
    subline,
    businessName: businessName.trim() || "Member Progress",
    memberFirstName: memberFirstName.trim(),
    stats: stats.slice(0, 3),
  };
}
