"use server";

import { revalidatePath } from "next/cache";
import { recordBookingCancelled } from "@/lib/money/record";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { appointments, payments, sessions } from "@/lib/db/schema";
import { logActivity } from "@/lib/queries";
import { appointmentStatusDates } from "@/lib/statusDates";
import { completeAppointment, revertCompletedAppointmentTo, uncompleteAppointment } from "@/lib/appointments/complete";
import { reopenCheck } from "@/lib/appointments/reopen";
import { onAppointmentStatus } from "@/lib/pipeline/stage";
import { currentTenantIdOrNull, receiptsForCompletedAppointment } from "@/lib/receipts/email";

export async function updateStatusAction(
  id: number,
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show",
  /** Staff confirmed "Book anyway" past a full daily limit or the closing rule. */
  override = false,
) {
  await requireUser();
  const prev = db.select().from(appointments).where(eq(appointments.id, id)).get();
  // Bringing a cancelled or no-show booking back puts it in the diary again: it must still fit.
  const reopening = (status === "scheduled" || status === "confirmed") && (prev?.status === "cancelled" || prev?.status === "no_show");
  if (prev && reopening) {
    const fits = reopenCheck(prev, override === true);
    if (!fits.ok) return fits;
  }
  if (status === "completed") {
    // Route direct completion through the same helper as CompleteForm so
    // session logs and booked package credits are always deducted cleanly.
    const { appointment, alreadyCompleted } = completeAppointment({ appointmentId: id });
    if (!alreadyCompleted) {
      void receiptsForCompletedAppointment(currentTenantIdOrNull(), id);
    }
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
    revalidatePath(`/clients/${appointment.clientId}`);
    revalidatePath("/packages");
    revalidatePath("/dashboard");
    return { ok: true as const };
  }

  if (prev?.status === "completed" && (status === "no_show" || status === "cancelled")) {
    // Reverting a completed (or auto-completed) session directly to No-show or
    // Cancelled removes the logged session and refunds any package credit so
    // the client can rebook.
    revertCompletedAppointmentTo(id, status);
  } else {
    db.update(appointments)
      .set({ status, updatedAt: new Date(), ...appointmentStatusDates(prev?.status ?? null, status, new Date()) })
      .where(eq(appointments.id, id))
      .run();
  }
  // A cancelled booking no longer owes or used anything: drop the payment it
  // recorded when it was made (gift voucher balance given back).
  if (status === "cancelled" && prev?.status !== "cancelled") recordBookingCancelled(id);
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
  if (prev) revalidatePath(`/clients/${prev.clientId}`);
  revalidatePath("/packages");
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

  const { appointment: appt, alreadyCompleted } = completeAppointment({
    appointmentId: parsed.appointmentId,
    outcomeRating: parsed.outcomeRating ?? null,
    therapistNotes: parsed.therapistNotes ?? null,
    packageId: parsed.packageId ?? null,
  });

  // The booking's receipts go out now (lib/receipts), when the business has that on.
  if (!alreadyCompleted) {
    void receiptsForCompletedAppointment(currentTenantIdOrNull(), appt.id);
  }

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
  revalidatePath("/packages");
  revalidatePath("/dashboard");
}

export async function uncompleteAppointmentAction(id: number) {
  await requireUser();
  const appt = uncompleteAppointment(id);

  await logActivity(
    "appointment.uncompleted",
    `Appointment #${id} reverted from completed`,
    { appointmentId: id },
  );

  revalidatePath(`/appointments/${id}`);
  revalidatePath("/appointments");
  revalidatePath(`/clients/${appt.clientId}`);
  revalidatePath("/packages");
  revalidatePath("/dashboard");
}

const notesSchema = z.object({
  appointmentId: z.coerce.number().int().positive(),
  notes: z.string().max(10_000),
});

export async function saveAppointmentNotesAction(input: {
  appointmentId: number;
  notes: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireUser();
  const parsed = notesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Notes are too long." };

  const prev = db
    .select()
    .from(appointments)
    .where(eq(appointments.id, parsed.data.appointmentId))
    .get();
  if (!prev) return { ok: false, error: "Appointment not found." };

  const cleaned = parsed.data.notes.trim() || null;
  db.update(appointments)
    .set({ notes: cleaned, updatedAt: new Date() })
    .where(eq(appointments.id, prev.id))
    .run();

  revalidatePath(`/appointments/${prev.id}`);
  revalidatePath("/appointments");
  revalidatePath(`/clients/${prev.clientId}`);
  return { ok: true };
}

export async function saveSessionNotesAction(input: {
  appointmentId: number;
  therapistNotes: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireUser();
  const parsed = z
    .object({
      appointmentId: z.coerce.number().int().positive(),
      therapistNotes: z.string().max(10_000),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Therapist notes are too long." };

  const appt = db
    .select()
    .from(appointments)
    .where(eq(appointments.id, parsed.data.appointmentId))
    .get();
  if (!appt) return { ok: false, error: "Appointment not found." };

  const cleaned = parsed.data.therapistNotes.trim() || null;
  db.update(sessions)
    .set({ therapistNotes: cleaned })
    .where(eq(sessions.appointmentId, appt.id))
    .run();

  revalidatePath(`/appointments/${appt.id}`);
  revalidatePath(`/clients/${appt.clientId}`);
  return { ok: true };
}

export async function deleteAppointmentAction(id: number) {
  await requireUser();
  // The payment a desk booking recorded goes with it (it was written when the
  // booking was made, not when money was taken); online payments are kept,
  // detached. Sessions cascade via FK.
  recordBookingCancelled(id);
  db.update(payments)
    .set({ appointmentId: null })
    .where(eq(payments.appointmentId, id))
    .run();
  db.delete(appointments).where(eq(appointments.id, id)).run();
  revalidatePath("/appointments");
  revalidatePath("/packages");
  redirect("/appointments");
}
