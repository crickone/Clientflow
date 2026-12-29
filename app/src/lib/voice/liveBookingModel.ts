import crypto from "node:crypto";
import type { SchedulingMode } from "@/lib/scheduling/mode";

export type VoiceToolAction = "check_availability" | "book_appointment";

export interface SpokenClassSlot {
  sessionId: number;
  name: string;
  startTime: string;
  spotsLeft: number;
  capacity: number;
  instructor?: string | null;
}

export interface VoiceCheckAvailabilityInput {
  action: "check_availability";
  conversationId: string;
  date: string; // YYYY-MM-DD
  durationMinutes: number;
  therapyIds: number[];
}

export interface VoiceBookAppointmentInput {
  action: "book_appointment";
  conversationId: string;
  date: string;
  startTime: string; // HH:MM
  durationMinutes: number;
  therapyIds: number[];
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  notes?: string;
}

export type VoiceToolRequest = VoiceCheckAvailabilityInput | VoiceBookAppointmentInput;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Constant-time bearer/header secret check for ElevenLabs live tool webhooks. */
export function verifyVoiceToolSecret(provided: string | null, expected: string | null): boolean {
  if (!provided || !expected) return false;
  const clean = provided.replace(/^Bearer\s+/i, "").trim();
  const a = Buffer.from(clean, "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Validate and normalize an incoming live Voice tool call payload. */
export function parseVoiceToolRequest(raw: unknown): { ok: true; data: VoiceToolRequest } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Invalid JSON payload" };
  const r = raw as Record<string, unknown>;
  const action = String(r.action ?? "").trim();
  const conversationId = String(r.conversation_id ?? r.conversationId ?? "").trim();
  if (!conversationId) return { ok: false, error: "Missing conversation_id" };

  const date = String(r.date ?? "").trim();
  if (!ISO_DATE_RE.test(date)) return { ok: false, error: "date must be YYYY-MM-DD" };

  const durationMinutes = Math.round(Number(r.duration_minutes ?? r.durationMinutes ?? 60));
  if (!Number.isFinite(durationMinutes) || durationMinutes < 15 || durationMinutes > 240) {
    return { ok: false, error: "duration_minutes must be between 15 and 240" };
  }

  const rawIds = Array.isArray(r.therapy_ids ?? r.therapyIds) ? (r.therapy_ids ?? r.therapyIds) as unknown[] : [];
  const therapyIds = rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);

  if (action === "check_availability") {
    return {
      ok: true,
      data: { action: "check_availability", conversationId, date, durationMinutes, therapyIds },
    };
  }

  if (action === "book_appointment") {
    const startTime = String(r.start_time ?? r.startTime ?? "").trim();
    if (!HM_RE.test(startTime)) return { ok: false, error: "start_time must be HH:MM" };
    const firstName = String(r.first_name ?? r.firstName ?? "").trim();
    const lastName = String(r.last_name ?? r.lastName ?? "").trim();
    const phone = String(r.phone ?? "").trim();
    const email = typeof r.email === "string" && r.email.trim() ? r.email.trim() : undefined;
    const notes = typeof r.notes === "string" && r.notes.trim() ? r.notes.trim() : undefined;
    if (!firstName) return { ok: false, error: "first_name is required" };
    if (!phone && !email) return { ok: false, error: "phone or email is required" };
    return {
      ok: true,
      data: {
        action: "book_appointment",
        conversationId,
        date,
        startTime,
        durationMinutes,
        therapyIds,
        firstName,
        lastName,
        phone,
        email,
        notes,
      },
    };
  }

  return { ok: false, error: `Unsupported voice tool action: ${action}` };
}

/** Pick up to `max` evenly spaced spoken-friendly free slots for the voice agent to read aloud. */
export function selectSpokenSlots(freeTimes: string[], max = 5): string[] {
  if (freeTimes.length <= max) return freeTimes;
  const out: string[] = [];
  const step = (freeTimes.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) {
    out.push(freeTimes[Math.round(i * step)]!);
  }
  return out;
}

export function formatSpokenAvailability(date: string, freeTimes: string[], closed: boolean): string {
  if (closed) return `We are closed on ${date}. Ask the caller for another day.`;
  if (freeTimes.length === 0) return `There are no open slots left on ${date}. Suggest trying the next day.`;
  const picks = selectSpokenSlots(freeTimes, 5);
  return `Open times on ${date}: ${picks.join(", ")}. Ask which time suits the caller best.`;
}

/** Spoken-friendly summary of live gym / group classes with open spots on a date. */
export function formatSpokenClassAvailability(date: string, classes: readonly SpokenClassSlot[]): string {
  if (classes.length === 0) {
    return `There are no open classes with spots left on ${date}. Suggest checking another day or offering a coach callback.`;
  }
  const picks = classes.slice(0, 5).map((c) => {
    const spots = c.spotsLeft === 1 ? "1 spot left" : `${c.spotsLeft} spots left`;
    return `${c.name} at ${c.startTime} (${spots})`;
  });
  return `Open classes on ${date}: ${picks.join(", ")}. Ask which class suits the caller best.`;
}

/** Which Gemini Voice tool names should be exposed for a tenant's scheduling mode. */
export function voiceToolNamesForMode(mode: SchedulingMode): string[] {
  const shared = ["transfer_to_human", "mark_do_not_call", "end_call"];
  if (mode === "appointments") {
    return ["check_availability", "book_appointment", ...shared];
  }
  if (mode === "timetable") {
    return ["check_class_availability", "book_class_trial", ...shared];
  }
  return [
    "check_availability",
    "book_appointment",
    "check_class_availability",
    "book_class_trial",
    ...shared,
  ];
}
