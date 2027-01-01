import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import {
  clientMemberships,
  clients,
  membershipPlans,
} from "@/lib/db/schema";
import { getConnectFeeBps } from "@/lib/billing/settings";
import { formatRegionalMoney } from "@/lib/locale/region";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { leadIdForClient } from "@/lib/pipeline/stage";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { membershipCycle, type Interval } from "@/lib/membershipsModel";
import {
  claimBillingEvent,
  isBillingEventRecorded,
} from "@/lib/memberships/billingEvents";
import {
  billingInviteRejectionMessage,
  evaluateBillingInviteEligibility,
  isActiveOnGoCardless,
} from "@/lib/memberships/billingModel";
import { getTenantBillingRailState } from "@/lib/memberships/billingRail";
import {
  BILLING_SETUP_TOKEN_TTL_MS,
  billingSetupUrl,
  readBillingSetupToken,
  signBillingSetupToken,
} from "@/lib/memberships/setupTokens";
import {
  DEFAULT_BILLING_CYCLE,
  transitionClientMembershipStatus,
} from "@/lib/memberships/standing";
import { recordMoney } from "@/lib/money/record";
import { logActivity } from "@/lib/queries";
import {
  createCheckoutSession,
  createCustomer,
  createSubscription,
  getSubscription,
  listCustomersByEmail,
  type CheckoutSession,
  type StripeCustomer,
  type StripeInvoice,
  type StripeResult,
  type StripeSubscription,
} from "./api";
import { canTakePayments, getStripeConnection } from "./connection";
import {
  applicationFeePercentFromBps,
  computeMigrationTrialEnd,
  invoiceSubscriptionId,
  subscriptionPeriodEndIso,
  unixSecToDublinIso,
} from "./membershipsModel";

export const MEMBERSHIP_SWITCH_TTL_MS = BILLING_SETUP_TOKEN_TTL_MS;

// ── injectable Stripe client adapter seam ─────────────────────────────────────

/**
 * Narrow Stripe Connect surface used by recurring gym-membership billing.
 * Production calls default to the HTTP adapter backed by `fetch` and
 * `STRIPE_API_BASE` (`defaultStripeMembershipsAdapter`); tests can pass an
 * in-memory fake directly through this seam.
 */
export interface StripeMembershipsAdapter {
  listCustomersByEmail(
    account: string,
    email: string,
  ): Promise<StripeResult<{ data: StripeCustomer[] }>>;
  createCustomer(
    account: string,
    params: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<StripeResult<StripeCustomer>>;
  createCheckoutSession(
    account: string,
    params: Record<string, unknown>,
    idempotencyKey: string,
  ): Promise<StripeResult<CheckoutSession>>;
  createSubscription(
    account: string,
    params: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<StripeResult<StripeSubscription>>;
  getSubscription(
    account: string,
    subscriptionId: string,
  ): Promise<StripeResult<StripeSubscription>>;
}

export const defaultStripeMembershipsAdapter: StripeMembershipsAdapter = {
  listCustomersByEmail,
  createCustomer,
  createCheckoutSession,
  createSubscription,
  getSubscription,
};

// ── signed card-switch tokens (delegated to shared Member standing tokens) ────

/** Mint an HMAC-signed token allowing a member to set up their card for one membership. */
export function signMembershipSwitchToken(
  tenantId: number,
  clientMembershipId: number,
  nowMs = Date.now(),
): string | null {
  return signBillingSetupToken("stripe", tenantId, clientMembershipId, nowMs);
}

/** Verify and parse a membership card-switch token, returning null on any failure or expiry. */
export function readMembershipSwitchToken(
  token: string,
  nowMs = Date.now(),
): { tenantId: number; clientMembershipId: number } | null {
  return readBillingSetupToken("stripe", token, nowMs);
}

/** Build an absolute `/m/<token>` card-setup link for a member. */
export function membershipSwitchUrl(
  baseUrl: string,
  tenantId: number,
  clientMembershipId: number,
): string | null {
  return billingSetupUrl("stripe", baseUrl, tenantId, clientMembershipId);
}

// ── shared recurring subscription preparation ─────────────────────────────────

export type SubscriptionSetupErrorCode =
  | "stripe_not_ready"
  | "rail_not_active"
  | "not_found"
  | "inactive"
  | "already_migrated"
  | "already_billed_on_other_rail"
  | "past_due"
  | "invalid_price"
  | "stripe_error";

type SubscriptionSetupFailure = {
  ok: false;
  code: SubscriptionSetupErrorCode;
  error: string;
};

interface PreparedMembershipRow {
  id: number;
  clientId: number;
  membershipId: number | null;
  membershipName: string;
  priceCents: number;
  status: string;
  nextBillingDate: string | null;
  stripeCustomerId: string | null;
  stripeStatus: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
}

interface PreparedSubscriptionSetup {
  accountId: string;
  row: PreparedMembershipRow;
  trialEnd: number | null;
  feePercent: number | undefined;
  metadata: Record<string, string>;
  priceData: {
    currency: string;
    unit_amount: number;
    product_data: { name: string };
    recurring: {
      interval: Interval;
      interval_count: number;
    };
  };
}

/**
 * Shared validation and recurring price/anchor/metadata preparation used by
 * both Checkout session creation and direct PAN-migrated subscription attach.
 */
async function withPreparedSubscription<T>(
  tenantId: number,
  clientMembershipId: number,
  nowMs: number,
  work: (setup: PreparedSubscriptionSetup) => Promise<T | SubscriptionSetupFailure>,
): Promise<T | SubscriptionSetupFailure> {
  const conn = getStripeConnection(tenantId);
  if (!canTakePayments(conn) || !conn) {
    return {
      ok: false,
      code: "stripe_not_ready",
      error: "Online card billing is not enabled yet for this business.",
    };
  }

  const railState = getTenantBillingRailState(tenantId);
  if (railState.activeRail !== "stripe") {
    return {
      ok: false,
      code: "rail_not_active",
      error: "Recurring memberships for this business are billed via GoCardless Direct Debit.",
    };
  }

  return runWithTenant(tenantId, async () => {
    const row = db
      .select({
        id: clientMemberships.id,
        clientId: clientMemberships.clientId,
        membershipId: clientMemberships.membershipId,
        membershipName: clientMemberships.membershipName,
        priceCents: clientMemberships.priceCents,
        status: clientMemberships.status,
        nextBillingDate: clientMemberships.nextBillingDate,
        billingInterval: clientMemberships.billingInterval,
        billingCount: clientMemberships.billingCount,
        stripeCustomerId: clientMemberships.stripeCustomerId,
        stripeSubscriptionId: clientMemberships.stripeSubscriptionId,
        stripeStatus: clientMemberships.stripeStatus,
        gocardlessSubscriptionId: clientMemberships.gocardlessSubscriptionId,
        gocardlessStatus: clientMemberships.gocardlessStatus,
        firstName: clients.firstName,
        lastName: clients.lastName,
        email: clients.email,
        phone: clients.phone,
        planInterval: membershipPlans.billingInterval,
        planCount: membershipPlans.billingCount,
      })
      .from(clientMemberships)
      .leftJoin(clients, eq(clients.id, clientMemberships.clientId))
      .leftJoin(membershipPlans, eq(membershipPlans.id, clientMemberships.membershipId))
      .where(eq(clientMemberships.id, clientMembershipId))
      .get();

    if (!row) {
      return { ok: false, code: "not_found", error: "Membership not found." };
    }
    const eligibility = evaluateBillingInviteEligibility(row, "stripe", { requireEmail: false });
    if (!eligibility.eligible) {
      if (eligibility.reason === "inactive_status") {
        return { ok: false, code: "inactive", error: "This membership is no longer active." };
      }
      if (eligibility.reason === "already_active_same_rail") {
        return {
          ok: false,
          code: "already_migrated",
          error: "Automatic card renewals are already set up for this membership.",
        };
      }
      if (eligibility.reason === "already_billed_on_other_rail") {
        return {
          ok: false,
          code: "already_billed_on_other_rail",
          error: billingInviteRejectionMessage(eligibility.reason, "stripe"),
        };
      }
      return {
        ok: false,
        code: "past_due",
        error: billingInviteRejectionMessage(eligibility.reason, "stripe"),
      };
    }
    if (!Number.isFinite(row.priceCents) || row.priceCents <= 0) {
      return {
        ok: false,
        code: "invalid_price",
        error: "This membership does not have a billable recurring fee.",
      };
    }

    const cycle =
      membershipCycle(row, {
        billingInterval: row.planInterval,
        billingCount: row.planCount,
      }) ?? DEFAULT_BILLING_CYCLE;

    const trialEnd = computeMigrationTrialEnd(row.nextBillingDate, nowMs);
    const feePercent = applicationFeePercentFromBps(getConnectFeeBps(tenantId));

    const metadata: Record<string, string> = {
      kind: "gym_membership",
      tenant_id: String(tenantId),
      client_id: String(row.clientId),
      client_membership_id: String(row.id),
      ...(row.membershipId ? { membership_plan_id: String(row.membershipId) } : {}),
    };

    const currency = getTenantRegionFor(tenantId).currency.toLowerCase();
    const priceData = {
      currency,
      unit_amount: row.priceCents,
      product_data: { name: row.membershipName },
      recurring: {
        interval: cycle.billingInterval,
        interval_count: cycle.billingCount,
      },
    };

    return work({
      accountId: conn.accountId,
      row,
      trialEnd,
      feePercent,
      metadata,
      priceData,
    });
  });
}

async function resolveOrCreateStripeCustomer(
  stripe: StripeMembershipsAdapter,
  accountId: string,
  tenantId: number,
  row: PreparedMembershipRow,
): Promise<{ ok: true; customerId: string } | SubscriptionSetupFailure> {
  let customerId = row.stripeCustomerId?.trim() || null;
  const cleanEmail = (row.email ?? "").trim().toLowerCase() || null;

  if (!customerId && cleanEmail) {
    const existing = await stripe.listCustomersByEmail(accountId, cleanEmail);
    if (existing.ok && existing.data.data.length > 0) {
      customerId = existing.data.data[0]!.id;
    }
  }

  if (!customerId) {
    const fullName = `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim() || undefined;
    const phone = row.phone?.trim() || undefined;
    const created = await stripe.createCustomer(
      accountId,
      {
        email: cleanEmail ?? undefined,
        name: fullName,
        phone,
        metadata: {
          tenant_id: String(tenantId),
          client_id: String(row.clientId),
        },
      },
      `cust-${tenantId}-${row.clientId}`,
    );
    if (!created.ok) {
      return { ok: false, code: "stripe_error", error: created.error };
    }
    customerId = created.data.id;
  }

  if (customerId !== row.stripeCustomerId) {
    db.update(clientMemberships)
      .set({ stripeCustomerId: customerId })
      .where(eq(clientMemberships.id, row.id))
      .run();
  }

  return { ok: true, customerId };
}

// ── switch checkout & direct subscription attach ──────────────────────────────

export type SwitchCheckoutResult =
  | { ok: true; url: string; sessionId: string; trialEnd: number | null; alreadyMigrated: false }
  | SubscriptionSetupFailure;

/**
 * Create a Stripe Checkout session (mode=subscription) on the business's
 * connected Stripe account to migrate or set up recurring card billing for
 * an existing client membership with zero double-billing.
 */
export async function createMembershipSwitchCheckout(
  tenantId: number,
  clientMembershipId: number,
  opts: {
    successUrl: string;
    cancelUrl: string;
    nowMs?: number;
    stripe?: StripeMembershipsAdapter;
  },
): Promise<SwitchCheckoutResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const stripe = opts.stripe ?? defaultStripeMembershipsAdapter;

  return withPreparedSubscription(tenantId, clientMembershipId, nowMs, async (setup) => {
    const customerRes = await resolveOrCreateStripeCustomer(
      stripe,
      setup.accountId,
      tenantId,
      setup.row,
    );
    if (!customerRes.ok) return customerRes;

    const bucket = Math.floor(nowMs / (10 * 60 * 1000));
    const idempotencyKey = `mswitch-${tenantId}-${setup.row.id}-${bucket}-${setup.trialEnd ?? "now"}`;

    const sessionRes = await stripe.createCheckoutSession(
      setup.accountId,
      {
        mode: "subscription",
        customer: customerRes.customerId,
        line_items: [
          {
            price_data: setup.priceData,
            quantity: 1,
          },
        ],
        subscription_data: {
          ...(setup.trialEnd ? { trial_end: setup.trialEnd } : {}),
          ...(setup.feePercent !== undefined ? { application_fee_percent: setup.feePercent } : {}),
          metadata: setup.metadata,
        },
        metadata: setup.metadata,
        client_reference_id: String(setup.row.id),
        success_url: opts.successUrl,
        cancel_url: opts.cancelUrl,
      },
      idempotencyKey,
    );

    if (!sessionRes.ok || !sessionRes.data.url) {
      return {
        ok: false,
        code: "stripe_error",
        error: sessionRes.ok ? "Stripe did not return a checkout URL." : sessionRes.error,
      };
    }

    if (setup.row.stripeStatus !== "active" && setup.row.stripeStatus !== "trialing") {
      db.update(clientMemberships)
        .set({ stripeStatus: setup.row.stripeStatus || "pending_setup" })
        .where(eq(clientMemberships.id, setup.row.id))
        .run();
    }

    return {
      ok: true,
      url: sessionRes.data.url,
      sessionId: sessionRes.data.id,
      trialEnd: setup.trialEnd,
      alreadyMigrated: false,
    };
  });
}

export type AttachSubscriptionResult =
  | { ok: true; subscriptionId: string; status: string; trialEnd: number | null }
  | SubscriptionSetupFailure;

/**
 * Path A helper (for PAN-migrated Stripe customers whose payment method is
 * already attached on the connected account): creates a Stripe Subscription
 * anchored with `trial_end` on `nextBillingDate` and links it to the membership.
 */
export async function attachStripeSubscriptionForMigratedCustomer(
  tenantId: number,
  clientMembershipId: number,
  stripeCustomerId: string,
  nowMs = Date.now(),
  stripe: StripeMembershipsAdapter = defaultStripeMembershipsAdapter,
): Promise<AttachSubscriptionResult> {
  return withPreparedSubscription(tenantId, clientMembershipId, nowMs, async (setup) => {
    const subRes = await stripe.createSubscription(
      setup.accountId,
      {
        customer: stripeCustomerId,
        items: [
          {
            price_data: setup.priceData,
            quantity: 1,
          },
        ],
        ...(setup.trialEnd ? { trial_end: setup.trialEnd } : {}),
        ...(setup.feePercent !== undefined ? { application_fee_percent: setup.feePercent } : {}),
        metadata: setup.metadata,
      },
      `msub-migrate-${tenantId}-${setup.row.id}`,
    );

    if (!subRes.ok) {
      return { ok: false, code: "stripe_error", error: subRes.error };
    }

    const sub = subRes.data;
    const stripeStatus = sub.status ?? (setup.trialEnd ? "trialing" : "active");
    const periodEndIso = subscriptionPeriodEndIso(sub);

    db.update(clientMemberships)
      .set({
        stripeCustomerId,
        stripeSubscriptionId: sub.id,
        stripeStatus,
        billingMigratedAt: new Date(nowMs),
        ...(!setup.row.nextBillingDate && periodEndIso ? { nextBillingDate: periodEndIso } : {}),
      })
      .where(eq(clientMemberships.id, setup.row.id))
      .run();

    return {
      ok: true,
      subscriptionId: sub.id,
      status: stripeStatus,
      trialEnd: setup.trialEnd,
    };
  });
}

// ── idempotent webhook handlers ───────────────────────────────────────────────

export type WebhookOutcome =
  | { status: "processed"; clientMembershipId: number; recordedPayment?: boolean }
  | { status: "duplicate" }
  | { status: "ignored" };

export async function handleMembershipCheckoutCompleted(
  tenantId: number,
  accountId: string,
  session: CheckoutSession,
  eventId: string,
  stripe: StripeMembershipsAdapter = defaultStripeMembershipsAdapter,
): Promise<WebhookOutcome> {
  const rawId = session.metadata?.client_membership_id ?? session.client_reference_id;
  const clientMembershipId = rawId ? Number(rawId) : NaN;
  if (!Number.isInteger(clientMembershipId) || clientMembershipId <= 0) {
    return { status: "ignored" };
  }

  return runWithTenant(tenantId, async () => {
    const cm = db
      .select()
      .from(clientMemberships)
      .where(eq(clientMemberships.id, clientMembershipId))
      .get();
    if (!cm) return { status: "ignored" };
    if (isBillingEventRecorded("stripe", eventId)) return { status: "duplicate" };

    // Guard against cross-rail race: do not double-activate a membership
    // that already became active on GoCardless Direct Debit.
    if (isActiveOnGoCardless(cm)) {
      const claimedConflict = db.transaction((tx) =>
        claimBillingEvent(tx, {
          rail: "stripe",
          eventId,
          clientMembershipId: cm.id,
          eventType: "checkout.session.completed",
          amountCents: session.amount_total ?? 0,
          status: "conflict_other_rail",
        }),
      );
      if (!claimedConflict) return { status: "duplicate" };
      try {
        await logActivity(
          "membership.billing_rail_conflict",
          `Blocked Stripe checkout activation for ${cm.membershipName} because GoCardless Direct Debit is already active`,
          { clientId: cm.clientId, clientMembershipId: cm.id, stripeSubscriptionId: session.subscription ?? null },
        );
      } catch {
        // Non-fatal logging.
      }
      return { status: "ignored" };
    }

    const subId = typeof session.subscription === "string" && session.subscription ? session.subscription : null;
    const custId = typeof session.customer === "string" && session.customer ? session.customer : null;

    let sub: StripeSubscription | null = null;
    if (subId) {
      const fetched = await stripe.getSubscription(accountId, subId);
      if (fetched.ok) sub = fetched.data;
    }

    const stripeStatus =
      sub?.status ?? (session.payment_status === "no_payment_required" ? "trialing" : "active");
    const periodEndIso = sub ? subscriptionPeriodEndIso(sub) : null;

    const claimed = db.transaction((tx) => {
      if (
        !claimBillingEvent(tx, {
          rail: "stripe",
          eventId,
          clientMembershipId: cm.id,
          eventType: "checkout.session.completed",
          amountCents: session.amount_total ?? 0,
          status: stripeStatus,
        })
      ) {
        return false;
      }

      tx.update(clientMemberships)
        .set({
          stripeCustomerId: custId ?? cm.stripeCustomerId,
          stripeSubscriptionId: subId ?? cm.stripeSubscriptionId,
          stripeStatus,
          billingMigratedAt: cm.billingMigratedAt ?? new Date(),
          ...(!cm.nextBillingDate && periodEndIso ? { nextBillingDate: periodEndIso } : {}),
        })
        .where(eq(clientMemberships.id, cm.id))
        .run();
      return true;
    });

    if (!claimed) return { status: "duplicate" };
    try {
      const region = getTenantRegionFor(tenantId);
      void emitWorkflowEvent({
        type: "membership.created",
        clientId: cm.clientId,
        leadId: leadIdForClient(cm.clientId),
        entityKey: `membership:${cm.id}`,
        context: {
          membershipName: cm.membershipName,
          offerName: cm.membershipName,
          amount: formatRegionalMoney(cm.priceCents, region),
          webhook: {
            rail: "stripe",
            clientMembershipId: cm.id,
            membershipName: cm.membershipName,
            stripeSubscriptionId: subId,
            stripeStatus,
            nextBillingDate: periodEndIso ?? cm.nextBillingDate,
          },
        },
      });
    } catch (err) {
      console.error(`[workflows] stripe membership.created emit failed for #${cm.id}:`, err);
    }
    return { status: "processed", clientMembershipId: cm.id };
  });
}

function invoiceLinePeriodEndIso(invoice: StripeInvoice): string | null {
  const ends: number[] = [];
  for (const line of invoice.lines?.data ?? []) {
    const end = line.period?.end;
    if (typeof end === "number" && Number.isFinite(end) && end > 0) {
      ends.push(end);
    }
  }
  if (ends.length === 0) return null;
  return unixSecToDublinIso(Math.max(...ends));
}

export async function handleMembershipInvoicePaid(
  tenantId: number,
  accountId: string,
  invoice: StripeInvoice,
  eventId: string,
  stripe: StripeMembershipsAdapter = defaultStripeMembershipsAdapter,
): Promise<WebhookOutcome> {
  const subId = invoiceSubscriptionId(invoice);
  if (!subId) return { status: "ignored" };

  return runWithTenant(tenantId, async () => {
    const cm = db
      .select()
      .from(clientMemberships)
      .where(eq(clientMemberships.stripeSubscriptionId, subId))
      .get();
    if (!cm) return { status: "ignored" };
    if (isBillingEventRecorded("stripe", eventId)) return { status: "duplicate" };

    let nextBillingIso = invoiceLinePeriodEndIso(invoice);
    if (!nextBillingIso) {
      const fetched = await stripe.getSubscription(accountId, subId);
      if (fetched.ok) nextBillingIso = subscriptionPeriodEndIso(fetched.data);
    }
    if (!nextBillingIso) {
      nextBillingIso = unixSecToDublinIso(invoice.period_end);
    }

    const amountPaid = typeof invoice.amount_paid === "number" && Number.isFinite(invoice.amount_paid)
      ? Math.max(0, Math.round(invoice.amount_paid))
      : 0;

    const claimed = db.transaction((tx) => {
      if (
        !claimBillingEvent(tx, {
          rail: "stripe",
          eventId,
          externalRefId: invoice.id,
          clientMembershipId: cm.id,
          eventType: "invoice.paid",
          amountCents: amountPaid,
          status: invoice.status ?? "paid",
        })
      ) {
        return false;
      }

      const nextStatus = cm.status === "frozen" ? "active" : cm.status;
      transitionClientMembershipStatus(cm.id, nextStatus, {
        db: tx,
        stripeStatus: "active",
        ...(nextBillingIso ? { nextBillingDate: nextBillingIso } : {}),
      });
      return true;
    });

    if (!claimed) return { status: "duplicate" };

    let recordedPayment = false;
    if (amountPaid > 0) {
      await recordMoney({
        kind: "membership_renewal",
        clientId: cm.clientId,
        clientMembershipId: cm.id,
        membershipName: cm.membershipName,
        amountCents: amountPaid,
        stripeInvoiceId: invoice.id,
      });
      recordedPayment = true;
    }

    return { status: "processed", clientMembershipId: cm.id, recordedPayment };
  });
}

export async function handleMembershipInvoiceFailed(
  tenantId: number,
  invoice: StripeInvoice,
  eventId: string,
): Promise<WebhookOutcome> {
  const subId = invoiceSubscriptionId(invoice);
  if (!subId) return { status: "ignored" };

  return runWithTenant(tenantId, () => {
    const cm = db
      .select()
      .from(clientMemberships)
      .where(eq(clientMemberships.stripeSubscriptionId, subId))
      .get();
    if (!cm) return { status: "ignored" };

    const amountDue = typeof invoice.amount_due === "number" && Number.isFinite(invoice.amount_due)
      ? Math.max(0, Math.round(invoice.amount_due))
      : 0;

    const claimed = db.transaction((tx) => {
      if (
        !claimBillingEvent(tx, {
          rail: "stripe",
          eventId,
          externalRefId: invoice.id,
          clientMembershipId: cm.id,
          eventType: "invoice.payment_failed",
          amountCents: amountDue,
          status: "past_due",
        })
      ) {
        return false;
      }

      transitionClientMembershipStatus(cm.id, cm.status, {
        db: tx,
        stripeStatus: "past_due",
      });
      return true;
    });

    if (!claimed) return { status: "duplicate" };
    try {
      const region = getTenantRegionFor(tenantId);
      void emitWorkflowEvent({
        type: "payment.failed",
        clientId: cm.clientId,
        leadId: leadIdForClient(cm.clientId),
        entityKey: `membership:${cm.id}`,
        context: {
          membershipName: cm.membershipName,
          offerName: cm.membershipName,
          amount: formatRegionalMoney(amountDue || cm.priceCents, region),
          webhook: {
            rail: "stripe",
            clientMembershipId: cm.id,
            membershipName: cm.membershipName,
            invoiceId: invoice.id,
            amountCents: amountDue,
          },
        },
      });
    } catch (err) {
      console.error(`[workflows] stripe payment.failed emit failed for #${cm.id}:`, err);
    }
    return { status: "processed", clientMembershipId: cm.id };
  });
}

export async function handleMembershipSubscriptionUpdated(
  tenantId: number,
  sub: StripeSubscription,
  eventId: string,
): Promise<WebhookOutcome> {
  if (!sub.id) return { status: "ignored" };

  return runWithTenant(tenantId, () => {
    const cm = db
      .select()
      .from(clientMemberships)
      .where(eq(clientMemberships.stripeSubscriptionId, sub.id))
      .get();
    if (!cm) return { status: "ignored" };

    const claimed = db.transaction((tx) => {
      if (
        !claimBillingEvent(tx, {
          rail: "stripe",
          eventId,
          clientMembershipId: cm.id,
          eventType: "customer.subscription.updated",
          amountCents: 0,
          status: sub.status ?? "updated",
        })
      ) {
        return false;
      }

      const periodEndIso = subscriptionPeriodEndIso(sub);
      const stripeStatus = sub.status ?? null;
      const isPaused = Boolean(
        sub.pause_collection &&
          (sub.pause_collection.behavior || sub.pause_collection.resumes_at != null),
      );

      if (sub.status === "canceled") {
        transitionClientMembershipStatus(cm.id, "cancelled", {
          db: tx,
          stripeStatus: "canceled",
        });
      } else if (sub.cancel_at_period_end) {
        transitionClientMembershipStatus(cm.id, "ending", {
          db: tx,
          stripeStatus,
          endDate: periodEndIso ?? cm.endDate,
        });
      } else if (isPaused) {
        const resumesIso = unixSecToDublinIso(sub.pause_collection?.resumes_at);
        transitionClientMembershipStatus(cm.id, "frozen", {
          db: tx,
          stripeStatus,
          ...(resumesIso ? { nextBillingDate: resumesIso } : {}),
        });
      } else if (sub.status === "active" || sub.status === "trialing") {
        const nextStatus =
          cm.status === "frozen" || cm.status === "ending" ? "active" : cm.status;
        transitionClientMembershipStatus(cm.id, nextStatus, {
          db: tx,
          stripeStatus,
          ...(periodEndIso ? { nextBillingDate: periodEndIso } : {}),
        });
      } else {
        transitionClientMembershipStatus(cm.id, cm.status, {
          db: tx,
          stripeStatus,
        });
      }
      return true;
    });

    if (!claimed) return { status: "duplicate" };
    if (sub.status === "canceled" && cm.status !== "cancelled") {
      try {
        const region = getTenantRegionFor(tenantId);
        void emitWorkflowEvent({
          type: "membership.cancelled",
          clientId: cm.clientId,
          leadId: leadIdForClient(cm.clientId),
          entityKey: `membership:${cm.id}`,
          context: {
            membershipName: cm.membershipName,
            offerName: cm.membershipName,
            amount: formatRegionalMoney(cm.priceCents, region),
            webhook: {
              rail: "stripe",
              clientMembershipId: cm.id,
              membershipName: cm.membershipName,
              stripeSubscriptionId: sub.id,
              reason: "canceled",
            },
          },
        });
      } catch (err) {
        console.error(`[workflows] stripe membership.cancelled emit failed for #${cm.id}:`, err);
      }
    }
    return { status: "processed", clientMembershipId: cm.id };
  });
}

export async function handleMembershipSubscriptionDeleted(
  tenantId: number,
  sub: StripeSubscription,
  eventId: string,
): Promise<WebhookOutcome> {
  if (!sub.id) return { status: "ignored" };

  return runWithTenant(tenantId, () => {
    const cm = db
      .select()
      .from(clientMemberships)
      .where(eq(clientMemberships.stripeSubscriptionId, sub.id))
      .get();
    if (!cm) return { status: "ignored" };

    const claimed = db.transaction((tx) => {
      if (
        !claimBillingEvent(tx, {
          rail: "stripe",
          eventId,
          clientMembershipId: cm.id,
          eventType: "customer.subscription.deleted",
          amountCents: 0,
          status: "canceled",
        })
      ) {
        return false;
      }

      transitionClientMembershipStatus(cm.id, "cancelled", {
        db: tx,
        stripeStatus: "canceled",
      });
      return true;
    });

    if (!claimed) return { status: "duplicate" };
    if (cm.status !== "cancelled") {
      try {
        const region = getTenantRegionFor(tenantId);
        void emitWorkflowEvent({
          type: "membership.cancelled",
          clientId: cm.clientId,
          leadId: leadIdForClient(cm.clientId),
          entityKey: `membership:${cm.id}`,
          context: {
            membershipName: cm.membershipName,
            offerName: cm.membershipName,
            amount: formatRegionalMoney(cm.priceCents, region),
            webhook: {
              rail: "stripe",
              clientMembershipId: cm.id,
              membershipName: cm.membershipName,
              stripeSubscriptionId: sub.id,
              reason: "deleted",
            },
          },
        });
      } catch (err) {
        console.error(`[workflows] stripe membership.cancelled emit failed for #${cm.id}:`, err);
      }
    }
    return { status: "processed", clientMembershipId: cm.id };
  });
}
