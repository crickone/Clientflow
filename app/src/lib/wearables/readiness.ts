import { average, sleepLabel, type WearableDay } from "./model";

export type ReadinessBand = "peak" | "steady" | "recover";

export interface ReadinessSnapshot {
  /** 0-100 readiness/recovery score. */
  score: number;
  band: ReadinessBand;
  label: string;
  cue: string;
  /** "device" when read directly from Oura/Whoop; "estimated" when derived from sleep/HRV/RHR. */
  source: "device" | "estimated";
  /** Calendar date (YYYY-MM-DD) of the latest reading represented. */
  day: string;
  metrics: {
    sleep?: string;
    hrvMs?: number;
    restingHr?: number;
    steps?: number;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function bandFor(score: number): { band: ReadinessBand; label: string; cue: string } {
  if (score >= 80) {
    return {
      band: "peak",
      label: "Ready to push",
      cue: "Well recovered. Strong day for your planned training session.",
    };
  }
  if (score >= 60) {
    return {
      band: "steady",
      label: "Steady baseline",
      cue: "Recovery is on track. Stick with your scheduled session.",
    };
  }
  return {
    band: "recover",
    label: "Prioritise recovery",
    cue: "Lighter recovery signal today. Consider mobility, sleep or a lighter load.",
  };
}

/**
 * Derive a Whoop/Oura-style readiness snapshot from recent synced wearable days.
 * Pure and deterministic: returns null when there is no recent wearable signal.
 */
export function buildReadinessSnapshot(days: WearableDay[]): ReadinessSnapshot | null {
  if (days.length === 0) return null;
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  const recent = sorted.slice(-7);

  // Latest day with any meaningful reading.
  const latestWithReading = [...recent]
    .reverse()
    .find(
      (d) =>
        d.readiness !== undefined ||
        d.sleepScore !== undefined ||
        d.sleepMinutes !== undefined ||
        d.hrvMs !== undefined ||
        d.restingHr !== undefined ||
        d.steps !== undefined,
    );
  if (!latestWithReading) return null;

  const latestSleepMin = [...recent].reverse().find((d) => d.sleepMinutes !== undefined)?.sleepMinutes;
  const latestHrv = [...recent].reverse().find((d) => d.hrvMs !== undefined)?.hrvMs;
  const latestRhr = [...recent].reverse().find((d) => d.restingHr !== undefined)?.restingHr;
  const latestSteps = [...recent].reverse().find((d) => d.steps !== undefined)?.steps;

  const metrics: ReadinessSnapshot["metrics"] = {
    ...(latestSleepMin !== undefined ? { sleep: sleepLabel(latestSleepMin) } : {}),
    ...(latestHrv !== undefined ? { hrvMs: Math.round(latestHrv) } : {}),
    ...(latestRhr !== undefined ? { restingHr: Math.round(latestRhr) } : {}),
    ...(latestSteps !== undefined ? { steps: Math.round(latestSteps) } : {}),
  };

  // 1. Direct device readiness (Oura readiness / Whoop recovery).
  const latestReady = [...recent].reverse().find((d) => d.readiness !== undefined);
  if (latestReady && latestReady.readiness !== undefined) {
    const score = Math.round(clamp(latestReady.readiness, 0, 100));
    const meta = bandFor(score);
    return {
      score,
      ...meta,
      source: "device",
      day: latestReady.day,
      metrics,
    };
  }

  // 2. Transparent estimate when only sleep / HRV / resting HR are available (Garmin, Fitbit, Polar, Withings).
  const parts: Array<{ weight: number; score: number }> = [];
  const latestSleepScore = [...recent].reverse().find((d) => d.sleepScore !== undefined)?.sleepScore;
  if (latestSleepScore !== undefined) {
    parts.push({ weight: 0.45, score: clamp(latestSleepScore, 0, 100) });
  } else if (latestSleepMin !== undefined) {
    // 8h (480m) -> ~95, 7h (420m) -> ~82, 6h (360m) -> ~66, 5h (300m) -> ~48
    const s = clamp(Math.round(((latestSleepMin - 180) / 300) * 95), 25, 98);
    parts.push({ weight: 0.45, score: s });
  }

  const avgHrv = average(recent, "hrvMs");
  if (latestHrv !== undefined && avgHrv !== null && avgHrv > 0) {
    const deltaPct = (latestHrv - avgHrv) / avgHrv;
    const hrvScore = clamp(Math.round(74 + deltaPct * 80), 35, 98);
    parts.push({ weight: 0.35, score: hrvScore });
  }

  const avgRhr = average(recent, "restingHr");
  if (latestRhr !== undefined && avgRhr !== null && avgRhr > 0) {
    // Lower resting HR than personal baseline indicates stronger recovery.
    const bpmDiff = avgRhr - latestRhr;
    const rhrScore = clamp(Math.round(74 + bpmDiff * 4), 35, 98);
    parts.push({ weight: 0.2, score: rhrScore });
  }

  if (parts.length === 0) return null;
  const weightSum = parts.reduce((sum, p) => sum + p.weight, 0);
  const score = Math.round(
    clamp(parts.reduce((sum, p) => sum + p.score * (p.weight / weightSum), 0), 0, 100),
  );
  const meta = bandFor(score);

  return {
    score,
    ...meta,
    source: "estimated",
    day: latestWithReading.day,
    metrics,
  };
}
