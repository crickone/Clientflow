/**
 * Pure model for 1-to-1 appointment confirmations and reminders (24h & 2h).
 * Handles Dublin local time windows, deposit balance wording, and the 12-hour
 * cancellation policy copy so unit tests verify every edge case without I/O.
 */

import { dublinToMs } from "@/lib/remindersModel";

export type ReminderKind = "24h" | "2h";

const HOUR_MS = 3_600_000;

/** Format YYYY-MM-DD as "Thu 17 Dec". */
export function formatAppointmentDay(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** Local Dublin hour (0..23) at `nowMs`. */
export function dublinHour(nowMs: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Dublin",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  return Number(parts.find((p) => p.type === "hour")?.value ?? 12);
}

/**
 * Returns which reminder (if any) is due right now for a scheduled/confirmed
 * appointment starting at `(dateIso, startTimeHm)` in Dublin local time:
 * - `24h`: 20h..26h before start, during daytime hours (09:00–21:00 Dublin)
 * - `2h`:  1.5h..2.5h before start, during 07:30–21:00 Dublin
 */
export function appointmentReminderDue(
  dateIso: string,
  startTimeHm: string,
  nowMs: number,
): ReminderKind | null {
  const startMs = dublinToMs(dateIso, startTimeHm);
  if (!Number.isFinite(startMs)) return null;
  const untilMs = startMs - nowMs;
  if (untilMs <= 0) return null;

  const h = dublinHour(nowMs);
  // 2-hour reminder window: 90 to 150 minutes before start (08:00–21:00 Dublin)
  if (untilMs >= 1.5 * HOUR_MS && untilMs <= 2.5 * HOUR_MS && h >= 8 && h < 21) {
    return "2h";
  }
  // 24-hour reminder window: 20 to 26 hours before start (09:00–21:00 Dublin)
  if (untilMs >= 20 * HOUR_MS && untilMs <= 26 * HOUR_MS && h >= 9 && h < 21) {
    return "24h";
  }
  return null;
}

/** True if the appointment starts in the future (skip confirmations for backdated desk logs). */
export function isFutureAppointment(dateIso: string, startTimeHm: string, nowMs: number): boolean {
  const startMs = dublinToMs(dateIso, startTimeHm);
  return Number.isFinite(startMs) && startMs > nowMs - 15 * 60_000;
}

/** Plain-English deposit sentence appended when an appointment is partially paid. */
export function formatDepositLine(paidEur: number, totalPriceEur: number): string {
  const paid = Math.max(0, Math.round(paidEur * 100) / 100);
  const total = Math.max(0, Math.round(totalPriceEur * 100) / 100);
  const due = Math.max(0, Math.round((total - paid) * 100) / 100);
  if (paid <= 0 || due <= 0.005) return "";
  const fmt = (n: number) => `€${Number.isInteger(n) ? n : n.toFixed(2)}`;
  return ` Deposit received: ${fmt(paid)} (${fmt(due)} balance due on the day).`;
}

export function appointmentLogSubject(
  kind: "confirm" | "reschedule" | "24h" | "2h",
  appointmentId: number,
  dateIso: string,
  startTimeHm: string,
): string {
  const label =
    kind === "confirm"
      ? "Confirmation"
      : kind === "reschedule"
        ? "Rescheduled"
        : kind === "24h"
          ? "24h reminder"
          : "2h reminder";
  return `${label} — ${formatAppointmentDay(dateIso)} at ${startTimeHm} (#${appointmentId})`;
}
