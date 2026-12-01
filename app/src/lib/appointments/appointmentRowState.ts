/**
 * Where each of a day's appointments stands, for the Dashboard's
 * Appointments today rows (the same look as the gym's class rows):
 *   - "past": finished. Completed, cancelled or a no-show, or its end time
 *     has gone by;
 *   - "next": the first appointment not yet started;
 *   - "upcoming": everything else, including one under way (as a running
 *     gym class).
 * The end is the appointment's end time; if that is empty, the start plus
 * the treatments' duration; if that is unknown too, the start itself.
 * Times are "HH:mm" (or "HH:mm:ss") on the same day, compared as text. Pure.
 */
import type { ClassRowState } from "@/lib/classes/classRowState";

export const FINISHED_STATUSES: ReadonlySet<string> = new Set(["completed", "cancelled", "no_show"]);

export interface TimedAppointment {
  id: number;
  /** Start, "HH:mm". */
  startTime: string;
  /** End, "HH:mm". Empty or missing: worked out from `durationMinutes`. */
  endTime?: string | null;
  /** The treatments' length in minutes, used only when there is no end time. */
  durationMinutes?: number | null;
  status: string;
}

/** "HH:mm" plus minutes, as "HH:mm" (past midnight runs on as 24:xx, still later than any time that day). */
function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** When the appointment is over, "HH:mm", or null when only its start is known. */
function endOf(a: TimedAppointment): string | null {
  const end = a.endTime?.trim().slice(0, 5);
  if (end) return end;
  if (a.durationMinutes && a.durationMinutes > 0) return addMinutes(a.startTime.slice(0, 5), a.durationMinutes);
  return null;
}

export function appointmentRowStates(items: readonly TimedAppointment[], nowHHMM: string): Map<number, ClassRowState> {
  const out = new Map<number, ClassRowState>();
  let next: TimedAppointment | null = null;
  for (const a of items) {
    const start = a.startTime.slice(0, 5);
    const end = endOf(a);
    const over = end ? end <= nowHHMM : start < nowHHMM;
    if (FINISHED_STATUSES.has(a.status) || over) {
      out.set(a.id, "past");
      continue;
    }
    if (start >= nowHHMM && (!next || start < next.startTime.slice(0, 5))) next = a;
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
