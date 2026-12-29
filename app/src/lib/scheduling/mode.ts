/**
 * Pure scheduling mode helpers shared by server routes, client components,
 * AI tools, and tests.
 *
 * - "appointments": 1:1 bookings & physical recovery rooms/therapies
 * - "timetable": recurring group classes & gym attendance
 * - "hybrid": BOTH coached group classes AND 1:1 recovery rooms in one tenant
 */
export type SchedulingMode = "appointments" | "timetable" | "hybrid";

export function isSchedulingMode(v: unknown): v is SchedulingMode {
  return v === "appointments" || v === "timetable" || v === "hybrid";
}

export function hasAppointments(mode: SchedulingMode): boolean {
  return mode === "appointments" || mode === "hybrid";
}

export function hasTimetable(mode: SchedulingMode): boolean {
  return mode === "timetable" || mode === "hybrid";
}

export function isHybridMode(mode: SchedulingMode): boolean {
  return mode === "hybrid";
}

/** True when a mode-tagged nav link, command, or AI tool should be offered. */
export function modeAllows(
  itemMode: "appointments" | "timetable" | undefined,
  activeMode: SchedulingMode,
): boolean {
  return !itemMode || activeMode === "hybrid" || itemMode === activeMode;
}
