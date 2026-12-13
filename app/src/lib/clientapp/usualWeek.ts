import "server-only";

import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import { classSessions, sessionBookings } from "@/lib/db/schema";
import { clientMembership } from "@/lib/clientApp";
import { dublinHHMM } from "@/lib/classes/classRowState";
import { isBookableStatus } from "@/lib/memberships/standing";
import { listClientGymPackages } from "@/lib/sessionPackages";
import { addDaysIso, materializeWeek, todayIso, weekStartMonday } from "@/lib/timetable";
import { memberCanSeeClass } from "@/lib/timetableModel";
import { clientBookingEligibility } from "@/lib/timetableRules";
import { pickUsualWeekSlots, type UsualSlot } from "./usualWeekModel";

export type { UsualSlot };

export interface UsualWeekSuggestions {
  slots: UsualSlot[];
  /** Null when unlimited (no credit cap); integer when limited to N remaining credits. */
  creditsLeft: number | null;
  /** True when at least one suggested slot matched last week's exact cadence. */
  hasLastWeekMatch: boolean;
}

/**
 * Compute one-tap "Same as last week" class booking suggestions for a member.
 * Only returns open, unbooked upcoming classes within the next 7 days that the
 * member is genuinely eligible to book under their current membership/packages.
 */
export function usualWeekSuggestions(
  clientId: number,
  nowMs: number = Date.now(),
): UsualWeekSuggestions {
  const today = todayIso();
  const nowHHMM = dublinHHMM(new Date(nowMs));

  // Ensure both this week and next week have materialized class sessions.
  const thisMon = weekStartMonday(today);
  materializeWeek(thisMon);
  materializeWeek(addDaysIso(thisMon, 7));

  const windowStart = addDaysIso(today, -28);
  const horizonEnd = addDaysIso(today, 7);

  // Recent 4 weeks of this member's bookings.
  const history = db
    .select({
      date: classSessions.date,
      startTime: classSessions.startTime,
      name: classSessions.name,
      status: sessionBookings.status,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(
      and(
        eq(sessionBookings.clientId, clientId),
        ne(sessionBookings.status, "cancelled"),
        gte(classSessions.date, windowStart),
        lte(classSessions.date, today),
      ),
    )
    .all();

  if (history.length === 0) {
    return { slots: [], creditsLeft: null, hasLastWeekMatch: false };
  }

  // Upcoming 7 days of scheduled, member-visible classes.
  const upcomingRows = db
    .select()
    .from(classSessions)
    .where(
      and(
        eq(classSessions.status, "scheduled"),
        gte(classSessions.date, today),
        lte(classSessions.date, horizonEnd),
      ),
    )
    .orderBy(asc(classSessions.date), asc(classSessions.startTime))
    .all()
    .filter((s) => memberCanSeeClass(s.visibility));

  if (upcomingRows.length === 0) {
    return { slots: [], creditsLeft: null, hasLastWeekMatch: false };
  }

  const ids = upcomingRows.map((s) => s.id);
  const bookingRows = db
    .select({
      sessionId: sessionBookings.sessionId,
      clientId: sessionBookings.clientId,
    })
    .from(sessionBookings)
    .where(and(inArray(sessionBookings.sessionId, ids), ne(sessionBookings.status, "cancelled")))
    .all();

  const filledMap = new Map<number, number>();
  const myBooked = new Set<number>();
  for (const b of bookingRows) {
    filledMap.set(b.sessionId, (filledMap.get(b.sessionId) ?? 0) + 1);
    if (b.clientId === clientId) myBooked.add(b.sessionId);
  }

  const candidates = upcomingRows.map((s) => ({
    id: s.id,
    date: s.date,
    startTime: s.startTime,
    endTime: s.endTime,
    name: s.name,
    instructor: s.instructor,
    location: s.location,
    color: s.color,
    capacity: s.capacity,
    filled: filledMap.get(s.id) ?? 0,
    booked: myBooked.has(s.id),
    status: s.status,
    requiresCredit: s.requiresCredit,
  }));

  const matched = pickUsualWeekSlots({
    history,
    upcoming: candidates,
    todayIso: today,
    nowHHMM,
    maxSlots: 4,
  });

  if (matched.length === 0) {
    return { slots: [], creditsLeft: null, hasLastWeekMatch: false };
  }

  // Filter strictly through the canonical booking eligibility rules so we never
  // surface a 1-tap button that would fail due to freeze, priority window, or 0 credits.
  const rowById = new Map(upcomingRows.map((s) => [s.id, s]));
  const eligible = matched.filter((slot) => {
    const raw = rowById.get(slot.sessionId);
    if (!raw) return false;
    return clientBookingEligibility(clientId, {
      id: raw.id,
      date: raw.date,
      startTime: raw.startTime,
      status: raw.status,
      requiresCredit: raw.requiresCredit,
      visibility: raw.visibility,
    }).ok;
  });

  if (eligible.length === 0) {
    return { slots: [], creditsLeft: null, hasLastWeekMatch: false };
  }

  // Determine remaining credit cap so the UI pre-selects at most what they can book.
  const mem = clientMembership(clientId);
  const pkgs = listClientGymPackages(clientId).filter(
    (p) => p.status === "active" && (p.unlimitedSessions || p.sessionsUsed < p.sessionsTotal),
  );
  const hasUnlimited =
    (mem !== null && isBookableStatus(mem.status) && mem.unlimitedSessions) ||
    pkgs.some((p) => p.unlimitedSessions);

  let creditsLeft: number | null = null;
  if (!hasUnlimited) {
    const memLeft =
      mem !== null && isBookableStatus(mem.status)
        ? Math.max(0, mem.sessionsQuantity - mem.sessionsUsed)
        : 0;
    const pkgLeft = pkgs.reduce((sum, p) => sum + Math.max(0, p.sessionsTotal - p.sessionsUsed), 0);
    creditsLeft = memLeft + pkgLeft;
  }

  return {
    slots: eligible,
    creditsLeft,
    hasLastWeekMatch: eligible.some((s) => s.lastWeekHit),
  };
}
