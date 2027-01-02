import "server-only";

import { and, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, packages, payments, sessions, settings, therapies, type Appointment } from "@/lib/db/schema";
import { localDateAndTime } from "@/lib/adonis/morningBriefModel";
import { logActivity } from "@/lib/queries";
import { onAppointmentStatus } from "@/lib/pipeline";
import { emitAppointmentWorkflowEvent } from "./workflowEvents";
import { receiptsForCompletedAppointment } from "@/lib/receipts/email";
import { appointmentStatusDates } from "@/lib/statusDates";

export interface CompleteAppointmentInput {
  appointmentId: number;
  outcomeRating?: number | null;
  therapistNotes?: string | null;
  /** Optional explicit package picked in the completion dialog. Falls back to the booking's linked package payment. */
  packageId?: number | null;
}

export interface CompleteAppointmentResult {
  appointment: Appointment;
  alreadyCompleted: boolean;
  packageIdUsed: number | null;
}

const UNCOMPLETED_KEY = "manually_uncompleted_appointments";

function readManuallyUncompleted(): Set<number> {
  const row = db.select({ value: settings.value }).from(settings).where(eq(settings.key, UNCOMPLETED_KEY)).get();
  if (!row) return new Set();
  try {
    const parsed = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is number => typeof v === "number" && Number.isInteger(v)));
  } catch {
    return new Set();
  }
}

function writeManuallyUncompleted(ids: Set<number>): void {
  const arr = [...ids].slice(-500);
  db.insert(settings)
    .values({ key: UNCOMPLETED_KEY, value: JSON.stringify(arr) })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: JSON.stringify(arr) },
    })
    .run();
}

function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
}

/**
 * Finds the prepaid package attached to an appointment when it was booked
 * (`payments.payment_method = 'package'`). Returns null if the appointment was
 * not booked using a package.
 */
export function bookedPackageIdForAppointment(appointmentId: number): number | null {
  const row = db
    .select({ packageId: payments.packageId })
    .from(payments)
    .where(
      and(
        eq(payments.appointmentId, appointmentId),
        eq(payments.paymentMethod, "package"),
        isNotNull(payments.packageId),
      ),
    )
    .get();
  return row?.packageId ?? null;
}

/**
 * Writes session rows and deducts 1 session credit from `packageId` (if any)
 * inside the caller's transaction or its own transaction. Shared between
 * `completeAppointment` and `bookAppointment(..., status: "completed")`.
 */
export function recordCompletedSessionRows(
  appt: Pick<Appointment, "id" | "clientId" | "date" | "startTime" | "endTime" | "therapyIds">,
  opts: {
    outcomeRating?: number | null;
    therapistNotes?: string | null;
    packageId?: number | null;
  },
): number | null {
  const therapyIds: number[] = JSON.parse(appt.therapyIds || "[]");
  const ts = therapyIds.length
    ? db
        .select()
        .from(therapies)
        .where(
          sql`${therapies.id} IN (${sql.join(
            therapyIds.map((id) => sql`${id}`),
            sql`,`,
          )})`,
        )
        .all()
    : [];

  const totalMins =
    minutesBetween(appt.startTime, appt.endTime) || (ts[0]?.defaultDurationMinutes ?? 30);
  const perTherapy = Math.max(1, Math.round(totalMins / Math.max(1, therapyIds.length)));

  // Only charge a package that actually exists and belongs to this client.
  let validPackageId: number | null = null;
  if (opts.packageId != null) {
    const pkg = db
      .select({ id: packages.id, clientId: packages.clientId })
      .from(packages)
      .where(eq(packages.id, opts.packageId))
      .get();
    if (pkg && pkg.clientId === appt.clientId) {
      validPackageId = pkg.id;
    }
  }

  for (const tid of therapyIds) {
    db.insert(sessions)
      .values({
        appointmentId: appt.id,
        clientId: appt.clientId,
        therapyId: tid,
        date: appt.date,
        durationMinutes: perTherapy,
        therapistNotes: opts.therapistNotes ?? null,
        outcomeRating: opts.outcomeRating ?? null,
        packageId: validPackageId,
      })
      .run();
  }

  if (validPackageId != null) {
    db.update(packages)
      .set({ sessionsUsed: sql`${packages.sessionsUsed} + 1` })
      .where(eq(packages.id, validPackageId))
      .run();
  }

  return validPackageId;
}

/**
 * Marks an appointment completed, logs its session row(s), and deducts 1
 * credit from either the explicitly selected package OR the package that paid
 * for the booking. Idempotent: completing an already-completed appointment is
 * a safe no-op and never double-deducts.
 */
export function completeAppointment(input: CompleteAppointmentInput): CompleteAppointmentResult {
  return db.transaction(() => {
    const appt = db
      .select()
      .from(appointments)
      .where(eq(appointments.id, input.appointmentId))
      .get();
    if (!appt) throw new Error("Appointment not found");

    if (appt.status === "completed") {
      return { appointment: appt, alreadyCompleted: true, packageIdUsed: null };
    }

    const bookedPkgId = bookedPackageIdForAppointment(appt.id);
    const resolvedPackageId = input.packageId ?? bookedPkgId ?? null;

    const packageIdUsed = recordCompletedSessionRows(appt, {
      outcomeRating: input.outcomeRating ?? null,
      therapistNotes: input.therapistNotes ?? null,
      packageId: resolvedPackageId,
    });

    const now = new Date();
    db.update(appointments)
      .set({
        status: "completed",
        updatedAt: now,
        ...appointmentStatusDates(appt.status, "completed", now),
      })
      .where(eq(appointments.id, appt.id))
      .run();

    const skipped = readManuallyUncompleted();
    if (skipped.delete(appt.id)) writeManuallyUncompleted(skipped);

    return {
      appointment: appt,
      alreadyCompleted: false,
      packageIdUsed,
    };
  });
}

/**
 * Reverts a completed appointment back to `scheduled`, `no_show`, or
 * `cancelled`, removes its logged session rows, and refunds any package credit
 * used — exactly ONCE per unique package (even when the appointment had
 * multiple therapies).
 */
export function revertCompletedAppointmentTo(
  appointmentId: number,
  targetStatus: "scheduled" | "no_show" | "cancelled",
): Appointment {
  return db.transaction(() => {
    const appt = db
      .select()
      .from(appointments)
      .where(eq(appointments.id, appointmentId))
      .get();
    if (!appt) throw new Error("Appointment not found");
    if (appt.status !== "completed") {
      throw new Error("Appointment is not marked completed.");
    }

    const apptSessions = db
      .select()
      .from(sessions)
      .where(eq(sessions.appointmentId, appointmentId))
      .all();

    const uniquePkgIds = [
      ...new Set(
        apptSessions
          .map((s) => s.packageId)
          .filter((v): v is number => v != null),
      ),
    ];

    // If an appointment had zero therapies (e.g. booked via assistant without
    // therapyIds), no session rows were inserted even though its booked
    // package was incremented on completion.
    if (apptSessions.length === 0) {
      const bookedPkgId = bookedPackageIdForAppointment(appointmentId);
      if (bookedPkgId != null) uniquePkgIds.push(bookedPkgId);
    }

    for (const pkgId of uniquePkgIds) {
      db.update(packages)
        .set({
          sessionsUsed: sql`MAX(0, ${packages.sessionsUsed} - 1)`,
        })
        .where(eq(packages.id, pkgId))
        .run();
    }

    db.delete(sessions).where(eq(sessions.appointmentId, appointmentId)).run();

    const now = new Date();
    db.update(appointments)
      .set({
        status: targetStatus,
        updatedAt: now,
        ...appointmentStatusDates(appt.status, targetStatus, now),
      })
      .where(eq(appointments.id, appointmentId))
      .run();

    // If staff manually reverted a completed appointment back to scheduled,
    // remember it so the 1-minute auto-complete ticker does not immediately
    // flip it back to completed while they are editing it.
    if (targetStatus === "scheduled") {
      const skipped = readManuallyUncompleted();
      skipped.add(appointmentId);
      writeManuallyUncompleted(skipped);
    }

    return appt;
  });
}

export function uncompleteAppointment(appointmentId: number): Appointment {
  return revertCompletedAppointmentTo(appointmentId, "scheduled");
}

function hmToMinutes(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const dt = new Date(`${dateIso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

/**
 * Pure check: returns true once an appointment's scheduled `endTime` has passed
 * by at least `graceMinutes` in the studio's local timezone.
 */
export function isAppointmentPastEndTime(
  dateIso: string,
  endTimeHm: string,
  nowMs: number,
  graceMinutes = 15,
  timeZone = "Europe/Dublin",
): boolean {
  const { dateIso: todayIso, hm: nowHm } = localDateAndTime(nowMs, timeZone);
  if (dateIso < todayIso) return true;
  if (dateIso > todayIso) return false;
  return hmToMinutes(nowHm) >= hmToMinutes(endTimeHm) + Math.max(0, graceMinutes);
}

/**
 * Assumes attendance for past scheduled/confirmed appointments: once a session's
 * end time has passed (plus a 15-minute grace window), automatically marks it
 * completed, logs its session row(s), and deducts any linked package credit.
 * Staff can still mark any auto-completed appointment as No-show or Cancelled
 * in one click, which immediately refunds the package credit.
 *
 * Scoped to the last 30 days so enabling this never bulk-completes ancient
 * imported diaries; receipt emails only send for sessions from today/yesterday.
 */
export async function autoCompleteDueAppointments(
  tenantId: number,
  nowMs = Date.now(),
  graceMinutes = 15,
  timeZone = "Europe/Dublin",
): Promise<number> {
  const { dateIso: todayIso } = localDateAndTime(nowMs, timeZone);
  const oldestIso = shiftIsoDate(todayIso, -30);
  const yesterdayIso = shiftIsoDate(todayIso, -1);

  const dueCandidates = db
    .select({
      id: appointments.id,
      date: appointments.date,
      endTime: appointments.endTime,
    })
    .from(appointments)
    .where(
      and(
        inArray(appointments.status, ["scheduled", "confirmed"]),
        gte(appointments.date, oldestIso),
        lte(appointments.date, todayIso),
      ),
    )
    .all();

  const manuallyUncompleted = readManuallyUncompleted();
  let completed = 0;
  for (const row of dueCandidates) {
    if (manuallyUncompleted.has(row.id)) continue;
    if (!isAppointmentPastEndTime(row.date, row.endTime, nowMs, graceMinutes, timeZone)) {
      continue;
    }
    const res = completeAppointment({ appointmentId: row.id });
    if (res.alreadyCompleted) continue;
    completed++;

    if (row.date >= yesterdayIso) {
      void receiptsForCompletedAppointment(tenantId, row.id);
    }
    try {
      await logActivity(
        "appointment.auto_completed",
        `Appointment #${row.id} auto-completed after session end`,
        { appointmentId: row.id },
      );
    } catch {
      // non-fatal
    }
    try {
      onAppointmentStatus(res.appointment.clientId, "completed", `${res.appointment.date} at ${res.appointment.startTime}`);
    } catch (err) {
      console.error("[pipeline] auto-complete status hook failed:", err);
    }
    emitAppointmentWorkflowEvent(row.id, "completed");
  }
  return completed;
}
