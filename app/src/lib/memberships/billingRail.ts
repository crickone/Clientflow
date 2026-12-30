import "server-only";

import { inArray } from "drizzle-orm";

import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { clientMemberships, settings } from "@/lib/db/schema";
import { canCollectDirectDebit, getGoCardlessConnection } from "@/lib/gocardless/connection";
import { logActivity } from "@/lib/queries";
import { readKeyForTenant } from "@/lib/settings";
import { canTakePayments, getStripeConnection } from "@/lib/stripe/connection";
import {
  billingRailLabel,
  isRecurringBillingRail,
  resolveMemberBillingStanding,
  type RecurringBillingRail,
} from "./billingModel";

export const MEMBERSHIP_BILLING_RAIL_KEY = "membership_billing_rail";

export interface TenantBillingRailState {
  /** The single active recurring membership billing rail for this tenant, or null if neither is connected. */
  activeRail: RecurringBillingRail | null;
  /** Explicit admin preference stored in tenant settings, or null when auto-resolved. */
  preferredRail: RecurringBillingRail | null;
  /** True when Stripe Connect is ready to take payments (used for Offers, Vouchers, and optionally memberships). */
  stripeConnected: boolean;
  /** True when GoCardless Direct Debit is ready to collect mandates and subscriptions. */
  gocardlessConnected: boolean;
  /** True when both Stripe and GoCardless are connected so the owner can choose the recurring rail. */
  canChooseRail: boolean;
  /** Live (`active`, `frozen`, or `ending`) memberships with active, trialing, or past-due billing per rail. */
  liveCountByRail: { stripe: number; gocardless: number };
  /** Non-null when switching away from `activeRail` is blocked by live subscriptions on the current rail. */
  switchBlockedReason: string | null;
}

/**
 * Count live (`active`, `frozen`, `ending`) memberships that hold an active,
 * trialing, or `past_due` obligation on each recurring billing rail.
 */
export function countLiveRailMemberships(tenantId: number): {
  stripe: number;
  gocardless: number;
} {
  let stripe = 0;
  let gocardless = 0;
  try {
    const tdb = getTenantDbById(tenantId);
    const rows = tdb
      .select({
        status: clientMemberships.status,
        stripeSubscriptionId: clientMemberships.stripeSubscriptionId,
        stripeStatus: clientMemberships.stripeStatus,
        gocardlessSubscriptionId: clientMemberships.gocardlessSubscriptionId,
        gocardlessStatus: clientMemberships.gocardlessStatus,
      })
      .from(clientMemberships)
      .where(inArray(clientMemberships.status, ["active", "frozen", "ending"]))
      .all();

    for (const r of rows) {
      const s = resolveMemberBillingStanding(r);
      if (s.onStripe || s.stripePastDue) stripe++;
      if (s.onGoCardless || s.gocardlessPastDue) gocardless++;
    }
  } catch {
    // Uninitialised tenant DB has zero memberships.
  }
  return { stripe, gocardless };
}

/**
 * Resolve the single active recurring membership billing rail for `tenantId`.
 *
 * Policy:
 *  - Each tenant runs at most ONE active recurring membership rail at a time.
 *  - Only GoCardless connected -> `gocardless`.
 *  - Only Stripe connected -> `stripe`.
 *  - Both connected -> honours explicit owner choice (`membership_billing_rail`),
 *    staying on `stripe` automatically if unmigrated live Stripe memberships
 *    already exist and no explicit preference was saved, otherwise defaulting
 *    to `gocardless` (so GoCardless powers recurring memberships while Stripe
 *    handles instant one-off Offers & Gift Vouchers).
 */
export function getTenantBillingRailState(tenantId: number): TenantBillingRailState {
  const stripeConnected = canTakePayments(getStripeConnection(tenantId));
  const gocardlessConnected = canCollectDirectDebit(getGoCardlessConnection(tenantId));
  const rawPreferred = readKeyForTenant<unknown>(tenantId, MEMBERSHIP_BILLING_RAIL_KEY, null);
  const preferredRail: RecurringBillingRail | null = isRecurringBillingRail(rawPreferred)
    ? rawPreferred
    : null;
  const liveCountByRail = countLiveRailMemberships(tenantId);

  let activeRail: RecurringBillingRail | null = null;
  if (gocardlessConnected && stripeConnected) {
    if (preferredRail) {
      activeRail = preferredRail;
    } else if (liveCountByRail.stripe > 0 && liveCountByRail.gocardless === 0) {
      activeRail = "stripe";
    } else {
      activeRail = "gocardless";
    }
  } else if (gocardlessConnected) {
    activeRail = "gocardless";
  } else if (stripeConnected) {
    activeRail = "stripe";
  }

  let switchBlockedReason: string | null = null;
  if (activeRail && stripeConnected && gocardlessConnected) {
    const activeCount = liveCountByRail[activeRail];
    if (activeCount > 0) {
      const noun = activeCount === 1 ? "live membership is" : "live memberships are";
      switchBlockedReason = `${activeCount} ${noun} still active or past due on ${billingRailLabel(activeRail)}. Clear or cancel them before switching recurring rails.`;
    }
  }

  return {
    activeRail,
    preferredRail,
    stripeConnected,
    gocardlessConnected,
    canChooseRail: stripeConnected && gocardlessConnected,
    liveCountByRail,
    switchBlockedReason,
  };
}

export type SetBillingRailResult =
  | { ok: true; activeRail: RecurringBillingRail }
  | {
      ok: false;
      code: "not_connected" | "active_memberships_on_other_rail";
      count?: number;
      error: string;
    };

/**
 * Switch a tenant's single active recurring membership billing rail.
 * Blocked whenever the other rail still holds any live active, trialing, or
 * past-due memberships so a business never splits recurring members across two
 * rails at once.
 */
export async function setTenantBillingRail(
  tenantId: number,
  nextRail: RecurringBillingRail,
): Promise<SetBillingRailResult> {
  const state = getTenantBillingRailState(tenantId);

  if (nextRail === "stripe" && !state.stripeConnected) {
    return {
      ok: false,
      code: "not_connected",
      error: "Connect and finish verifying Stripe before selecting it for recurring memberships.",
    };
  }
  if (nextRail === "gocardless" && !state.gocardlessConnected) {
    return {
      ok: false,
      code: "not_connected",
      error: "Connect GoCardless before selecting it for recurring memberships.",
    };
  }

  const otherRail: RecurringBillingRail = nextRail === "gocardless" ? "stripe" : "gocardless";
  const otherLiveCount = state.liveCountByRail[otherRail];
  if (otherLiveCount > 0) {
    const noun = otherLiveCount === 1 ? "live membership is" : "live memberships are";
    return {
      ok: false,
      code: "active_memberships_on_other_rail",
      count: otherLiveCount,
      error: `Cannot switch recurring memberships to ${billingRailLabel(nextRail)} while ${otherLiveCount} ${noun} still active or past due on ${billingRailLabel(otherRail)}. Clear or cancel them first.`,
    };
  }

  const tdb = getTenantDbById(tenantId);
  const json = JSON.stringify(nextRail);
  tdb
    .insert(settings)
    .values({ key: MEMBERSHIP_BILLING_RAIL_KEY, value: json })
    .onConflictDoUpdate({ target: settings.key, set: { value: json } })
    .run();

  try {
    await runWithTenant(tenantId, () =>
      logActivity(
        "membership.billing_rail_changed",
        `Recurring membership billing rail set to ${billingRailLabel(nextRail)}`,
        { rail: nextRail },
      ),
    );
  } catch {
    // Activity logging never rolls back a saved preference.
  }

  return { ok: true, activeRail: nextRail };
}
