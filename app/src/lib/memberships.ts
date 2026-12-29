import "server-only";
import type { MembershipStatus } from "@/lib/statusDates";

import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  clientMemberships,
  clients,
  membershipPlans,
  type MembershipPlan,
} from "@/lib/db/schema";

// ── helpers ───────────────────────────────────────────────────────────────────

export { addInterval } from "@/lib/membershipsModel";
import {
  addInterval,
  membershipCycle,
  nextBillingFor,
  type Interval,
  type PriorityBookingUnit,
  type ProductVisibility,
} from "@/lib/membershipsModel";
import {
  activeMembershipNameByClient,
  listCreditBookingsInPeriod,
  resolveMembershipUsage,
  transitionClientMembershipStatus,
} from "@/lib/memberships/standing";
import { todayIso } from "@/lib/timetable";

export interface MembershipInput {
  name: string;
  category?: string | null;
  description?: string | null;
  priceCents: number;
  billingInterval: Interval;
  billingCount: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  syncUsageInterval?: boolean;
  usageInterval?: Interval | null;
  usageCount?: number | null;
  proRateDay?: number | null;
  presaleEnds?: string | null;
  visibility: ProductVisibility;
  joiningFeeCents: number;
  openAccess: boolean;
  priorityBooking: boolean;
  priorityBookingCount?: number;
  priorityBookingUnit?: PriorityBookingUnit;
  linkedClientsLimit?: number;
  forSale: boolean;
}

export interface MembershipWithStats extends MembershipPlan {
  activePayments: number;
  frozenCount: number;
  endingCount: number;
}

function normalizeMembershipInput(input: MembershipInput) {
  const syncUsageInterval = input.syncUsageInterval ?? true;
  const usageInterval = syncUsageInterval ? null : (input.usageInterval ?? input.billingInterval);
  const usageCount = syncUsageInterval ? null : Math.max(1, input.usageCount ?? 1);
  // Pro-rate payment and presale are mutually exclusive.
  const presaleEnds = input.presaleEnds ? input.presaleEnds : null;
  const proRateDay = presaleEnds
    ? null
    : input.proRateDay != null && input.proRateDay >= 1 && input.proRateDay <= 28
      ? Math.trunc(input.proRateDay)
      : null;
  return {
    name: input.name,
    category: input.category ?? null,
    description: input.description ?? null,
    priceCents: input.priceCents,
    billingInterval: input.billingInterval,
    billingCount: input.billingCount,
    unlimitedSessions: input.unlimitedSessions,
    sessionsQuantity: input.sessionsQuantity,
    syncUsageInterval,
    usageInterval,
    usageCount,
    proRateDay,
    presaleEnds,
    visibility: input.visibility,
    joiningFeeCents: input.joiningFeeCents,
    openAccess: input.openAccess,
    priorityBooking: input.priorityBooking,
    priorityBookingCount: Math.max(1, input.priorityBookingCount ?? 1),
    priorityBookingUnit: input.priorityBookingUnit ?? "day",
    linkedClientsLimit: Math.max(0, Math.min(10, Math.trunc(input.linkedClientsLimit ?? 0))),
    forSale: input.forSale,
  };
}

// ── catalog ───────────────────────────────────────────────────────────────────

export function listMemberships(): MembershipWithStats[] {
  const rows = db
    .select()
    .from(membershipPlans)
    .where(eq(membershipPlans.isActive, true))
    .orderBy(desc(membershipPlans.createdAt))
    .all();

  const counts = db
    .select({
      membershipId: clientMemberships.membershipId,
      status: clientMemberships.status,
      n: sql<number>`count(*)`,
    })
    .from(clientMemberships)
    .where(inArray(clientMemberships.status, ["active", "frozen", "ending"]))
    .groupBy(clientMemberships.membershipId, clientMemberships.status)
    .all();

  const liveMap = new Map<number | null, number>();
  const frozenMap = new Map<number | null, number>();
  const endingMap = new Map<number | null, number>();
  for (const c of counts) {
    const n = Number(c.n);
    liveMap.set(c.membershipId, (liveMap.get(c.membershipId) ?? 0) + n);
    if (c.status === "frozen") frozenMap.set(c.membershipId, n);
    if (c.status === "ending") endingMap.set(c.membershipId, n);
  }

  return rows.map((m) => ({
    ...m,
    activePayments: liveMap.get(m.id) ?? 0,
    frozenCount: frozenMap.get(m.id) ?? 0,
    endingCount: endingMap.get(m.id) ?? 0,
  }));
}

export function getMembership(id: number): MembershipPlan | undefined {
  return db.select().from(membershipPlans).where(eq(membershipPlans.id, id)).get();
}

export function createMembership(input: MembershipInput): MembershipPlan {
  const [row] = db.insert(membershipPlans).values(normalizeMembershipInput(input)).returning().all();
  return row;
}

/**
 * Saves a plan. When its billing cycle changes, the old cycle is first written
 * onto the plan's holders that have no snapshot yet (same transaction), so
 * existing members keep billing on the cycle they signed up on.
 */
export function updateMembership(id: number, input: MembershipInput) {
  const normalized = normalizeMembershipInput(input);
  db.transaction((tx) => {
    const prev = tx.select().from(membershipPlans).where(eq(membershipPlans.id, id)).get();
    if (prev && (prev.billingInterval !== normalized.billingInterval || prev.billingCount !== normalized.billingCount)) {
      tx.update(clientMemberships)
        .set({ billingInterval: prev.billingInterval, billingCount: prev.billingCount })
        .where(
          and(
            eq(clientMemberships.membershipId, id),
            or(isNull(clientMemberships.billingInterval), isNull(clientMemberships.billingCount)),
          ),
        )
        .run();
    }
    tx.update(membershipPlans)
      .set({ ...normalized, updatedAt: new Date() })
      .where(eq(membershipPlans.id, id))
      .run();
  });
}

/** Soft-delete: keep the row (purchase records reference it) but hide from catalog. */
export function deleteMembership(id: number) {
  db.update(membershipPlans)
    .set({ isActive: false, forSale: false, updatedAt: new Date() })
    .where(eq(membershipPlans.id, id))
    .run();
}

// ── purchased memberships ─────────────────────────────────────────────────────

export interface PurchasedRow {
  id: number;
  clientId: number;
  clientName: string;
  clientEmail: string | null;
  membershipId: number | null;
  membershipName: string;
  priceCents: number;
  status: string;
  startDate: string;
  nextBillingDate: string | null;
  endDate: string | null;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
  gocardlessSubscriptionId: string | null;
  gocardlessMandateId: string | null;
  gocardlessStatus: string | null;
  billingMigratedAt: Date | null;
  notes: string | null;
  billingInterval: Interval | null;
  billingCount: number | null;
}

export function listPurchased(opts: { status?: string; q?: string }): PurchasedRow[] {
  const conds = [] as ReturnType<typeof eq>[];
  if (opts.status && opts.status !== "all") {
    conds.push(eq(clientMemberships.status, opts.status as MembershipStatus));
  }
  const rows = db
    .select({
      id: clientMemberships.id,
      clientId: clientMemberships.clientId,
      firstName: clients.firstName,
      lastName: clients.lastName,
      email: clients.email,
      membershipId: clientMemberships.membershipId,
      membershipName: clientMemberships.membershipName,
      priceCents: clientMemberships.priceCents,
      status: clientMemberships.status,
      startDate: clientMemberships.startDate,
      nextBillingDate: clientMemberships.nextBillingDate,
      endDate: clientMemberships.endDate,
      stripeSubscriptionId: clientMemberships.stripeSubscriptionId,
      stripeStatus: clientMemberships.stripeStatus,
      gocardlessSubscriptionId: clientMemberships.gocardlessSubscriptionId,
      gocardlessMandateId: clientMemberships.gocardlessMandateId,
      gocardlessStatus: clientMemberships.gocardlessStatus,
      billingMigratedAt: clientMemberships.billingMigratedAt,
      notes: clientMemberships.notes,
      billingInterval: clientMemberships.billingInterval,
      billingCount: clientMemberships.billingCount,
      planInterval: membershipPlans.billingInterval,
      planCount: membershipPlans.billingCount,
    })
    .from(clientMemberships)
    .innerJoin(clients, eq(clients.id, clientMemberships.clientId))
    .leftJoin(membershipPlans, eq(membershipPlans.id, clientMemberships.membershipId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(clientMemberships.startDate))
    .all();
  const today = todayIso();

  let out: PurchasedRow[] = rows.map((r) => {
    const planCycle = { billingInterval: r.planInterval, billingCount: r.planCount };
    const resolved = membershipCycle(r, planCycle);
    return {
      id: r.id,
      clientId: r.clientId,
      clientName: `${r.firstName} ${r.lastName ?? ""}`.trim(),
      clientEmail: r.email ?? null,
      membershipId: r.membershipId,
      membershipName: r.membershipName,
      priceCents: r.priceCents,
      status: r.status,
      startDate: r.startDate,
      nextBillingDate: nextBillingFor(r, planCycle, today),
      endDate: r.endDate,
      stripeSubscriptionId: r.stripeSubscriptionId,
      stripeStatus: r.stripeStatus,
      gocardlessSubscriptionId: r.gocardlessSubscriptionId,
      gocardlessMandateId: r.gocardlessMandateId,
      gocardlessStatus: r.gocardlessStatus,
      billingMigratedAt: r.billingMigratedAt,
      notes: r.notes,
      billingInterval: resolved?.billingInterval ?? null,
      billingCount: resolved?.billingCount ?? null,
    };
  });

  const statusOrder = (s: string): number => {
    if (s === "active") return 0;
    if (s === "ending") return 1;
    if (s === "frozen") return 2;
    if (s === "expired") return 3;
    return 4;
  };
  out.sort(
    (a, b) =>
      statusOrder(a.status) - statusOrder(b.status) ||
      b.startDate.localeCompare(a.startDate) ||
      b.id - a.id,
  );

  const q = opts.q?.trim().toLowerCase();
  if (q) {
    out = out.filter(
      (r) => r.clientName.toLowerCase().includes(q) || r.membershipName.toLowerCase().includes(q),
    );
  }
  return out;
}

export function assignMembership(input: {
  membershipId: number;
  clientId: number;
  startDate: string;
}): { ok: true } | { ok: false; error: string } {
  const m = getMembership(input.membershipId);
  if (!m) return { ok: false, error: "Membership not found." };

  // Prevent a duplicate active subscription to the same membership.
  const existing = db
    .select({ id: clientMemberships.id })
    .from(clientMemberships)
    .where(
      and(
        eq(clientMemberships.clientId, input.clientId),
        eq(clientMemberships.membershipId, input.membershipId),
        eq(clientMemberships.status, "active"),
      ),
    )
    .get();
  if (existing) return { ok: false, error: "This client already has that membership active." };

  db.insert(clientMemberships)
    .values({
      membershipId: m.id,
      clientId: input.clientId,
      membershipName: m.name,
      priceCents: m.priceCents,
      status: "active",
      startDate: input.startDate,
      nextBillingDate: addInterval(input.startDate, m.billingInterval, m.billingCount),
      billingInterval: m.billingInterval,
      billingCount: m.billingCount,
    })
    .run();
  return { ok: true };
}

export interface MembershipStatusUpdateOpts {
  endDate?: string | null;
  nextBillingDate?: string | null;
  notes?: string | null;
}

export function setClientMembershipStatus(
  id: number,
  status: MembershipStatus,
  opts?: MembershipStatusUpdateOpts,
) {
  transitionClientMembershipStatus(id, status, opts);
}

// ── purchased membership detail ───────────────────────────────────────────────

export interface PurchasedDetail {
  id: number;
  clientId: number;
  clientName: string;
  clientEmail: string | null;
  membershipName: string;
  priceCents: number;
  status: string;
  startDate: string;
  nextBillingDate: string | null;
  endDate: string | null;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
  gocardlessSubscriptionId: string | null;
  gocardlessMandateId: string | null;
  gocardlessStatus: string | null;
  billingMigratedAt: Date | null;
  notes: string | null;
  billingInterval: Interval;
  billingCount: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  syncUsageInterval: boolean;
  usageInterval: Interval;
  usageCount: number;
  periodStart: string;
  periodEnd: string;
  sessionsUsed: number;
  bookings: { sessionName: string; date: string; startTime: string; status: string }[];
}

export function getPurchasedMembership(id: number): PurchasedDetail | null {
  const cm = db.select().from(clientMemberships).where(eq(clientMemberships.id, id)).get();
  if (!cm) return null;

  const client = db
    .select({ first: clients.firstName, last: clients.lastName, email: clients.email })
    .from(clients)
    .where(eq(clients.id, cm.clientId))
    .get();
  const plan = cm.membershipId ? getMembership(cm.membershipId) : undefined;

  const today = todayIso();
  const usage = resolveMembershipUsage(cm, plan, today);
  const bookings = listCreditBookingsInPeriod(cm.clientId, usage.periodStart, usage.periodEnd);

  return {
    id: cm.id,
    clientId: cm.clientId,
    clientName: `${client?.first ?? ""} ${client?.last ?? ""}`.trim(),
    clientEmail: client?.email ?? null,
    membershipName: cm.membershipName,
    priceCents: cm.priceCents,
    status: cm.status,
    startDate: cm.startDate,
    nextBillingDate: nextBillingFor(cm, plan, today),
    endDate: cm.endDate,
    stripeSubscriptionId: cm.stripeSubscriptionId,
    stripeStatus: cm.stripeStatus,
    gocardlessSubscriptionId: cm.gocardlessSubscriptionId,
    gocardlessMandateId: cm.gocardlessMandateId,
    gocardlessStatus: cm.gocardlessStatus,
    billingMigratedAt: cm.billingMigratedAt,
    notes: cm.notes,
    billingInterval: usage.billingInterval,
    billingCount: usage.billingCount,
    unlimitedSessions: usage.unlimitedSessions,
    sessionsQuantity: usage.sessionsQuantity,
    syncUsageInterval: usage.syncUsageInterval,
    usageInterval: usage.usageInterval,
    usageCount: usage.usageCount,
    periodStart: usage.periodStart,
    periodEnd: usage.periodEnd,
    sessionsUsed: bookings.length,
    bookings,
  };
}

/** Bookable clients + those without a given membership (for the assign picker). */
export function listAssignableClients() {
  return db
    .select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName })
    .from(clients)
    .orderBy(clients.firstName)
    .all();
}

/** Active membership names per client (for "Active product" columns elsewhere). */
export function activeMembershipByClient(): Map<number, string> {
  return activeMembershipNameByClient();
}
