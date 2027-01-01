"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { appointments, sessions } from "@/lib/db/schema";
import {
  deleteAppointment,
  rescheduleAppointment,
  transitionAppointmentStatus,
} from "@/lib/appointments/lifecycle";
import type { BookingStatus } from "@/lib/appointments/book";

function revalidateAppointmentPaths(id: number, clientId?: number | null) {
  revalidatePath(`/appointments/${id}`);
  revalidatePath("/appointments");
  if (clientId) revalidatePath(`/clients/${clientId}`);
  revalidatePath("/packages");
  revalidatePath("/dashboard");
}

export async function updateStatusAction(
  id: number,
  status: BookingStatus,
  /** Staff confirmed "Book anyway" past a full daily limit or the closing rule. */
  override = false,
) {
  await requireUser();
  const res = await transitionAppointmentStatus({
    appointmentId: id,
    status,
    override: override === true,
  });
  if (!res.ok) {
    return res.canOverride
      ? { ok: false as const, error: res.error, canOverride: true as const }
      : { ok: false as const, error: res.error };
  }
  revalidateAppointmentPaths(id, res.appointment.clientId);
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

  const res = await transitionAppointmentStatus({
    appointmentId: parsed.appointmentId,
    status: "completed",
    outcomeRating: parsed.outcomeRating ?? null,
    therapistNotes: parsed.therapistNotes ?? null,
    packageId: parsed.packageId ?? null,
    activityKind: "session.complete",
    activityMessage: `Session completed for appointment #${parsed.appointmentId}`,
  });
  if (!res.ok) throw new Error(res.error);
  revalidateAppointmentPaths(res.appointment.id, res.appointment.clientId);
}

export async function uncompleteAppointmentAction(id: number) {
  await requireUser();
  const res = await transitionAppointmentStatus({
    appointmentId: id,
    status: "scheduled",
    activityKind: "appointment.uncompleted",
    activityMessage: `Appointment #${id} reverted from completed`,
  });
  if (!res.ok) throw new Error(res.error);
  revalidateAppointmentPaths(id, res.appointment.clientId);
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

const rescheduleSchema = z.object({
  appointmentId: z.coerce.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date."),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, "Pick a valid start time."),
  override: z.boolean().optional(),
});

export async function rescheduleAppointmentAction(input: {
  appointmentId: number;
  date: string;
  startTime: string;
  override?: boolean;
}): Promise<
  | { ok: true; date: string; startTime: string; endTime: string }
  | { ok: false; error: string; canOverride?: true }
> {
  await requireUser();
  const parsed = rescheduleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid date or time." };
  }

  const res = await rescheduleAppointment({
    appointmentId: parsed.data.appointmentId,
    date: parsed.data.date,
    startTime: parsed.data.startTime,
    override: parsed.data.override === true,
  });
  if (!res.ok) {
    return res.canOverride
      ? { ok: false, error: res.error, canOverride: true }
      : { ok: false, error: res.error };
  }

  revalidateAppointmentPaths(res.appointment.id, res.appointment.clientId);
  return {
    ok: true,
    date: res.appointment.date,
    startTime: res.appointment.startTime,
    endTime: res.endTime,
  };
}

export async function deleteAppointmentAction(id: number) {
  await requireUser();
  const { clientId } = deleteAppointment(id);
  revalidatePath("/appointments");
  revalidatePath("/packages");
  revalidatePath("/dashboard");
  if (clientId) revalidatePath(`/clients/${clientId}`);
  redirect("/appointments");
}
