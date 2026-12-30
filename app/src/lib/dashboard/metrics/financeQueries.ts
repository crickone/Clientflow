import "server-only";

import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { rangeBoundsMs } from "@/lib/cashModel";
import { getTenantRegion } from "@/lib/locale/regionStore";
import { moneyReceivedBetween, receivedRowsForDays, voucherSalesIn } from "@/lib/money/received";
import { inLocalDays } from "@/lib/money/receivedModel";
import { nextBillingFor } from "@/lib/membershipsModel";
import { packageUtilization } from "@/lib/queries";
import { parseTherapyIds, splitAcrossTherapies, topSpenders as topSpendersOf, type PaymentRow } from "./finance";

const V = schema.giftVouchers;
const R = schema.voucherRedemptions;
const A = schema.appointments;
const M = schema.clientMemberships;

/**
 * Every payment plus every gift voucher sold on the Irish days from
 * fromIso to toIso (lib/money/received), each dated noon UTC of its Irish
 * day. Sum money received with the finance.ts helpers (isMoneyReceived).
 */
export function receivedIn(fromIso: string, toIso: string): PaymentRow[] {
  return receivedRowsForDays(fromIso, toIso);
}

/**
 * Money received per Irish day from fromIso to toIso (inclusive, zero-filled)
 * and in total: the same loader and rules as the figures above.
 */
export function receivedByDay(fromIso: string, toIso: string): { series: { day: string; total: number }[]; total: number } {
  const m = moneyReceivedBetween(fromIso, toIso);
  return { series: m.days, total: m.total };
}

/** Top spenders by money received (voucher and package redemptions excluded), with names. */
export async function topSpenders(rows: PaymentRow[], limit: number): Promise<{ clientId: number; name: string; total: number }[]> {
  const top = topSpendersOf(rows, limit);
  if (top.length === 0) return [];
  const names = new Map(
    db
      .select({ id: schema.clients.id, first: schema.clients.firstName, last: schema.clients.lastName })
      .from(schema.clients)
      .where(inArray(schema.clients.id, top.map((t) => t.clientId)))
      .all()
      .map((c) => [c.id, `${c.first} ${c.last}`.trim()] as const),
  );
  return top.map((t) => ({ ...t, name: names.get(t.clientId) ?? `Client #${t.clientId}` }));
}

export type VoucherStats = {
  outstanding: number;
  soldCount: number;
  soldValue: number;
  redeemedCount: number;
  redeemedValue: number;
};

/**
 * Gift voucher position: open balance now, plus vouchers sold and money used
 * off vouchers (voucher_redemptions, one row per use) on the Irish days from
 * fromIso to toIso. Vouchers sold are the same sales Payments received counts
 * (lib/money/received: desk and paid online, cancelled ones left out), so the
 * two figures agree for the same days.
 */
export function voucherStats(fromIso: string, toIso: string, todayIso: string): VoucherStats {
  const open = db
    .select({ total: sql<number>`coalesce(sum(${V.balanceEur}), 0)` })
    .from(V)
    .where(and(eq(V.isRedeemed, false), gte(V.expiryDate, todayIso)))
    .get();
  const { from, to } = rangeBoundsMs(fromIso, toIso);
  const tz = getTenantRegion().timeZone;
  const sold = voucherSalesIn(from, to + 1).filter((v) => !v.cancelled && inLocalDays(v.atMs, fromIso, toIso, tz));
  const used = db
    .select({ amount: R.amountEur, at: R.createdAt })
    .from(R)
    .where(and(gte(R.createdAt, from), lt(R.createdAt, to + 1)))
    .all()
    .filter((r) => inLocalDays(r.at, fromIso, toIso, tz));
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    outstanding: Number(open?.total ?? 0),
    soldCount: sold.length,
    soldValue: round2(sold.reduce((s, v) => s + v.amount, 0)),
    redeemedCount: used.length,
    redeemedValue: round2(used.reduce((s, r) => s + r.amount, 0)),
  };
}

/** Completed appointment value dated in the range, split evenly across their therapies, top `limit`. */
export async function revenueByService(fromIso: string, toIso: string, limit: number): Promise<{ label: string; value: number }[]> {
  const appts = db
    .select({ price: A.totalPriceEur, ids: A.therapyIds })
    .from(A)
    .where(and(eq(A.status, "completed"), gte(A.date, fromIso), lte(A.date, toIso)))
    .all();
  const names = new Map(
    db.select({ id: schema.therapies.id, name: schema.therapies.name }).from(schema.therapies).all().map((t) => [t.id, t.name] as const),
  );
  const by = new Map<string, number>();
  for (const a of appts) {
    for (const part of splitAcrossTherapies(a.price ?? 0, parseTherapyIds(a.ids))) {
      const label = part.id === null ? "Unassigned" : (names.get(part.id) ?? "Removed service");
      by.set(label, (by.get(label) ?? 0) + part.amount);
    }
  }
  return [...by]
    .map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 }))
    .filter((r) => r.value > 0)
    .sort((x, y) => y.value - x.value)
    .slice(0, limit);
}

/** Active package credit position (percent is 0 to 100). */
export async function packageUse(): Promise<{ activeCount: number; avgPct: number; sold: number; used: number; stalled: number }> {
  const u = await packageUtilization();
  return {
    activeCount: u.activeCount,
    avgPct: Math.round(u.avgUtilizationPct * 1000) / 10,
    sold: u.totalSessionsSold,
    used: u.totalSessionsUsed,
    stalled: u.stalled.length,
  };
}

/** Memberships that ended in [fromMs, toMs) and memberships that were active at fromMs. */
export function churnCounts(fromMs: number, toMs: number): { ended: number; activeAtStart: number } {
  const ended = db
    .select({ n: sql<number>`count(*)` })
    .from(M)
    .where(and(isNotNull(M.endedAt), gte(M.endedAt, new Date(fromMs)), lt(M.endedAt, new Date(toMs))))
    .get();
  const active = db
    .select({ n: sql<number>`count(*)` })
    .from(M)
    .where(and(lt(M.createdAt, new Date(fromMs)), sql`(${M.endedAt} is null or ${M.endedAt} >= ${fromMs})`))
    .get();
  return { ended: Number(ended?.n ?? 0), activeAtStart: Number(active?.n ?? 0) };
}

/** Creation and end instants (ms) of memberships in [fromMs, toMs). */
export function membershipEvents(fromMs: number, toMs: number): { created: number[]; ended: number[] } {
  const created = db
    .select({ at: M.createdAt })
    .from(M)
    .where(and(gte(M.createdAt, new Date(fromMs)), lt(M.createdAt, new Date(toMs))))
    .all()
    .map((r) => r.at.getTime());
  const ended = db
    .select({ at: M.endedAt })
    .from(M)
    .where(and(isNotNull(M.endedAt), gte(M.endedAt, new Date(fromMs)), lt(M.endedAt, new Date(toMs))))
    .all()
    .flatMap((r) => (r.at ? [r.at.getTime()] : []));
  return { created, ended };
}

export type Renewal = { id: number; clientId: number; client: string; plan: string; amountCents: number; date: string };

/**
 * Active memberships billing between two ISO dates (inclusive), soonest first.
 * The billing date is rolled forward from the start by its cycle (the stored
 * next_billing_date is set once and never moves); a membership billing more
 * than once in the range shows its first date.
 */
export async function renewalsBetween(fromIso: string, toIso: string, limit: number): Promise<Renewal[]> {
  const P = schema.membershipPlans;
  const rows = db
    .select({
      id: M.id,
      clientId: M.clientId,
      plan: M.membershipName,
      amountCents: M.priceCents,
      status: M.status,
      startDate: M.startDate,
      nextBillingDate: M.nextBillingDate,
      billingInterval: M.billingInterval,
      billingCount: M.billingCount,
      planInterval: P.billingInterval,
      planCount: P.billingCount,
      first: schema.clients.firstName,
      last: schema.clients.lastName,
    })
    .from(M)
    .innerJoin(schema.clients, eq(schema.clients.id, M.clientId))
    .leftJoin(P, eq(P.id, M.membershipId))
    .where(eq(M.status, "active"))
    .all();
  return rows
    .map((r) => ({
      id: r.id,
      clientId: r.clientId,
      client: `${r.first} ${r.last}`.trim(),
      plan: r.plan,
      amountCents: r.amountCents,
      date:
        nextBillingFor(r, { billingInterval: r.planInterval, billingCount: r.planCount }, fromIso) ?? "",
    }))
    .filter((r) => r.date !== "" && r.date >= fromIso && r.date <= toIso)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .slice(0, limit);
}
