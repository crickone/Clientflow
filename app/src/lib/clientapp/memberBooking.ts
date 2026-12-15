import "server-only";

import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import { classSessions, sessionBookings } from "@/lib/db/schema";
import { notifyClassBooked } from "@/lib/notifications/notify";
import {
  addDaysIso,
  bookClientAsMember,
  materializeWeek,
  weekStartMonday,
} from "@/lib/timetable";
import { memberCanSeeClass } from "@/lib/timetableModel";
import { clientBookingEligibility } from "@/lib/timetableRules";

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
