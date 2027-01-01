import "server-only";

import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import { classSessions, sessionBookings } from "@/lib/db/schema";
import { formatAppointmentDay } from "@/lib/appointments/notificationsModel";
import { zonedTimeToUtc } from "@/lib/leadFlows/sendingWindow";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { notifyClassBooked } from "@/lib/notifications/notify";
import { leadIdForClient } from "@/lib/pipeline/stage";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import {
  addDaysIso,
  bookClient,
  bookClientAsMember,
  materializeWeek,
  weekStartMonday,
} from "@/lib/timetable";
import { memberCanSeeClass } from "@/lib/timetableModel";
import { clientBookingEligibility, getGymBookingRules } from "@/lib/timetableRules";
import { checkBookingWindowAndCutoff } from "@/lib/timetableRulesModel";

/**
 * Deep Member Class Booking module — ONE shared read & write seam for:
 *  - Discovering member-visible upcoming classes (`listMemberUpcomingClasses`):
 *    week materialization, visibility filtering, occupancy counts, member's own
 *    bookings, and optional booking-eligibility filtering.
 *  - Booking single or multiple classes (`bookMemberClass`, `bookMemberClasses`):
 *    canonical `bookClientAsMember` rules + team notification on fresh bookings.
 */

export interface MemberClassOption {
  id: number;
  date: string;
  name: string;
  startTime: string;
  endTime: string;
  location: string | null;
  instructor: string | null;
  color: string;
  capacity: number;
  filled: number;
  booked: boolean;
  status: string;
  requiresCredit: boolean;
  visibility: string;
}

export interface ListMemberClassesOptions {
  startDate: string;
  endDate: string;
  /** Filter to scheduled sessions only (default `"scheduled"`). Pass `"all"` for full timetable display. */
  status?: "scheduled" | "all";
  /** When true, filter through `clientBookingEligibility` so every returned class is genuinely bookable. */
  requireEligible?: boolean;
}

/** Materialize every week spanning `[startDate, endDate]`. */
function materializeRange(startDate: string, endDate: string): void {
  let cursor = weekStartMonday(startDate);
  const lastMonday = weekStartMonday(endDate);
  let guard = 0;
  while (cursor <= lastMonday && guard < 16) {
    materializeWeek(cursor);
    cursor = addDaysIso(cursor, 7);
    guard++;
  }
}

/**
 * Load all member-visible classes in `[startDate, endDate]` with live occupancy
 * and the member's own booked flags in one unified query path.
 */
export function listMemberUpcomingClasses(
  clientId: number,
  opts: ListMemberClassesOptions,
): MemberClassOption[] {
  materializeRange(opts.startDate, opts.endDate);

  const whereClauses = [
    gte(classSessions.date, opts.startDate),
    lte(classSessions.date, opts.endDate),
  ];
  if ((opts.status ?? "scheduled") === "scheduled") {
    whereClauses.push(eq(classSessions.status, "scheduled"));
  }

  const sessions = db
    .select()
    .from(classSessions)
    .where(and(...whereClauses))
    .orderBy(asc(classSessions.date), asc(classSessions.startTime))
    .all()
    .filter((s) => memberCanSeeClass(s.visibility));

  if (sessions.length === 0) return [];

  const ids = sessions.map((s) => s.id);
  const bookingRows = db
    .select({
      sessionId: sessionBookings.sessionId,
      clientId: sessionBookings.clientId,
    })
    .from(sessionBookings)
    .where(and(inArray(sessionBookings.sessionId, ids), ne(sessionBookings.status, "cancelled")))
    .all();

  const filled = new Map<number, number>();
  const myBooked = new Set<number>();
  for (const b of bookingRows) {
    filled.set(b.sessionId, (filled.get(b.sessionId) ?? 0) + 1);
    if (b.clientId === clientId) myBooked.add(b.sessionId);
  }

  const mapped: MemberClassOption[] = sessions.map((s) => ({
    id: s.id,
    date: s.date,
    name: s.name,
    startTime: s.startTime,
    endTime: s.endTime,
    location: s.location,
    instructor: s.instructor,
    color: s.color,
    capacity: s.capacity,
    filled: filled.get(s.id) ?? 0,
    booked: myBooked.has(s.id),
    status: s.status,
    requiresCredit: s.requiresCredit,
    visibility: s.visibility,
  }));

  if (!opts.requireEligible) return mapped;

  return mapped.filter(
    (s) =>
      clientBookingEligibility(clientId, {
        id: s.id,
        date: s.date,
        startTime: s.startTime,
        status: s.status,
        requiresCredit: s.requiresCredit,
        visibility: s.visibility,
      }).ok,
  );
}

// ── booking + notification write path ─────────────────────────────────────────

export type MemberBookOneResult =
  | { ok: true; newBooking: boolean }
  | { ok: false; error: string };

function emitClassBookedWorkflow(
  session: {
    id: number;
    name: string;
    date: string;
    startTime: string;
    endTime?: string | null;
    location?: string | null;
    instructor?: string | null;
  },
  clientId: number,
): void {
  try {
    const tz = getTenantLocale().timeZone;
    const eventAt =
      /^\d{4}-\d{2}-\d{2}$/.test(session.date) && /^\d{2}:\d{2}$/.test(session.startTime)
        ? zonedTimeToUtc(session.date, session.startTime, tz)
        : NaN;
    void emitWorkflowEvent({
      type: "class.booked",
      clientId,
      leadId: leadIdForClient(clientId),
      entityKey: `class_session:${session.id}:${clientId}`,
      context: {
        eventAt: Number.isFinite(eventAt) ? eventAt : null,
        className: session.name,
        treatment: session.name,
        appointmentDay: formatAppointmentDay(session.date),
        appointmentTime: session.startTime,
        webhook: {
          sessionId: session.id,
          className: session.name,
          date: session.date,
          startTime: session.startTime,
          endTime: session.endTime ?? null,
          location: session.location ?? null,
          instructor: session.instructor ?? null,
        },
      },
    });
  } catch (err) {
    console.error(`[workflows] class.booked emit failed for session #${session.id}:`, err);
  }
}

/**
 * Book one class session as a member through canonical `bookClientAsMember`
 * and notify staff when a fresh booking is created.
 */
export function bookMemberClass(
  clientId: number,
  sessionId: number,
  opts?: { notifyKey?: string; skipNotify?: boolean },
): MemberBookOneResult {
  const res = bookClientAsMember(sessionId, clientId);
  if (!res.ok) return res;
  if (res.newBooking && !opts?.skipNotify) {
    const key = opts?.notifyKey ?? `booking:${sessionId}:${clientId}:${Date.now()}`;
    notifyClassBooked(sessionId, clientId, key);
  }
  if (res.newBooking) {
    const session = db
      .select({
        id: classSessions.id,
        name: classSessions.name,
        date: classSessions.date,
        startTime: classSessions.startTime,
        endTime: classSessions.endTime,
        location: classSessions.location,
        instructor: classSessions.instructor,
      })
      .from(classSessions)
      .where(eq(classSessions.id, sessionId))
      .get();
    if (session) emitClassBookedWorkflow(session, clientId);
  }
  return { ok: true, newBooking: res.newBooking };
}

export interface MemberBookBatchResult {
  bookedIds: number[];
  failed: Array<{ sessionId: number; error: string }>;
}

/**
 * Book a batch of unique class sessions through `bookMemberClass`, collecting
 * succeeded and failed session ids cleanly.
 */
export function bookMemberClasses(
  clientId: number,
  sessionIds: readonly number[],
  opts?: { skipNotify?: boolean },
): MemberBookBatchResult {
  const uniqueIds = [...new Set(sessionIds)];
  const bookedIds: number[] = [];
  const failed: Array<{ sessionId: number; error: string }> = [];

  for (const sid of uniqueIds) {
    const res = bookMemberClass(clientId, sid, { skipNotify: opts?.skipNotify });
    if (res.ok) {
      bookedIds.push(sid);
    } else {
      failed.push({ sessionId: sid, error: res.error });
    }
  }

  return { bookedIds, failed };
}

// ── open / trial class lookup and booking (Voice AI & non-member intros) ──────

export interface OpenClassOption {
  sessionId: number;
  name: string;
  date: string;
  startTime: string;
  spotsLeft: number;
  capacity: number;
  instructor: string | null;
}

/**
 * List member-visible, scheduled, non-full classes on `date` that are still
 * inside the tenant's booking window and cutoff. Uses one batched occupancy
 * query instead of per-session lookups.
 */
export function listOpenClassesForDate(
  date: string,
  opts?: { classNameFilter?: string; nowMs?: number },
): OpenClassOption[] {
  materializeRange(date, date);

  const sessions = db
    .select()
    .from(classSessions)
    .where(and(eq(classSessions.date, date), eq(classSessions.status, "scheduled")))
    .orderBy(asc(classSessions.startTime))
    .all()
    .filter((s) => memberCanSeeClass(s.visibility));

  if (sessions.length === 0) return [];

  const q = (opts?.classNameFilter ?? "").trim().toLowerCase();
  const filtered = q
    ? sessions.filter((s) => {
        const hay = `${s.name} ${s.category ?? ""}`.toLowerCase();
        return hay.includes(q) || q.includes(s.name.toLowerCase());
      })
    : sessions;

  if (filtered.length === 0) return [];

  const nowMs = opts?.nowMs ?? Date.now();
  const rules = getGymBookingRules();
  const withinWindow = filtered.filter(
    (s) =>
      checkBookingWindowAndCutoff({
        sessionDate: s.date,
        sessionStartTime: s.startTime,
        nowMs,
        rules,
        classBookingCutoffMinutes: s.bookingCutoffMinutes,
      }).ok,
  );
  if (withinWindow.length === 0) return [];

  const ids = withinWindow.map((s) => s.id);
  const activeRows = db
    .select({ sessionId: sessionBookings.sessionId })
    .from(sessionBookings)
    .where(and(inArray(sessionBookings.sessionId, ids), ne(sessionBookings.status, "cancelled")))
    .all();

  const filled = new Map<number, number>();
  for (const row of activeRows) {
    filled.set(row.sessionId, (filled.get(row.sessionId) ?? 0) + 1);
  }

  const out: OpenClassOption[] = [];
  for (const s of withinWindow) {
    const spotsLeft = Math.max(0, s.capacity - (filled.get(s.id) ?? 0));
    if (spotsLeft <= 0) continue;
    out.push({
      sessionId: s.id,
      name: s.name,
      date: s.date,
      startTime: s.startTime,
      spotsLeft,
      capacity: s.capacity,
      instructor: s.instructor,
    });
  }
  return out;
}

export interface BookTrialClassInput {
  sessionId?: number;
  date?: string;
  startTime?: string;
  className?: string;
  /** Resolve or create the client ONLY after session, visibility, cutoff, and capacity checks pass. */
  resolveClient: () => number;
  nowMs?: number;
  notifyKey?: string;
  skipNotify?: boolean;
}

export type BookTrialClassResult =
  | {
      ok: true;
      clientId: number;
      newBooking: boolean;
      session: {
        id: number;
        name: string;
        date: string;
        startTime: string;
        instructor: string | null;
      };
    }
  | {
      ok: false;
      code: "not_found" | "cancelled" | "past" | "too_early" | "cutoff_passed" | "full";
      error: string;
    };

/**
 * Book a trial / phone class spot through the canonical timetable seam:
 *  - Resolves by `sessionId` or `(date, startTime, className)`
 *  - Enforces `memberCanSeeClass` (blocks private classes even by direct id)
 *  - Enforces `status === "scheduled"`, booking window & cutoff, and capacity
 *  - Bypasses membership/package credit gates so new trial callers can book
 *  - Resolves the client only after validation passes (zero orphan clients)
 *  - Fires `notifyClassBooked` on fresh bookings so coaches see it immediately.
 */
export function bookTrialClass(input: BookTrialClassInput): BookTrialClassResult {
  const rawSessionId = input.sessionId;
  const date = (input.date ?? "").trim();
  const startTime = (input.startTime ?? "").trim();
  const className = (input.className ?? "").trim().toLowerCase();

  let targetSession =
    typeof rawSessionId === "number" && Number.isInteger(rawSessionId) && rawSessionId > 0
      ? db.select().from(classSessions).where(eq(classSessions.id, rawSessionId)).get()
      : undefined;

  if (!targetSession && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    materializeRange(date, date);
    const daySessions = db
      .select()
      .from(classSessions)
      .where(and(eq(classSessions.date, date), eq(classSessions.status, "scheduled")))
      .orderBy(asc(classSessions.startTime))
      .all()
      .filter((s) => memberCanSeeClass(s.visibility));

    targetSession =
      daySessions.find(
        (s) =>
          (!startTime || s.startTime === startTime) &&
          (!className ||
            s.name.toLowerCase().includes(className) ||
            className.includes(s.name.toLowerCase())),
      ) ?? (startTime ? daySessions.find((s) => s.startTime === startTime) : undefined);
  }

  if (!targetSession || !memberCanSeeClass(targetSession.visibility)) {
    return { ok: false, code: "not_found", error: "Class not found." };
  }
  if (targetSession.status !== "scheduled") {
    return { ok: false, code: "cancelled", error: "This class is not open for booking." };
  }

  const nowMs = input.nowMs ?? Date.now();
  const windowCheck = checkBookingWindowAndCutoff({
    sessionDate: targetSession.date,
    sessionStartTime: targetSession.startTime,
    nowMs,
    rules: getGymBookingRules(),
    classBookingCutoffMinutes: targetSession.bookingCutoffMinutes,
  });
  if (!windowCheck.ok) {
    return { ok: false, code: windowCheck.code, error: windowCheck.error };
  }

  const activeCount = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(eq(sessionBookings.sessionId, targetSession.id), ne(sessionBookings.status, "cancelled")))
    .all().length;
  if (activeCount >= targetSession.capacity) {
    return { ok: false, code: "full", error: "This session is full." };
  }

  const clientId = input.resolveClient();
  const booked = bookClient(targetSession.id, clientId);
  if (!booked.ok) {
    return { ok: false, code: "full", error: booked.error };
  }

  if (booked.newBooking && !input.skipNotify) {
    const key = input.notifyKey ?? `voice-booking:${targetSession.id}:${clientId}:${nowMs}`;
    notifyClassBooked(targetSession.id, clientId, key);
  }
  if (booked.newBooking) {
    emitClassBookedWorkflow(targetSession, clientId);
  }

  return {
    ok: true,
    clientId,
    newBooking: booked.newBooking,
    session: {
      id: targetSession.id,
      name: targetSession.name,
      date: targetSession.date,
      startTime: targetSession.startTime,
      instructor: targetSession.instructor,
    },
  };
}
