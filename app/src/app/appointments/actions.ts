"use server";

import { revalidatePath } from "next/cache";
import { voidBookingPayments } from "@/lib/bookingPayments";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  appointments,
  packages,
  payments,
  sessions,
  therapies,
} from "@/lib/db/schema";
import { logActivity } from "@/lib/queries";
import { appointmentStatusDates } from "@/lib/statusDates";
import { checkBookingSlot } from "@/lib/schedule";
import { onAppointmentStatus } from "@/lib/pipeline/stage";
import { currentTenantIdOrNull, receiptsForCompletedAppointment } from "@/lib/receipts/email";

export async function updateStatusAction(
  id: number,
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show",
) {
  await requireUser();
  const prev = db.select().from(appointments).where(eq(appointments.id, id)).get();
  // Bringing a cancelled or no-show booking back puts it in the diary again: it must still fit.
  const reopening = (status === "scheduled" || status === "confirmed") && (prev?.status === "cancelled" || prev?.status === "no_show");
  if (prev && reopening) {
    const [sh, sm] = prev.startTime.split(":").map(Number);
    const [eh, em] = prev.endTime.split(":").map(Number);
    const dur = Math.max(5, eh * 60 + em - (sh * 60 + sm) || 60);
    let therapyIds: number[] = [];
    try {
      const parsed = JSON.parse(prev.therapyIds ?? "[]");
      if (Array.isArray(parsed)) therapyIds = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    } catch {
      // An unreadable list checks as no treatments.
    }
    const slot = checkBookingSlot(prev.date, prev.startTime, dur, therapyIds, id);
    if (!slot.ok) return { ok: false as const, error: `It no longer fits: ${slot.reason}` };
  }
  db.update(appointments)
    .set({ status, updatedAt: new Date(), ...appointmentStatusDates(prev?.status ?? null, status, new Date()) })
    .where(eq(appointments.id, id))
    .run();
  // A cancelled booking no longer owes or used anything: drop the payment it
  // recorded when it was made (gift voucher balance given back).
  if (status === "cancelled" && prev?.status !== "cancelled") voidBookingPayments(id);
  // Completed: the booking's receipts go out now (lib/receipts), when the business has that on.
  if (status === "completed" && prev?.status !== "completed") void receiptsForCompletedAppointment(currentTenantIdOrNull(), id);
  await logActivity(
    `appointment.${status}`,
    `Appointment #${id} marked ${status}`,
    { appointmentId: id },
  );
  try {
    onAppointmentStatus(id, status);
  } catch (err) {
    console.error("[pipeline] status hook failed:", err);
  }
  revalidatePath(`/appointments/${id}`);
  revalidatePath("/appointments");
  revalidatePath("/dashboard");
  return { ok: true as const };
}

const completeSchema = z.object({
  appointmentId: z.coerce.number().int().positive(),
  outcomeRating: z.coerce.number().int().min(1).max(5).optional(),
  therapistNotes: z.string().optional(),
  packageId: z.coerce.number().int().positive().optional(),
});

export async function completeAppointmentAction(formData: FormData) {
  await requireUser();
  const parsed = completeSchema.parse({
    appointmentId: formData.get("appointmentId"),
    outcomeRating: formData.get("outcomeRating") || undefined,
    therapistNotes: formData.get("therapistNotes") || undefined,
    packageId: formData.get("packageId") || undefined,
  });

  const appt = db
    .select()
    .from(appointments)
    .where(eq(appointments.id, parsed.appointmentId))
    .get();
  if (!appt) throw new Error("Appointment not found");

  const therapyIds: number[] = JSON.parse(appt.therapyIds || "[]");
  // An empty list (e.g. an appointment booked via the AI assistant, which sets no
  // therapies) would build `IN ()` — a SQLite syntax error that 500s the whole
  // "Complete" action. Skip the lookup and just record the completion.
  const ts = therapyIds.length
    ? db
        .select()
        .from(therapies)
        .where(sql`${therapies.id} IN (${sql.join(
          therapyIds.map((id) => sql`${id}`),
          sql`,`,
        )})`)
        .all()
    : [];
  // Per-therapy duration distribution: divide total appointment minutes evenly
  const totalMins =
    minutesBetween(appt.startTime, appt.endTime) || (ts[0]?.defaultDurationMinutes ?? 30);
  const perTherapy = Math.max(
    1,
    Math.round(totalMins / Math.max(1, therapyIds.length)),
  );

  for (const tid of therapyIds) {
    db.insert(sessions)
      .values({
        appointmentId: appt.id,
        clientId: appt.clientId,
        therapyId: tid,
        date: appt.date,
        durationMinutes: perTherapy,
        therapistNotes: parsed.therapistNotes ?? null,
        outcomeRating: parsed.outcomeRating ?? null,
        packageId: parsed.packageId ?? null,
      })
      .run();
  }

  // Decrement package credit if attached
  if (parsed.packageId) {
    db.update(packages)
      .set({ sessionsUsed: sql`${packages.sessionsUsed} + 1` })
      .where(eq(packages.id, parsed.packageId))
      .run();
  }

  db.update(appointments)
    .set({ status: "completed", updatedAt: new Date(), ...appointmentStatusDates(appt.status, "completed", new Date()) })
    .where(eq(appointments.id, appt.id))
    .run();

  // The booking's receipts go out now (lib/receipts), when the business has that on.
  if (appt.status !== "completed") void receiptsForCompletedAppointment(currentTenantIdOrNull(), appt.id);

  await logActivity(
    "session.complete",
    `Session completed for appointment #${appt.id}`,
    { appointmentId: appt.id },
  );
  try {
    onAppointmentStatus(appt.id, "completed");
  } catch (err) {
    console.error("[pipeline] complete hook failed:", err);
  }

  revalidatePath(`/appointments/${appt.id}`);
  revalidatePath("/appointments");
  revalidatePath(`/clients/${appt.clientId}`);
  revalidatePath("/dashboard");
}

export async function uncompleteAppointmentAction(id: number) {
  await requireUser();
  const appt = db
    .select()
    .from(appointments)
    .where(eq(appointments.id, id))
    .get();
  if (!appt) throw new Error("Appointment not found");
  if (appt.status !== "completed") {
    throw new Error("Appointment is not marked completed.");
  }

  // Refund any package credits used at completion, then remove the session
  // rows the completion created, then drop the appointment back to scheduled.
  const apptSessions = db
    .select()
    .from(sessions)
    .where(eq(sessions.appointmentId, id))
    .all();

  for (const s of apptSessions) {
    if (s.packageId != null) {
      db.update(packages)
        .set({
          sessionsUsed: sql`MAX(0, ${packages.sessionsUsed} - 1)`,
        })
        .where(eq(packages.id, s.packageId))
        .run();
    }
  }

  db.delete(sessions).where(eq(sessions.appointmentId, id)).run();

  db.update(appointments)
    .set({ status: "scheduled", updatedAt: new Date(), ...appointmentStatusDates(appt.status, "scheduled", new Date()) })
    .where(eq(appointments.id, id))
    .run();

  await logActivity(
    "appointment.uncompleted",
    `Appointment #${id} reverted from completed`,
    { appointmentId: id },
  );

  revalidatePath(`/appointments/${id}`);
  revalidatePath("/appointments");
  revalidatePath(`/clients/${appt.clientId}`);
  revalidatePath("/dashboard");
}

export async function deleteAppointmentAction(id: number) {
  await requireUser();
  // The payment a desk booking recorded goes with it (it was written when the
  // booking was made, not when money was taken); online payments are kept,
  // detached. Sessions cascade via FK.
  voidBookingPayments(id);
  db.update(payments)
    .set({ appointmentId: null })
    .where(eq(payments.appointmentId, id))
    .run();
  db.delete(appointments).where(eq(appointments.id, id)).run();
  revalidatePath("/appointments");
  redirect("/appointments");
}

function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return eh * 60 + em - (sh * 60 + sm);
}
