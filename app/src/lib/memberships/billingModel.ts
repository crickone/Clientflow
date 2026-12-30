/**
 * Pure, browser-safe recurring membership billing standing model.
 * No `server-only`, no DB access -- shared across server modules, Server Actions,
 * the staff Memberships UI, the Client App, and tests.
 */

export type RecurringBillingRail = "stripe" | "gocardless";

export function isRecurringBillingRail(value: unknown): value is RecurringBillingRail {
  return value === "stripe" || value === "gocardless";
}

export function billingRailLabel(rail: RecurringBillingRail): string {
  return rail === "gocardless" ? "GoCardless Direct Debit" : "Stripe card";
}

export function billingRailShortLabel(rail: RecurringBillingRail): string {
  return rail === "gocardless" ? "Direct Debit" : "Stripe";
}

export interface StripeStandingLike {
  stripeSubscriptionId?: string | null;
  stripeStatus?: string | null;
}

export interface GoCardlessStandingLike {
  gocardlessSubscriptionId?: string | null;
  gocardlessStatus?: string | null;
}

export interface MemberBillingLike extends StripeStandingLike, GoCardlessStandingLike {
  status: string;
}

/** True when the membership has an active or trialing Stripe subscription. */
export function isActiveOnStripe(m: StripeStandingLike): boolean {
  return Boolean(
    m.stripeSubscriptionId &&
      (m.stripeStatus === "active" || m.stripeStatus === "trialing"),
  );
}

/** True when the membership has an active GoCardless Direct Debit subscription. */
export function isActiveOnGoCardless(m: GoCardlessStandingLike): boolean {
  return Boolean(m.gocardlessSubscriptionId && m.gocardlessStatus === "active");
}

/** True when the membership has an open past-due Stripe obligation. */
export function isPastDueOnStripe(m: StripeStandingLike): boolean {
  return m.stripeStatus === "past_due";
}

/** True when the membership has an open past-due GoCardless Direct Debit obligation. */
export function isPastDueOnGoCardless(m: GoCardlessStandingLike): boolean {
  return m.gocardlessStatus === "past_due";
}

export type MemberBillingState =
  | "active"
  | "past_due"
  | "pending_setup"
  | "needs_setup"
  | "inactive";

export interface MemberBillingStanding {
  /** Which rail owns an active, past-due, or pending setup state, if any. */
  rail: RecurringBillingRail | null;
  state: MemberBillingState;
  /** True when active/trialing on either Stripe or GoCardless. */
  isActive: boolean;
  /** True when past_due on either Stripe or GoCardless. */
  isPastDue: boolean;
  /**
   * True when an active, trialing, or past_due subscription already exists on
   * either rail. Blocks creating a duplicate subscription on either rail.
   */
  hasOpenBilling: boolean;
  /**
   * True when the membership is live (`active` or `frozen`) and has no active,
   * trialing, or past_due subscription on either rail.
   */
  needsSetup: boolean;
  onStripe: boolean;
  onGoCardless: boolean;
  stripePastDue: boolean;
  gocardlessPastDue: boolean;
}

/**
 * Canonical rail-agnostic billing standing for one client membership row.
 * Shared across staff views, client app screens, invite eligibility, and both
 * billing rail adapters.
 */
export function resolveMemberBillingStanding(m: MemberBillingLike): MemberBillingStanding {
  const onStripe = isActiveOnStripe(m);
  const onGoCardless = isActiveOnGoCardless(m);
  const stripePastDue = isPastDueOnStripe(m);
  const gocardlessPastDue = isPastDueOnGoCardless(m);
  const isLive = m.status === "active" || m.status === "frozen";

  if (onGoCardless) {
    return {
      rail: "gocardless",
      state: "active",
      isActive: true,
      isPastDue: false,
      hasOpenBilling: true,
      needsSetup: false,
      onStripe,
      onGoCardless,
      stripePastDue,
      gocardlessPastDue,
    };
  }

  if (onStripe) {
    return {
      rail: "stripe",
      state: "active",
      isActive: true,
      isPastDue: false,
      hasOpenBilling: true,
      needsSetup: false,
      onStripe,
      onGoCardless,
      stripePastDue,
      gocardlessPastDue,
    };
  }

  if (gocardlessPastDue) {
    return {
      rail: "gocardless",
      state: "past_due",
      isActive: false,
      isPastDue: true,
      hasOpenBilling: true,
      needsSetup: false,
      onStripe,
      onGoCardless,
      stripePastDue,
      gocardlessPastDue,
    };
  }

  if (stripePastDue) {
    return {
      rail: "stripe",
      state: "past_due",
      isActive: false,
      isPastDue: true,
      hasOpenBilling: true,
      needsSetup: false,
      onStripe,
      onGoCardless,
      stripePastDue,
      gocardlessPastDue,
    };
  }

  if (!isLive) {
    return {
      rail: null,
      state: "inactive",
      isActive: false,
      isPastDue: false,
      hasOpenBilling: false,
      needsSetup: false,
      onStripe,
      onGoCardless,
      stripePastDue,
      gocardlessPastDue,
    };
  }

  if (m.gocardlessStatus === "pending_mandate") {
    return {
      rail: "gocardless",
      state: "pending_setup",
      isActive: false,
      isPastDue: false,
      hasOpenBilling: false,
      needsSetup: true,
      onStripe,
      onGoCardless,
      stripePastDue,
      gocardlessPastDue,
    };
  }

  if (m.stripeStatus === "pending_setup") {
    return {
      rail: "stripe",
      state: "pending_setup",
      isActive: false,
      isPastDue: false,
      hasOpenBilling: false,
      needsSetup: true,
      onStripe,
      onGoCardless,
      stripePastDue,
      gocardlessPastDue,
    };
  }

  return {
    rail: null,
    state: "needs_setup",
    isActive: false,
    isPastDue: false,
    hasOpenBilling: false,
    needsSetup: true,
    onStripe,
    onGoCardless,
    stripePastDue,
    gocardlessPastDue,
  };
}

/**
 * True when a live (`active` or `frozen`) membership has no active/trialing or
 * past-due recurring billing on either Stripe or GoCardless.
 */
export function needsBillingSetup(m: MemberBillingLike): boolean {
  return resolveMemberBillingStanding(m).needsSetup;
}

export type BillingInviteRejection =
  | "inactive_status"
  | "already_active_same_rail"
  | "already_billed_on_other_rail"
  | "past_due"
  | "missing_email";

export type BillingInviteEligibility =
  | { eligible: true }
  | { eligible: false; reason: BillingInviteRejection };

/**
 * Canonical invite/setup eligibility shared by single-link, single-email,
 * bulk-email, and checkout/mandate launch paths:
 *  - Requires `active` or `frozen` membership status.
 *  - Blocks if active/trialing on the target rail (`already_active_same_rail`).
 *  - Blocks if active/trialing on the other rail (`already_billed_on_other_rail`).
 *  - Blocks if `past_due` on either rail (`past_due`) to prevent duplicate
 *    subscriptions while a failed renewal is still open.
 *  - Optionally requires a non-empty email address (default true).
 */
export function evaluateBillingInviteEligibility(
  m: MemberBillingLike & { clientEmail?: string | null },
  targetRail: RecurringBillingRail,
  opts: { requireEmail?: boolean } = {},
): BillingInviteEligibility {
  if (m.status !== "active" && m.status !== "frozen") {
    return { eligible: false, reason: "inactive_status" };
  }

  const standing = resolveMemberBillingStanding(m);
  if (standing.isActive) {
    return {
      eligible: false,
      reason:
        standing.rail === targetRail
          ? "already_active_same_rail"
          : "already_billed_on_other_rail",
    };
  }
  if (standing.isPastDue) {
    return { eligible: false, reason: "past_due" };
  }

  const requireEmail = opts.requireEmail ?? true;
  if (requireEmail && !(m.clientEmail ?? "").trim()) {
    return { eligible: false, reason: "missing_email" };
  }

  return { eligible: true };
}

export function billingInviteRejectionMessage(
  reason: BillingInviteRejection,
  targetRail: RecurringBillingRail,
): string {
  const targetLabel = billingRailLabel(targetRail);
  const otherLabel = billingRailLabel(targetRail === "gocardless" ? "stripe" : "gocardless");
  switch (reason) {
    case "inactive_status":
      return `Only active or frozen memberships can set up ${targetLabel} billing.`;
    case "already_active_same_rail":
      return `This membership is already active on ${targetLabel}.`;
    case "already_billed_on_other_rail":
      return `This membership is already billed on ${otherLabel}. Cancel the existing subscription first to avoid double billing.`;
    case "past_due":
      return "This membership has a past-due payment. Clear or cancel the existing subscription before starting a new billing setup.";
    case "missing_email":
      return "This member does not have an email address on file.";
  }
}

export interface BillingMigrationStats {
  totalLive: number;
  onAutomaticBilling: number;
  onStripe: number;
  onGoCardless: number;
  needsSetup: number;
  pastDue: number;
  eligibleEmailIds: number[];
}

export function computeBillingMigrationStats<
  T extends MemberBillingLike & { id: number; clientEmail?: string | null },
>(rows: T[], activeRail: RecurringBillingRail | null): BillingMigrationStats {
  const live = rows.filter((r) => r.status === "active" || r.status === "frozen");
  let onStripe = 0;
  let onGoCardless = 0;
  let needsSetup = 0;
  let pastDue = 0;
  const eligibleEmailIds: number[] = [];

  for (const r of live) {
    const s = resolveMemberBillingStanding(r);
    if (s.onStripe) onStripe++;
    else if (s.onGoCardless) onGoCardless++;
    if (s.isPastDue) pastDue++;
    if (s.needsSetup) {
      needsSetup++;
      if (
        activeRail &&
        evaluateBillingInviteEligibility(r, activeRail, { requireEmail: true }).eligible
      ) {
        eligibleEmailIds.push(r.id);
      }
    }
  }

  return {
    totalLive: live.length,
    onAutomaticBilling: onStripe + onGoCardless,
    onStripe,
    onGoCardless,
    needsSetup,
    pastDue,
    eligibleEmailIds,
  };
}
