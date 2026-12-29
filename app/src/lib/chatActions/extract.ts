import "server-only";

import { and, asc, eq, gte, inArray, ne } from "drizzle-orm";

import { MODELS } from "@/lib/ai/client";
import { meteredBudgetFailSoft } from "@/lib/ai/metered";
import { conversationThread } from "@/lib/conversation";
import { db } from "@/lib/db";
import { appointments, clients, leads, therapies } from "@/lib/db/schema";
import { usablePackages } from "@/lib/packageBalance";
import { findSameClient } from "@/lib/people/clients";
import { check, offer } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { getSchedulingMode } from "@/lib/settings";
import { hasAppointments } from "@/lib/scheduling/mode";
import { dublinDay } from "@/lib/cashModel";
import {
  isValidHmTime,
  isValidIsoDate,
  mightHaveBookingIntent,
  parseSmartActionsJson,
  pickNearestFreeSlots,
  type SmartActionSuggestion,
  type SmartSlotCheck,
  type SmartTherapyOption,
  type SmartUpcomingAppointment,
} from "./model";

export interface UsablePackageHint {
  id: number;
  therapyId: number;
  packageName: string;
  available: number;
}

export interface ChatSmartActionsPayload {
  enabled: boolean;
  actions: SmartActionSuggestion[];
  therapies: SmartTherapyOption[];
  upcoming: SmartUpcomingAppointment[];
  usablePackages: UsablePackageHint[];
  contactFirstName: string | null;
  todayIso: string;
  cached?: boolean;
}

interface CacheEntry {
  at: number;
  actions: SmartActionSuggestion[];
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX = 300;
const suggestCache = new Map<string, CacheEntry>();

function cacheGet(key: string): SmartActionSuggestion[] | null {
  const hit = suggestCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    suggestCache.delete(key);
    return null;
  }
  return hit.actions;
}

function cacheSet(key: string, actions: SmartActionSuggestion[]): void {
  if (suggestCache.size >= CACHE_MAX) {
    const oldestKey = suggestCache.keys().next().value;
    if (oldestKey) suggestCache.delete(oldestKey);
  }
  suggestCache.set(key, { at: Date.now(), actions });
}

export function invalidateChatActionsCache(tenantId: number, kind: "lead" | "client", contactId: number): void {
  const prefix = `${tenantId}:${kind}:${contactId}:`;
  for (const key of suggestCache.keys()) {
    if (key.startsWith(prefix)) suggestCache.delete(key);
  }
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function buildCalendarHint(todayIso: string): string {
  const fmt = new Intl.DateTimeFormat("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const lines: string[] = [];
  for (let i = 0; i < 14; i++) {
    const iso = addDaysIso(todayIso, i);
    const label = fmt.format(new Date(`${iso}T12:00:00Z`)).replace(/,/g, "");
    lines.push(`${iso} (${label}${i === 0 ? " - TODAY" : i === 1 ? " - TOMORROW" : ""})`);
  }
  return lines.join(", ");
}

function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const diff = eh * 60 + em - (sh * 60 + sm);
  return Number.isFinite(diff) && diff > 0 ? diff : 60;
}

/** Check live slot availability + nearest free times for one book/reschedule suggestion. */
export function evaluateActionSlot(
  action: SmartActionSuggestion,
  therapyById: Map<number, SmartTherapyOption>,
): SmartSlotCheck | null {
  if (action.kind !== "book" && action.kind !== "reschedule") return null;
  const date = action.date;
  if (!date || !isValidIsoDate(date)) return null;

  const therapy = action.therapyId ? therapyById.get(action.therapyId) : null;
  const therapyIds = therapy ? [therapy.id] : [];
  const durationMinutes = action.durationMinutes ?? therapy?.durationMinutes ?? 60;
  const excludeAppointmentId = action.kind === "reschedule" && action.appointmentId ? action.appointmentId : undefined;

  const plan = dayPlan(date);
  const offered = offer(plan, { therapyIds, durationMinutes, excludeAppointmentId });
  if (offered.closed) {
    return {
      available: false,
      closed: true,
      reason: "Closed on this day.",
      nearestFreeSlots: [],
    };
  }

  const freeSlots = offered.times.map((t) => ({ time: t.time, free: t.free }));
  const nearest = pickNearestFreeSlots(freeSlots, action.startTime, 4);

  if (!action.startTime || !isValidHmTime(action.startTime)) {
    return {
      available: false,
      reason: nearest.length > 0 ? "Pick a time below." : "No free slots left on this day.",
      nearestFreeSlots: nearest,
    };
  }

  const res = check(plan, {
    start: action.startTime,
    durationMinutes,
    therapyIds,
    excludeAppointmentId,
    enforceGrid: false,
  });

  if (res.ok) {
    return {
      available: true,
      nearestFreeSlots: nearest,
    };
  }

  return {
    available: false,
    reason: res.reason,
    canOverride: res.canOverride,
    nearestFreeSlots: nearest,
  };
}

/**
 * Load conversation context and extract up to 2 contextual booking Smart Actions
 * for a clinic thread, enriched with live availability and cached per latest message.
 */
export async function suggestChatActions(
  tenantId: number,
  kind: "lead" | "client",
  contactId: number,
  opts: { force?: boolean } = {},
): Promise<ChatSmartActionsPayload> {
  const todayIso = dublinDay(Date.now());
  const mode = getSchedulingMode();
  if (!hasAppointments(mode)) {
    return {
      enabled: false,
      actions: [],
      therapies: [],
      upcoming: [],
      usablePackages: [],
      contactFirstName: null,
      todayIso,
    };
  }

  // Active therapies for this clinic
  const activeTherapies: SmartTherapyOption[] = db
    .select({
      id: therapies.id,
      name: therapies.name,
      durationMinutes: therapies.defaultDurationMinutes,
      priceEur: therapies.defaultPriceEur,
    })
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .orderBy(asc(therapies.name))
    .all();
  const therapyById = new Map(activeTherapies.map((t) => [t.id, t]));

  // Resolve contact name and clientId (if any)
  let contactFirstName: string | null = null;
  let resolvedClientId: number | null = null;
  if (kind === "client") {
    const c = db
      .select({ id: clients.id, firstName: clients.firstName })
      .from(clients)
      .where(eq(clients.id, contactId))
      .get();
    if (!c) {
      return {
        enabled: true,
        actions: [],
        therapies: activeTherapies,
        upcoming: [],
        usablePackages: [],
        contactFirstName: null,
        todayIso,
      };
    }
    contactFirstName = c.firstName;
    resolvedClientId = c.id;
  } else {
    const l = db
      .select({
        id: leads.id,
        firstName: leads.firstName,
        email: leads.email,
        phone: leads.phone,
        clientId: leads.clientId,
      })
      .from(leads)
      .where(eq(leads.id, contactId))
      .get();
    if (!l) {
      return {
        enabled: true,
        actions: [],
        therapies: activeTherapies,
        upcoming: [],
        usablePackages: [],
        contactFirstName: null,
        todayIso,
      };
    }
    contactFirstName = l.firstName;
    resolvedClientId =
      l.clientId ??
      findSameClient({ firstName: l.firstName, email: l.email, phone: l.phone })?.id ??
      null;
  }

  // Upcoming appointments for this person
  const upcoming: SmartUpcomingAppointment[] = resolvedClientId
    ? db
        .select()
        .from(appointments)
        .where(
          and(
            eq(appointments.clientId, resolvedClientId),
            gte(appointments.date, todayIso),
            inArray(appointments.status, ["scheduled", "confirmed"]),
          ),
        )
        .orderBy(asc(appointments.date), asc(appointments.startTime))
        .limit(8)
        .all()
        .map((a) => {
          let tids: number[] = [];
          try {
            const parsed = JSON.parse(a.therapyIds || "[]");
            if (Array.isArray(parsed)) tids = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
          } catch {}
          const names = tids
            .map((id) => therapyById.get(id)?.name)
            .filter(Boolean)
            .join(", ");
          return {
            id: a.id,
            date: a.date,
            startTime: a.startTime,
            endTime: a.endTime,
            status: a.status,
            therapyIds: tids,
            therapyNames: names || "Appointment",
            durationMinutes: minutesBetween(a.startTime, a.endTime),
          };
        })
    : [];

  const pkgHints: UsablePackageHint[] = resolvedClientId
    ? usablePackages(resolvedClientId, todayIso).map((p) => ({
        id: p.id,
        therapyId: p.therapyId,
        packageName: p.packageName,
        available: p.available,
      }))
    : [];

  // Load recent conversation messages
  const thread = conversationThread({ type: kind, id: contactId })
    .filter((m) => (m.direction === "inbound" || m.direction === "outbound") && (m.content ?? "").trim() !== "")
    .slice(-10);

  if (thread.length === 0) {
    return {
      enabled: true,
      actions: [],
      therapies: activeTherapies,
      upcoming,
      usablePackages: pkgHints,
      contactFirstName,
      todayIso,
    };
  }

  const lastMsg = thread[thread.length - 1];
  const upcomingSig = upcoming.map((u) => `${u.id}:${u.date}:${u.startTime}:${u.status}`).join("|");
  const cacheKey = `${tenantId}:${kind}:${contactId}:${lastMsg.id}:${thread.length}:${upcomingSig}`;

  if (!opts.force) {
    const hit = cacheGet(cacheKey);
    if (hit) {
      // Re-evaluate live availability on cached actions so slot status is always fresh
      const refreshed = hit.map((a) => ({
        ...a,
        slotCheck: evaluateActionSlot(a, therapyById),
      }));
      return {
        enabled: true,
        actions: refreshed,
        therapies: activeTherapies,
        upcoming,
        usablePackages: pkgHints,
        contactFirstName,
        todayIso,
        cached: true,
      };
    }

    // Zero-cost intent pre-filter
    if (
      !mightHaveBookingIntent(
        thread.map((m) => ({ direction: m.direction, content: m.content })),
        activeTherapies.map((t) => t.name),
      )
    ) {
      cacheSet(cacheKey, []);
      return {
        enabled: true,
        actions: [],
        therapies: activeTherapies,
        upcoming,
        usablePackages: pkgHints,
        contactFirstName,
        todayIso,
      };
    }
  }

  const calendarHint = buildCalendarHint(todayIso);
  const therapyList = activeTherapies
    .map((t) => `- id=${t.id}: ${t.name} (${t.durationMinutes} min, €${t.priceEur})`)
    .join("\n");
  const upcomingList =
    upcoming.length > 0
      ? upcoming
          .map((u) => `- appointmentId=${u.id}: ${u.therapyNames} on ${u.date} at ${u.startTime} (${u.status})`)
          .join("\n")
      : "(none)";
  const transcript = thread
    .map((m) => {
      const who = m.direction === "inbound" ? "CUSTOMER" : "STAFF";
      const day = dublinDay(new Date(m.sentAt ?? m.createdAt).getTime());
      return `[${day}] ${who}: ${m.content.trim().slice(0, 400)}`;
    })
    .join("\n");

  const system = `You extract actionable appointment booking tasks from a clinic chat transcript.
Return ONLY valid JSON: {"actions":[...]}. Return {"actions":[]} if there is no pending booking action.

Allowed action kinds:
1. "book": customer wants to book a new treatment/appointment (even if they only mention a day or treatment without an exact time — omit/null unknown fields).
2. "reschedule": customer wants to move/change an existing upcoming appointment from the list below. Must include the matching "appointmentId".
3. "cancel": customer wants to cancel an existing upcoming appointment from the list below. Must include the matching "appointmentId".
4. "confirm": customer clearly confirmed an existing upcoming "scheduled" (not already "confirmed") appointment (e.g. "Yes, see you Thursday!"). Must include "appointmentId".

Rules:
- Never suggest an action that has ALREADY been completed (e.g. if the requested booking already appears in Upcoming Appointments at that exact date and time, or if STAFF already confirmed they booked/moved/cancelled it and nothing newer changed).
- Match therapyId strictly from the Clinic Treatments list (null if unsure).
- Resolve relative dates ("tomorrow", "Thursday", "next Tuesday") using the Calendar below into YYYY-MM-DD.
- Convert times to 24-hour HH:mm (e.g. "2pm" -> "14:00", "half 3" -> "15:30"). If only "morning"/"afternoon" or no time is given, set startTime to null.
- Keep "reason" concise (max 80 chars, plain English).
- At most 2 actions.`;

  const prompt = `Calendar (next 14 days, Europe/Dublin):
${calendarHint}

Clinic Treatments:
${therapyList || "(none)"}

Customer's Upcoming Appointments:
${upcomingList}

Recent Chat Transcript:
${transcript}

Return JSON:
{"actions":[{"kind":"book|reschedule|cancel|confirm","therapyId":number|null,"therapyName":string|null,"appointmentId":number|null,"date":"YYYY-MM-DD"|null,"startTime":"HH:mm"|null,"reason":"short summary"}]}`;

  const rawActions = await meteredBudgetFailSoft<SmartActionSuggestion[]>(
    { tenantId, agentKey: "inbox_actions" },
    () => ({
      system,
      prompt,
      maxTokens: 450,
      fallbackModel: MODELS.haiku,
      validate: (txt) => txt.includes("{"),
    }),
    (txt) =>
      parseSmartActionsJson(txt, {
        therapies: activeTherapies,
        upcoming,
        todayIso,
      }),
    [],
    "chat-smart-actions",
  );

  cacheSet(cacheKey, rawActions);

  const enriched = rawActions.map((a) => ({
    ...a,
    slotCheck: evaluateActionSlot(a, therapyById),
  }));

  return {
    enabled: true,
    actions: enriched,
    therapies: activeTherapies,
    upcoming,
    usablePackages: pkgHints,
    contactFirstName,
    todayIso,
  };
}
