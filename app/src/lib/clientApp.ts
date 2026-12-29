import "server-only";

import { and, asc, desc, eq, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  classSessions,
  clientNutritionPlans,
  clientWorkoutPrograms,
  nutritionPlans,
  sessionBookings,
  workoutPrograms,
} from "@/lib/db/schema";
import { addDaysIso, todayIso, weekStartMonday } from "@/lib/timetable";
import {
  membershipCycle,
  nextBillingFor,
  type Interval,
} from "@/lib/membershipsModel";
import {
  countCreditBookingsInPeriod,
  DEFAULT_BILLING_CYCLE,
  isBookableStatus,
  resolveClientStanding,
  resolveMembershipUsage,
} from "@/lib/memberships/standing";
import { listClientGymPackages } from "@/lib/sessionPackages";
import { listMemberUpcomingClasses } from "@/lib/clientapp/memberBooking";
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
  gocardlessSubscriptionId: string | null;
  gocardlessMandateId: string | null;
  gocardlessStatus: string | null;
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
  gocardlessSubscriptionId: string | null;
  gocardlessMandateId: string | null;
  gocardlessStatus: string | null;
  billingMigratedAt: Date | null;
  upcomingMembership: UpcomingMembershipInfo | null;
}

export function clientMembership(clientId: number): ClientMembershipInfo | null {
  const today = todayIso();
  const standing = resolveClientStanding(clientId, today);
  if (!standing.primary) return null;

  const { row, plan } = standing.primary;
  const usage = resolveMembershipUsage(row, plan, today);
  const sessionsUsed = countCreditBookingsInPeriod(clientId, usage.periodStart, usage.periodEnd);

  const upcoming = standing.upcoming;
  const upcomingCycle = upcoming
    ? (membershipCycle(upcoming.row, upcoming.plan) ?? DEFAULT_BILLING_CYCLE)
    : null;

  return {
    id: row.id,
    name: row.membershipName,
    priceCents: row.priceCents,
    status: row.status as "active" | "ending" | "frozen",
    startDate: row.startDate,
    nextBillingDate: nextBillingFor(row, plan, today),
    endDate: row.endDate,
    category: plan?.category ?? null,
    billingInterval: usage.billingInterval,
    billingCount: usage.billingCount,
    unlimitedSessions: usage.unlimitedSessions,
    sessionsQuantity: usage.sessionsQuantity,
    sessionsUsed,
    periodStart: usage.periodStart,
    periodEnd: usage.periodEnd,
    stripeSubscriptionId: row.stripeSubscriptionId,
    stripeStatus: row.stripeStatus,
    gocardlessSubscriptionId: row.gocardlessSubscriptionId,
    gocardlessMandateId: row.gocardlessMandateId,
    gocardlessStatus: row.gocardlessStatus,
    billingMigratedAt: row.billingMigratedAt,
    upcomingMembership:
      upcoming && upcomingCycle
        ? {
            id: upcoming.row.id,
            name: upcoming.row.membershipName,
            priceCents: upcoming.row.priceCents,
            startDate: upcoming.row.startDate,
            nextBillingDate: nextBillingFor(upcoming.row, upcoming.plan, today),
            billingInterval: upcomingCycle.billingInterval,
            billingCount: upcomingCycle.billingCount,
            stripeSubscriptionId: upcoming.row.stripeSubscriptionId,
            stripeStatus: upcoming.row.stripeStatus,
            gocardlessSubscriptionId: upcoming.row.gocardlessSubscriptionId,
            gocardlessMandateId: upcoming.row.gocardlessMandateId,
            gocardlessStatus: upcoming.row.gocardlessStatus,
          }
        : null,
  };
}

// ── booking standing (membership + gym packages + credits) ────────────────────

export interface MemberBookingStanding {
  membership: ClientMembershipInfo | null;
  activePackages: ReturnType<typeof listClientGymPackages>;
  canBook: boolean;
  frozenBlocked: boolean;
  /** Null when unlimited; non-negative integer when credit-capped. */
  creditsLeft: number | null;
  creditSummary: string | null;
}

/** Resolve a member's combined membership + gym-package booking standing once. */
export function memberBookingStanding(clientId: number): MemberBookingStanding {
  const membership = clientMembership(clientId);
  const activePackages = listClientGymPackages(clientId).filter(
    (p) => p.status === "active" && (p.unlimitedSessions || p.sessionsUsed < p.sessionsTotal),
  );
  const hasBookableMembership = membership !== null && isBookableStatus(membership.status);
  const hasBookablePackage = activePackages.length > 0;
  const canBook = hasBookableMembership || hasBookablePackage;
  const frozenBlocked = !canBook && membership?.status === "frozen";

  const pkgUnlimited = activePackages.some((p) => p.unlimitedSessions);
  const pkgRemaining = activePackages.reduce(
    (sum, p) => sum + Math.max(0, p.sessionsTotal - p.sessionsUsed),
    0,
  );

  const hasUnlimited =
    (hasBookableMembership && Boolean(membership?.unlimitedSessions)) || pkgUnlimited;

  let creditsLeft: number | null = null;
  if (!hasUnlimited) {
    const memLeft =
      hasBookableMembership && membership
        ? Math.max(0, membership.sessionsQuantity - membership.sessionsUsed)
        : 0;
    creditsLeft = memLeft + pkgRemaining;
  }

  let creditSummary: string | null = null;
  if (hasBookableMembership && membership) {
    if (membership.unlimitedSessions) {
      creditSummary = `${membership.name} · Unlimited sessions`;
    } else {
      const left = Math.max(0, membership.sessionsQuantity - membership.sessionsUsed);
      const baseText = `${left} of ${membership.sessionsQuantity} sessions left this period`;
      creditSummary = hasBookablePackage
        ? pkgUnlimited
          ? `${baseText} (+ unlimited package)`
          : `${baseText} (+ ${pkgRemaining} package ${pkgRemaining === 1 ? "credit" : "credits"})`
        : baseText;
    }
  } else if (hasBookablePackage) {
    creditSummary = pkgUnlimited
      ? "Active package · Unlimited sessions"
      : `${pkgRemaining} session ${pkgRemaining === 1 ? "credit" : "credits"} remaining`;
  }

  return {
    membership,
    activePackages,
    canBook,
    frozenBlocked,
    creditsLeft,
    creditSummary,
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

export function clientWeek(clientId: number, weekStartIso: string): { weekStart: string; classes: ClientClass[] } {
  const weekStart = weekStartMonday(weekStartIso);
  const end = addDaysIso(weekStart, 6);
  const classes = listMemberUpcomingClasses(clientId, {
    startDate: weekStart,
    endDate: end,
    status: "all",
  }).map(({ visibility: _v, ...rest }) => rest);
  return { weekStart, classes };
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

/**
 * Attended classes on or after `sinceIso` (inclusive of today) for the member's
 * 12-week training consistency calendar.
 */
export function clientAttendedClassesSince(
  clientId: number,
  sinceIso: string,
): { date: string; name: string }[] {
  const today = todayIso();
  const rows = db
    .select({
      date: classSessions.date,
      name: classSessions.name,
      startTime: classSessions.startTime,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(
      and(
        eq(sessionBookings.clientId, clientId),
        eq(sessionBookings.status, "attended"),
      ),
    )
    .all();
  return rows
    .filter((r) => r.date >= sinceIso && r.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
    .map((r) => ({ date: r.date, name: r.name }));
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

export function availableNutritionPlans(): NamedPlan[] {
  return db
    .select({ id: nutritionPlans.id, title: nutritionPlans.title, type: nutritionPlans.type })
    .from(nutritionPlans)
    .where(eq(nutritionPlans.status, "active"))
    .orderBy(asc(nutritionPlans.title))
    .all();
}

export function assignNutritionPlan(clientId: number, planId: number): void {
  db.insert(clientNutritionPlans).values({ clientId, planId }).onConflictDoNothing().run();
}

export function unassignNutritionPlan(clientId: number, planId: number): void {
  db.delete(clientNutritionPlans)
    .where(and(eq(clientNutritionPlans.clientId, clientId), eq(clientNutritionPlans.planId, planId)))
    .run();
}

export function availableWorkoutPrograms(): NamedPlan[] {
  return db
    .select({ id: workoutPrograms.id, title: workoutPrograms.title, type: workoutPrograms.type })
    .from(workoutPrograms)
    .where(eq(workoutPrograms.status, "active"))
    .orderBy(asc(workoutPrograms.title))
    .all();
}

export function assignWorkoutProgram(
  clientId: number,
  programId: number,
  startDayPosition = 0,
): void {
  const pos = Math.max(0, Math.floor(startDayPosition));
  const now = pos > 0 ? Date.now() : null;
  db.insert(clientWorkoutPrograms)
    .values({ clientId, programId, startDayPosition: pos, startUpdatedAt: now })
    .onConflictDoNothing()
    .run();
}

export function setClientProgramStartPosition(
  clientId: number,
  programId: number,
  startDayPosition: number,
): boolean {
  const pos = Math.max(0, Math.floor(startDayPosition));
  const res = db
    .update(clientWorkoutPrograms)
    .set({ startDayPosition: pos, startUpdatedAt: Date.now() })
    .where(and(eq(clientWorkoutPrograms.clientId, clientId), eq(clientWorkoutPrograms.programId, programId)))
    .run();
  return res.changes > 0;
}

export function getClientProgramStart(
  clientId: number,
  programId: number,
): { startDayPosition: number; startUpdatedAt: number | null } | null {
  const row = db
    .select({
      startDayPosition: clientWorkoutPrograms.startDayPosition,
      startUpdatedAt: clientWorkoutPrograms.startUpdatedAt,
    })
    .from(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, clientId), eq(clientWorkoutPrograms.programId, programId)))
    .get();
  return row ?? null;
}

export function unassignWorkoutProgram(clientId: number, programId: number): void {
  db.delete(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, clientId), eq(clientWorkoutPrograms.programId, programId)))
    .run();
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

export interface AssignedWorkoutProgram extends NamedPlan {
  startDayPosition: number;
  startUpdatedAt: number | null;
}

export function assignedWorkoutPrograms(clientId: number): AssignedWorkoutProgram[] {
  return db
    .select({
      id: workoutPrograms.id,
      title: workoutPrograms.title,
      type: workoutPrograms.type,
      startDayPosition: clientWorkoutPrograms.startDayPosition,
      startUpdatedAt: clientWorkoutPrograms.startUpdatedAt,
    })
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
