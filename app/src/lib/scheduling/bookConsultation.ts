import "server-only";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, leads, therapies } from "@/lib/db/schema";
import { clientName, findOrCreateClient, findSameClient } from "@/lib/people/clients";
import { copyLeadCustomFieldsToClient } from "@/lib/customFields/store";
import { firstNameKey } from "@/lib/people/samePersonModel";
import { appointmentStatusDates } from "@/lib/statusDates";
import { onAppointmentBooked } from "@/lib/pipeline/stage";
import { fireTrigger } from "@/lib/automations";
import { sendAppointmentConfirmation } from "@/lib/appointments/notifications";
import { formatAppointmentDay, isFutureAppointment } from "@/lib/appointments/notificationsModel";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { zonedTimeToUtc } from "@/lib/leadFlows/sendingWindow";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { consultationConfig } from "./availability";
import { check } from "./bookingRules";
import { dayPlan } from "./bookingRulesRepo";
import { hmToMin, minToHm } from "./clock";

/**
 * Put a lead in the diary.
 *
 * Three things have to happen together or not at all: the lead becomes a
 * client, the appointment exists, and the lead is linked to that client. Doing
 * them in sequence outside a transaction is how you end up with a client
 * record for someone who never got an appointment, so the whole thing runs in
 * one `db.transaction` and the slot is re-checked INSIDE it.
 *
 * That re-check is the double-booking guard. Slots are offered minutes or days
 * before they are accepted, and two leads can be offered the same Thursday at
 * 18:30 within seconds of each other. Whoever's write commits first wins; the
 * second gets a clean `slot_taken` and the agent offers alternatives. There is
 * deliberately no soft-hold on an offered slot: holding a slot for a lead who
 * may never reply costs the business a real booking, and the apology is rarer
 * than the empty diary would be.
 *
 * The time keeps to the consultation treatment's start pattern, as the times
 * `offer_slots` offers do: a start off it is refused as `off_pattern` with the
 * nearest free starts (the Booking rules, ./bookingRules).
 */

export type BookResult =
  | { ok: true; appointmentId: number; clientId: number; date: string; startTime: string; endTime: string }
  | {
      ok: false;
      error: "lead_not_found" | "already_client" | "no_contact" | "slot_taken" | "off_pattern" | "opted_out" | "needs_name";
      reason: string;
    };

export interface BookInput {
  leadId: number;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  /** "HH:mm", Europe/Dublin. */
  startTime: string;
  /** Overrides the tenant's configured consultation length. */
  durationMinutes?: number;
  notes?: string;
}

export function bookConsultation(input: BookInput): BookResult {
  const config = consultationConfig();
  const durationMinutes = input.durationMinutes ?? config.durationMinutes;
  const endTime = minToHm(hmToMin(input.startTime) + durationMinutes);

  const lead = db.select().from(leads).where(eq(leads.id, input.leadId)).get();
  if (!lead) return { ok: false, error: "lead_not_found", reason: "No lead with that id." };
  if (lead.doNotCall) {
    return { ok: false, error: "opted_out", reason: "This lead has opted out. Nothing may be sent or booked for them." };
  }
  // A lead with no way to be contacted can still be booked by the owner by
  // hand, but the agent must not: it would have no way to confirm or remind.
  if (!lead.phone && !lead.email) {
    return { ok: false, error: "no_contact", reason: "Lead has neither a phone number nor an email address." };
  }

  let result: BookResult;
  let createdClient = false;
  try {
    result = db.transaction((tx) => {
      // Re-validate against the live diary, inside the transaction.
      const slot = check(dayPlan(input.date), {
        start: input.startTime,
        durationMinutes,
        therapyIds: config.therapyIds,
        enforceGrid: true,
      });
      if (!slot.ok) {
        // Roll back rather than leave a half-converted lead behind.
        throw slot.code === "off_grid" ? new OffPattern(slot.reason) : new SlotTaken(slot.reason);
      }

      // Convert, or reuse the client this lead already became, or the client
      // who is the same person (same email or phone and a compatible first
      // name, lib/people).
      let clientId = lead.clientId ?? null;
      if (clientId == null) {
        // A lead with no first name cannot be told apart from a household
        // member sharing the phone or email: an appointment (and later
        // clinical notes) must not land on someone else's record. Ask for the
        // name instead of matching a named client on contact details alone.
        if (!firstNameKey(lead.firstName)) {
          const named = findSameClient({ firstName: null, email: lead.email, phone: lead.phone }, tx);
          if (named && firstNameKey(named.firstName)) throw new NeedsName(clientName(named));
        }
        const made = findOrCreateClient(
          {
            firstName: (lead.firstName ?? "").trim() || "Unknown",
            // clients.lastName is NOT NULL and a lead form often has only a
            // first name; the rest of the app uses "—" for this.
            lastName: (lead.lastName ?? "").trim() || "—",
            email: (lead.email ?? "").trim() || null,
            phone: (lead.phone ?? "").trim() || "—",
          },
          tx,
        );
        clientId = made.client.id;
        createdClient = made.created;
        tx.update(leads).set({ clientId, updatedAt: new Date() }).where(eq(leads.id, lead.id)).run();
        copyLeadCustomFieldsToClient(lead.id, clientId, "lead_copy", tx);
      }

      const appt = tx
        .insert(appointments)
        .values({
          clientId,
          date: input.date,
          startTime: input.startTime,
          endTime,
          status: "scheduled",
          ...appointmentStatusDates(null, "scheduled", new Date()),
          therapyIds: JSON.stringify(config.therapyIds),
          totalPriceEur: 0,
          notes: input.notes ?? `Consultation booked from lead #${lead.id}.`,
        })
        .returning({ id: appointments.id })
        .all();

      return {
        ok: true as const,
        appointmentId: appt[0]!.id,
        clientId,
        date: input.date,
        startTime: input.startTime,
        endTime,
      };
    });
  } catch (err) {
    if (err instanceof SlotTaken) return { ok: false, error: "slot_taken", reason: err.message };
    if (err instanceof OffPattern) return { ok: false, error: "off_pattern", reason: err.message };
    if (err instanceof NeedsName) {
      return {
        ok: false,
        error: "needs_name",
        reason: `This lead has no first name, and ${err.message} is already a client with the same contact details. Add the lead's first name, then book.`,
      };
    }
    throw err;
  }

  // Stage advancement runs OUTSIDE the transaction, and ONLY on success: it
  // reads and writes the pipeline tables through its own helpers, and a
  // failure to move a card must never roll back a booking the client has
  // already been told about. Moving a lead to Booked when the slot was taken
  // would be the worse bug, so this sits after the success check rather than
  // in a `finally`.
  if (result.ok) {
    try {
      onAppointmentBooked(result.clientId, "scheduled");
    } catch {
      // Best-effort. The appointment is the thing that matters.
    }
    // A lead that became a client here gets the "New client" automation, as
    // a client added on the screen does. fireTrigger never throws.
    if (createdClient) void fireTrigger("new_client_created", result.clientId);
    // Send instant booking confirmation (WhatsApp first, email fallback) with
    // the 12-hour cancellation policy, matching bookAppointment().
    void sendAppointmentConfirmation(result.appointmentId);
    try {
      const nowMs = Date.now();
      const tz = getTenantLocale().timeZone;
      const apptEpochMs =
        /^\d{4}-\d{2}-\d{2}$/.test(result.date) && /^\d{2}:\d{2}$/.test(result.startTime)
          ? zonedTimeToUtc(result.date, result.startTime, tz)
          : NaN;
      const isFuture =
        tz === "Europe/Dublin"
          ? isFutureAppointment(result.date, result.startTime, nowMs)
          : Number.isFinite(apptEpochMs) && apptEpochMs > nowMs - 15 * 60_000;
      if (isFuture) {
        const therapyNames =
          config.therapyIds.length > 0
            ? db
                .select({ name: therapies.name })
                .from(therapies)
                .where(inArray(therapies.id, config.therapyIds))
                .all()
                .map((t) => t.name)
                .join(" + ")
            : "";
        void emitWorkflowEvent({
          type: "appointment.booked",
          clientId: result.clientId,
          leadId: lead.id,
          therapyIds: config.therapyIds,
          entityKey: `appointment:${result.appointmentId}`,
          context: {
            appointmentId: result.appointmentId,
            eventAt: Number.isFinite(apptEpochMs) ? apptEpochMs : null,
            treatment: therapyNames || "Consultation",
            appointmentDay: formatAppointmentDay(result.date),
            appointmentTime: result.startTime,
            depositLine: "",
          },
        });
      }
    } catch (err) {
      console.error(`[workflows] consultation appointment.booked emit failed for #${result.appointmentId}:`, err);
    }
  }
  return result;
}

/** Internal signal, so the transaction rolls back without inventing an error shape. */
class SlotTaken extends Error {}
/** The start is off the treatment's start pattern; the message names the nearest free starts. */
class OffPattern extends Error {}
/** A nameless lead whose contact details are a named client's; the message is that client's name. */
class NeedsName extends Error {}
