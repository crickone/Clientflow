import "server-only";

import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import {
  classSessions,
  clientMemberships,
  membershipPlans,
  sessionBookings,
  type ClientMembership,
  type MembershipPlan,
} from "@/lib/db/schema";
import {
  anchoredUsagePeriod,
  membershipCycle,
  type BillingCycle,
  type Interval,
} from "@/lib/membershipsModel";
import { membershipStatusDates, type MembershipStatus } from "@/lib/statusDates";
import { todayIso } from "@/lib/timetableModel";
import {
  evaluateBillingInviteEligibility,
  isActiveOnGoCardless,
  isActiveOnStripe,
  needsBillingSetup,
  resolveMemberBillingStanding,
  type BillingInviteEligibility,
  type BillingInviteRejection,
  type GoCardlessStandingLike,
  type MemberBillingLike,
  type MemberBillingStanding,
  type RecurringBillingRail,
  type StripeStandingLike,
} from "./billingModel";

export {
  evaluateBillingInviteEligibility,
  isActiveOnGoCardless,
  isActiveOnStripe,
  needsBillingSetup,
  resolveMemberBillingStanding,
  type BillingInviteEligibility,
  type BillingInviteRejection,
  type GoCardlessStandingLike,
  type MemberBillingLike,
  type MemberBillingStanding,
  type RecurringBillingRail,
  type StripeStandingLike,
};

type DbReader = Pick<TenantDb, "select">;
type DbWriter = Pick<TenantDb, "select" | "update">;

// ── canonical defaults & usage window resolution ──────────────────────────────

/** Default billing/usage cycle when neither the purchase row nor its plan specifies one. */
export const DEFAULT_BILLING_CYCLE: BillingCycle = {
  billingInterval: "month",
  billingCount: 1,
};

export interface MembershipUsageRowInput {
  startDate: string;
  nextBillingDate: string | null;
  billingInterval?: Interval | null;
  billingCount?: number | null;
}

export interface MembershipUsagePlanInput {
  billingInterval: Interval | null;
  billingCount: number | null;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  syncUsageInterval: boolean;
  usageInterval: Interval | null;
  usageCount: number | null;
}

export interface ResolvedMembershipUsage {
  billingInterval: Interval;
  billingCount: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  syncUsageInterval: boolean;
  usageInterval: Interval;
  usageCount: number;
  periodStart: string;
  periodEnd: string;
}

/**
 * Resolve a membership's effective billing cycle, session allowance, and
 * anchored credit-usage window `[periodStart, periodEnd)` holding `asOfDate`.
 *
 * Canonical policies shared by staff detail, member app, and booking rules:
 *  - Missing cycle metadata on both row and plan falls back to `1 month`.
 *  - Missing plan row (`!plan`) is treated as `unlimited` (never capped at 1).
 *  - Synced usage windows honor shifted `nextBillingDate` anchors via
 *    `anchoredUsagePeriod`; unsynced usage cadences stay anchored to `startDate`.
 */
export function resolveMembershipUsage(
  row: MembershipUsageRowInput,
  plan: MembershipUsagePlanInput | null | undefined,
  asOfDate: string = todayIso(),
): ResolvedMembershipUsage {
  const billingCycle = membershipCycle(row, plan) ?? DEFAULT_BILLING_CYCLE;
  const syncUsageInterval = plan?.syncUsageInterval ?? true;
  const hasUnsyncedUsage = Boolean(
    plan && plan.syncUsageInterval === false && plan.usageInterval && plan.usageCount,
  );
  const usageCycle: BillingCycle = hasUnsyncedUsage
    ? { billingInterval: plan!.usageInterval!, billingCount: plan!.usageCount! }
    : billingCycle;

  const anchorDate = hasUnsyncedUsage ? null : row.nextBillingDate;
  const { start: periodStart, end: periodEnd } = anchoredUsagePeriod(
    row.startDate,
    anchorDate,
    usageCycle.billingInterval,
    usageCycle.billingCount,
    asOfDate,
  );

  return {
    billingInterval: billingCycle.billingInterval,
    billingCount: billingCycle.billingCount,
    unlimitedSessions: plan ? plan.unlimitedSessions : true,
    sessionsQuantity: plan ? plan.sessionsQuantity : 0,
    syncUsageInterval,
    usageInterval: usageCycle.billingInterval,
    usageCount: usageCycle.billingCount,
    periodStart,
    periodEnd,
  };
}

// ── credit-bearing booking queries ────────────────────────────────────────────

export interface CreditBookingRecord {
  sessionName: string;
  date: string;
  startTime: string;
  status: string;
}

function creditBookingsWhere(clientId: number, periodStart: string, periodEnd: string) {
  return and(
    eq(sessionBookings.clientId, clientId),
    ne(sessionBookings.status, "cancelled"),
    eq(classSessions.requiresCredit, true),
    gte(classSessions.date, periodStart),
    lt(classSessions.date, periodEnd),
  );
}

/**
 * Non-cancelled credit-bearing bookings for `clientId` in `[periodStart, periodEnd)`.
 * Free classes (`requiresCredit = false`) never consume membership credits.
 */
export function listCreditBookingsInPeriod(
  clientId: number,
  periodStart: string,
  periodEnd: string,
  database: DbReader = db,
): CreditBookingRecord[] {
  return database
    .select({
      sessionName: classSessions.name,
      date: classSessions.date,
      startTime: classSessions.startTime,
      status: sessionBookings.status,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(creditBookingsWhere(clientId, periodStart, periodEnd))
    .orderBy(desc(classSessions.date), desc(classSessions.startTime))
    .all();
}

/** Count of non-cancelled credit-bearing bookings for `clientId` in `[periodStart, periodEnd)`. */
export function countCreditBookingsInPeriod(
  clientId: number,
  periodStart: string,
  periodEnd: string,
  database: DbReader = db,
): number {
  const row = database
    .select({ count: sql<number>`count(*)` })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(creditBookingsWhere(clientId, periodStart, periodEnd))
    .get();
  return Number(row?.count ?? 0);
}

// ── standing ranking & resolution ─────────────────────────────────────────────

const LIVE_STATUSES = ["active", "ending", "frozen"] as const;
const ACTIVE_STANDING_STATUSES = ["active", "ending"] as const;

export function isBookableStatus(status: string): status is "active" | "ending" {
  return status === "active" || status === "ending";
}

function isEndingStillInForce(
  row: { status: string; endDate: string | null },
  asOfDate: string,
): boolean {
  return row.status !== "ending" || !row.endDate || row.endDate >= asOfDate;
}

function isBookableOnDate(
  row: { status: string; startDate: string; endDate: string | null },
  asOfDate: string,
): boolean {
  if (row.startDate > asOfDate) return false;
  if (row.status === "active") return true;
  if (row.status === "ending") return !row.endDate || row.endDate >= asOfDate;
  return false;
}

/**
 * Priority order for a client's live memberships as of `asOfDate`:
 *   0: active and started (`startDate <= asOfDate`)
 *   1: ending and started (`startDate <= asOfDate`)
 *   2: active starting in the future (`startDate > asOfDate`)
 *   3: frozen (or future-starting ending)
 */
function standingRank(
  row: { status: string; startDate: string },
  asOfDate: string,
): number {
  if (row.status === "active" && row.startDate <= asOfDate) return 0;
  if (row.status === "ending" && row.startDate <= asOfDate) return 1;
  if (row.status === "active") return 2;
  return 3;
}

function compareStanding(
  a: { id: number; status: string; startDate: string },
  b: { id: number; status: string; startDate: string },
  asOfDate: string,
): number {
  return standingRank(a, asOfDate) - standingRank(b, asOfDate) || b.id - a.id;
}

export interface RankedClientMembership {
  row: ClientMembership;
  plan: MembershipPlan | null;
}

export interface ClientStanding {
  /** Highest-priority live membership (active -> ending -> future active -> frozen), or null. */
  primary: RankedClientMembership | null;
  /** Distinct future-starting active membership queued behind `primary`, or null. */
  upcoming: RankedClientMembership | null;
  /** All memberships covering `asOfDate` that authorize a booking (active before ending). */
  bookable: RankedClientMembership[];
  /** True when the client holds at least one frozen membership row. */
  hasFrozen: boolean;
}

/**
 * Resolve a client's membership standing as of `asOfDate` (`today` for member
 * app screens, `session.date` for class booking eligibility).
 */
export function resolveClientStanding(
  clientId: number,
  asOfDate: string = todayIso(),
  database: DbReader = db,
): ClientStanding {
  const rawRows = database
    .select()
    .from(clientMemberships)
    .where(
      and(
        eq(clientMemberships.clientId, clientId),
        inArray(clientMemberships.status, [...LIVE_STATUSES]),
      ),
    )
    .orderBy(desc(clientMemberships.id))
    .all();

  const hasFrozen = rawRows.some((r) => r.status === "frozen");
  const liveRows = rawRows
    .filter((r) => isEndingStillInForce(r, asOfDate))
    .sort((a, b) => compareStanding(a, b, asOfDate));

  if (liveRows.length === 0) {
    return { primary: null, upcoming: null, bookable: [], hasFrozen };
  }

  const planIds = [...new Set(liveRows.flatMap((m) => (m.membershipId ? [m.membershipId] : [])))];
  const planMap = new Map<number, MembershipPlan>(
    (planIds.length
      ? database.select().from(membershipPlans).where(inArray(membershipPlans.id, planIds)).all()
      : []
    ).map((p) => [p.id, p]),
  );

  const ranked: RankedClientMembership[] = liveRows.map((row) => ({
    row,
    plan: row.membershipId ? (planMap.get(row.membershipId) ?? null) : null,
  }));

  const primary = ranked[0] ?? null;
  const upcoming =
    primary
      ? (ranked.find(
          (c) => c.row.id !== primary.row.id && c.row.status === "active" && c.row.startDate > asOfDate,
        ) ?? null)
      : null;
  const bookable = ranked.filter((c) => isBookableOnDate(c.row, asOfDate));

  return { primary, upcoming, bookable, hasFrozen };
}

/**
 * Active membership display name per client as of `asOfDate`.
 * Excludes `expired`, `frozen`, `cancelled`, and `ending` rows whose `endDate`
 * has passed, and ranks in-effect active rows ahead of ending or future rows.
 */
export function activeMembershipNameByClient(
  asOfDate: string = todayIso(),
  database: DbReader = db,
): Map<number, string> {
  const rows = database
    .select({
      id: clientMemberships.id,
      clientId: clientMemberships.clientId,
      name: clientMemberships.membershipName,
      status: clientMemberships.status,
      startDate: clientMemberships.startDate,
      endDate: clientMemberships.endDate,
    })
    .from(clientMemberships)
    .where(inArray(clientMemberships.status, [...ACTIVE_STANDING_STATUSES]))
    .all()
    .filter((r) => isEndingStillInForce(r, asOfDate))
    .sort((a, b) => compareStanding(a, b, asOfDate));

  const map = new Map<number, string>();
  for (const r of rows) {
    if (!map.has(r.clientId)) map.set(r.clientId, r.name);
  }
  return map;
}

// ── recurring billing standing predicates ─────────────────────────────────────

/**
 * True when a live (`active` or `frozen`) membership has no active/trialing or
 * past-due subscription on either Stripe or GoCardless and needs billing setup.
 */
export function needsCardSetup(m: MemberBillingLike): boolean {
  return needsBillingSetup(m);
}

export type SwitchEmailRejection =
  | "inactive_status"
  | "already_on_stripe"
  | "already_on_gocardless"
  | "past_due"
  | "missing_email";

export type SwitchEmailEligibility =
  | { eligible: true }
  | { eligible: false; reason: SwitchEmailRejection };

/**
 * Backwards-compatible Stripe switch-email eligibility backed by the canonical
 * rail-agnostic billing standing model: requires active/frozen status, no
 * active/trialing subscription on either Stripe or GoCardless, no open past-due
 * obligation on either rail, and a non-empty email address.
 */
export function evaluateSwitchEmailEligibility(
  m: MemberBillingLike & { clientEmail: string | null | undefined },
): SwitchEmailEligibility {
  const res = evaluateBillingInviteEligibility(m, "stripe", { requireEmail: true });
  if (res.eligible) return { eligible: true };
  if (res.reason === "already_active_same_rail") {
    return { eligible: false, reason: "already_on_stripe" };
  }
  if (res.reason === "already_billed_on_other_rail") {
    return { eligible: false, reason: "already_on_gocardless" };
  }
  return { eligible: false, reason: res.reason };
}

export function isEligibleForSwitchEmail(
  m: MemberBillingLike & { clientEmail: string | null | undefined },
): boolean {
  return evaluateSwitchEmailEligibility(m).eligible;
}

// ── canonical membership status transitions ───────────────────────────────────

export interface MembershipStatusTransitionOpts {
  endDate?: string | null;
  nextBillingDate?: string | null;
  notes?: string | null;
  stripeStatus?: string | null;
  gocardlessStatus?: string | null;
  now?: Date;
  /** Optional DB or transaction handle; defaults to the request-scoped tenant DB. */
  db?: DbWriter;
}

/**
 * Canonical status transition for `client_memberships`.
 *
 * Handles freeze, unfreeze, cancel, expire, ending, and reactivate consistently:
 *  - Stamps or clears `endedAt` via `membershipStatusDates` (and ensures an
 *    ended row without `endedAt` gets stamped).
 *  - Clears `endDate` and `endedAt` whenever transitioning to `active`
 *    (unfreezing or reactivating), unless `endDate` is explicitly provided.
 *  - Optionally updates `endDate`, `nextBillingDate`, `notes`, `stripeStatus`,
 *    and `gocardlessStatus`.
 */
export function transitionClientMembershipStatus(
  id: number,
  status: MembershipStatus,
  opts?: MembershipStatusTransitionOpts,
): { prevStatus: MembershipStatus; nextStatus: MembershipStatus } | null {
  const targetDb = opts?.db ?? db;
  const prev = targetDb
    .select({
      status: clientMemberships.status,
      endedAt: clientMemberships.endedAt,
    })
    .from(clientMemberships)
    .where(eq(clientMemberships.id, id))
    .get();
  if (!prev) return null;

  const now = opts?.now ?? new Date();
  const patch: Partial<typeof clientMemberships.$inferInsert> = {
    status,
    ...membershipStatusDates(prev.status, status, now),
  };

  if ((status === "expired" || status === "cancelled") && !prev.endedAt && patch.endedAt === undefined) {
    patch.endedAt = now;
  }

  if (opts && "endDate" in opts) patch.endDate = opts.endDate ?? null;
  if (opts && "nextBillingDate" in opts) patch.nextBillingDate = opts.nextBillingDate ?? null;
  if (opts && "notes" in opts) patch.notes = opts.notes ?? null;
  if (opts && "stripeStatus" in opts) patch.stripeStatus = opts.stripeStatus ?? null;
  if (opts && "gocardlessStatus" in opts) patch.gocardlessStatus = opts.gocardlessStatus ?? null;

  if (status === "active") {
    if (!opts || !("endDate" in opts)) {
      patch.endDate = null;
    }
    patch.endedAt = null;
  }

  targetDb.update(clientMemberships).set(patch).where(eq(clientMemberships.id, id)).run();
  return { prevStatus: prev.status, nextStatus: status };
}
