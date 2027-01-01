import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import {
  clientMemberships,
  clients,
  membershipPlans,
} from "@/lib/db/schema";
import { formatRegionalMoney } from "@/lib/locale/region";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { leadIdForClient } from "@/lib/pipeline/stage";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { addInterval, membershipCycle } from "@/lib/membershipsModel";
import { claimBillingEvent } from "@/lib/memberships/billingEvents";
import {
  billingInviteRejectionMessage,
  evaluateBillingInviteEligibility,
  resolveMemberBillingStanding,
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
import { todayIso } from "@/lib/timetable";
import {
  createBillingRequest,
  createBillingRequestFlow,
  createGoCardlessSubscription,
  getBillingRequest,
  getGoCardlessPayment,
  type GoCardlessBillingRequest,
  type GoCardlessBillingRequestFlow,
  type GoCardlessPayment,
  type GoCardlessResult,
  type GoCardlessSubscription,
} from "./api";
import {
  canCollectDirectDebit,
  getGoCardlessAccessToken,
  getGoCardlessConnection,
} from "./connection";
import {
  computeGoCardlessStartDate,
  isActiveOnGoCardless,
  schemeForCurrency,
  toGoCardlessInterval,
  type GoCardlessEnv,
} from "./model";

function resolveTenantCurrency(tenantId: number, explicit?: string): string {
  return (explicit ?? getTenantRegionFor(tenantId).currency).toUpperCase();
}

export const DIRECT_DEBIT_SETUP_TTL_MS = BILLING_SETUP_TOKEN_TTL_MS;

/** Narrow injectable adapter so GoCardless membership workflows are unit-testable offline. */
export interface GoCardlessMembershipsAdapter {
  createBillingRequest: typeof createBillingRequest;
  createBillingRequestFlow: typeof createBillingRequestFlow;
  getBillingRequest: typeof getBillingRequest;
  createGoCardlessSubscription: typeof createGoCardlessSubscription;
  getGoCardlessPayment: typeof getGoCardlessPayment;
}

export const defaultGoCardlessAdapter: GoCardlessMembershipsAdapter = {
  createBillingRequest,
  createBillingRequestFlow,
  getBillingRequest,
  createGoCardlessSubscription,
  getGoCardlessPayment,
};

// ── Signed `/dd/<token>` Direct Debit setup tokens (delegated to shared seam) ─

export function signDirectDebitSetupToken(
  tenantId: number,
  clientMembershipId: number,
  nowMs = Date.now(),
): string | null {
  return signBillingSetupToken("gocardless", tenantId, clientMembershipId, nowMs);
}

export function readDirectDebitSetupToken(
  token: string,
  nowMs = Date.now(),
): { tenantId: number; clientMembershipId: number } | null {
  return readBillingSetupToken("gocardless", token, nowMs);
}

export function directDebitSetupUrl(
  baseUrl: string,
  tenantId: number,
  clientMembershipId: number,
): string | null {
  return billingSetupUrl("gocardless", baseUrl, tenantId, clientMembershipId);
}

// ── Member Direct Debit Billing Request launch ────────────────────────────────

export type DirectDebitSetupResult =
  | { ok: true; authorisationUrl: string; billingRequestId: string }
  | { ok: false; code: string; error: string };

export async function startDirectDebitSetupFlow(
  tenantId: number,
  clientMembershipId: number,
  urls: { redirectUri: string; exitUri: string },
  opts: { currency?: string; adapter?: GoCardlessMembershipsAdapter } = {},
): Promise<DirectDebitSetupResult> {
  const conn = getGoCardlessConnection(tenantId);
  const auth = getGoCardlessAccessToken(tenantId);
  if (!conn || !auth || !canCollectDirectDebit(conn)) {
    return {
      ok: false,
      code: "gocardless_not_ready",
      error: "Direct Debit is not connected for this business yet.",
    };
  }

  const railState = getTenantBillingRailState(tenantId);
  if (railState.activeRail !== "gocardless") {
    return {
      ok: false,
      code: "rail_not_active",
      error: "Recurring memberships for this business are billed via Stripe card.",
    };
  }

  const adapter = opts.adapter ?? defaultGoCardlessAdapter;
  const currency = resolveTenantCurrency(tenantId, opts.currency);
  const scheme = schemeForCurrency(currency);

  return runWithTenant(tenantId, async () => {
    const row = db
      .select({
        id: clientMemberships.id,
        clientId: clientMemberships.clientId,
        membershipName: clientMemberships.membershipName,
        priceCents: clientMemberships.priceCents,
        status: clientMemberships.status,
        stripeSubscriptionId: clientMemberships.stripeSubscriptionId,
        stripeStatus: clientMemberships.stripeStatus,
        gocardlessSubscriptionId: clientMemberships.gocardlessSubscriptionId,
        gocardlessStatus: clientMemberships.gocardlessStatus,
        firstName: clients.firstName,
        lastName: clients.lastName,
        email: clients.email,
      })
      .from(clientMemberships)
      .innerJoin(clients, eq(clients.id, clientMemberships.clientId))
      .where(eq(clientMemberships.id, clientMembershipId))
      .get();

    if (!row) {
      return { ok: false, code: "not_found", error: "Membership not found." };
    }
    const eligibility = evaluateBillingInviteEligibility(row, "gocardless", { requireEmail: false });
    if (!eligibility.eligible) {
      if (eligibility.reason === "inactive_status") {
        return {
          ok: false,
          code: "inactive",
          error: "This membership is no longer active.",
        };
      }
      if (eligibility.reason === "already_active_same_rail") {
        return {
          ok: false,
          code: "already_active",
          error: "Direct Debit is already active on this membership.",
        };
      }
      if (eligibility.reason === "already_billed_on_other_rail") {
        return {
          ok: false,
          code: "already_billed_on_other_rail",
          error: billingInviteRejectionMessage(eligibility.reason, "gocardless"),
        };
      }
      return {
        ok: false,
        code: "past_due",
        error: billingInviteRejectionMessage(eligibility.reason, "gocardless"),
      };
    }
    if (!Number.isInteger(row.priceCents) || row.priceCents <= 0) {
      return {
        ok: false,
        code: "invalid_price",
        error: "This membership does not have a valid recurring amount.",
      };
    }

    const br = await adapter.createBillingRequest(auth.environment, auth.token, {
      scheme,
      currency,
      metadata: {
        kind: "gym_membership",
        tenant_id: String(tenantId),
        client_membership_id: String(row.id),
        client_id: String(row.clientId),
      },
      idempotencyKey: `br-t${tenantId}-cm${row.id}-${Math.floor(Date.now() / (5 * 60 * 1000))}`,
    });
    if (!br.ok) {
      return { ok: false, code: "gocardless_error", error: br.error };
    }

    const flow = await adapter.createBillingRequestFlow(auth.environment, auth.token, {
      billingRequestId: br.data.id,
      redirectUri: urls.redirectUri,
      exitUri: urls.exitUri,
      prefillCustomer: {
        givenName: row.firstName,
        familyName: row.lastName,
        email: row.email,
      },
    });
    if (!flow.ok) {
      return { ok: false, code: "gocardless_error", error: flow.error };
    }

    db.update(clientMemberships)
      .set({
        gocardlessBillingRequestId: br.data.id,
        gocardlessStatus: "pending_mandate",
      })
      .where(eq(clientMemberships.id, row.id))
      .run();

    return {
      ok: true,
      authorisationUrl: flow.data.authorisation_url,
      billingRequestId: br.data.id,
    };
  });
}

// ── Fulfilment: attach recurring Subscription once mandate is authorised ──────

export type DirectDebitCompleteResult =
  | {
      ok: true;
      alreadyActive?: boolean;
      subscriptionId: string;
      mandateId: string;
      membershipName: string;
      nextBillingDate: string | null;
    }
  | { ok: false; error: string };

export async function finalizeDirectDebitMandate(
  tenantId: number,
  clientMembershipId: number,
  opts: {
    billingRequestId?: string | null;
    currency?: string;
    adapter?: GoCardlessMembershipsAdapter;
  } = {},
): Promise<DirectDebitCompleteResult> {
  const auth = getGoCardlessAccessToken(tenantId);
  if (!auth) {
    return { ok: false, error: "GoCardless connection is unavailable." };
  }
  const adapter = opts.adapter ?? defaultGoCardlessAdapter;
  const currency = resolveTenantCurrency(tenantId, opts.currency);

  return runWithTenant(tenantId, async () => {
    const cm = db
      .select()
      .from(clientMemberships)
      .where(eq(clientMemberships.id, clientMembershipId))
      .get();
    if (!cm) return { ok: false, error: "Membership not found." };

    if (isActiveOnGoCardless(cm) && cm.gocardlessSubscriptionId && cm.gocardlessMandateId) {
      return {
        ok: true,
        alreadyActive: true,
        subscriptionId: cm.gocardlessSubscriptionId,
        mandateId: cm.gocardlessMandateId,
        membershipName: cm.membershipName,
        nextBillingDate: cm.nextBillingDate,
      };
    }

    // Prevent cross-rail or past-due race if Stripe became active or past_due
    // while the member's bank mandate authorisation was in flight.
    const standing = resolveMemberBillingStanding(cm);
    if (standing.onStripe) {
      return {
        ok: false,
        error: billingInviteRejectionMessage("already_billed_on_other_rail", "gocardless"),
      };
    }
    if (standing.isPastDue) {
      return {
        ok: false,
        error: billingInviteRejectionMessage("past_due", "gocardless"),
      };
    }

    const brId = opts.billingRequestId ?? cm.gocardlessBillingRequestId;
    if (!brId) {
      return { ok: false, error: "No pending Direct Debit authorisation found." };
    }

    const br = await adapter.getBillingRequest(auth.environment, auth.token, brId);
    if (!br.ok) return { ok: false, error: br.error };
    if (br.data.status !== "fulfilled") {
      return {
        ok: false,
        error: "Your bank authorisation is still processing. Please check back in a moment.",
      };
    }

    const mandateId = br.data.links?.mandate_request_mandate ?? null;
    const customerId = br.data.links?.customer ?? null;
    if (!mandateId) {
      return { ok: false, error: "GoCardless did not return a Direct Debit mandate." };
    }

    const plan = cm.membershipId
      ? db.select().from(membershipPlans).where(eq(membershipPlans.id, cm.membershipId)).get()
      : undefined;
    const cycle = membershipCycle(cm, plan) ?? DEFAULT_BILLING_CYCLE;
    const { intervalUnit, interval } = toGoCardlessInterval(cycle.billingInterval, cycle.billingCount);
    const startDate = computeGoCardlessStartDate(cm.nextBillingDate, todayIso());

    const sub = await adapter.createGoCardlessSubscription(auth.environment, auth.token, {
      mandateId,
      amountCents: cm.priceCents,
      currency,
      name: cm.membershipName,
      intervalUnit,
      interval,
      startDate,
      metadata: {
        kind: "gym_membership",
        tenant_id: String(tenantId),
        client_membership_id: String(cm.id),
        client_id: String(cm.clientId),
      },
      idempotencyKey: `sub-t${tenantId}-cm${cm.id}-m-${mandateId}`,
    });
    if (!sub.ok) return { ok: false, error: sub.error };

    const firstUpcoming = sub.data.upcoming_payments?.[0]?.charge_date ?? null;
    const nextBilling = cm.nextBillingDate ?? firstUpcoming ?? startDate;

    db.update(clientMemberships)
      .set({
        gocardlessCustomerId: customerId ?? cm.gocardlessCustomerId,
        gocardlessMandateId: mandateId,
        gocardlessSubscriptionId: sub.data.id,
        gocardlessStatus: "active",
        billingMigratedAt: cm.billingMigratedAt ?? new Date(),
        ...(nextBilling ? { nextBillingDate: nextBilling } : {}),
      })
      .where(eq(clientMemberships.id, cm.id))
      .run();

    await logActivity(
      "membership.gocardless_mandate_active",
      `Direct Debit mandate authorised for ${cm.membershipName} (${mandateId})`,
      { clientId: cm.clientId, clientMembershipId: cm.id, mandateId, subscriptionId: sub.data.id },
    );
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
            rail: "gocardless",
            clientMembershipId: cm.id,
            membershipName: cm.membershipName,
            subscriptionId: sub.data.id,
            mandateId,
            nextBillingDate: nextBilling ?? null,
          },
        },
      });
    } catch (err) {
      console.error(`[workflows] gocardless membership.created emit failed for #${cm.id}:`, err);
    }

    return {
      ok: true,
      subscriptionId: sub.data.id,
      mandateId,
      membershipName: cm.membershipName,
      nextBillingDate: nextBilling ?? null,
    };
  });
}

// ── Webhook Event Handlers (idempotent via membership_billing_events) ─────────

export interface GoCardlessWebhookEvent {
  id: string;
  resource_type: string;
  action: string;
  links?: {
    organisation?: string;
    payment?: string;
    mandate?: string;
    subscription?: string;
    billing_request?: string;
  };
  details?: {
    cause?: string;
    description?: string;
    reason_code?: string;
  };
}

export async function processGoCardlessWebhookEvent(
  tenantId: number,
  event: GoCardlessWebhookEvent,
  adapter: GoCardlessMembershipsAdapter = defaultGoCardlessAdapter,
): Promise<{ status: "processed" | "duplicate" | "ignored" }> {
  const auth = getGoCardlessAccessToken(tenantId);
  const eventType = `${event.resource_type}.${event.action}`;

  // 1. Billing Request fulfilled -> ensure recurring Subscription exists even if browser closed early
  if (event.resource_type === "billing_requests" && event.action === "fulfilled") {
    const brId = event.links?.billing_request;
    if (!brId) return { status: "ignored" };
    return runWithTenant(tenantId, async () => {
      const cm = db
        .select({ id: clientMemberships.id })
        .from(clientMemberships)
        .where(eq(clientMemberships.gocardlessBillingRequestId, brId))
        .get();
      if (!cm) return { status: "ignored" };
      const done = await finalizeDirectDebitMandate(tenantId, cm.id, {
        billingRequestId: brId,
        adapter,
      });
      return { status: done.ok ? "processed" : "ignored" };
    });
  }

  // 2. Payment confirmed / paid_out -> record renewal money & advance nextBillingDate
  if (
    event.resource_type === "payments" &&
    (event.action === "confirmed" || event.action === "paid_out")
  ) {
    const paymentId = event.links?.payment;
    if (!paymentId || !auth) return { status: "ignored" };

    const fetched = await adapter.getGoCardlessPayment(auth.environment, auth.token, paymentId);
    if (!fetched.ok) return { status: "ignored" };
    const payment = fetched.data;
    const subId = payment.links?.subscription ?? event.links?.subscription ?? null;
    const mandateId = payment.links?.mandate ?? event.links?.mandate ?? null;

    return runWithTenant(tenantId, async () => {
      const cm = subId
        ? db
            .select()
            .from(clientMemberships)
            .where(eq(clientMemberships.gocardlessSubscriptionId, subId))
            .get()
        : mandateId
          ? db
              .select()
              .from(clientMemberships)
              .where(eq(clientMemberships.gocardlessMandateId, mandateId))
              .get()
          : undefined;
      if (!cm) return { status: "ignored" };

      const plan = cm.membershipId
        ? db.select().from(membershipPlans).where(eq(membershipPlans.id, cm.membershipId)).get()
        : undefined;
      const cycle = membershipCycle(cm, plan) ?? DEFAULT_BILLING_CYCLE;
      const baseDate = payment.charge_date ?? cm.nextBillingDate ?? todayIso();
      const nextBillingDate = addInterval(baseDate, cycle.billingInterval, cycle.billingCount);

      // Dedupe on paymentId so confirmed + paid_out never double-record the same Direct Debit!
      const claimed = db.transaction((tx) => {
        if (
          !claimBillingEvent(tx, {
            rail: "gocardless",
            eventId: `payment:${payment.id}`,
            externalRefId: payment.id,
            clientMembershipId: cm.id,
            eventType,
            amountCents: payment.amount,
            status: payment.status,
          })
        ) {
          return false;
        }
        const nextStatus = cm.status === "frozen" ? "active" : cm.status;
        transitionClientMembershipStatus(cm.id, nextStatus, {
          db: tx,
          nextBillingDate,
          gocardlessStatus: "active",
        });
        return true;
      });
      if (!claimed) return { status: "duplicate" };

      if (payment.amount > 0) {
        await recordMoney({
          kind: "membership_renewal",
          clientId: cm.clientId,
          clientMembershipId: cm.id,
          membershipName: cm.membershipName,
          amountCents: payment.amount,
          stripeInvoiceId: payment.id,
          method: "bank_transfer",
          providerLabel: `GoCardless Direct Debit ${payment.id}`,
        });
      }
      return { status: "processed" };
    });
  }

  // 3. Payment failed / charged_back -> mark Direct Debit past_due
  if (
    event.resource_type === "payments" &&
    (event.action === "failed" || event.action === "charged_back")
  ) {
    const paymentId = event.links?.payment;
    if (!paymentId || !auth) return { status: "ignored" };
    const fetched = await adapter.getGoCardlessPayment(auth.environment, auth.token, paymentId);
    const subId =
      (fetched.ok ? fetched.data.links?.subscription : null) ?? event.links?.subscription ?? null;
    const mandateId =
      (fetched.ok ? fetched.data.links?.mandate : null) ?? event.links?.mandate ?? null;

    return runWithTenant(tenantId, async () => {
      const cm = subId
        ? db
            .select()
            .from(clientMemberships)
            .where(eq(clientMemberships.gocardlessSubscriptionId, subId))
            .get()
        : mandateId
          ? db
              .select()
              .from(clientMemberships)
              .where(eq(clientMemberships.gocardlessMandateId, mandateId))
              .get()
          : undefined;
      if (!cm) return { status: "ignored" };

      const claimed = db.transaction((tx) => {
        if (
          !claimBillingEvent(tx, {
            rail: "gocardless",
            eventId: event.id,
            externalRefId: paymentId,
            clientMembershipId: cm.id,
            eventType,
            amountCents: fetched.ok ? fetched.data.amount : cm.priceCents,
            status: "past_due",
          })
        ) {
          return false;
        }
        transitionClientMembershipStatus(cm.id, cm.status, {
          db: tx,
          gocardlessStatus: "past_due",
        });
        return true;
      });
      if (!claimed) return { status: "duplicate" };

      await logActivity(
        "membership.gocardless_payment_failed",
        `Direct Debit payment failed for ${cm.membershipName} (${event.details?.description ?? event.action})`,
        { clientId: cm.clientId, clientMembershipId: cm.id, paymentId },
      );
      try {
        const region = getTenantRegionFor(tenantId);
        const failedCents = fetched.ok ? fetched.data.amount : cm.priceCents;
        void emitWorkflowEvent({
          type: "payment.failed",
          clientId: cm.clientId,
          leadId: leadIdForClient(cm.clientId),
          entityKey: `membership:${cm.id}`,
          context: {
            membershipName: cm.membershipName,
            offerName: cm.membershipName,
            amount: formatRegionalMoney(failedCents, region),
            webhook: {
              rail: "gocardless",
              clientMembershipId: cm.id,
              membershipName: cm.membershipName,
              paymentId,
              action: event.action,
              reason: event.details?.description ?? event.action,
            },
          },
        });
      } catch (err) {
        console.error(`[workflows] gocardless payment.failed emit failed for #${cm.id}:`, err);
      }
      return { status: "processed" };
    });
  }

  // 4. Mandate or Subscription cancelled/expired/failed -> update standing
  if (
    (event.resource_type === "mandates" || event.resource_type === "subscriptions") &&
    (event.action === "cancelled" || event.action === "expired" || event.action === "failed")
  ) {
    const subId = event.links?.subscription ?? null;
    const mandateId = event.links?.mandate ?? null;
    if (!subId && !mandateId) return { status: "ignored" };

    return runWithTenant(tenantId, async () => {
      const cm = subId
        ? db
            .select()
            .from(clientMemberships)
            .where(eq(clientMemberships.gocardlessSubscriptionId, subId))
            .get()
        : db
            .select()
            .from(clientMemberships)
            .where(eq(clientMemberships.gocardlessMandateId, mandateId!))
            .get();
      if (!cm) return { status: "ignored" };

      const claimed = db.transaction((tx) => {
        if (
          !claimBillingEvent(tx, {
            rail: "gocardless",
            eventId: event.id,
            externalRefId: subId ?? mandateId,
            clientMembershipId: cm.id,
            eventType,
            amountCents: 0,
            status: event.action,
          })
        ) {
          return false;
        }
        transitionClientMembershipStatus(cm.id, "cancelled", {
          db: tx,
          gocardlessStatus: event.action === "failed" ? "failed" : "cancelled",
        });
        return true;
      });
      if (!claimed) return { status: "duplicate" };

      await logActivity(
        "membership.gocardless_cancelled",
        `Direct Debit ${event.resource_type.slice(0, -1)} ${event.action} for ${cm.membershipName}`,
        { clientId: cm.clientId, clientMembershipId: cm.id },
      );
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
                rail: "gocardless",
                clientMembershipId: cm.id,
                membershipName: cm.membershipName,
                resourceType: event.resource_type,
                action: event.action,
              },
            },
          });
        } catch (err) {
          console.error(`[workflows] gocardless membership.cancelled emit failed for #${cm.id}:`, err);
        }
      }
      return { status: "processed" };
    });
  }

  return { status: "ignored" };
}
