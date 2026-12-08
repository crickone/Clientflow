import "server-only";

import { and, asc, desc, eq, gte, inArray, lt, lte, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  classSessions,
  clientMemberships,
  clientNutritionPlans,
  clientWorkoutPrograms,
  membershipPlans,
  nutritionPlans,
  sessionBookings,
  workoutPrograms,
} from "@/lib/db/schema";
import { addDaysIso, materializeWeek, todayIso, weekStartMonday } from "@/lib/timetable";
import {
  addInterval,
  anchoredUsagePeriod,
  membershipCycle,
  nextBillingFor,
  type Interval,
} from "@/lib/membershipsModel";
import { memberCanSeeClass } from "@/lib/timetableModel";
import {
  clientBookingEligibility,
  type BookingEligibilityResult,
  type EligibilitySession,
} from "@/lib/timetableRules";
import { getPlan } from "@/lib/nutrition";
import type { PlanInput } from "@/lib/nutritionModel";
import { getProgram } from "@/lib/workout";
import type { ProgramInput } from "@/lib/workoutModel";

export { clientBookingEligibility, type BookingEligibilityResult, type EligibilitySession };

// ── membership ─────────────────────────────────────────────────────────────────

export interface UpcomingMembershipInfo {
  id: number;
  name: string;
  priceCents: number;
  startDate: string;
  nextBillingDate: string | null;
  billingInterval: Interval;
  billingCount: number;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
}

export interface ClientMembershipInfo {
  id: number;
  name: string;
  priceCents: number;
  status: "active" | "ending" | "frozen";
  startDate: string;
  nextBillingDate: string | null;
  endDate: string | null;
  category: string | null;
  billingInterval: Interval;
  billingCount: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  sessionsUsed: number;
  periodStart: string;
  periodEnd: string;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
  billingMigratedAt: Date | null;
  upcomingMembership: UpcomingMembershipInfo | null;
}

export function clientMembership(clientId: number): ClientMembershipInfo | null {
  const today = todayIso();
  const candidates = db
    .select()
    .from(clientMemberships)
    .where(
      and(
        eq(clientMemberships.clientId, clientId),
        inArray(clientMemberships.status, ["active", "ending", "frozen"]),
      ),
    )
    .orderBy(desc(clientMemberships.id))
    .all()
    .filter((r) => r.status !== "ending" || !r.endDate || r.endDate >= today);

  if (candidates.length === 0) return null;

  // Prefer plans currently in effect (startDate <= today): active -> ending -> future active -> frozen.
  const rank = (r: (typeof candidates)[number]) => {
    if (r.status === "active" && r.startDate <= today) return 0;
    if (r.status === "ending" && r.startDate <= today) return 1;
    if (r.status === "active") return 2;
    return 3;
  };
  candidates.sort((a, b) => rank(a) - rank(b) || b.id - a.id);
  const row = candidates[0];
  const upcomingRow =
    candidates.find((c) => c.id !== row.id && c.status === "active" && c.startDate > today) ?? null;

  const plan = row.membershipId
    ? db.select().from(membershipPlans).where(eq(membershipPlans.id, row.membershipId)).get()
    : null;
  const upcomingPlan = upcomingRow?.membershipId
    ? db.select().from(membershipPlans).where(eq(membershipPlans.id, upcomingRow.membershipId)).get()
    : null;
  const upcomingCycle = upcomingRow ? membershipCycle(upcomingRow, upcomingPlan) : null;

  const cycle = membershipCycle(row, plan);
  const billingInterval: Interval = cycle?.billingInterval ?? "month";
  const billingCount = cycle?.billingCount ?? 1;
  const usageCycle =
    plan && plan.syncUsageInterval === false && plan.usageInterval && plan.usageCount
      ? { billingInterval: plan.usageInterval, billingCount: plan.usageCount }
      : cycle;
  const usageInterval = usageCycle?.billingInterval ?? billingInterval;
  const usageCount = usageCycle?.billingCount ?? billingCount;

  let periodStart: string;
  let periodEnd: string;
  if (usageCycle) {
    ({ start: periodStart, end: periodEnd } = anchoredUsagePeriod(
      row.startDate,
      plan?.syncUsageInterval === false ? null : row.nextBillingDate,
      usageInterval,
      usageCount,
      today,
    ));
  } else {
    periodEnd = row.nextBillingDate ?? addInterval(row.startDate, billingInterval, billingCount);
    const rawStart = addInterval(periodEnd, billingInterval, -billingCount);
    periodStart = rawStart < row.startDate ? row.startDate : rawStart;
  }

  const sessionsUsed = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(
      and(
        eq(sessionBookings.clientId, clientId),
        ne(sessionBookings.status, "cancelled"),
        eq(classSessions.requiresCredit, true),
        gte(classSessions.date, periodStart),
        lt(classSessions.date, periodEnd),
      ),
    )
    .all().length;

  return {
    id: row.id,
    name: row.membershipName,
    priceCents: row.priceCents,
    status: row.status as "active" | "ending" | "frozen",
    startDate: row.startDate,
    nextBillingDate: nextBillingFor(row, plan, today),
    endDate: row.endDate,
    category: plan?.category ?? null,
    billingInterval,
    billingCount,
    unlimitedSessions: plan ? plan.unlimitedSessions : true,
    sessionsQuantity: plan ? plan.sessionsQuantity : 0,
    sessionsUsed,
    periodStart,
    periodEnd,
    stripeSubscriptionId: row.stripeSubscriptionId,
    stripeStatus: row.stripeStatus,
    billingMigratedAt: row.billingMigratedAt,
    upcomingMembership: upcomingRow
      ? {
          id: upcomingRow.id,
          name: upcomingRow.membershipName,
          priceCents: upcomingRow.priceCents,
          startDate: upcomingRow.startDate,
          nextBillingDate: nextBillingFor(upcomingRow, upcomingPlan, today),
          billingInterval: upcomingCycle?.billingInterval ?? "month",
          billingCount: upcomingCycle?.billingCount ?? 1,
          stripeSubscriptionId: upcomingRow.stripeSubscriptionId,
          stripeStatus: upcomingRow.stripeStatus,
        }
      : null,
  };
}

// ── timetable (week) ───────────────────────────────────────────────────────────

export interface ClientClass {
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
}

function filledMap(sessionIds: number[]): Map<number, number> {
  const m = new Map<number, number>();
  if (!sessionIds.length) return m;
  const rows = db
    .select({ sessionId: sessionBookings.sessionId, id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(inArray(sessionBookings.sessionId, sessionIds), ne(sessionBookings.status, "cancelled")))
    .all();
  for (const r of rows) m.set(r.sessionId, (m.get(r.sessionId) ?? 0) + 1);
  return m;
}

export function clientWeek(clientId: number, weekStartIso: string): { weekStart: string; classes: ClientClass[] } {
  const weekStart = weekStartMonday(weekStartIso);
  materializeWeek(weekStart);
  const end = addDaysIso(weekStart, 6);
  const sessions = db
    .select()
    .from(classSessions)
    .where(and(gte(classSessions.date, weekStart), lte(classSessions.date, end)))
    .orderBy(asc(classSessions.date), asc(classSessions.startTime))
    .all()
    // Private classes are staff only.
    .filter((s) => memberCanSeeClass(s.visibility));
  const ids = sessions.map((s) => s.id);
  const filled = filledMap(ids);
  const myBookings = ids.length
    ? new Set(
        db
          .select({ sessionId: sessionBookings.sessionId })
          .from(sessionBookings)
          .where(and(eq(sessionBookings.clientId, clientId), inArray(sessionBookings.sessionId, ids), ne(sessionBookings.status, "cancelled")))
          .all()
          .map((r) => r.sessionId),
      )
    : new Set<number>();

  return {
    weekStart,
    classes: sessions.map((s) => ({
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
      booked: myBookings.has(s.id),
      status: s.status,
      requiresCredit: s.requiresCredit,
    })),
  };
}

// ── bookings (my classes / attendance) ─────────────────────────────────────────

export interface ClientBooking {
  bookingId: number;
  sessionId: number;
  date: string;
  startTime: string;
  endTime: string;
  name: string;
  location: string | null;
  instructor: string | null;
  color: string;
  status: string; // booked | attended | no_show
}

function bookingsJoined(clientId: number, opts: { upcoming?: boolean; limit?: number } = {}): ClientBooking[] {
  const today = todayIso();
  const rows = db
    .select({
      bookingId: sessionBookings.id,
      status: sessionBookings.status,
      sessionId: classSessions.id,
      date: classSessions.date,
      startTime: classSessions.startTime,
      endTime: classSessions.endTime,
      name: classSessions.name,
      location: classSessions.location,
      instructor: classSessions.instructor,
      color: classSessions.color,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(and(eq(sessionBookings.clientId, clientId), ne(sessionBookings.status, "cancelled")))
    .all();
  const filtered = rows
    .filter((r) => (opts.upcoming ? r.date >= today : r.date < today))
    .sort((a, b) =>
      opts.upcoming
        ? a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)
        : b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime),
    );
  return (opts.limit ? filtered.slice(0, opts.limit) : filtered) as ClientBooking[];
}

export function clientUpcoming(clientId: number, limit?: number) {
  return bookingsJoined(clientId, { upcoming: true, limit });
}
export function clientHistory(clientId: number, limit?: number) {
  return bookingsJoined(clientId, { upcoming: false, limit });
}

// ── dashboard aggregate ────────────────────────────────────────────────────────

export interface ClientDashboard {
  membership: ClientMembershipInfo | null;
  nextClass: ClientBooking | null;
  upcomingCount: number;
  weekBooked: number;
  weekAttended: number;
  totalAttended: number;
}

export function clientDashboard(clientId: number): ClientDashboard {
  const today = todayIso();
  const weekStart = weekStartMonday(today);
  const weekEnd = addDaysIso(weekStart, 6);
  const upcoming = clientUpcoming(clientId);
  const all = db
    .select({ status: sessionBookings.status, date: classSessions.date })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(and(eq(sessionBookings.clientId, clientId), ne(sessionBookings.status, "cancelled")))
    .all();
  const weekRows = all.filter((r) => r.date >= weekStart && r.date <= weekEnd);
  return {
    membership: clientMembership(clientId),
    nextClass: upcoming[0] ?? null,
    upcomingCount: upcoming.length,
    weekBooked: weekRows.length,
    weekAttended: weekRows.filter((r) => r.status === "attended").length,
    totalAttended: all.filter((r) => r.status === "attended").length,
  };
}

// ── nutrition / workouts (tenant plans; per-client assignment is a follow-up) ──

export interface NamedPlan {
  id: number;
  title: string;
  type: string;
}

export function activeNutritionPlans(limit = 20): NamedPlan[] {
  return db
    .select({ id: nutritionPlans.id, title: nutritionPlans.title, type: nutritionPlans.type })
    .from(nutritionPlans)
    .where(eq(nutritionPlans.status, "active"))
    .orderBy(desc(nutritionPlans.updatedAt))
    .limit(limit)
    .all();
}

export function activeWorkoutPrograms(limit = 20): NamedPlan[] {
  return db
    .select({ id: workoutPrograms.id, title: workoutPrograms.title, type: workoutPrograms.type })
    .from(workoutPrograms)
    .where(eq(workoutPrograms.status, "active"))
    .orderBy(desc(workoutPrograms.updatedAt))
    .limit(limit)
    .all();
}

/** Plans/programs assigned specifically to this client (coach-assigned). */
export function assignedNutritionPlans(clientId: number): NamedPlan[] {
  return db
    .select({ id: nutritionPlans.id, title: nutritionPlans.title, type: nutritionPlans.type })
    .from(clientNutritionPlans)
    .innerJoin(nutritionPlans, eq(nutritionPlans.id, clientNutritionPlans.planId))
    .where(eq(clientNutritionPlans.clientId, clientId))
    .orderBy(desc(clientNutritionPlans.assignedAt))
    .all();
}

export function assignedWorkoutPrograms(clientId: number): NamedPlan[] {
  return db
    .select({ id: workoutPrograms.id, title: workoutPrograms.title, type: workoutPrograms.type })
    .from(clientWorkoutPrograms)
    .innerJoin(workoutPrograms, eq(workoutPrograms.id, clientWorkoutPrograms.programId))
    .where(eq(clientWorkoutPrograms.clientId, clientId))
    .orderBy(desc(clientWorkoutPrograms.assignedAt))
    .all();
}

/**
 * The FULL nutrition plan (days → meals → foods), but only when `planId` is
 * actually assigned to `clientId` — the ownership check IS the query (an
 * inner-join existence check against client_nutrition_plans), so a client can
 * never open another client's plan, or one that exists tenant-wide but was
 * never assigned to them, by guessing an id. Returns null for both cases
 * (indistinguishable from "doesn't exist" on purpose — see the [id] pages,
 * which turn this into a plain notFound()). Tenant isolation is separately
 * guaranteed by `db` itself (see lib/db/tenant.ts): it's a per-request proxy
 * bound to the signed-in client's own tenant file, so `planId` can only ever
 * resolve within that tenant's data even before the ownership check runs.
 */
export function assignedNutritionPlanDetail(clientId: number, planId: number): PlanInput | null {
  const owns = db
    .select({ id: clientNutritionPlans.id })
    .from(clientNutritionPlans)
    .where(and(eq(clientNutritionPlans.clientId, clientId), eq(clientNutritionPlans.planId, planId)))
    .get();
  if (!owns) return null;
  return getPlan(planId);
}

/** The FULL workout program (days → sections → exercises) — see assignedNutritionPlanDetail above. */
export function assignedWorkoutProgramDetail(clientId: number, programId: number): ProgramInput | null {
  const owns = db
    .select({ id: clientWorkoutPrograms.id })
    .from(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, clientId), eq(clientWorkoutPrograms.programId, programId)))
    .get();
  if (!owns) return null;
  return getProgram(programId);
}
