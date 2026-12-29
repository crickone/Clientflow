import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import {
  clientMemberships,
  clients,
  membershipBillingEvents,
  membershipPlans,
} from "@/lib/db/schema";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { addInterval, membershipCycle } from "@/lib/membershipsModel";
import {
  DEFAULT_BILLING_CYCLE,
  transitionClientMembershipStatus,
} from "@/lib/memberships/standing";
import { recordMoney } from "@/lib/money/record";
import { logActivity } from "@/lib/queries";
import { readTokenPayload, signTokenPayload } from "@/lib/signedToken";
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
  if (explicit) return explicit.toUpperCase();
  try {
    return getTenantRegionFor(tenantId).currency.toUpperCase();
  } catch {
    return "EUR";
  }
}

export const DIRECT_DEBIT_SETUP_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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

// ── Signed `/dd/<token>` Direct Debit setup tokens ───────────────────────────

export function signDirectDebitSetupToken(
  tenantId: number,
  clientMembershipId: number,
  nowMs = Date.now(),
): string | null {
  return signTokenPayload({
    k: "gc-dd-setup",
    t: tenantId,
    m: clientMembershipId,
    e: nowMs + DIRECT_DEBIT_SETUP_TTL_MS,
  });
}

export function readDirectDebitSetupToken(
  token: string,
  nowMs = Date.now(),
): { tenantId: number; clientMembershipId: number } | null {
  const p = readTokenPayload(token);
  if (!p || p.k !== "gc-dd-setup") return null;
  const t = Number(p.t);
  const m = Number(p.m);
  const e = Number(p.e);
  if (
    !Number.isInteger(t) ||
    t <= 0 ||
    !Number.isInteger(m) ||
    m <= 0 ||
    !Number.isFinite(e) ||
    e < nowMs
  ) {
    return null;
  }
  return { tenantId: t, clientMembershipId: m };
}

export function directDebitSetupUrl(
  baseUrl: string,
  tenantId: number,
  clientMembershipId: number,
): string | null {
  const token = signDirectDebitSetupToken(tenantId, clientMembershipId);
  if (!token) return null;
  return `${baseUrl.replace(/\/+$/, "")}/dd/${encodeURIComponent(token)}`;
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
    if (row.status !== "active" && row.status !== "frozen") {
      return {
        ok: false,
        code: "inactive",
        error: "This membership is no longer active.",
      };
    }
    if (isActiveOnGoCardless(row)) {
      return {
        ok: false,
        code: "already_active",
        error: "Direct Debit is already active on this membership.",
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

function claimGcEvent(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: {
    eventId: string;
    refId?: string | null;
    clientMembershipId: number | null;
    eventType: string;
    amountCents?: number;
    status: string;
  },
): boolean {
  const res = tx
    .insert(membershipBillingEvents)
    .values({
      stripeEventId: `gc:${input.eventId}`,
      stripeInvoiceId: input.refId ?? null,
      clientMembershipId: input.clientMembershipId,
      eventType: input.eventType,
      amountCents: input.amountCents ?? 0,
      status: input.status,
    })
    .onConflictDoNothing({ target: membershipBillingEvents.stripeEventId })
    .run();
  return res.changes === 1;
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
          !claimGcEvent(tx, {
            eventId: `payment:${payment.id}`,
            refId: payment.id,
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
        });
        tx.update(clientMemberships)
          .set({ gocardlessStatus: "active" })
          .where(eq(clientMemberships.id, cm.id))
          .run();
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
          !claimGcEvent(tx, {
            eventId: event.id,
            refId: paymentId,
            clientMembershipId: cm.id,
            eventType,
            amountCents: fetched.ok ? fetched.data.amount : cm.priceCents,
            status: "past_due",
          })
        ) {
          return false;
        }
        tx.update(clientMemberships)
          .set({ gocardlessStatus: "past_due" })
          .where(eq(clientMemberships.id, cm.id))
          .run();
        return true;
      });
      if (!claimed) return { status: "duplicate" };

      await logActivity(
        "membership.gocardless_payment_failed",
        `Direct Debit payment failed for ${cm.membershipName} (${event.details?.description ?? event.action})`,
        { clientId: cm.clientId, clientMembershipId: cm.id, paymentId },
      );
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
          !claimGcEvent(tx, {
            eventId: event.id,
            refId: subId ?? mandateId,
            clientMembershipId: cm.id,
            eventType,
            amountCents: 0,
            status: event.action,
          })
        ) {
          return false;
        }
        tx.update(clientMemberships)
          .set({ gocardlessStatus: event.action === "failed" ? "failed" : "cancelled" })
          .where(eq(clientMemberships.id, cm.id))
          .run();
        return true;
      });
      if (!claimed) return { status: "duplicate" };

      await logActivity(
        "membership.gocardless_cancelled",
        `Direct Debit ${event.resource_type.slice(0, -1)} ${event.action} for ${cm.membershipName}`,
        { clientId: cm.clientId, clientMembershipId: cm.id },
      );
      return { status: "processed" };
    });
  }

  return { status: "ignored" };
}
