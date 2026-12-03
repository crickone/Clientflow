import "server-only";

import { and, eq, isNotNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, packages, payments, sessions, therapies, type Appointment } from "@/lib/db/schema";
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

    return {
      appointment: appt,
      alreadyCompleted: false,
      packageIdUsed,
    };
  });
}

/**
 * Reverts a completed appointment back to scheduled, removes its logged
 * session rows, and refunds any package credit used — exactly ONCE per unique
 * package (even when the appointment had multiple therapies).
 */
export function uncompleteAppointment(appointmentId: number): Appointment {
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
        status: "scheduled",
        updatedAt: now,
        ...appointmentStatusDates(appt.status, "scheduled", now),
      })
      .where(eq(appointments.id, appointmentId))
      .run();

    return appt;
  });
}
