import "server-only";
import { membershipStatusDates } from "@/lib/statusDates";

import { and, desc, eq, gte, lt, ne, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  classSessions,
  clientMemberships,
  clients,
  membershipPlans,
  sessionBookings,
  type MembershipPlan,
} from "@/lib/db/schema";

// ── helpers ───────────────────────────────────────────────────────────────────

export { addInterval } from "@/lib/membershipsModel";
import { addInterval, billingPeriod, nextBillingFor } from "@/lib/membershipsModel";
import { todayIso } from "@/lib/timetable";

export interface MembershipInput {
  name: string;
  category?: string | null;
  description?: string | null;
  priceCents: number;
  billingInterval: "week" | "month" | "year";
  billingCount: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  visibility: "all" | "private";
  joiningFeeCents: number;
  openAccess: boolean;
  priorityBooking: boolean;
  forSale: boolean;
}

export interface MembershipWithStats extends MembershipPlan {
  activePayments: number;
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
      n: sql<number>`count(*)`,
    })
    .from(clientMemberships)
    .where(eq(clientMemberships.status, "active"))
    .groupBy(clientMemberships.membershipId)
    .all();
  const countMap = new Map(counts.map((c) => [c.membershipId, Number(c.n)]));

  return rows.map((m) => ({ ...m, activePayments: countMap.get(m.id) ?? 0 }));
}

export function getMembership(id: number): MembershipPlan | undefined {
  return db.select().from(membershipPlans).where(eq(membershipPlans.id, id)).get();
}

export function createMembership(input: MembershipInput): MembershipPlan {
  const [row] = db.insert(membershipPlans).values({ ...input }).returning().all();
  return row;
}

export function updateMembership(id: number, input: MembershipInput) {
  db.update(membershipPlans)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(membershipPlans.id, id))
    .run();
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
  membershipId: number | null;
  membershipName: string;
  priceCents: number;
  status: string;
  startDate: string;
  nextBillingDate: string | null;
}

export function listPurchased(opts: { status?: string; q?: string }): PurchasedRow[] {
  const conds = [] as ReturnType<typeof eq>[];
  if (opts.status && opts.status !== "all") {
    conds.push(eq(clientMemberships.status, opts.status as "active"));
  }
  const rows = db
    .select({
      id: clientMemberships.id,
      clientId: clientMemberships.clientId,
      firstName: clients.firstName,
      lastName: clients.lastName,
      membershipId: clientMemberships.membershipId,
      membershipName: clientMemberships.membershipName,
      priceCents: clientMemberships.priceCents,
      status: clientMemberships.status,
      startDate: clientMemberships.startDate,
      nextBillingDate: clientMemberships.nextBillingDate,
      billingInterval: membershipPlans.billingInterval,
      billingCount: membershipPlans.billingCount,
    })
    .from(clientMemberships)
    .innerJoin(clients, eq(clients.id, clientMemberships.clientId))
    .leftJoin(membershipPlans, eq(membershipPlans.id, clientMemberships.membershipId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(clientMemberships.startDate))
    .all();
  const today = todayIso();

  let out: PurchasedRow[] = rows.map((r) => ({
    id: r.id,
    clientId: r.clientId,
    clientName: `${r.firstName} ${r.lastName ?? ""}`.trim(),
    membershipId: r.membershipId,
    membershipName: r.membershipName,
    priceCents: r.priceCents,
    status: r.status,
    startDate: r.startDate,
    nextBillingDate: nextBillingFor(
      r,
      r.billingInterval ? { billingInterval: r.billingInterval, billingCount: r.billingCount ?? 1 } : null,
      today,
    ),
  }));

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
    })
    .run();
  return { ok: true };
}

export function setClientMembershipStatus(
  id: number,
  status: "active" | "expired" | "cancelled",
) {
  const prev = db.select({ status: clientMemberships.status }).from(clientMemberships).where(eq(clientMemberships.id, id)).get();
  db.update(clientMemberships)
    .set({ status, ...membershipStatusDates(prev?.status ?? null, status, new Date()) })
    .where(eq(clientMemberships.id, id))
    .run();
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
  billingInterval: "week" | "month" | "year";
  billingCount: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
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

  const billingInterval = plan?.billingInterval ?? "week";
  const billingCount = plan?.billingCount ?? 4;
  const sessionsQuantity = plan?.sessionsQuantity ?? 1;
  const unlimitedSessions = plan?.unlimitedSessions ?? false;

  // Current billing period, rolled forward from the start by the plan: the
  // stored next_billing_date is set once at sign-up and never moves. With no
  // plan, the stored date is all there is to go on.
  const today = todayIso();
  let periodStart: string;
  let periodEnd: string;
  if (plan) {
    ({ start: periodStart, end: periodEnd } = billingPeriod(cm.startDate, billingInterval, billingCount, today));
  } else {
    periodEnd = cm.nextBillingDate ?? addInterval(cm.startDate, billingInterval, billingCount);
    const rawStart = addInterval(periodEnd, billingInterval, -billingCount);
    periodStart = rawStart < cm.startDate ? cm.startDate : rawStart;
  }

  // Approximate credit usage: the client's non-cancelled bookings in this window.
  const bookings = db
    .select({
      sessionName: classSessions.name,
      date: classSessions.date,
      startTime: classSessions.startTime,
      status: sessionBookings.status,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(
      and(
        eq(sessionBookings.clientId, cm.clientId),
        ne(sessionBookings.status, "cancelled"),
        gte(classSessions.date, periodStart),
        lt(classSessions.date, periodEnd),
      ),
    )
    .orderBy(desc(classSessions.date), desc(classSessions.startTime))
    .all();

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
    billingInterval,
    billingCount,
    unlimitedSessions,
    sessionsQuantity,
    periodStart,
    periodEnd,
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
  const rows = db
    .select({ clientId: clientMemberships.clientId, name: clientMemberships.membershipName })
    .from(clientMemberships)
    .where(ne(clientMemberships.status, "cancelled"))
    .all();
  const map = new Map<number, string>();
  for (const r of rows) if (!map.has(r.clientId)) map.set(r.clientId, r.name);
  return map;
}
