import "server-only";

import { and, asc, eq, ne } from "drizzle-orm";

import { evaluateAutonomy } from "@/lib/adonis/autonomyPolicy";
import { getAutonomyPolicy } from "@/lib/adonis/autonomyStore";
import { bookAppointment } from "@/lib/appointments/book";
import { db } from "@/lib/db";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { classSessions, leads, sessionBookings, therapies } from "@/lib/db/schema";
import { addMessage } from "@/lib/leads";
import { findOrCreateClient } from "@/lib/people/clients";
import { logActivity } from "@/lib/queries";
import { offer } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import type { SchedulingMode } from "@/lib/scheduling/mode";
import { bookClient, materializeWeek, weekStartMonday } from "@/lib/timetable";
import { resolveProviderCall } from "@/lib/voice/calls";
import { getVoiceAgentConfig } from "@/lib/voice/config";
import { completeForLead } from "@/lib/voice/queue";
import { toE164 } from "@/lib/whatsapp/phone";
import {
  formatSpokenAvailability,
  formatSpokenClassAvailability,
  selectSpokenSlots,
  voiceToolNamesForMode,
  type SpokenClassSlot,
  type VoiceToolRequest,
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
      "Book a confirmed appointment into the clinic's live diary once the caller agrees to a date, time, service, and gives their name.",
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

function loadOpenClassesForDate(date: string, classNameFilter?: string): SpokenClassSlot[] {
  materializeWeek(weekStartMonday(date));
  const sessions = db
    .select()
    .from(classSessions)
    .where(and(eq(classSessions.date, date), eq(classSessions.status, "scheduled")))
    .orderBy(asc(classSessions.startTime))
    .all()
    .filter((s) => s.visibility !== "private");

  const q = (classNameFilter ?? "").trim().toLowerCase();
  const filtered = q
    ? sessions.filter((s) => {
        const hay = `${s.name} ${s.category ?? ""}`.toLowerCase();
        return hay.includes(q) || q.includes(s.name.toLowerCase());
      })
    : sessions;

  const out: SpokenClassSlot[] = [];
  for (const s of filtered) {
    const activeCount = db
      .select({ id: sessionBookings.id })
      .from(sessionBookings)
      .where(and(eq(sessionBookings.sessionId, s.id), ne(sessionBookings.status, "cancelled")))
      .all().length;
    const spotsLeft = Math.max(0, s.capacity - activeCount);
    if (spotsLeft <= 0) continue;
    out.push({
      sessionId: s.id,
      name: s.name,
      startTime: s.startTime,
      spotsLeft,
      capacity: s.capacity,
      instructor: s.instructor,
    });
  }
  return out;
}

function matchTherapyByName(rawName: unknown): { id: number; durationMinutes: number } | null {
  const q = typeof rawName === "string" ? rawName.trim().toLowerCase() : "";
  if (!q) return null;
  const active = db
    .select({
      id: therapies.id,
      name: therapies.name,
      durationMinutes: therapies.defaultDurationMinutes,
    })
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .all();
  const exact = active.find((t) => t.name.toLowerCase() === q);
  if (exact) return { id: exact.id, durationMinutes: exact.durationMinutes || 60 };
  const partial = active.find((t) => t.name.toLowerCase().includes(q) || q.includes(t.name.toLowerCase()));
  if (partial) return { id: partial.id, durationMinutes: partial.durationMinutes || 60 };
  return null;
}

export interface GeminiVoiceToolContext {
  tenantId: number;
  callId: number;
  callSid: string;
  leadId: number | null;
  callerPhone: string | null;
}

/**
 * Execute one real-time Gemini 4 Live function call strictly inside the owning
 * tenant's SQLite context.
 */
export async function executeGeminiVoiceTool(
  ctx: GeminiVoiceToolContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<VoiceToolResponse> {
  return runWithTenant(ctx.tenantId, async () => {
    const tdb = getTenantDbById(ctx.tenantId);

    if (toolName === "check_availability") {
      const date = String(args.date ?? "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { ok: false, spoken: "Ask the caller which day they would like to come in so you can check the diary." };
      }
      const matched = matchTherapyByName(args.therapy_name);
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

      const matched = matchTherapyByName(args.therapy_name);
      const therapyIds = matched ? [matched.id] : [];
      const durationMinutes = matched?.durationMinutes ?? 60;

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

      let totalPriceEur = 0;
      for (const id of therapyIds) {
        const row = db
          .select({ priceEur: therapies.defaultPriceEur })
          .from(therapies)
          .where(eq(therapies.id, id))
          .get();
        if (row && typeof row.priceEur === "number") totalPriceEur += row.priceEur;
      }

      const booked = await bookAppointment({
        walkIn: { firstName, lastName, phone, email },
        date,
        startTime,
        durationMinutes,
        therapyIds,
        totalPriceEur,
        paymentMethod: "card",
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

      return {
        ok: true,
        spoken: `Booked and confirmed for ${date} at ${startTime}. Tell the caller they are all set and will receive their confirmation shortly.`,
        data: {
          appointmentId: booked.id,
          clientId: booked.clientId,
          date,
          startTime,
        },
      };
    }

    if (toolName === "check_class_availability") {
      const date = String(args.date ?? "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { ok: false, spoken: "Ask the caller which day they would like to come in so you can check the class timetable." };
      }
      const classFilter = typeof args.class_name === "string" ? args.class_name : undefined;
      let classes = loadOpenClassesForDate(date, classFilter);
      // If a narrow class name returned nothing, show all open classes that day as helpful options.
      if (classes.length === 0 && classFilter?.trim()) {
        classes = loadOpenClassesForDate(date);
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
      const className = typeof args.class_name === "string" ? args.class_name.trim().toLowerCase() : "";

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

      let targetSession =
        Number.isInteger(rawSessionId) && rawSessionId > 0
          ? db
              .select()
              .from(classSessions)
              .where(and(eq(classSessions.id, rawSessionId), eq(classSessions.status, "scheduled")))
              .get()
          : undefined;

      if (!targetSession && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        materializeWeek(weekStartMonday(date));
        const daySessions = db
          .select()
          .from(classSessions)
          .where(and(eq(classSessions.date, date), eq(classSessions.status, "scheduled")))
          .orderBy(asc(classSessions.startTime))
          .all()
          .filter((s) => s.visibility !== "private");
        targetSession =
          daySessions.find(
            (s) =>
              (!startTime || s.startTime === startTime) &&
              (!className || s.name.toLowerCase().includes(className) || className.includes(s.name.toLowerCase())),
          ) ??
          (startTime ? daySessions.find((s) => s.startTime === startTime) : undefined);
      }

      if (!targetSession) {
        return {
          ok: false,
          spoken: "I could not match that exact class slot. Check open classes with check_class_availability and confirm the class name and time with the caller.",
        };
      }

      const { client } = findOrCreateClient({
        firstName,
        lastName: lastName || "—",
        phone: phone || "—",
        email: email ?? null,
      });

      const booked = bookClient(targetSession.id, client.id);
      if (!booked.ok) {
        return {
          ok: false,
          spoken: `That class could not be booked (${booked.error}). Offer another open class from check_class_availability.`,
          data: { error: booked.error },
        };
      }

      if (ctx.leadId) {
        db.update(leads)
          .set({ clientId: client.id })
          .where(eq(leads.id, ctx.leadId))
          .run();
      }
      await logActivity(
        "class_booked",
        `[Booked via Adonis Voice] ${targetSession.name} on ${targetSession.date} at ${targetSession.startTime}${notes ? ` (${notes})` : ""}`,
        { clientId: client.id, sessionId: targetSession.id },
      );

      return {
        ok: true,
        spoken: `Booked into ${targetSession.name} on ${targetSession.date} at ${targetSession.startTime}. Tell the caller their spot is reserved and a coach will look forward to seeing them.`,
        data: {
          sessionId: targetSession.id,
          className: targetSession.name,
          clientId: client.id,
          date: targetSession.date,
          startTime: targetSession.startTime,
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
            content: `Caller asked to speak to a team member (${reason}). No live transfer number is configured — please call them back.`,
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

/**
 * Execute a real-time ElevenLabs Conversational AI tool request strictly scoped
 * to the tenant that owns `conversationId`. Never falls back to a default tenant.
 */
export async function handleLiveVoiceTool(req: VoiceToolRequest): Promise<VoiceToolResponse> {
  const resolved = resolveProviderCall(req.conversationId);
  if (!resolved) {
    return {
      ok: false,
      spoken: "I could not locate your business booking calendar right now. Ask the caller for their preferred time and confirm a team member will follow up.",
    };
  }

  return runWithTenant(resolved.tenantId, async () => {
    if (req.action === "check_availability") {
      const plan = dayPlan(req.date);
      const day = offer(plan, {
        therapyIds: req.therapyIds,
        durationMinutes: req.durationMinutes,
      });
      const freeTimes = day.times.filter((t) => t.free).map((t) => t.time);
      return {
        ok: true,
        spoken: formatSpokenAvailability(req.date, freeTimes, day.closed),
        data: {
          date: req.date,
          closed: day.closed,
          freeSlots: selectSpokenSlots(freeTimes, 8),
          totalFree: freeTimes.length,
        },
      };
    }

    // book_appointment: enforce autonomy policy + clinical guardrail before booking live.
    const policy = getAutonomyPolicy();
    const decision = evaluateAutonomy({
      domain: "voice_booking",
      policy,
      confidence: 0.95,
      outboundText: req.notes,
    });
    if (decision.verdict !== "execute_now") {
      return {
        ok: false,
        spoken: "I have noted your preferred slot and our front desk will confirm it shortly by WhatsApp.",
        data: { held: true, verdict: decision.verdict, reason: decision.reason },
      };
    }

    // Sum real treatment prices from tenant DB when therapyIds are provided.
    let totalPriceEur = 0;
    if (req.therapyIds.length > 0) {
      for (const id of req.therapyIds) {
        const row = db
          .select({ priceEur: therapies.defaultPriceEur })
          .from(therapies)
          .where(eq(therapies.id, id))
          .get();
        if (row && typeof row.priceEur === "number") totalPriceEur += row.priceEur;
      }
    }

    const booked = await bookAppointment({
      walkIn: {
        firstName: req.firstName,
        lastName: req.lastName,
        phone: req.phone,
        email: req.email,
      },
      date: req.date,
      startTime: req.startTime,
      durationMinutes: req.durationMinutes,
      therapyIds: req.therapyIds,
      totalPriceEur,
      paymentMethod: "card",
      notes: req.notes ? `[Booked via Adonis Voice] ${req.notes}` : "[Booked via Adonis Voice]",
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

    return {
      ok: true,
      spoken: `Confirmed! You are booked in for ${req.date} at ${req.startTime}. We will send your confirmation details shortly.`,
      data: {
        appointmentId: booked.id,
        clientId: booked.clientId,
        date: req.date,
        startTime: req.startTime,
      },
    };
  });
}
