import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  classSessions,
  clientPackages,
  clients,
  packagePlans,
  sessionBookings,
  type ClientPackage,
  type PackagePlan,
} from "@/lib/db/schema";
import { addInterval } from "@/lib/membershipsModel";
import {
  nextAdjustment,
  packageLedger,
  type PackageStatus,
  type PackageUse,
} from "@/lib/sessionPackagesModel";
import { todayIso } from "@/lib/timetable";

// ── helpers ───────────────────────────────────────────────────────────────────

export type Pace = "ahead" | "behind" | "on_track" | "na";

function daysBetween(a: string, b: string) {
  return (
    (new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime()) / 86400000
  );
}

/** Compare actual credit usage to the linear-expected pace over the validity window. */
export function expectedUsage(opts: {
  startDate: string;
  endDate: string | null;
  sessionsTotal: number;
  sessionsUsed: number;
  unlimitedSessions: boolean;
  today: string;
}): Pace {
  if (opts.unlimitedSessions || !opts.endDate || opts.sessionsTotal <= 0) return "na";
  const span = daysBetween(opts.startDate, opts.endDate);
  if (span <= 0) return "na";
  const elapsed = Math.min(Math.max(daysBetween(opts.startDate, opts.today), 0), span);
  const expected = (elapsed / span) * opts.sessionsTotal;
  if (opts.sessionsUsed >= expected + 0.75) return "ahead";
  if (opts.sessionsUsed <= expected - 0.75) return "behind";
  return "on_track";
}

export interface PackageInput {
  name: string;
  category?: string | null;
  description?: string | null;
  priceCents: number;
  unlimitedSessions: boolean;
  sessionsQuantity: number;
  unlimitedDuration: boolean;
  expirationCount: number;
  expirationInterval: "week" | "month" | "year";
  singlePurchase: boolean;
  activateOnFirstBooking: boolean;
  autoRenewal: boolean;
  restrictToMembers: boolean;
  visibility: "all" | "private";
  openAccess: boolean;
  priorityBooking: boolean;
  forSale: boolean;
}

export interface PackageWithStats extends PackagePlan {
  activePayments: number;
}

// ── catalog ───────────────────────────────────────────────────────────────────

export function listPackagePlans(): PackageWithStats[] {
  const rows = db
    .select()
    .from(packagePlans)
    .where(eq(packagePlans.isActive, true))
    .orderBy(desc(packagePlans.createdAt))
    .all();

  // Active = read-time status (a package past its end date no longer counts).
  const { rows: held, use } = loadLedger();
  const countMap = new Map<number | null, number>();
  for (const cp of held) {
    if (use.get(cp.id)?.status !== "active") continue;
    countMap.set(cp.packageId, (countMap.get(cp.packageId) ?? 0) + 1);
  }

  return rows.map((p) => ({ ...p, activePayments: countMap.get(p.id) ?? 0 }));
}

export function getPackagePlan(id: number): PackagePlan | undefined {
  return db.select().from(packagePlans).where(eq(packagePlans.id, id)).get();
}

export function createPackagePlan(input: PackageInput): PackagePlan {
  const [row] = db.insert(packagePlans).values({ ...input }).returning().all();
  return row;
}

export function updatePackagePlan(id: number, input: PackageInput) {
  db.update(packagePlans)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(packagePlans.id, id))
    .run();
}

export function deletePackagePlan(id: number) {
  db.update(packagePlans)
    .set({ isActive: false, forSale: false, updatedAt: new Date() })
    .where(eq(packagePlans.id, id))
    .run();
}

// ── credits from bookings (D8) ────────────────────────────────────────────────

/**
 * Every client package (optionally one client's) with its credits worked out
 * from class bookings: see lib/sessionPackagesModel. The stored sessions_used
 * is the manual +/- adjustment; status, start, end and activated are read here.
 */
function loadLedger(clientId?: number): { rows: ClientPackage[]; use: Map<number, PackageUse> } {
  const rows = db
    .select()
    .from(clientPackages)
    .where(clientId === undefined ? undefined : eq(clientPackages.clientId, clientId))
    .all();
  if (rows.length === 0) return { rows, use: new Map() };

  const planIds = [...new Set(rows.flatMap((r) => (r.packageId === null ? [] : [r.packageId])))];
  const plans = new Map(
    (planIds.length
      ? db.select().from(packagePlans).where(inArray(packagePlans.id, planIds)).all()
      : []
    ).map((p) => [p.id, p]),
  );

  const bookings = db
    .select({
      id: sessionBookings.id,
      clientId: sessionBookings.clientId,
      status: sessionBookings.status,
      date: classSessions.date,
      startTime: classSessions.startTime,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(
      and(
        clientId === undefined ? undefined : eq(sessionBookings.clientId, clientId),
        inArray(sessionBookings.status, ["booked", "attended"]),
      ),
    )
    .all();

  const use = packageLedger(
    rows.map((r) => {
      const plan = r.packageId === null ? undefined : plans.get(r.packageId);
      return {
        id: r.id,
        clientId: r.clientId,
        status: r.status as PackageStatus,
        startDate: r.startDate,
        endDate: r.endDate,
        activated: r.activated,
        sessionsTotal: r.sessionsTotal,
        unlimitedSessions: r.unlimitedSessions,
        adjustment: r.sessionsUsed,
        validity: plan ? { interval: plan.expirationInterval, count: plan.expirationCount } : null,
      };
    }),
    bookings,
    todayIso(),
  );
  return { rows, use };
}

// ── purchased packages ────────────────────────────────────────────────────────

export interface PurchasedPackageRow {
  id: number;
  clientId: number;
  clientName: string;
  packageId: number | null;
  packageName: string;
  priceCents: number;
  status: string;
  startDate: string;
  endDate: string | null;
  sessionsUsed: number;
  sessionsTotal: number;
  unlimitedSessions: boolean;
  activated: boolean;
  pace: Pace;
}

function toRow(cp: ClientPackage, u: PackageUse, clientName: string, today: string): PurchasedPackageRow {
  return {
    id: cp.id,
    clientId: cp.clientId,
    clientName,
    packageId: cp.packageId,
    packageName: cp.packageName,
    priceCents: cp.priceCents,
    status: u.status,
    startDate: u.startDate,
    endDate: u.endDate,
    sessionsUsed: u.sessionsUsed,
    sessionsTotal: cp.sessionsTotal,
    unlimitedSessions: cp.unlimitedSessions,
    activated: u.activated,
    pace: expectedUsage({
      startDate: u.startDate,
      endDate: u.endDate,
      sessionsTotal: cp.sessionsTotal,
      sessionsUsed: u.sessionsUsed,
      unlimitedSessions: cp.unlimitedSessions,
      today,
    }),
  };
}

export function listPurchasedPackages(opts: {
  status?: string;
  q?: string;
  pace?: string;
}): PurchasedPackageRow[] {
  const { rows, use } = loadLedger();
  const names = new Map(
    db
      .select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName })
      .from(clients)
      .all()
      .map((c) => [c.id, `${c.firstName} ${c.lastName ?? ""}`.trim()]),
  );

  const today = todayIso();
  let out: PurchasedPackageRow[] = rows
    .filter((r) => names.has(r.clientId))
    .map((r) => toRow(r, use.get(r.id)!, names.get(r.clientId)!, today))
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id - a.id);

  if (opts.status && opts.status !== "all") out = out.filter((r) => r.status === opts.status);
  const q = opts.q?.trim().toLowerCase();
  if (q) {
    out = out.filter(
      (r) => r.clientName.toLowerCase().includes(q) || r.packageName.toLowerCase().includes(q),
    );
  }
  if (opts.pace && opts.pace !== "all") out = out.filter((r) => r.pace === opts.pace);
  return out;
}

export function assignPackage(input: {
  packageId: number;
  clientId: number;
  startDate: string;
}): { ok: true } | { ok: false; error: string } {
  const p = getPackagePlan(input.packageId);
  if (!p) return { ok: false, error: "Package not found." };

  if (p.singlePurchase) {
    const prior = db
      .select({ id: clientPackages.id })
      .from(clientPackages)
      .where(
        and(
          eq(clientPackages.clientId, input.clientId),
          eq(clientPackages.packageId, input.packageId),
        ),
      )
      .get();
    if (prior) return { ok: false, error: "This is a single-purchase package — already bought." };
  }

  const activateNow = !p.activateOnFirstBooking;
  const endDate = p.unlimitedDuration
    ? null
    : addInterval(input.startDate, p.expirationInterval, p.expirationCount);

  db.insert(clientPackages)
    .values({
      packageId: p.id,
      clientId: input.clientId,
      packageName: p.name,
      priceCents: p.priceCents,
      sessionsTotal: p.sessionsQuantity,
      unlimitedSessions: p.unlimitedSessions,
      sessionsUsed: 0,
      status: "active",
      startDate: input.startDate,
      endDate,
      activated: activateNow,
    })
    .run();
  return { ok: true };
}

export function setClientPackageStatus(id: number, status: "active" | "expired" | "cancelled") {
  db.update(clientPackages).set({ status }).where(eq(clientPackages.id, id)).run();
}

/**
 * Manual credit adjustment (+1 / -1) on top of the bookings counted. The
 * stored sessions_used is the adjustment; total used never goes below 0.
 */
export function adjustPackageCredits(id: number, delta: number) {
  const cp = db.select().from(clientPackages).where(eq(clientPackages.id, id)).get();
  if (!cp) return;
  const booked = loadLedger(cp.clientId).use.get(id)?.booked ?? 0;
  const next = nextAdjustment(cp.sessionsUsed, booked, delta);
  db.update(clientPackages)
    .set({ sessionsUsed: next, activated: cp.activated || delta > 0 })
    .where(eq(clientPackages.id, id))
    .run();
}

export interface PurchasedPackageDetail extends PurchasedPackageRow {
  clientEmail: string | null;
}

export function getPurchasedPackage(id: number): PurchasedPackageDetail | null {
  const cp = db.select().from(clientPackages).where(eq(clientPackages.id, id)).get();
  if (!cp) return null;
  const client = db
    .select({ first: clients.firstName, last: clients.lastName, email: clients.email })
    .from(clients)
    .where(eq(clients.id, cp.clientId))
    .get();
  const u = loadLedger(cp.clientId).use.get(cp.id)!;
  return {
    ...toRow(cp, u, `${client?.first ?? ""} ${client?.last ?? ""}`.trim(), todayIso()),
    clientEmail: client?.email ?? null,
  };
}

export function listAssignableClients() {
  return db
    .select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName })
    .from(clients)
    .orderBy(clients.firstName)
    .all();
}
