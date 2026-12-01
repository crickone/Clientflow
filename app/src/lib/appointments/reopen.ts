import "server-only";

import { check } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";

/**
 * Bringing a cancelled or no-show booking back (scheduled or confirmed) puts
 * it in the diary again, so it must still fit: the same check as a new
 * booking, the booking itself left out of the count.
 *
 * A soft refusal (a turnaround into a block-out or past closing, or a full
 * daily limit) comes with `canOverride`, as on
 * the booking screen; the appointment page then asks "Book anyway?" and
 * calls again with `override`. A clash is never overridden.
 */
export function reopenCheck(
  appt: { id: number; date: string; startTime: string; endTime: string; therapyIds: string | null },
  override = false,
): { ok: true } | { ok: false; error: string; canOverride?: true } {
  const [sh, sm] = appt.startTime.split(":").map(Number);
  const [eh, em] = appt.endTime.split(":").map(Number);
  const dur = Math.max(5, eh * 60 + em - (sh * 60 + sm) || 60);
  let therapyIds: number[] = [];
  try {
    const parsed = JSON.parse(appt.therapyIds ?? "[]");
    if (Array.isArray(parsed)) therapyIds = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    // An unreadable list checks as no treatments.
  }
  const slot = check(dayPlan(appt.date), { start: appt.startTime, durationMinutes: dur, therapyIds, excludeAppointmentId: appt.id, override });
  if (slot.ok) return { ok: true };
  const error = `It no longer fits: ${slot.reason}`;
  return slot.canOverride ? { ok: false, error, canOverride: true } : { ok: false, error };
}
