import "server-only";

import { checkBookingSlot, dayWindow } from "@/lib/schedule";
import { hmToMin, minToHm } from "./clock";
import { gridStarts, onSlotGrid, startsNearest } from "./slotPattern";
import { patternForTherapies } from "./slotPatternRepo";
import { listDayLimits } from "@/lib/scheduling/dayLimitRepo";

/**
 * Adonis books on the operator's behalf, so it keeps to the start pattern the
 * business offers (./slotPattern). Staff typing a time by hand are not held to
 * it: `checkBookingSlot` accepts an off-pattern start.
 *
 * Null when the start is fine (on the pattern, or the treatment has none).
 * Otherwise a plain refusal naming the nearest free starts on the pattern.
 */
export function offPatternRefusal(
  date: string,
  startTime: string,
  durationMinutes: number,
  therapyIds: number[],
  excludeAppointmentId?: number,
): string | null {
  const { grid } = patternForTherapies(therapyIds);
  if (!grid) return null;
  const startMin = hmToMin(startTime);
  if (onSlotGrid(startMin, grid)) return null;

  const pattern = `every ${grid.intervalMinutes} minutes from :${String(grid.offsetMinutes % 60).padStart(2, "0")}`;
  const win = dayWindow(date);
  const starts = win.closed ? [] : gridStarts(hmToMin(win.open), hmToMin(win.close), durationMinutes, grid);
  const dayLimits = starts.length > 0 ? listDayLimits() : [];
  const free = startsNearest(startMin, starts)
    .filter((s) => checkBookingSlot(date, minToHm(s), durationMinutes, therapyIds, excludeAppointmentId, { dayLimits }).ok)
    .slice(0, 2)
    .sort((a, b) => a - b)
    .map(minToHm);
  const nearest = free.length > 0
    ? `Nearest free times that day: ${free.join(", ")}.`
    : "Nothing on that pattern is free that day.";
  return `${startTime} is off this treatment's start times (${pattern}). ${nearest}`;
}
