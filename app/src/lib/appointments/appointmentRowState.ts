/**
 * Where each of a day's appointments stands, for the Dashboard's
 * Appointments today rows (the same look as the gym's class rows):
 *   - "past": finished. Completed, cancelled or a no-show, or its start time
 *     has gone by;
 *   - "next": the first appointment still to come;
 *   - "upcoming": every other one still to come.
 * Times are "HH:mm" (or "HH:mm:ss") on the same day, compared as text. Pure.
 */
import type { ClassRowState } from "@/lib/classes/classRowState";

export const FINISHED_STATUSES: ReadonlySet<string> = new Set(["completed", "cancelled", "no_show"]);

export interface TimedAppointment {
  id: number;
  /** Start, "HH:mm". */
  startTime: string;
  status: string;
}

export function appointmentRowStates(items: readonly TimedAppointment[], nowHHMM: string): Map<number, ClassRowState> {
  const out = new Map<number, ClassRowState>();
  let next: TimedAppointment | null = null;
  for (const a of items) {
    const start = a.startTime.slice(0, 5);
    if (FINISHED_STATUSES.has(a.status) || start < nowHHMM) {
      out.set(a.id, "past");
      continue;
    }
    if (!next || start < next.startTime.slice(0, 5)) next = a;
    out.set(a.id, "upcoming");
  }
  if (next) out.set(next.id, "next");
  return out;
}

/** The plain words for an appointment's status, as the status badges say it. */
const STATUS_WORDS: Record<string, string> = {
  scheduled: "Scheduled",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};

export function appointmentStatusWord(status: string): string {
  return STATUS_WORDS[status] ?? status;
}

/** "N booked" counts every appointment on the day except cancelled ones. */
export function bookedCount(items: readonly { status: string }[]): number {
  return items.filter((a) => a.status !== "cancelled").length;
}
