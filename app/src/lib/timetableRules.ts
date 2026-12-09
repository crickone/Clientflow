import "server-only";

import { and, eq, inArray, ne } from "drizzle-orm";

import { dublinToday } from "@/lib/billing/dates";
import { db } from "@/lib/db";
import {
  packagePlans,
  sessionBookings,
  settings,
} from "@/lib/db/schema";
import {
  countCreditBookingsInPeriod,
  resolveClientStanding,
  resolveMembershipUsage,
} from "@/lib/memberships/standing";
import { loadLedger } from "@/lib/sessionPackages";
import { memberCanSeeClass } from "@/lib/timetableModel";
import {
  GYM_BOOKING_RULES_KEY,
  checkBookingWindowAndCutoff,
  normalizeGymBookingRules,
  parseGymBookingRules,
  priorityLeadMinutes,
  type GymBookingRules,
} from "@/lib/timetableRulesModel";

// ── tenant rules store ────────────────────────────────────────────────────────

export function getGymBookingRules(): GymBookingRules {
  const row = db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, GYM_BOOKING_RULES_KEY))
    .get();
  return parseGymBookingRules(row?.value);
}

export function saveGymBookingRules(rules: GymBookingRules): GymBookingRules {
  const normalized = normalizeGymBookingRules(rules);
  const value = JSON.stringify(normalized);
  db.insert(settings)
    .values({ key: GYM_BOOKING_RULES_KEY, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
    .run();
  return normalized;
}

// ── member booking eligibility & credit enforcement ───────────────────────────

export interface EligibilitySession {
  id: number;
  date: string;
  startTime: string;
  visibility: string;
  status: string;
  requiresCredit?: boolean;
  bookingCutoffMinutes?: number | null;
  cancelCutoffMinutes?: number | null;
}

export type BookingEligibilityResult =
  | {
      ok: true;
      alreadyBooked: boolean;
      source: "already_booked" | "membership" | "package" | "free";
    }
  | {
      ok: false;
      code:
        | "not_found"
        | "cancelled"
        | "membership_frozen"
        | "no_active_plan"
        | "past"
        | "too_early"
        | "cutoff_passed"
        | "credit_limit_reached";
      error: string;
    };

export function clientBookingEligibility(
  clientId: number,
  session: EligibilitySession | null | undefined,
  nowMs: number = Date.now(),
): BookingEligibilityResult {
  if (!session || !memberCanSeeClass(session.visibility)) {
    return { ok: false, code: "not_found", error: "Class not found." };
  }
  if (session.status === "cancelled") {
    return { ok: false, code: "cancelled", error: "This class is cancelled." };
  }

  // Idempotent: already holding an active booking for this session.
  const existingBooking = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(
      and(
        eq(sessionBookings.sessionId, session.id),
        eq(sessionBookings.clientId, clientId),
        ne(sessionBookings.status, "cancelled"),
      ),
    )
    .get();
  if (existingBooking) {
    return { ok: true, alreadyBooked: true, source: "already_booked" };
  }

  const today = dublinToday(new Date(nowMs));

  // 1. Check memberships (active, ending covering session.date, frozen).
  const standing = resolveClientStanding(clientId, session.date);
  const eligibleMemberships = standing.bookable;
  const hasFrozenMembership = standing.hasFrozen;

  // 2. Check active gym session packages covering session.date.
  const { rows: pkgRows, use: pkgUse } = loadLedger(clientId, db, today);
  const pkgPlanIds = [...new Set(pkgRows.flatMap((p) => (p.packageId ? [p.packageId] : [])))];
  const pkgPlanMap = new Map(
    (pkgPlanIds.length
      ? db.select().from(packagePlans).where(inArray(packagePlans.id, pkgPlanIds)).all()
      : []
    ).map((p) => [p.id, p]),
  );

  const coveringActivePackages = pkgRows.filter((pkg) => {
    const u = pkgUse.get(pkg.id);
    if (!u || u.status !== "active") return false;
    return !u.activated
      ? session.date >= u.startDate
      : session.date >= u.startDate && (!u.endDate || session.date <= u.endDate);
  });

  const eligiblePackages = coveringActivePackages.filter((pkg) => {
    const u = pkgUse.get(pkg.id)!;
    return pkg.unlimitedSessions || u.sessionsUsed < pkg.sessionsTotal;
  });

  if (eligibleMemberships.length === 0 && eligiblePackages.length === 0) {
    if (hasFrozenMembership) {
      return {
        ok: false,
        code: "membership_frozen",
        error: "Your membership is currently frozen.",
      };
    }
    if (coveringActivePackages.length > 0 && session.requiresCredit !== false) {
      const exhausted = coveringActivePackages[0];
      return {
        ok: false,
        code: "credit_limit_reached",
        error: `You have used all ${exhausted.sessionsTotal} sessions on your package.`,
      };
    }
    return {
      ok: false,
      code: "no_active_plan",
      error: "You need an active membership or session package to book classes.",
    };
  }

  // 3. Check booking window & cutoff (with any priority booking lead time).
  let priorityExtraMinutes = 0;
  for (const { plan } of eligibleMemberships) {
    if (plan?.priorityBooking) {
      priorityExtraMinutes = Math.max(
        priorityExtraMinutes,
        priorityLeadMinutes(plan.priorityBookingCount, plan.priorityBookingUnit),
      );
    }
  }
  for (const pkg of eligiblePackages) {
    const plan = pkg.packageId ? pkgPlanMap.get(pkg.packageId) : undefined;
    if (plan?.priorityBooking) {
      priorityExtraMinutes = Math.max(
        priorityExtraMinutes,
        priorityLeadMinutes(plan.priorityBookingCount, plan.priorityBookingUnit),
      );
    }
  }

  const rules = getGymBookingRules();
  const windowCheck = checkBookingWindowAndCutoff({
    sessionDate: session.date,
    sessionStartTime: session.startTime,
    nowMs,
    rules,
    classBookingCutoffMinutes: session.bookingCutoffMinutes,
    priorityExtraMinutes,
  });
  if (!windowCheck.ok) {
    return windowCheck;
  }

  // 4. Free classes (requiresCredit === false) do not consume membership or package credits.
  if (session.requiresCredit === false) {
    return { ok: true, alreadyBooked: false, source: "free" };
  }

  // 5. Credit cap enforcement for credit-bearing classes.
  if (eligibleMemberships.length > 0) {
    let primaryLimit: number | null = null;
    for (const { row: cm, plan } of eligibleMemberships) {
      const usage = resolveMembershipUsage(cm, plan, session.date);
      if (usage.unlimitedSessions) {
        return { ok: true, alreadyBooked: false, source: "membership" };
      }

      const used = countCreditBookingsInPeriod(clientId, usage.periodStart, usage.periodEnd);
      if (used < usage.sessionsQuantity) {
        return { ok: true, alreadyBooked: false, source: "membership" };
      }
      if (primaryLimit === null) primaryLimit = usage.sessionsQuantity;
    }

    if (eligiblePackages.length > 0) {
      return { ok: true, alreadyBooked: false, source: "package" };
    }

    return {
      ok: false,
      code: "credit_limit_reached",
      error: `You have used all ${primaryLimit ?? 0} sessions for this period.`,
    };
  }

  // No eligible membership, but verified eligible active package with remaining credits.
  return { ok: true, alreadyBooked: false, source: "package" };
}
