import "server-only";

import { and, eq, gte, lte, ne } from "drizzle-orm";

import { memberBookingStanding, type MemberBookingStanding } from "@/lib/clientApp";
import { listMemberUpcomingClasses } from "@/lib/clientapp/memberBooking";
import { dublinHHMM } from "@/lib/classes/classRowState";
import { db } from "@/lib/db";
import { classSessions, sessionBookings } from "@/lib/db/schema";
import { addDaysIso, todayIso } from "@/lib/timetable";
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
 * Accepts an optional precomputed `standing` so callers like `/app/timetable`
 * don't recompute membership + package standing twice.
 */
export function usualWeekSuggestions(
  clientId: number,
  nowMs: number = Date.now(),
  precomputedStanding?: MemberBookingStanding,
): UsualWeekSuggestions {
  const today = todayIso();
  const nowHHMM = dublinHHMM(new Date(nowMs));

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

  // Upcoming 7 days of scheduled, member-visible, genuinely eligible classes.
  const candidates = listMemberUpcomingClasses(clientId, {
    startDate: today,
    endDate: horizonEnd,
    status: "scheduled",
    requireEligible: true,
  });

  if (candidates.length === 0) {
    return { slots: [], creditsLeft: null, hasLastWeekMatch: false };
  }

  const eligible = pickUsualWeekSlots({
    history,
    upcoming: candidates,
    todayIso: today,
    nowHHMM,
    maxSlots: 4,
  });

  if (eligible.length === 0) {
    return { slots: [], creditsLeft: null, hasLastWeekMatch: false };
  }

  const standing = precomputedStanding ?? memberBookingStanding(clientId);

  return {
    slots: eligible,
    creditsLeft: standing.creditsLeft,
    hasLastWeekMatch: eligible.some((s) => s.lastWeekHit),
  };
}
