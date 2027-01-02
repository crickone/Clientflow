import "server-only";

import { eq, inArray } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { zonedTimeToUtc } from "@/lib/leadFlows/sendingWindow";
import { leadIdForClient } from "@/lib/pipeline";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { stopWorkflowRunsByEntityKey } from "@/lib/workflows/engine";
import { depositStatusOf, sumDirectAppointmentPayments } from "./depositBalance";
import { formatAppointmentDay, formatDepositLine, isFutureAppointment } from "./notificationsModel";

export type AppointmentWorkflowKind =
  | "booked"
  | "rescheduled"
  | "completed"
  | "no_show"
  | "cancelled";

/**
 * Single owner of appointment workflow payload hydration and event emission inside
 * `Appointment lifecycle`. Eliminates duplicate payload assembly across book.ts,
 * lifecycle.ts, bookConsultation.ts, and Pipeline stage transitions.
 */
export function emitAppointmentWorkflowEvent(
  appointmentId: number,
  kind: AppointmentWorkflowKind,
  opts: { leadId?: number | null; nowMs?: number } = {},
): void {
  try {
    const appt = db
      .select({
        id: schema.appointments.id,
        clientId: schema.appointments.clientId,
        date: schema.appointments.date,
        startTime: schema.appointments.startTime,
        status: schema.appointments.status,
        therapyIds: schema.appointments.therapyIds,
        totalPriceEur: schema.appointments.totalPriceEur,
      })
      .from(schema.appointments)
      .where(eq(schema.appointments.id, appointmentId))
      .get();
    if (!appt) return;

    const entityKey = `appointment:${appt.id}`;
    if (kind === "rescheduled" || kind === "cancelled" || kind === "no_show") {
      try {
        stopWorkflowRunsByEntityKey(
          entityKey,
          kind === "rescheduled" ? "Appointment rescheduled" : `Appointment ${kind}`,
        );
      } catch (err) {
        console.error(`[appointments] stop by entityKey failed for appointment #${appt.id}:`, err);
      }
    }

    let therapyIds: number[] = [];
    try {
      const parsed = JSON.parse(appt.therapyIds || "[]");
      if (Array.isArray(parsed)) therapyIds = parsed.map(Number).filter(Number.isFinite);
    } catch {
      therapyIds = [];
    }

    let treatment = "";
    if (therapyIds.length > 0) {
      try {
        treatment = db
          .select({ name: schema.therapies.name })
          .from(schema.therapies)
          .where(inArray(schema.therapies.id, therapyIds))
          .all()
          .map((t) => t.name)
          .join(" + ");
      } catch {
        treatment = "";
      }
    }

    let depositLine = "";
    try {
      const paidRows = db
        .select({
          amountEur: schema.payments.amountEur,
          paymentMethod: schema.payments.paymentMethod,
          packageId: schema.payments.packageId,
        })
        .from(schema.payments)
        .where(eq(schema.payments.appointmentId, appt.id))
        .all();
      const paidEur = sumDirectAppointmentPayments(paidRows);
      const deposit = depositStatusOf({
        status: kind === "completed" || kind === "no_show" || kind === "cancelled" ? kind : appt.status,
        totalPriceEur: appt.totalPriceEur ?? 0,
        paidEur,
      });
      depositLine = deposit.isPartial ? formatDepositLine(deposit.paidEur, deposit.totalEur) : "";
    } catch {
      depositLine = "";
    }

    const tz = getTenantLocale().timeZone;
    const apptEpochMs =
      /^\d{4}-\d{2}-\d{2}$/.test(appt.date) && /^\d{2}:\d{2}$/.test(appt.startTime)
        ? zonedTimeToUtc(appt.date, appt.startTime, tz)
        : NaN;
    const nowMs = opts.nowMs ?? Date.now();
    const isFuture =
      tz === "Europe/Dublin"
        ? isFutureAppointment(appt.date, appt.startTime, nowMs)
        : Number.isFinite(apptEpochMs) && apptEpochMs > nowMs - 15 * 60_000;

    const leadId = opts.leadId !== undefined ? opts.leadId : leadIdForClient(appt.clientId);
    const context = {
      appointmentId: appt.id,
      eventAt: Number.isFinite(apptEpochMs) ? apptEpochMs : null,
      treatment: treatment || "Appointment",
      appointmentDay: formatAppointmentDay(appt.date),
      appointmentTime: appt.startTime,
      depositLine,
      ...(kind === "rescheduled" ? { rescheduled: true } : {}),
    };

    if (kind === "booked") {
      if (!isFuture) return;
      void emitWorkflowEvent({
        type: "appointment.booked",
        clientId: appt.clientId,
        leadId,
        therapyIds,
        entityKey,
        context,
      });
      return;
    }

    if (kind === "rescheduled") {
      void emitWorkflowEvent({
        type: "appointment.rescheduled",
        clientId: appt.clientId,
        leadId,
        therapyIds,
        entityKey,
        context,
      });
      if (isFuture) {
        void emitWorkflowEvent({
          type: "appointment.booked",
          clientId: appt.clientId,
          leadId,
          therapyIds,
          entityKey,
          context,
        });
      }
      return;
    }

    const eventType =
      kind === "completed"
        ? "appointment.completed"
        : kind === "no_show"
          ? "appointment.no_show"
          : "appointment.cancelled";
    void emitWorkflowEvent({
      type: eventType,
      clientId: appt.clientId,
      leadId,
      therapyIds,
      entityKey,
      context,
    });
  } catch (err) {
    console.error(`[appointments] emitAppointmentWorkflowEvent(${kind}) failed for #${appointmentId}:`, err);
  }
}
