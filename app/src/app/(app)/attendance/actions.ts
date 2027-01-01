"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { classSessions, sessionBookings } from "@/lib/db/schema";
import { getCurrentTenant } from "@/lib/db/tenant";
import { formatAppointmentDay } from "@/lib/appointments/notificationsModel";
import { sendMissedClassRecovery, type SendRecoveryResult } from "@/lib/classes/missedRecovery";
import { zonedTimeToUtc } from "@/lib/leadFlows/sendingWindow";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { leadIdForClient } from "@/lib/pipeline/stage";
import { setBookingStatus } from "@/lib/timetable";
import { stopWorkflowRunsByEntityKey } from "@/lib/workflows/engine";
import { emitWorkflowEvent } from "@/lib/workflows/events";

const idSchema = z.coerce.number().int().positive();

function revalidate() {
  revalidatePath("/attendance");
  revalidatePath("/attendance/bookings");
  revalidatePath("/timetable");
}

function loadBookingWithSession(bookingId: number) {
  return db
    .select({
      bookingId: sessionBookings.id,
      status: sessionBookings.status,
      clientId: sessionBookings.clientId,
      sessionId: sessionBookings.sessionId,
      className: classSessions.name,
      date: classSessions.date,
      startTime: classSessions.startTime,
      endTime: classSessions.endTime,
      location: classSessions.location,
      instructor: classSessions.instructor,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(eq(sessionBookings.id, bookingId))
    .get();
}

function emitClassBookingEvent(
  type: "class.cancelled" | "class.no_show",
  row: NonNullable<ReturnType<typeof loadBookingWithSession>>,
): void {
  try {
    const entityKey = `class_session:${row.sessionId}:${row.clientId}`;
    stopWorkflowRunsByEntityKey(
      entityKey,
      type === "class.cancelled" ? "Class booking cancelled" : "Class booking no-show",
    );
    const tz = getTenantLocale().timeZone;
    const eventAt =
      /^\d{4}-\d{2}-\d{2}$/.test(row.date) && /^\d{2}:\d{2}$/.test(row.startTime)
        ? zonedTimeToUtc(row.date, row.startTime, tz)
        : NaN;
    void emitWorkflowEvent({
      type,
      clientId: row.clientId,
      leadId: leadIdForClient(row.clientId),
      entityKey,
      context: {
        eventAt: Number.isFinite(eventAt) ? eventAt : null,
        className: row.className,
        treatment: row.className,
        appointmentDay: formatAppointmentDay(row.date),
        appointmentTime: row.startTime,
        webhook: {
          bookingId: row.bookingId,
          sessionId: row.sessionId,
          className: row.className,
          date: row.date,
          startTime: row.startTime,
          endTime: row.endTime,
          location: row.location,
          instructor: row.instructor,
        },
      },
    });
  } catch (err) {
    console.error(`[workflows] ${type} emit failed for booking #${row.bookingId}:`, err);
  }
}

export async function setAttendanceAction(
  bookingId: number,
  status: "booked" | "attended" | "no_show",
) {
  await requireUser();
  const st = z.enum(["booked", "attended", "no_show"]).safeParse(status);
  const id = idSchema.safeParse(bookingId);
  if (!st.success || !id.success) return;
  const prev = st.data === "no_show" ? loadBookingWithSession(id.data) : undefined;
  setBookingStatus(id.data, st.data);
  if (st.data === "no_show" && prev && prev.status !== "no_show") {
    emitClassBookingEvent("class.no_show", prev);
  }
  revalidate();
}

export async function cancelBookingAction(bookingId: number) {
  await requireUser();
  const id = idSchema.safeParse(bookingId);
  if (!id.success) return;
  const prev = loadBookingWithSession(id.data);
  setBookingStatus(id.data, "cancelled");
  if (prev && prev.status !== "cancelled") {
    emitClassBookingEvent("class.cancelled", prev);
  }
  revalidate();
}

/** Coach-triggered 1-tap rebook prompt for a no-show or cancelled booking. */
export async function sendMissedRecoveryAction(bookingId: number): Promise<SendRecoveryResult> {
  await requireUser();
  const id = idSchema.safeParse(bookingId);
  if (!id.success) return { ok: false, error: "Invalid booking." };
  const tenantId = getCurrentTenant().id;
  const res = await sendMissedClassRecovery(tenantId, id.data, { allowResend: true });
  revalidate();
  return res;
}
