/**
 * Pure Stripe Connect recurring gym-membership billing helpers.
 * No `server-only`, no DB access -- safe in tests and UI code.
 */

import { dublinToMs } from "@/lib/remindersModel";
import { clampFeeBps } from "./platformFee";

/**
 * Stripe requires `trial_end` on a new subscription to be at least 48 hours
 * in the future. Add a 60-second safety buffer so boundary requests never fail.
 */
export const MIN_TRIAL_LEAD_SEC = 48 * 3600 + 60;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDate(iso: string): boolean {
  const m = ISO_DATE_RE.exec(iso);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === mo - 1 &&
    probe.getUTCDate() === d
  );
}

/**
 * Compute Stripe `trial_end` (Unix seconds) anchored to `nextBillingDateIso`
 * at 09:00 Europe/Dublin so migrating members pay EUR 0.00 today and their
 * first Adonis renewal lands on their existing billing date.
 *
 * Returns `null` when the date is missing, invalid, in the past, or within
 * Stripe's 48-hour minimum lead window (in which case Stripe bills normally).
 */
export function computeMigrationTrialEnd(
  nextBillingDateIso: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (typeof nextBillingDateIso !== "string") return null;
  const clean = nextBillingDateIso.trim();
  if (!isValidIsoDate(clean)) return null;

  const ms = dublinToMs(clean, "09:00");
  if (!Number.isFinite(ms)) return null;

  const trialEndSec = Math.floor(ms / 1000);
  const minSec = Math.floor(nowMs / 1000) + MIN_TRIAL_LEAD_SEC;
  return trialEndSec >= minSec ? trialEndSec : null;
}

/**
 * Convert Connect platform fee in basis points (0..1500) to Stripe's
 * `application_fee_percent` (e.g. 150 bps -> 1.5), or `undefined` when 0.
 */
export function applicationFeePercentFromBps(feeBps: number): number | undefined {
  const bps = clampFeeBps(feeBps);
  if (bps <= 0) return undefined;
  return Math.round(bps) / 100;
}

/** Format a positive Unix timestamp (seconds) as YYYY-MM-DD in Europe/Dublin. */
export function unixSecToDublinIso(unixSec: number | null | undefined): string | null {
  if (typeof unixSec !== "number" || !Number.isFinite(unixSec) || unixSec <= 0) {
    return null;
  }
  return new Date(unixSec * 1000).toLocaleDateString("en-CA", {
    timeZone: "Europe/Dublin",
  });
}

/**
 * Pick the latest period or trial end timestamp from a Stripe Subscription
 * object (supporting both top-level `current_period_end` and Stripe 2025+
 * per-item `items.data[].current_period_end`) and format as YYYY-MM-DD in
 * Europe/Dublin.
 */
export function subscriptionPeriodEndIso(sub: {
  current_period_end?: number | null;
  trial_end?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null }> };
}): string | null {
  const candidates: number[] = [];
  if (typeof sub.current_period_end === "number" && Number.isFinite(sub.current_period_end) && sub.current_period_end > 0) {
    candidates.push(sub.current_period_end);
  }
  if (typeof sub.trial_end === "number" && Number.isFinite(sub.trial_end) && sub.trial_end > 0) {
    candidates.push(sub.trial_end);
  }
  for (const item of sub.items?.data ?? []) {
    if (typeof item.current_period_end === "number" && Number.isFinite(item.current_period_end) && item.current_period_end > 0) {
      candidates.push(item.current_period_end);
    }
  }
  if (candidates.length === 0) return null;
  return unixSecToDublinIso(Math.max(...candidates));
}

/**
 * Extract the subscription ID from a Stripe Invoice, supporting both classic
 * `invoice.subscription` and Stripe API 2025+ `invoice.parent.subscription_details.subscription`.
 */
export function invoiceSubscriptionId(inv: {
  subscription?: string | null;
  parent?: { subscription_details?: { subscription?: string | null } } | null;
}): string | null {
  if (typeof inv.subscription === "string" && inv.subscription.trim()) {
    return inv.subscription.trim();
  }
  const nested = inv.parent?.subscription_details?.subscription;
  if (typeof nested === "string" && nested.trim()) {
    return nested.trim();
  }
  return null;
}

/** Short billing cycle label, e.g. "month" or "4 weeks". */
export function formatBillingCycleShort(interval: string, count: number): string {
  const unit = interval.trim().toLowerCase() || "month";
  const c = Number.isFinite(count) && count >= 1 ? Math.trunc(count) : 1;
  return c === 1 ? unit : `${c} ${unit}s`;
}
