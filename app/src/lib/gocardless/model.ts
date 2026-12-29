import type { Interval } from "@/lib/membershipsModel";

/**
 * Pure, browser-safe GoCardless domain logic: SEPA Core (EUR) / Bacs (GBP)
 * scheme resolution, subscription interval conversion, and migration start-date
 * anchoring.
 */

export type GoCardlessEnv = "sandbox" | "live";
export type GoCardlessScheme = "sepa_core" | "bacs";
export type GoCardlessIntervalUnit = "weekly" | "monthly" | "yearly";

export function gocardlessApiBase(env: GoCardlessEnv): string {
  return env === "live"
    ? "https://api.gocardless.com"
    : "https://api-sandbox.gocardless.com";
}

export function gocardlessConnectBase(env: GoCardlessEnv): string {
  return env === "live"
    ? "https://connect.gocardless.com"
    : "https://connect-sandbox.gocardless.com";
}

/** Direct Debit bank scheme for an ISO-4217 currency code. */
export function schemeForCurrency(currency: string): GoCardlessScheme {
  return currency.trim().toUpperCase() === "GBP" ? "bacs" : "sepa_core";
}

/** Human-readable label for a GoCardless Direct Debit scheme. */
export function schemeLabel(scheme: string): string {
  const s = scheme.trim().toLowerCase();
  if (s === "sepa_core") return "SEPA Core (EUR)";
  if (s === "bacs") return "Bacs Direct Debit (GBP)";
  if (s === "ach") return "ACH (USD)";
  return scheme;
}

/**
 * Convert an Adonis membership billing cycle (`day`/`week`/`month`/`year`)
 * into a GoCardless subscription `{ intervalUnit, interval }`.
 * GoCardless Subscriptions support weekly, monthly, and yearly units.
 */
export function toGoCardlessInterval(
  billingInterval: Interval,
  billingCount: number,
): { intervalUnit: GoCardlessIntervalUnit; interval: number } {
  const count = Math.max(1, Math.trunc(billingCount || 1));
  if (billingInterval === "year") {
    return { intervalUnit: "yearly", interval: count };
  }
  if (billingInterval === "week") {
    return { intervalUnit: "weekly", interval: count };
  }
  if (billingInterval === "day") {
    if (count >= 28 && count <= 31) return { intervalUnit: "monthly", interval: 1 };
    return { intervalUnit: "weekly", interval: Math.max(1, Math.round(count / 7)) };
  }
  return { intervalUnit: "monthly", interval: count };
}

function addDaysUtc(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Choose a valid future `start_date` (YYYY-MM-DD) for a GoCardless subscription
 * that honours the member's existing `nextBillingDate` anchor (preventing double
 * billing during migration from LegitFit/TeamUp/Glofox) while leaving a minimum
 * bank clearing lead window (default 3 days for SEPA/Bacs).
 *
 * Returns `null` when collection should begin on the earliest bankable date
 * chosen automatically by GoCardless.
 */
export function computeGoCardlessStartDate(
  nextBillingDate: string | null | undefined,
  todayIso: string,
  minLeadDays = 3,
): string | null {
  if (!nextBillingDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextBillingDate)) {
    return null;
  }
  const earliest = addDaysUtc(todayIso, Math.max(1, minLeadDays));
  return nextBillingDate >= earliest ? nextBillingDate : null;
}

export interface GoCardlessStandingLike {
  gocardlessSubscriptionId?: string | null;
  gocardlessStatus?: string | null;
}

/** True when a membership has an active GoCardless Direct Debit subscription. */
export function isActiveOnGoCardless(m: GoCardlessStandingLike): boolean {
  return Boolean(m.gocardlessSubscriptionId && m.gocardlessStatus === "active");
}
