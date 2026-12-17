// Pure workout-log model: types + set maths shared by server and client (no server-only).
import type { PlannedExercise } from "@/lib/programs/types";
import type { BlockType, ConditioningMeta } from "@/lib/workoutModel";

export interface LoggedSet {
  weightKg: number | null;
  reps: number | null;
  done: boolean;
  /** A program session: the weight the program planned for this set. */
  targetKg?: number | null;
  /** How hard the set felt, 1 to 10, if the member said. */
  rpe?: number | null;
  /** Logged cardio distance in metres. */
  distanceM?: number | null;
  /** Logged cardio/circuit duration in seconds. */
  durationSec?: number | null;
  /** Logged circuit rounds completed. */
  roundsCompleted?: number | null;
  /** Logged pace string (e.g. "4:15/km"). */
  paceText?: string | null;
}

/** One exercise inside a logged session: what the coach set, and what was lifted/completed. */
export interface SessionExercise {
  id: number;
  section: "warmup" | "workout" | "cooldown";
  exerciseKey: string;
  name: string;
  targetSets: number;
  targetReps: string | null;
  restSeconds: number;
  notes: string | null;
  /** Done back to back with the exercise above (superset or circuit). */
  joined?: boolean;
  /** Target load copied from the programme as written ("70%", "RPE 8"). */
  load?: string | null;
  /** A program session: the planned sets this exercise was started with. */
  plan?: PlannedExercise | null;
  /** Unified block type: strength, cardio, or circuit. */
  blockType?: BlockType;
  /** Prescribed cardio/circuit targets snapshot. */
  cardioMeta?: ConditioningMeta | null;
  sets: LoggedSet[];
}

export interface SessionView {
  id: number;
  clientId: number;
  programId: number | null;
  /** The DIY program enrolment this session belongs to. */
  enrolmentId?: number | null;
  dayPosition: number;
  programTitle: string;
  dayName: string;
  startedAt: number;
  finishedAt: number | null;
  sessionRpe?: number | null;
  soreness?: number | null;
  exercises: SessionExercise[];
}

/** Library exercises key by id, anything typed in by name, so history follows the exercise across programmes. */
export function exerciseKey(exerciseId: number | null | undefined, name: string): string {
  if (exerciseId) return `lib:${exerciseId}`;
  return `name:${name.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

/** "62.5", "62,5", " 60 " -> number; blank or nonsense -> null. Rounded to 0.25 kg. */
export function parseWeight(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 1000) return null;
  return Math.round(n * 4) / 4;
}

export function parseReps(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/**
 * The first whole number in a rep target like "8-10", "12" or "10 reps", used
 * to prefill reps. A timed target ("30-45 seconds", "5 minutes") is not reps.
 */
export function targetRepsNumber(target: string | null): number | null {
  if (!target || /[a-z]/i.test(target.replace(/\b(reps?|each( side| leg| arm)?|per side|x)\b/gi, ""))) return null;
  const m = target.match(/\d+/);
  if (!m) return null;
  const n = Number(m[0]);
  return n > 0 && n < 1000 ? n : null;
}

export function formatKg(kg: number): string {
  return `${Number(kg.toFixed(2))} kg`;
}

export function formatSet(s: Pick<LoggedSet, "weightKg" | "reps" | "distanceM" | "durationSec" | "roundsCompleted">): string {
  if (s.distanceM && s.distanceM > 0) {
    const d = s.distanceM >= 1000 ? `${(s.distanceM / 1000).toFixed(2).replace(/\.?0+$/, "")} km` : `${s.distanceM} m`;
    if (s.durationSec && s.durationSec > 0) return `${d} · ${Math.floor(s.durationSec / 60)}:${String(s.durationSec % 60).padStart(2, "0")}`;
    return d;
  }
  if (s.roundsCompleted && s.roundsCompleted > 0) return `${s.roundsCompleted} rounds`;
  if (s.durationSec && s.durationSec > 0) return `${Math.floor(s.durationSec / 60)}:${String(s.durationSec % 60).padStart(2, "0")}`;
  if (s.weightKg !== null && s.weightKg > 0 && s.reps !== null) return `${formatKg(s.weightKg)} x ${s.reps}`;
  if (s.reps !== null) return `${s.reps} reps`;
  if (s.weightKg !== null && s.weightKg > 0) return formatKg(s.weightKg);
  return "Done";
}

export interface ConditioningSummary {
  sessions30: number;
  totalDistanceKm30: number;
  totalMinutes30: number;
  avgRpe30: number | null;
  rpePoints: Array<{ at: number; value: number }>;
}

/** Summarise last 30 days of cardio distance, conditioning minutes, and session RPE. */
export function conditioningSummary(sessions: SessionView[], nowMs = Date.now()): ConditioningSummary {
  const cutoff = nowMs - 30 * 86_400_000;
  let sessions30 = 0;
  let totalDistanceM = 0;
  let totalDurationSec = 0;
  const rpes: number[] = [];
  const rpePoints: Array<{ at: number; value: number }> = [];

  const recent = [...sessions]
    .filter((s) => s.finishedAt != null && s.finishedAt >= cutoff)
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));

  for (const s of recent) {
    let hadCond = false;
    for (const ex of s.exercises) {
      if (ex.blockType === "cardio" || ex.blockType === "circuit") hadCond = true;
      for (const set of ex.sets) {
        if (!set.done) continue;
        if (set.distanceM && set.distanceM > 0) {
          totalDistanceM += set.distanceM;
          hadCond = true;
        }
        if (set.durationSec && set.durationSec > 0) {
          totalDurationSec += set.durationSec;
          hadCond = true;
        }
      }
    }
    if (hadCond) sessions30++;
    if (s.sessionRpe != null && s.sessionRpe > 0) {
      rpes.push(s.sessionRpe);
      rpePoints.push({ at: s.finishedAt!, value: s.sessionRpe });
    }
  }

  return {
    sessions30,
    totalDistanceKm30: Math.round((totalDistanceM / 1000) * 10) / 10,
    totalMinutes30: Math.round(totalDurationSec / 60),
    avgRpe30: rpes.length ? Math.round((rpes.reduce((a, b) => a + b, 0) / rpes.length) * 10) / 10 : null,
    rpePoints,
  };
}

/** Estimated one-rep max (Epley). A single is the lift itself. */
export function estimatedMax(weightKg: number, reps: number): number {
  if (reps <= 1) return weightKg;
  return weightKg * (1 + reps / 30);
}

/** The strongest completed set by estimated max, or null if none carried a weight. */
export function bestSet(sets: LoggedSet[]): { weightKg: number; reps: number; e1rm: number } | null {
  let best: { weightKg: number; reps: number; e1rm: number } | null = null;
  for (const s of sets) {
    if (!s.done || s.weightKg === null || s.weightKg <= 0 || s.reps === null) continue;
    const e1rm = estimatedMax(s.weightKg, s.reps);
    if (!best || e1rm > best.e1rm || (e1rm === best.e1rm && s.weightKg > best.weightKg)) best = { weightKg: s.weightKg, reps: s.reps, e1rm };
  }
  return best;
}

/** Total kg moved (weight x reps over completed sets). */
export function volumeKg(exercises: Pick<SessionExercise, "sets">[]): number {
  let total = 0;
  for (const ex of exercises) for (const s of ex.sets) if (s.done && s.weightKg && s.reps) total += s.weightKg * s.reps;
  return Math.round(total);
}

export function setsDone(exercises: Pick<SessionExercise, "sets">[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const ex of exercises) {
    total += ex.sets.length;
    done += ex.sets.filter((s) => s.done).length;
  }
  return { done, total };
}

/**
 * Ticking a set off with a blank box fills it from what the member did on
 * that set last time, else the set above it today, else (reps only) the
 * coach's target. A box they typed in is kept.
 */
export function completeSet(
  set: Pick<LoggedSet, "weightKg" | "reps">,
  previous: Pick<LoggedSet, "weightKg" | "reps"> | undefined,
  above: Pick<LoggedSet, "weightKg" | "reps"> | undefined,
  targetReps: string | null,
): LoggedSet {
  return {
    done: true,
    weightKg: set.weightKg ?? previous?.weightKg ?? above?.weightKg ?? null,
    reps: set.reps ?? previous?.reps ?? above?.reps ?? targetRepsNumber(targetReps),
  };
}

/**
 * What ticking a program set fills from: the planned weight and reps. A set
 * planned with no weight (a "pick a weight" accessory) takes last time's
 * weight on that set, as a coach session does; completeSet then falls back to
 * the set above it today.
 */
export function plannedFill(
  plan: { kg: number | null; reps: number },
  lastTime: Pick<LoggedSet, "weightKg"> | undefined,
): Pick<LoggedSet, "weightKg" | "reps"> {
  return { weightKg: plan.kg ?? lastTime?.weightKg ?? null, reps: plan.reps };
}

/** Exercises whose best set today beats every earlier session's best. */
export function personalBests(
  exercises: Pick<SessionExercise, "exerciseKey" | "name" | "sets">[],
  priorBest: Record<string, number>,
): { name: string; weightKg: number; reps: number }[] {
  const out: { name: string; weightKg: number; reps: number }[] = [];
  for (const ex of exercises) {
    const b = bestSet(ex.sets);
    if (!b) continue;
    const before = priorBest[ex.exerciseKey];
    if (before !== undefined && b.e1rm > before + 1e-9) out.push({ name: ex.name, weightKg: b.weightKg, reps: b.reps });
  }
  return out;
}

export function durationLabel(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** The rest between sets when the programme sets none. The builder stores 0 for
 *  "not filled in", and a 0 rest showed no countdown at all, so a member on a
 *  coach-built programme had no timer between sets. */
export const DEFAULT_REST_SECONDS = 90;

/** The rest a set actually gets: the programme's, or the default when it set none. */
export function restFor(seconds: number | null | undefined): number {
  return seconds && seconds > 0 ? seconds : DEFAULT_REST_SECONDS;
}

export function restLabel(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Did this ticked set beat the same set last time? More weight, or more reps
 * at the same weight (or more reps on a bodyweight set). Unticked sets, and
 * sets with nothing to compare against, don't count.
 */
export function beatsPrevious(now: LoggedSet, prev: LoggedSet | undefined): boolean {
  if (!now.done || !prev || !prev.done) return false;
  const nw = now.weightKg ?? 0;
  const pw = prev.weightKg ?? 0;
  if (nw > pw && (now.reps ?? 0) > 0) return true;
  return nw === pw && (now.reps ?? 0) > (prev.reps ?? 0);
}
