/**
 * Pure domain helpers for Chat Smart Actions (zero DB/Next imports so they run
 * identically in tests, server routes, and browser components).
 */

export type SmartActionKind = "book" | "reschedule" | "cancel" | "confirm";

export interface SmartTherapyOption {
  id: number;
  name: string;
  durationMinutes: number;
  priceEur: number;
}

export interface SmartUpcomingAppointment {
  id: number;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  status: string;
  therapyIds: number[];
  therapyNames: string;
  durationMinutes: number;
}

export interface SmartSlotCheck {
  available: boolean;
  reason?: string;
  canOverride?: boolean;
  nearestFreeSlots: string[]; // HH:mm
  closed?: boolean;
}

export interface SmartActionSuggestion {
  id: string;
  kind: SmartActionKind;
  /** Short pill label, e.g. "Book Infrared Therapy · Thu 17 Dec, 14:00" */
  label: string;
  /** One-line reason extracted from the chat, e.g. 'Asked for "infrared Thursday at 2"' */
  reason: string;
  /** For `book`: matched therapy id (null if ambiguous/unspecified). */
  therapyId?: number | null;
  therapyName?: string | null;
  durationMinutes?: number;
  /** For `book` / `reschedule`: requested date YYYY-MM-DD (or null if unspecified). */
  date?: string | null;
  /** For `book` / `reschedule`: requested start time HH:mm (or null if unspecified). */
  startTime?: string | null;
  /** For `reschedule` / `cancel` / `confirm`: target existing appointment. */
  appointmentId?: number | null;
  currentDate?: string | null;
  currentStartTime?: string | null;
  /** Live availability check for `book` / `reschedule`. */
  slotCheck?: SmartSlotCheck | null;
}

const INTENT_RE =
  /\b(book|booking|booked|appointment|appt|slot|session|reschedule|rebook|re-book|move|change|cancel|cancelled|canceled|confirm|confirmed|available|availability|free|opening|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|next\s+week|this\s+week|morning|afternoon|evening|see\s+you|be\s+there|can'?t\s+make|make\s+it)\b|\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b([01]?\d|2[0-3]):[0-5]\d\b/i;

/**
 * Fast zero-cost pre-filter over the recent messages in a chat thread.
 * Returns true if the conversation plausibly mentions booking, changing,
 * cancelling, confirming, a time/day, or one of the clinic's therapies.
 */
export function mightHaveBookingIntent(
  messages: Array<{ direction: string; content: string }>,
  therapyNames: string[] = [],
): boolean {
  const recent = messages
    .filter((m) => m.direction === "inbound" || m.direction === "outbound")
    .slice(-8);
  if (recent.length === 0) return false;
  // Require at least one inbound message in the thread so outbound-only blasts don't trigger.
  if (!recent.some((m) => m.direction === "inbound")) return false;

  const combined = recent.map((m) => m.content || "").join("\n");
  if (INTENT_RE.test(combined)) return true;

  const lower = combined.toLowerCase();
  for (const name of therapyNames) {
    const clean = name.trim().toLowerCase();
    if (clean.length >= 3 && lower.includes(clean)) return true;
  }
  return false;
}

export function isValidIsoDate(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function isValidHmTime(s: unknown): s is string {
  return typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

function hmToMinutes(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Pick up to `limit` free start times closest to `wantedTime` (or earliest free
 * slots in the day when `wantedTime` is null).
 */
export function pickNearestFreeSlots(
  slots: Array<{ time: string; free: boolean }>,
  wantedTime: string | null | undefined,
  limit = 4,
): string[] {
  const free = slots.filter((s) => s.free).map((s) => s.time);
  if (free.length === 0) return [];
  if (!wantedTime || !isValidHmTime(wantedTime)) {
    return free.slice(0, limit);
  }
  const target = hmToMinutes(wantedTime);
  return [...free]
    .sort((a, b) => Math.abs(hmToMinutes(a) - target) - Math.abs(hmToMinutes(b) - target))
    .slice(0, limit)
    .sort();
}

/** Human-friendly short date: "2026-12-17" -> "Thu 17 Dec". */
export function formatShortDay(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
    .format(d)
    .replace(/,/g, "");
}

/** Build the compact pill label for a smart action. */
export function buildActionPillLabel(a: {
  kind: SmartActionKind;
  therapyName?: string | null;
  date?: string | null;
  startTime?: string | null;
  currentDate?: string | null;
  currentStartTime?: string | null;
}): string {
  if (a.kind === "book") {
    const what = a.therapyName || "appointment";
    const when = [a.date ? formatShortDay(a.date) : null, a.startTime || null].filter(Boolean).join(" ");
    return when ? `Book ${what} · ${when}` : `Book ${what}`;
  }
  if (a.kind === "reschedule") {
    const what = a.therapyName || "booking";
    const to = [a.date ? formatShortDay(a.date) : null, a.startTime || null].filter(Boolean).join(" ");
    return to ? `Move ${what} → ${to}` : `Reschedule ${what}`;
  }
  if (a.kind === "cancel") {
    const when = [a.currentDate ? formatShortDay(a.currentDate) : null, a.currentStartTime || null]
      .filter(Boolean)
      .join(" ");
    return when ? `Cancel ${when}` : "Cancel booking";
  }
  // confirm
  const when = [a.currentDate ? formatShortDay(a.currentDate) : null, a.currentStartTime || null]
    .filter(Boolean)
    .join(" ");
  return when ? `Confirm ${when}` : "Confirm booking";
}

/** Friendly plain-English reply dropped into the chat composer after execution. */
export function buildConfirmationReply(opts: {
  kind: SmartActionKind;
  firstName?: string | null;
  therapyName?: string | null;
  date?: string | null;
  startTime?: string | null;
}): string {
  const hi = opts.firstName?.trim() ? `Hi ${opts.firstName.trim()}, ` : "";
  const what = opts.therapyName?.trim() || "your appointment";
  const day = opts.date ? formatShortDay(opts.date) : "";
  const when = [day, opts.startTime ? `at ${opts.startTime}` : ""].filter(Boolean).join(" ");

  if (opts.kind === "book") {
    return `${hi}you're all booked in for ${what}${when ? ` on ${when}` : ""}. See you then!`;
  }
  if (opts.kind === "reschedule") {
    return `${hi}no problem at all — I've moved ${what} to ${when || "your new slot"}. See you then!`;
  }
  if (opts.kind === "cancel") {
    return `${hi}no worries, I've cancelled ${what}${when ? ` for ${when}` : ""}. Just let us know whenever you'd like to rebook!`;
  }
  return `${hi}thanks for confirming — we have you down for ${what}${when ? ` on ${when}` : ""}. See you then!`;
}

/**
 * Parse and strictly validate the LLM's JSON output into typed SmartActionSuggestions.
 * Invalid IDs, hallucinated appointmentIds, or malformed dates/times are safely dropped or nulled.
 */
export function parseSmartActionsJson(
  rawText: string,
  ctx: {
    therapies: SmartTherapyOption[];
    upcoming: SmartUpcomingAppointment[];
    todayIso: string;
  },
): SmartActionSuggestion[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end <= start) return [];
    try {
      parsed = JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      return [];
    }
  }

  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { actions?: unknown }).actions)
      ? (parsed as { actions: unknown[] }).actions
      : [];

  const therapyById = new Map(ctx.therapies.map((t) => [t.id, t]));
  const apptById = new Map(ctx.upcoming.map((a) => [a.id, a]));
  const out: SmartActionSuggestion[] = [];
  const seenKey = new Set<string>();

  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const kind = r.kind;
    if (kind !== "book" && kind !== "reschedule" && kind !== "cancel" && kind !== "confirm") continue;
    const reason = typeof r.reason === "string" ? r.reason.trim().slice(0, 140) : "";

    if (kind === "book") {
      let therapy = typeof r.therapyId === "number" ? therapyById.get(r.therapyId) ?? null : null;
      if (!therapy && typeof r.therapyName === "string" && r.therapyName.trim()) {
        const q = r.therapyName.trim().toLowerCase();
        therapy =
          ctx.therapies.find((t) => t.name.toLowerCase() === q) ??
          ctx.therapies.find((t) => t.name.toLowerCase().includes(q) || q.includes(t.name.toLowerCase())) ??
          null;
      }
      const date = isValidIsoDate(r.date) && r.date >= ctx.todayIso ? r.date : null;
      const startTime = isValidHmTime(r.startTime) ? r.startTime : null;
      const dedupe = `book:${therapy?.id ?? 0}:${date ?? ""}:${startTime ?? ""}`;
      if (seenKey.has(dedupe)) continue;
      seenKey.add(dedupe);
      out.push({
        id: dedupe,
        kind: "book",
        label: buildActionPillLabel({ kind: "book", therapyName: therapy?.name ?? null, date, startTime }),
        reason: reason || "Requested a booking in chat",
        therapyId: therapy?.id ?? null,
        therapyName: therapy?.name ?? null,
        durationMinutes: therapy?.durationMinutes ?? 60,
        date,
        startTime,
      });
    } else {
      // reschedule, cancel, confirm MUST reference a real upcoming appointment
      let appt = typeof r.appointmentId === "number" ? apptById.get(r.appointmentId) ?? null : null;
      if (!appt && ctx.upcoming.length === 1) {
        appt = ctx.upcoming[0];
      }
      if (!appt) continue;
      if (kind === "confirm" && appt.status === "confirmed") continue;
      if (kind === "cancel" && appt.status === "cancelled") continue;

      const newDate = kind === "reschedule" && isValidIsoDate(r.date) && r.date >= ctx.todayIso ? r.date : null;
      const newTime = kind === "reschedule" && isValidHmTime(r.startTime) ? r.startTime : null;
      const dedupe = `${kind}:${appt.id}:${newDate ?? ""}:${newTime ?? ""}`;
      if (seenKey.has(dedupe)) continue;
      seenKey.add(dedupe);

      out.push({
        id: dedupe,
        kind,
        label: buildActionPillLabel({
          kind,
          therapyName: appt.therapyNames || "booking",
          date: newDate ?? appt.date,
          startTime: newTime,
          currentDate: appt.date,
          currentStartTime: appt.startTime,
        }),
        reason:
          reason ||
          (kind === "reschedule"
            ? "Asked to move their appointment"
            : kind === "cancel"
              ? "Asked to cancel their appointment"
              : "Confirmed their upcoming appointment"),
        appointmentId: appt.id,
        therapyId: appt.therapyIds[0] ?? null,
        therapyName: appt.therapyNames || null,
        durationMinutes: appt.durationMinutes,
        date: kind === "reschedule" ? newDate ?? appt.date : appt.date,
        startTime: kind === "reschedule" ? newTime : appt.startTime,
        currentDate: appt.date,
        currentStartTime: appt.startTime,
      });
    }

    if (out.length >= 2) break;
  }

  return out;
}
