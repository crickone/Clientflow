import "server-only";

import { and, asc, eq, gte, lte, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  classSchedules,
  classSessions,
  sessionBookings,
  clients,
  staff,
  type ClassSession,
} from "@/lib/db/schema";
import {
  addDaysIso,
  addMinutesToTime,
  dowOf,
  memberCanSeeClass,
  toIso,
  todayIso,
  weekDates,
  weekStartMonday,
} from "@/lib/timetableModel";
import { clientBookingEligibility, getGymBookingRules } from "@/lib/timetableRules";
import { checkCancelCutoff } from "@/lib/timetableRulesModel";

export {
  toIso,
  todayIso,
  addDaysIso,
  dowOf,
  weekStartMonday,
  weekDates,
  addMinutesToTime,
};

// ── types ─────────────────────────────────────────────────────────────────────

export interface Attendee {
  bookingId: number;
  clientId: number;
  name: string;
  status: "booked" | "attended" | "no_show" | "cancelled";
}
export interface SessionWithRoster extends ClassSession {
  attendees: Attendee[];
  filled: number;
}

// ── recurrence materialization ────────────────────────────────────────────────

/**
 * Ensure a concrete class_sessions row exists for every occurrence of every
 * active schedule within the week. Idempotent (guarded by the unique index on
 * schedule_id+date+start_time). Cancelled/edited occurrences already exist, so
 * they're never regenerated.
 */
export function materializeWeek(weekStartIso: string): void {
  const dates = weekDates(weekStartIso);
  const schedules = db
    .select()
    .from(classSchedules)
    .where(eq(classSchedules.isActive, true))
    .all();
  if (schedules.length === 0) return;

  db.transaction((tx) => {
    for (const s of schedules) {
      const days = s.daysOfWeek
        .split(",")
        .map((n) => parseInt(n.trim(), 10))
        .filter((n) => Number.isInteger(n));
      const endTime = addMinutesToTime(s.startTime, s.durationMin);
      for (const date of dates) {
        if (!days.includes(dowOf(date))) continue;
        if (date < s.startDate) continue;
        if (s.endDate && date > s.endDate) continue;
        tx
          .insert(classSessions)
          .values({
            scheduleId: s.id,
            date,
            startTime: s.startTime,
            endTime,
            name: s.name,
            description: s.description,
            category: s.category,
            color: s.color,
            capacity: s.capacity,
            location: s.location,
            instructor: s.instructor,
            staffId: s.staffId ?? null,
            visibility: s.visibility,
            status: "scheduled",
            requiresCredit: s.requiresCredit,
            bookingCutoffMinutes: s.bookingCutoffMinutes,
            cancelCutoffMinutes: s.cancelCutoffMinutes,
          })
          .onConflictDoNothing()
          .run();
      }
    }
  });
}

// ── week query (materialize + attach rosters) ─────────────────────────────────

export function getWeekSessions(weekStartIso: string): SessionWithRoster[] {
  materializeWeek(weekStartIso);
  const dates = weekDates(weekStartIso);

  const sessions = db
    .select()
    .from(classSessions)
    .where(and(gte(classSessions.date, dates[0]), lte(classSessions.date, dates[6])))
    .orderBy(asc(classSessions.date), asc(classSessions.startTime))
    .all();

  const rosterRows = db
    .select({
      bookingId: sessionBookings.id,
      sessionId: sessionBookings.sessionId,
      clientId: sessionBookings.clientId,
      status: sessionBookings.status,
      firstName: clients.firstName,
      lastName: clients.lastName,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .innerJoin(clients, eq(clients.id, sessionBookings.clientId))
    .where(
      and(
        gte(classSessions.date, dates[0]),
        lte(classSessions.date, dates[6]),
        ne(sessionBookings.status, "cancelled"),
      ),
    )
    .all();

  const bySession = new Map<number, Attendee[]>();
  for (const r of rosterRows) {
    const list = bySession.get(r.sessionId) ?? [];
    list.push({
      bookingId: r.bookingId,
      clientId: r.clientId,
      name: `${r.firstName} ${r.lastName ?? ""}`.trim(),
      status: r.status,
    });
    bySession.set(r.sessionId, list);
  }

  return sessions.map((s) => {
    const attendees = bySession.get(s.id) ?? [];
    return { ...s, attendees, filled: attendees.length };
  });
}

// ── schedules & sessions CRUD ─────────────────────────────────────────────────

export interface SessionFields {
  name: string;
  description?: string | null;
  category?: string | null;
  color: string;
  capacity: number;
  location?: string | null;
  instructor?: string | null;
  staffId?: number | null;
  visibility: "public" | "clients" | "private";
  requiresCredit?: boolean;
  bookingCutoffMinutes?: number | null;
  cancelCutoffMinutes?: number | null;
}

/** Resolve canonical staff_id and instructor display name together so payroll stays FK-backed. */
function resolveInstructorLink(
  staffId?: number | null,
  instructor?: string | null,
): { staffId: number | null; instructor: string | null } {
  const cleanName = (instructor ?? "").trim() || null;
  if (typeof staffId === "number" && Number.isInteger(staffId) && staffId > 0) {
    const member = db.select({ id: staff.id, name: staff.name }).from(staff).where(eq(staff.id, staffId)).get();
    if (member) {
      return { staffId: member.id, instructor: cleanName ?? member.name };
    }
  }
  if (cleanName) {
    const lower = cleanName.toLowerCase();
    const match = db
      .select({ id: staff.id, name: staff.name })
      .from(staff)
      .all()
      .find((s) => s.name.trim().toLowerCase() === lower);
    if (match) return { staffId: match.id, instructor: cleanName };
  }
  return { staffId: null, instructor: cleanName };
}

/** Create a recurring class + materialize its occurrences for the given week. */
export function createRecurringClass(input: {
  fields: SessionFields;
  daysOfWeek: number[];
  startTime: string;
  durationMin: number;
  startDate: string;
  endDate?: string | null;
  materializeFrom?: string; // week to eagerly materialize (usually the visible week)
}) {
  const link = resolveInstructorLink(input.fields.staffId, input.fields.instructor);
  const [row] = db
    .insert(classSchedules)
    .values({
      ...input.fields,
      instructor: link.instructor,
      staffId: link.staffId,
      daysOfWeek: input.daysOfWeek.slice().sort().join(","),
      startTime: input.startTime,
      durationMin: input.durationMin,
      startDate: input.startDate,
      endDate: input.endDate ?? null,
      isActive: true,
    })
    .returning()
    .all();
  if (input.materializeFrom) materializeWeek(input.materializeFrom);
  else materializeWeek(weekStartMonday(input.startDate));
  return row;
}

/** Create a single (non-recurring) session. */
export function createOneOffSession(input: {
  fields: SessionFields;
  date: string;
  startTime: string;
  durationMin: number;
}) {
  const link = resolveInstructorLink(input.fields.staffId, input.fields.instructor);
  const [row] = db
    .insert(classSessions)
    .values({
      ...input.fields,
      instructor: link.instructor,
      staffId: link.staffId,
      scheduleId: null,
      date: input.date,
      startTime: input.startTime,
      endTime: addMinutesToTime(input.startTime, input.durationMin),
      status: "scheduled",
    })
    .returning()
    .all();
  return row;
}

export function setSessionStatus(id: number, status: "scheduled" | "cancelled") {
  db.update(classSessions)
    .set({ status, updatedAt: new Date() })
    .where(eq(classSessions.id, id))
    .run();
}

/** Edit a single occurrence's fields (does not touch the recurring schedule). */
export function updateSession(
  id: number,
  input: { fields: SessionFields; date: string; startTime: string; durationMin: number },
) {
  const link = resolveInstructorLink(input.fields.staffId, input.fields.instructor);
  db.update(classSessions)
    .set({
      ...input.fields,
      instructor: link.instructor,
      staffId: link.staffId,
      date: input.date,
      startTime: input.startTime,
      endTime: addMinutesToTime(input.startTime, input.durationMin),
      updatedAt: new Date(),
    })
    .where(eq(classSessions.id, id))
    .run();
}

export function deleteSession(id: number) {
  db.delete(classSessions).where(eq(classSessions.id, id)).run();
}

// ── bookings ──────────────────────────────────────────────────────────────────

export function bookClient(
  sessionId: number,
  clientId: number,
): { ok: true; newBooking: boolean } | { ok: false; error: string } {
  const session = db
    .select()
    .from(classSessions)
    .where(eq(classSessions.id, sessionId))
    .get();
  if (!session) return { ok: false, error: "Session not found." };

  const active = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(
      and(
        eq(sessionBookings.sessionId, sessionId),
        ne(sessionBookings.status, "cancelled"),
      ),
    )
    .all();
  const alreadyBooked = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(
      and(
        eq(sessionBookings.sessionId, sessionId),
        eq(sessionBookings.clientId, clientId),
        ne(sessionBookings.status, "cancelled"),
      ),
    )
    .get();
  if (!alreadyBooked && active.length >= session.capacity) {
    return { ok: false, error: "This session is full." };
  }

  // Re-activate a prior cancelled booking, or insert a fresh one.
  db.insert(sessionBookings)
    .values({ sessionId, clientId, status: "booked" })
    .onConflictDoUpdate({
      target: [sessionBookings.sessionId, sessionBookings.clientId],
      set: { status: "booked" },
    })
    .run();
  return { ok: true, newBooking: !alreadyBooked };
}

/**
 * A member booking themselves from the member app. Enforces visibility,
 * cancellation status, active membership or session package access, booking
 * window and cutoff rules, and period credit caps before reserving a spot.
 */
export function bookClientAsMember(
  sessionId: number,
  clientId: number,
  nowMs?: number,
): { ok: true; newBooking: boolean } | { ok: false; error: string } {
  const session = db
    .select()
    .from(classSessions)
    .where(eq(classSessions.id, sessionId))
    .get();
  const elig = clientBookingEligibility(clientId, session, nowMs);
  if (!elig.ok) return { ok: false, error: elig.error };
  if (elig.alreadyBooked) return { ok: true, newBooking: false };
  return bookClient(sessionId, clientId);
}

/**
 * A member cancelling their own booking from the member app. Enforces the
 * tenant default cancel cutoff (or per-class override) and marks the booking
 * cancelled so the credit is released and history is preserved.
 */
export function cancelClientBookingAsMember(
  sessionId: number,
  clientId: number,
  nowMs: number = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const session = db
    .select()
    .from(classSessions)
    .where(eq(classSessions.id, sessionId))
    .get();
  if (!session || !memberCanSeeClass(session.visibility)) {
    return { ok: false, error: "Class not found." };
  }

  const booking = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(
      and(
        eq(sessionBookings.sessionId, sessionId),
        eq(sessionBookings.clientId, clientId),
        ne(sessionBookings.status, "cancelled"),
      ),
    )
    .get();
  if (!booking) {
    return { ok: false, error: "Booking not found." };
  }

  if (session.status !== "cancelled") {
    const rules = getGymBookingRules();
    const check = checkCancelCutoff({
      sessionDate: session.date,
      sessionStartTime: session.startTime,
      nowMs,
      rules,
      classCancelCutoffMinutes: session.cancelCutoffMinutes,
    });
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
  }

  db.update(sessionBookings)
    .set({ status: "cancelled" })
    .where(eq(sessionBookings.id, booking.id))
    .run();
  return { ok: true };
}

export const cancelBookingAsMember = cancelClientBookingAsMember;

/** Attendance / check-in: flip a booking between booked / attended / no_show. */
export function setBookingStatus(
  bookingId: number,
  status: "booked" | "attended" | "no_show" | "cancelled",
) {
  db.update(sessionBookings)
    .set({ status })
    .where(eq(sessionBookings.id, bookingId))
    .run();
}

export function removeBooking(sessionId: number, clientId: number) {
  db.delete(sessionBookings)
    .where(
      and(
        eq(sessionBookings.sessionId, sessionId),
        eq(sessionBookings.clientId, clientId),
      ),
    )
    .run();
}

/** Bookable clients (for the attendee picker). */
export function listBookableClients() {
  return db
    .select({
      id: clients.id,
      firstName: clients.firstName,
      lastName: clients.lastName,
    })
    .from(clients)
    .orderBy(asc(clients.firstName))
    .all();
}
