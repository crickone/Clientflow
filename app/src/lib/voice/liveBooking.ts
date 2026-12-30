import "server-only";

import { eq } from "drizzle-orm";

import { evaluateAutonomy } from "@/lib/adonis/autonomyPolicy";
import { getAutonomyPolicy } from "@/lib/adonis/autonomyStore";
import { bookAppointment } from "@/lib/appointments/book";
import { bookTrialClass, listOpenClassesForDate } from "@/lib/clientapp/memberBooking";
import { copyLeadCustomFieldsToClient } from "@/lib/customFields/store";
import { db } from "@/lib/db";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { leads, therapies } from "@/lib/db/schema";
import { addMessage } from "@/lib/leads";
import { findOrCreateClient } from "@/lib/people/clients";
import { firstNameKey, isBlankValue, isSamePerson } from "@/lib/people/samePersonModel";
import { onAppointmentBooked } from "@/lib/pipeline/stage";
import { logActivity } from "@/lib/queries";
import { offer } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import type { SchedulingMode } from "@/lib/scheduling/mode";
import { getSchedulingMode } from "@/lib/settings";
import { getVoiceAgentConfig } from "@/lib/voice/config";
import { completeForLead } from "@/lib/voice/queue";
import { toE164 } from "@/lib/whatsapp/phone";
import {
  formatMissingTherapyPrompt,
  formatSpokenAvailability,
  formatSpokenClassAvailability,
  isVoiceToolAllowedForMode,
  selectSpokenSlots,
  spokenToolModeMismatch,
  voiceToolNamesForMode,
} from "./liveBookingModel";

export interface VoiceToolResponse {
  ok: boolean;
  spoken: string;
  data?: Record<string, unknown>;
  /** Optional bridge control action after Gemini speaks its confirmation. */
  bridgeAction?: "transfer" | "hangup";
  transferTo?: string;
  callerId?: string;
  outcome?: string;
}

/**
 * Function declarations handed to Gemini 4 Live at session setup (all async
 * NON_BLOCKING so the model keeps talking smoothly without awkward dead air).
 */
export const GEMINI_VOICE_TOOLS = [
  {
    name: "check_availability",
    description:
      "Check open appointment slots in the clinic's live diary for a specific date (YYYY-MM-DD). Optionally filter by a therapy/service name.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        date: {
          type: "STRING",
          description: "Date in YYYY-MM-DD format (convert relative days like tomorrow or Friday using today's date).",
        },
        therapy_name: {
          type: "STRING",
          description: "Optional name of the therapy or treatment requested (e.g. Hyperbaric Oxygen, Red Light).",
        },
        duration_minutes: {
          type: "INTEGER",
          description: "Optional session duration in minutes (default 60).",
        },
      },
      required: ["date"],
    },
  },
  {
    name: "book_appointment",
    description:
      "Book a confirmed pay-at-clinic appointment into the clinic's live diary once the caller agrees to a date, time, service, and gives their name.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        date: { type: "STRING", description: "Date in YYYY-MM-DD format." },
        start_time: { type: "STRING", description: "Start time in 24-hour HH:MM format (e.g. 14:30)." },
        therapy_name: { type: "STRING", description: "Name of the treatment or therapy." },
        first_name: { type: "STRING", description: "Caller's first name." },
        last_name: { type: "STRING", description: "Caller's last name if given." },
        phone: { type: "STRING", description: "Caller's phone number if different from caller ID." },
        email: { type: "STRING", description: "Caller's email address if given." },
        notes: { type: "STRING", description: "Short note about what the caller is looking for." },
      },
      required: ["date", "start_time", "first_name"],
    },
  },
  {
    name: "check_class_availability",
    description:
      "Check open gym classes or intro trial sessions on the live timetable for a specific date (YYYY-MM-DD). Optionally filter by class name.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        date: {
          type: "STRING",
          description: "Date in YYYY-MM-DD format (convert relative days like tomorrow or Friday using today's date).",
        },
        class_name: {
          type: "STRING",
          description: "Optional class name or keyword (e.g. Strength, Conditioning, Intro, Pilates).",
        },
      },
      required: ["date"],
    },
  },
  {
    name: "book_class_trial",
    description:
      "Book a caller into an open gym class or intro session once they confirm the class, date, time, and give their name.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        session_id: {
          type: "INTEGER",
          description: "Optional class sessionId returned by check_class_availability.",
        },
        date: { type: "STRING", description: "Date in YYYY-MM-DD format." },
        start_time: { type: "STRING", description: "Class start time in 24-hour HH:MM format (e.g. 18:00)." },
        class_name: { type: "STRING", description: "Optional class name if session_id is omitted." },
        first_name: { type: "STRING", description: "Caller's first name." },
        last_name: { type: "STRING", description: "Caller's last name if given." },
        phone: { type: "STRING", description: "Caller's phone number if different from caller ID." },
        email: { type: "STRING", description: "Caller's email address if given." },
        notes: { type: "STRING", description: "Short note about their training goals or intro request." },
      },
      required: ["first_name"],
    },
  },
  {
    name: "transfer_to_human",
    description:
      "Transfer the live phone call immediately to the clinic's human reception desk when the caller asks to speak to a person or needs help outside your scope.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        reason: { type: "STRING", description: "Brief reason the caller asked for a person." },
      },
      required: ["reason"],
    },
  },
  {
    name: "mark_do_not_call",
    description:
      "Immediately opt this caller out of future phone calls when they ask not to be called again or to be taken off the list.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        reason: { type: "STRING", description: "Brief note confirming the opt-out request." },
      },
    },
  },
  {
    name: "end_call",
    description:
      "End the phone call politely once the conversation is finished and goodbye has been said.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        outcome: {
          type: "STRING",
          description: "One-sentence summary of the call outcome (e.g. 'Booked Hyperbaric session for Friday 10:00' or 'Caller asked for a callback Monday').",
        },
      },
      required: ["outcome"],
    },
  },
] as const;

/** Filter Gemini Live tool declarations to the tenant's active scheduling mode. */
export function voiceToolsForMode(mode: SchedulingMode) {
  const allowed = new Set(voiceToolNamesForMode(mode));
  return GEMINI_VOICE_TOOLS.filter((t) => allowed.has(t.name));
}

interface ActiveTherapy {
  id: number;
  name: string;
  durationMinutes: number;
  priceEur: number;
}

function loadActiveTherapies(): ActiveTherapy[] {
  return db
    .select({
      id: therapies.id,
      name: therapies.name,
      durationMinutes: therapies.defaultDurationMinutes,
      priceEur: therapies.defaultPriceEur,
    })
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .all()
    .map((t) => ({
      id: t.id,
      name: t.name,
      durationMinutes: t.durationMinutes || 60,
      priceEur: typeof t.priceEur === "number" ? t.priceEur : 0,
    }));
}

function matchActiveTherapy(active: readonly ActiveTherapy[], rawName: unknown): ActiveTherapy | null {
  const q = typeof rawName === "string" ? rawName.trim().toLowerCase() : "";
  if (!q) return null;
  const exact = active.find((t) => t.name.toLowerCase() === q);
  if (exact) return exact;
  return active.find((t) => t.name.toLowerCase().includes(q) || q.includes(t.name.toLowerCase())) ?? null;
}

/**
 * Link an unlinked calling lead to `clientId` ONLY when `Same person` confirms
 * the caller is that lead (never clobbering a household member's lead), filling
 * blank lead identity fields, copying custom fields, and advancing to `booked`.
 */
function linkMatchingLeadAfterBooking(
  leadId: number | null,
  caller: { firstName: string; lastName: string; phone: string; email?: string },
  clientId: number,
): boolean {
  if (!leadId) return false;
  const lead = db.select().from(leads).where(eq(leads.id, leadId)).get();
  if (!lead) return false;
  if (!isSamePerson(caller, lead)) return false;

  if (lead.clientId == null) {
    const patch: Partial<typeof leads.$inferInsert> = {
      clientId,
      updatedAt: new Date(),
    };
    if (!firstNameKey(lead.firstName) && firstNameKey(caller.firstName)) {
      patch.firstName = caller.firstName.trim();
    }
    if (isBlankValue(lead.lastName) && !isBlankValue(caller.lastName)) {
      patch.lastName = caller.lastName.trim();
    }
    if (isBlankValue(lead.email) && caller.email) {
      patch.email = caller.email.trim();
    }
    if (isBlankValue(lead.phone) && !isBlankValue(caller.phone)) {
      patch.phone = caller.phone.trim();
    }
    db.update(leads).set(patch).where(eq(leads.id, lead.id)).run();
    try {
      copyLeadCustomFieldsToClient(lead.id, clientId, "lead_copy");
    } catch (err) {
      console.error("[voice booking] lead custom field copy failed:", err);
    }
  } else if (lead.clientId !== clientId) {
    // Lead is already linked to a different client; never overwrite it.
    return false;
  }

  try {
    onAppointmentBooked(clientId, "confirmed");
  } catch (err) {
    console.error("[voice booking] lead stage advance failed:", err);
  }
  return true;
}

export interface GeminiVoiceToolContext {
  tenantId: number;
  callId: number;
  callSid: string;
  leadId: number | null;
  callerPhone: string | null;
  /** Optional clock override for deterministic seam tests. */
  nowMs?: number;
}

/**
 * Execute one real-time Gemini 4 Live function call strictly inside the owning
 * tenant's SQLite context, enforcing scheduling mode and routing bookings
 * through `Booking rules`, unpaid `Appointment lifecycle`, `Member class
 * booking`, and `Same person`.
 */
export async function executeGeminiVoiceTool(
  ctx: GeminiVoiceToolContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<VoiceToolResponse> {
  return runWithTenant(ctx.tenantId, async () => {
    const tdb = getTenantDbById(ctx.tenantId);
    const mode = getSchedulingMode();

    if (!isVoiceToolAllowedForMode(mode, toolName)) {
      return {
        ok: false,
        spoken: spokenToolModeMismatch(mode, toolName),
        data: { mode, toolName, disallowed: true },
      };
    }

    if (toolName === "check_availability") {
      const date = String(args.date ?? "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { ok: false, spoken: "Ask the caller which day they would like to come in so you can check the diary." };
      }
      const activeTherapies = loadActiveTherapies();
      const matched = matchActiveTherapy(activeTherapies, args.therapy_name);
      const rawDur = Number(args.duration_minutes);
      const durationMinutes =
        Number.isFinite(rawDur) && rawDur >= 15 && rawDur <= 240
          ? Math.round(rawDur)
          : matched?.durationMinutes ?? 60;
      const therapyIds = matched ? [matched.id] : [];
      const plan = dayPlan(date);
      const day = offer(plan, { therapyIds, durationMinutes });
      const freeTimes = day.times.filter((t) => t.free).map((t) => t.time);
      return {
        ok: true,
        spoken: formatSpokenAvailability(date, freeTimes, day.closed),
        data: {
          date,
          closed: day.closed,
          freeSlots: selectSpokenSlots(freeTimes, 8),
          totalFree: freeTimes.length,
        },
      };
    }

    if (toolName === "book_appointment") {
      const date = String(args.date ?? "").trim();
      const startTime = String(args.start_time ?? "").trim();
      const firstName = String(args.first_name ?? "").trim();
      const lastName = String(args.last_name ?? "").trim();
      const phone = String(args.phone ?? ctx.callerPhone ?? "").trim();
      const email = typeof args.email === "string" && args.email.trim() ? args.email.trim() : undefined;
      const notes = typeof args.notes === "string" && args.notes.trim() ? args.notes.trim() : undefined;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) {
        return { ok: false, spoken: "Confirm the exact date and time with the caller before booking." };
      }
      if (!firstName) {
        return { ok: false, spoken: "Ask for the caller's first name before confirming the booking." };
      }
      if (!phone && !email) {
        return { ok: false, spoken: "Ask for a mobile number or email address so we can send confirmation." };
      }

      const activeTherapies = loadActiveTherapies();
      const matched = matchActiveTherapy(activeTherapies, args.therapy_name);
      if (!matched) {
        const availableNames = activeTherapies.map((t) => t.name);
        return {
          ok: false,
          spoken: formatMissingTherapyPrompt(availableNames),
          data: { missingTherapy: true, availableTherapies: availableNames },
        };
      }

      const policy = getAutonomyPolicy();
      const decision = evaluateAutonomy({
        domain: "voice_booking",
        policy,
        confidence: 0.95,
        outboundText: notes,
      });
      if (decision.verdict !== "execute_now") {
        return {
          ok: false,
          spoken: "Tell the caller you have noted their preferred slot and our front desk will confirm it shortly by WhatsApp.",
          data: { held: true, verdict: decision.verdict, reason: decision.reason },
        };
      }

      // Check Same person before passing leadId to Appointment lifecycle so a
      // household member calling on the same phone never books onto the lead's record.
      const caller = { firstName, lastName, phone, email };
      const leadRow = ctx.leadId
        ? db.select().from(leads).where(eq(leads.id, ctx.leadId)).get()
        : undefined;
      const sameNamedLead =
        leadRow && firstNameKey(leadRow.firstName) && isSamePerson(caller, leadRow)
          ? leadRow
          : null;

      // Phone bookings never take card payment over the call: always book as
      // pay-at-clinic ("unpaid") so Money recording logs zero phantom revenue.
      const booked = await bookAppointment({
        leadId: sameNamedLead ? sameNamedLead.id : undefined,
        walkIn: sameNamedLead ? undefined : { firstName, lastName, phone, email },
        date,
        startTime,
        durationMinutes: matched.durationMinutes,
        therapyIds: [matched.id],
        totalPriceEur: matched.priceEur,
        paymentMethod: "unpaid",
        notes: notes ? `[Booked via Adonis Voice] ${notes}` : "[Booked via Adonis Voice]",
        status: "confirmed",
        override: false,
        enforceGrid: true,
      });

      if (!booked.ok) {
        return {
          ok: false,
          spoken: `That slot is no longer available (${booked.error}). Offer another open time from check_availability.`,
          data: { error: booked.error },
        };
      }

      // If the calling lead had no first name yet (e.g. inbound phone-only lead)
      // and matches Same person, link and advance it now that the booking succeeded.
      if (leadRow && !sameNamedLead) {
        linkMatchingLeadAfterBooking(leadRow.id, caller, booked.clientId);
      }

      return {
        ok: true,
        spoken: `Booked and confirmed for ${matched.name} on ${date} at ${startTime}, pay at clinic. Tell the caller they are all set and will receive their confirmation shortly.`,
        data: {
          appointmentId: booked.id,
          clientId: booked.clientId,
          therapyName: matched.name,
          date,
          startTime,
          paymentMethod: "unpaid",
        },
      };
    }

    if (toolName === "check_class_availability") {
      const date = String(args.date ?? "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { ok: false, spoken: "Ask the caller which day they would like to come in so you can check the class timetable." };
      }
      const classFilter = typeof args.class_name === "string" ? args.class_name : undefined;
      let classes = listOpenClassesForDate(date, { classNameFilter: classFilter, nowMs: ctx.nowMs });
      // If a narrow class name returned nothing, show all open bookable classes that day.
      if (classes.length === 0 && classFilter?.trim()) {
        classes = listOpenClassesForDate(date, { nowMs: ctx.nowMs });
      }
      return {
        ok: true,
        spoken: formatSpokenClassAvailability(date, classes),
        data: {
          date,
          classes: classes.slice(0, 8),
          totalOpenClasses: classes.length,
        },
      };
    }

    if (toolName === "book_class_trial") {
      const firstName = String(args.first_name ?? "").trim();
      const lastName = String(args.last_name ?? "").trim();
      const phone = String(args.phone ?? ctx.callerPhone ?? "").trim();
      const email = typeof args.email === "string" && args.email.trim() ? args.email.trim() : undefined;
      const notes = typeof args.notes === "string" && args.notes.trim() ? args.notes.trim() : undefined;
      const rawSessionId = Number(args.session_id);
      const date = String(args.date ?? "").trim();
      const startTime = String(args.start_time ?? "").trim();
      const className = typeof args.class_name === "string" ? args.class_name.trim() : "";

      if (!firstName) {
        return { ok: false, spoken: "Ask for the caller's first name before confirming their class spot." };
      }
      if (!phone && !email) {
        return { ok: false, spoken: "Ask for a mobile number or email address so we can send class confirmation." };
      }

      const policy = getAutonomyPolicy();
      const decision = evaluateAutonomy({
        domain: "voice_booking",
        policy,
        confidence: 0.95,
        outboundText: notes,
      });
      if (decision.verdict !== "execute_now") {
        return {
          ok: false,
          spoken: "Tell the caller you have noted their preferred class and a coach will confirm it shortly by WhatsApp.",
          data: { held: true, verdict: decision.verdict, reason: decision.reason },
        };
      }

      const caller = { firstName, lastName, phone, email };
      const booked = bookTrialClass({
        sessionId: Number.isInteger(rawSessionId) && rawSessionId > 0 ? rawSessionId : undefined,
        date,
        startTime,
        className,
        nowMs: ctx.nowMs,
        resolveClient: () =>
          findOrCreateClient({
            firstName,
            lastName: lastName || "—",
            phone: phone || "—",
            email: email ?? null,
          }).client.id,
      });

      if (!booked.ok) {
        const guidance =
          booked.code === "not_found"
            ? "I could not match that exact open class slot. Check open classes with check_class_availability and confirm the class name and time with the caller."
            : `That class could not be booked (${booked.error}). Offer another open class from check_class_availability.`;
        return {
          ok: false,
          spoken: guidance,
          data: { code: booked.code, error: booked.error },
        };
      }

      linkMatchingLeadAfterBooking(ctx.leadId, caller, booked.clientId);

      await logActivity(
        "class_booked",
        `[Booked via Adonis Voice] ${booked.session.name} on ${booked.session.date} at ${booked.session.startTime}${notes ? ` (${notes})` : ""}`,
        { clientId: booked.clientId, sessionId: booked.session.id },
      );

      return {
        ok: true,
        spoken: `Booked into ${booked.session.name} on ${booked.session.date} at ${booked.session.startTime}. Tell the caller their spot is reserved and a coach will look forward to seeing them.`,
        data: {
          sessionId: booked.session.id,
          className: booked.session.name,
          clientId: booked.clientId,
          date: booked.session.date,
          startTime: booked.session.startTime,
        },
      };
    }

    if (toolName === "transfer_to_human") {
      const reason = String(args.reason ?? "Caller requested human reception").trim();
      const config = getVoiceAgentConfig();
      const transferTo = toE164(config.transferNumber);
      const callerId = toE164(config.fromNumber) ?? undefined;
      if (!transferTo) {
        if (ctx.leadId) {
          addMessage({
            leadId: ctx.leadId,
            direction: "inbound",
            channel: "call",
            aiGenerated: true,
            content: `Caller asked to speak to a team member (${reason}). No live transfer number is configured: please call them back.`,
            status: "delivered",
            sentAt: new Date(),
          });
        }
        return {
          ok: false,
          spoken: "No live transfer line is available right now. Apologise warmly, tell the caller you have flagged this for the team, and ask what time suits best for a callback.",
        };
      }
      return {
        ok: true,
        spoken: "Tell the caller briefly that you are putting them through to reception right now.",
        bridgeAction: "transfer",
        transferTo,
        callerId,
        outcome: `Transferred to reception: ${reason}`,
      };
    }

    if (toolName === "mark_do_not_call") {
      const reason = String(args.reason ?? "Requested opt-out on call").trim();
      if (ctx.leadId) {
        db.update(leads)
          .set({ doNotCall: true })
          .where(eq(leads.id, ctx.leadId))
          .run();
        completeForLead(tdb, ctx.leadId);
      }
      return {
        ok: true,
        spoken: "Confirm warmly that their number has been removed from our call list immediately, apologise for the interruption, and say goodbye.",
        bridgeAction: "hangup",
        outcome: `Opted out (Do Not Call): ${reason}`,
      };
    }

    if (toolName === "end_call") {
      const outcome = String(args.outcome ?? "Call completed").trim();
      return {
        ok: true,
        spoken: "Say a brief warm goodbye.",
        bridgeAction: "hangup",
        outcome,
      };
    }

    return { ok: false, spoken: "That action is not available. Continue helping the caller normally." };
  });
}
