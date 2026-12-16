import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, payments, type Appointment } from "@/lib/db/schema";
import { recordBookingCancelled } from "@/lib/money/record";
import { onAppointmentStatus } from "@/lib/pipeline/stage";
import { logActivity } from "@/lib/queries";
import { currentTenantIdOrNull, receiptsForCompletedAppointment } from "@/lib/receipts/email";
import { check } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { appointmentStatusDates } from "@/lib/statusDates";
import type { BookingStatus } from "./book";
import { completeAppointment, revertCompletedAppointmentTo } from "./complete";
import { sendAppointmentConfirmation } from "./notifications";

/**
 * Appointment lifecycle module: the single seam for mutating an existing
 * appointment (reopen checks, rescheduling, status transitions, and deletion).
 *
 * Every diary action, Chat Smart Action, and Adonis tool routes through here so
 * Booking rules, Money recording, package-credit deductions/refunds, status
 * timestamps, receipts, pipeline hooks, and activity logs stay identical.
 */

export function parseAppointmentTherapyIds(raw: string | null | undefined): number[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) {
      return parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    }
  } catch {
    // An unreadable list checks as no treatments.
  }
  return [];
}

export function appointmentDurationMinutes(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  const diff = eh * 60 + em - (sh * 60 + sm);
  return Number.isFinite(diff) && diff > 0 ? Math.max(5, diff) : 60;
}

export function addMinutesToHm(time: string, mins: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + mins;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/**
 * Bringing a cancelled or no-show booking back (scheduled or confirmed) puts
 * it in the diary again, so it must still fit under Booking rules.
 */
export function reopenCheck(
  appt: { id: number; date: string; startTime: string; endTime: string; therapyIds: string | null },
  override = false,
): { ok: true } | { ok: false; error: string; canOverride?: true } {
  const dur = appointmentDurationMinutes(appt.startTime, appt.endTime);
  const therapyIds = parseAppointmentTherapyIds(appt.therapyIds);
  const slot = check(dayPlan(appt.date), {
    start: appt.startTime,
    durationMinutes: dur,
    therapyIds,
    excludeAppointmentId: appt.id,
    override,
  });
  if (slot.ok) return { ok: true };
  const error = `It no longer fits: ${slot.reason}`;
  return slot.canOverride ? { ok: false, error, canOverride: true } : { ok: false, error };
}

export type TransitionAppointmentResult =
  | { ok: true; appointment: Appointment; alreadyInState?: boolean }
  | { ok: false; error: string; status: 404 | 409; canOverride?: true };

export interface TransitionAppointmentInput {
  appointmentId: number;
  status: BookingStatus;
  /** Staff confirmed "Book anyway" past a soft Booking rules refusal when reopening. */
  override?: boolean;
  /** Completion details when transitioning to `completed`. */
  outcomeRating?: number | null;
  therapistNotes?: string | null;
  packageId?: number | null;
  /** Optional custom activity log kind/message override. */
  activityKind?: string;
  activityMessage?: string;
}

/**
 * Move an appointment to a new status with full invariant enforcement:
 * - Reopening from `cancelled` or `no_show` enforces `Booking rules` (`reopenCheck`).
 * - Moving to `completed` logs sessions, deducts any package credit, and triggers receipts.
 * - Moving out of `completed` (to `scheduled`, `no_show`, or `cancelled`) deletes sessions
 *   and refunds any deducted package credit.
 * - Moving to `cancelled` reverses desk booking payment / restores voucher balance via Money recording.
 */
export async function transitionAppointmentStatus(
  input: TransitionAppointmentInput,
): Promise<TransitionAppointmentResult> {
  const prev = db.select().from(appointments).where(eq(appointments.id, input.appointmentId)).get();
  if (!prev) {
    return { ok: false, error: "Appointment not found.", status: 404 };
  }

  const nextStatus = input.status;
  const reopening =
    (nextStatus === "scheduled" || nextStatus === "confirmed") &&
    (prev.status === "cancelled" || prev.status === "no_show");
  if (reopening) {
    const fits = reopenCheck(prev, input.override === true);
    if (!fits.ok) {
      return { ok: false, error: fits.error, status: 409, ...(fits.canOverride ? { canOverride: true as const } : {}) };
    }
  }

  if (nextStatus === "completed") {
    const { appointment, alreadyCompleted } = completeAppointment({
      appointmentId: prev.id,
      outcomeRating: input.outcomeRating ?? null,
      therapistNotes: input.therapistNotes ?? null,
      packageId: input.packageId ?? null,
    });
    if (!alreadyCompleted) {
      void receiptsForCompletedAppointment(currentTenantIdOrNull(), prev.id);
    }
    await logActivity(
      input.activityKind ?? "appointment.completed",
      input.activityMessage ?? `Appointment #${prev.id} marked completed`,
      { appointmentId: prev.id, clientId: appointment.clientId },
    );
    try {
      onAppointmentStatus(prev.id, "completed");
    } catch (err) {
      console.error("[pipeline] status hook failed:", err);
    }
    const updated = db.select().from(appointments).where(eq(appointments.id, prev.id)).get() ?? appointment;
    return { ok: true, appointment: updated, alreadyInState: alreadyCompleted };
  }

  if (prev.status === "completed") {
    // Reverting a completed appointment (to scheduled, confirmed, no_show, or cancelled)
    // always removes logged sessions and refunds any deducted package credit.
    const revertTarget = nextStatus === "confirmed" ? "scheduled" : nextStatus;
    revertCompletedAppointmentTo(prev.id, revertTarget);
    if (nextStatus === "confirmed") {
      const now = new Date();
      db.update(appointments)
        .set({ status: "confirmed", updatedAt: now, ...appointmentStatusDates("scheduled", "confirmed", now) })
        .where(eq(appointments.id, prev.id))
        .run();
    }
  } else {
    const now = new Date();
    db.update(appointments)
      .set({
        status: nextStatus,
        updatedAt: now,
        ...appointmentStatusDates(prev.status, nextStatus, now),
      })
      .where(eq(appointments.id, prev.id))
      .run();
  }

  if (nextStatus === "cancelled" && prev.status !== "cancelled") {
    recordBookingCancelled(prev.id);
  }

  await logActivity(
    input.activityKind ?? `appointment.${nextStatus}`,
    input.activityMessage ?? `Appointment #${prev.id} marked ${nextStatus}`,
    { appointmentId: prev.id, clientId: prev.clientId },
  );
  try {
    onAppointmentStatus(prev.id, nextStatus);
  } catch (err) {
    console.error("[pipeline] status hook failed:", err);
  }

  const updated = db.select().from(appointments).where(eq(appointments.id, prev.id)).get() ?? { ...prev, status: nextStatus };
  return { ok: true, appointment: updated, alreadyInState: prev.status === nextStatus };
}

export type RescheduleAppointmentResult =
  | { ok: true; appointment: Appointment; endTime: string }
  | { ok: false; error: string; status: 400 | 404 | 409; canOverride?: true };

export interface RescheduleAppointmentInput {
  appointmentId: number;
  date: string;
  startTime: string;
  override?: boolean;
  enforceGrid?: boolean;
  activityMessage?: string;
}

/**
 * Move an active (`scheduled` or `confirmed`) appointment to a new date/time,
 * checking Booking rules with the booking itself excluded from conflict counts.
 */
export async function rescheduleAppointment(
  input: RescheduleAppointmentInput,
): Promise<RescheduleAppointmentResult> {
  const appt = db.select().from(appointments).where(eq(appointments.id, input.appointmentId)).get();
  if (!appt) {
    return { ok: false, error: "Appointment not found.", status: 404 };
  }
  if (appt.status === "cancelled" || appt.status === "completed") {
    return {
      ok: false,
      error: `Cannot reschedule an appointment that is already ${appt.status}.`,
      status: 409,
    };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    return { ok: false, error: "Date must be YYYY-MM-DD.", status: 400 };
  }
  if (!/^\d{2}:\d{2}$/.test(input.startTime)) {
    return { ok: false, error: "Start time must be HH:mm.", status: 400 };
  }
  if (input.date === appt.date && input.startTime === appt.startTime) {
    return { ok: false, error: "Pick a different date or time to move this booking.", status: 400 };
  }

  const dur = appointmentDurationMinutes(appt.startTime, appt.endTime);
  const therapyIds = parseAppointmentTherapyIds(appt.therapyIds);
  const slot = check(dayPlan(input.date), {
    start: input.startTime,
    durationMinutes: dur,
    therapyIds,
    excludeAppointmentId: appt.id,
    override: input.override === true,
    enforceGrid: input.enforceGrid === true,
  });
  if (!slot.ok) {
    return {
      ok: false,
      error: slot.reason,
      status: 409,
      ...(slot.canOverride ? { canOverride: true as const } : {}),
    };
  }

  const endTime = addMinutesToHm(input.startTime, dur);
  const now = new Date();
  const reopenFromNoShow = appt.status === "no_show";
  db.update(appointments)
    .set({
      date: input.date,
      startTime: input.startTime,
      endTime,
      updatedAt: now,
      ...(reopenFromNoShow
        ? { status: "scheduled" as const, ...appointmentStatusDates("no_show", "scheduled", now) }
        : {}),
    })
    .where(eq(appointments.id, appt.id))
    .run();

  await logActivity(
    "appointment.reschedule",
    input.activityMessage ?? `Moved appointment #${appt.id} from ${appt.date} ${appt.startTime} to ${input.date} ${input.startTime}`,
    { appointmentId: appt.id, clientId: appt.clientId },
  );
  void sendAppointmentConfirmation(appt.id, { rescheduled: true });

  const updated = db.select().from(appointments).where(eq(appointments.id, appt.id)).get() ?? {
    ...appt,
    date: input.date,
    startTime: input.startTime,
    endTime,
    updatedAt: now,
  };
  return { ok: true, appointment: updated, endTime };
}

/**
 * Permanently delete an appointment without leaking package credits or payments:
 * if completed, reverts sessions and refunds package credits first; cancels any
 * desk booking payment / restores voucher balance; detaches kept online payments;
 * then deletes the appointment row.
 */
export function deleteAppointment(appointmentId: number): { deleted: boolean; clientId: number | null } {
  const prev = db.select().from(appointments).where(eq(appointments.id, appointmentId)).get();
  if (!prev) return { deleted: false, clientId: null };

  if (prev.status === "completed") {
    revertCompletedAppointmentTo(appointmentId, "cancelled");
  }
  recordBookingCancelled(appointmentId);
  db.update(payments)
    .set({ appointmentId: null })
    .where(eq(payments.appointmentId, appointmentId))
    .run();
  db.delete(appointments).where(eq(appointments.id, appointmentId)).run();
  return { deleted: true, clientId: prev.clientId };
}
