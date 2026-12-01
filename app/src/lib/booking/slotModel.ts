/**
 * Pure: the days and the grouping of times the booking screen shows.
 *
 * Which start times a day offers, and whether each is free, is the Booking
 * rules' `offer` (@/lib/scheduling/bookingRules), the same rules the booking
 * POST checks. See app/api/appointments/free-slots/route.ts.
 */

import { BOOKING_STEP_MINUTES } from "@/lib/scheduling/bookingRules";
import { hmToMin } from "@/lib/scheduling/clock";

import { weekdayShort } from "./format";

/** How many days the strip shows. */
export const STRIP_DAYS = 14;

/** ISO date plus `n` days, in UTC so no local clock is involved. */
export function addDaysIso(dateIso: string, n: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + n * 86_400_000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export interface StripDay {
  date: string;
  /** "Wed" */
  weekday: string;
  /** Day of the month, 1-31. */
  day: number;
  closed: boolean;
}

/** `count` days from `from`, each marked closed by the caller's rule (opening hours, block-outs). */
export function dayStrip(from: string, count: number, isClosed: (dateIso: string) => boolean): StripDay[] {
  const out: StripDay[] = [];
  for (let i = 0; i < count; i++) {
    const date = addDaysIso(from, i);
    out.push({ date, weekday: weekdayShort(date), day: Number(date.slice(8, 10)), closed: isClosed(date) });
  }
  return out;
}

/** The strip starts today, unless the booking's date falls outside it; then it starts on that date. */
export function stripStart(today: string, selected: string, count = STRIP_DAYS): string {
  const last = addDaysIso(today, count - 1);
  return selected < today || selected > last ? selected : today;
}

export type Period = "Morning" | "Afternoon" | "Evening";

/** Before 12:00 is morning, before 17:00 afternoon, then evening. */
export function periodOf(hm: string): Period {
  const min = hmToMin(hm);
  if (min < 12 * 60) return "Morning";
  if (min < 17 * 60) return "Afternoon";
  return "Evening";
}

/** Slots split into Morning / Afternoon / Evening runs, in order, empty runs left out. */
export function groupByPeriod<T extends { time: string }>(slots: T[]): { period: Period; slots: T[] }[] {
  const out: { period: Period; slots: T[] }[] = [];
  for (const s of slots) {
    const period = periodOf(s.time);
    const last = out[out.length - 1];
    if (last && last.period === period) last.slots.push(s);
    else out.push({ period, slots: [s] });
  }
  return out;
}

/** True when `hm` sits on the booking grid, so it will appear as a button. */
export function onGrid(hm: string, stepMinutes = BOOKING_STEP_MINUTES): boolean {
  return /^\d{2}:\d{2}$/.test(hm) && hmToMin(hm) % stepMinutes === 0;
}

/**
 * The short label on a time staff can still book past a rule
 * (the Booking rules' `canOverride`): a full daily limit, the closing rule, or a
 * turnaround that runs into a block-out.
 */
export function overrideLabel(code: string | undefined): string {
  if (code === "near_closing") return "Too close to closing";
  if (code === "turnaround_into_blockout") return "Too close to a block-out";
  return "Over limit";
}

/** What the hint under the times adds about free times, given how many are free and how many can be booked anyway. */
export function freeTimesNote(freeCount: number, overridableCount: number): string {
  if (freeCount > 0) return "";
  return overridableCount > 0 ? " No free times. Times past a limit can still be booked." : " Nothing free for this length.";
}
