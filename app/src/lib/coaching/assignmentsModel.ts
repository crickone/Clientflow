/**
 * Pure rules for Coaching assignments: resolving week/day start positions
 * and computing the client's next workout day on an assigned program.
 */

import { nextDayAfter } from "@/lib/trainingProgress";
import { dayLabel } from "@/lib/workoutModel";

export interface StartPositionSpec {
  startWeek?: number | null;
  startDayInWeek?: number | null;
  dayPosition?: number | null;
}

export function hasStartPositionSpec(spec?: StartPositionSpec | null): boolean {
  return spec?.startWeek != null || spec?.dayPosition != null;
}

/**
 * Resolve a 1-based `(startWeek, startDayInWeek)` or 0-based `dayPosition`
 * against a program's ordered days.
 */
export function resolveStartPosition(
  days: Array<{ week?: unknown; name: string }>,
  programTitle: string,
  spec: StartPositionSpec,
): { position: number; label: string } | { error: string } {
  if (days.length === 0) return { position: 0, label: "Day 1" };

  const rawWeek = spec.startWeek != null ? Number(spec.startWeek) : null;
  const rawDayInWeek = spec.startDayInWeek != null ? Number(spec.startDayInWeek) : 1;
  const rawPos = spec.dayPosition != null ? Number(spec.dayPosition) : null;

  if (rawWeek !== null) {
    if (!Number.isInteger(rawWeek) || rawWeek < 1) {
      return { error: "startWeek must be a positive whole number (e.g. 5)." };
    }
    const matchingIndices: number[] = [];
    days.forEach((d, idx) => {
      const w = typeof d.week === "number" && Number.isInteger(d.week) && d.week >= 1 ? d.week : 1;
      if (w === rawWeek) matchingIndices.push(idx);
    });
    if (matchingIndices.length === 0) {
      const maxW = days.reduce(
        (m, d) => Math.max(m, typeof d.week === "number" && Number.isInteger(d.week) && d.week >= 1 ? d.week : 1),
        1,
      );
      return { error: `Program "${programTitle}" has weeks 1–${maxW}; Week ${rawWeek} does not exist.` };
    }
    const dayIdx = Number.isInteger(rawDayInWeek) && rawDayInWeek >= 1 ? rawDayInWeek - 1 : 0;
    const clamped = Math.min(dayIdx, matchingIndices.length - 1);
    const pos = matchingIndices[clamped];
    return { position: pos, label: dayLabel(days, pos) };
  }

  if (rawPos !== null) {
    if (!Number.isInteger(rawPos) || rawPos < 0 || rawPos >= days.length) {
      return { error: `dayPosition must be between 0 and ${days.length - 1}.` };
    }
    return { position: rawPos, label: dayLabel(days, rawPos) };
  }

  return { position: 0, label: dayLabel(days, 0) };
}

/**
 * Canonical next-workout day index (0-based) for a client on a program.
 * Any completed session on this program AFTER `startUpdatedAt` advances from
 * that session's day; otherwise the client opens at `startDayPosition`.
 * Assumes `sessions` is ordered newest-first (as returned by `listSessions`).
 */
export function nextProgramDay(input: {
  programId: number;
  dayCount: number;
  startDayPosition: number;
  startUpdatedAt: number | null;
  sessions: Array<{ programId: number | null; dayPosition: number; finishedAt: number | null }>;
}): number {
  if (input.dayCount <= 0) return 0;
  const last = input.sessions.find(
    (s) => s.programId === input.programId && (s.finishedAt ?? 0) >= (input.startUpdatedAt ?? 0),
  );
  const clampedStart = Math.min(Math.max(0, input.startDayPosition), input.dayCount - 1);
  return last ? nextDayAfter(last.dayPosition, input.dayCount) : clampedStart;
}
