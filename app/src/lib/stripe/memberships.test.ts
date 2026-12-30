// Run: npm test -- src/lib/stripe/memberships.test.ts
//
// End-to-end tests for Stripe Connect recurring gym membership billing and
// zero-double-bill card migration through the injectable StripeMembershipsAdapter
// seam against a scratch tenant SQLite DB (no localhost HTTP server needed).
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

import type { StripeCustomer, StripeSubscription } from "./api";
import type { StripeMembershipsAdapter } from "./memberships";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("redirect stub");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

interface FakeStripeCall {
  op:
    | "listCustomersByEmail"
    | "createCustomer"
    | "createCheckoutSession"
    | "createSubscription"
    | "getSubscription";
  account: string;
  params?: Record<string, unknown>;
  idempotencyKey?: string;
  email?: string;
  subscriptionId?: string;
}

function createInMemoryStripeAdapter() {
  const calls: FakeStripeCall[] = [];
  let customersByEmail: Record<string, StripeCustomer[]> = {};
  let subscriptionById: Record<string, StripeSubscription> = {};
  let custSeq = 0;
  let sessSeq = 0;
  let subSeq = 0;

  const adapter: StripeMembershipsAdapter = {
    async listCustomersByEmail(account, email) {
      calls.push({ op: "listCustomersByEmail", account, email });
      return { ok: true, data: { data: customersByEmail[email] ?? [] } };
    },
    async createCustomer(account, params, idempotencyKey) {
      calls.push({ op: "createCustomer", account, params, idempotencyKey });
      custSeq++;
      return {
        ok: true,
        data: {
          id: `cus_mock_${custSeq}`,
          email: (params.email as string | undefined) ?? null,
          name: (params.name as string | undefined) ?? null,
        },
      };
    },
    async createCheckoutSession(account, params, idempotencyKey) {
      calls.push({ op: "createCheckoutSession", account, params, idempotencyKey });
      sessSeq++;
      return {
        ok: true,
        data: {
          id: `cs_test_${sessSeq}`,
          url: `https://checkout.stripe.test/c/pay/cs_test_${sessSeq}`,
          mode: (params.mode as string | undefined) ?? null,
        },
      };
    },
    async createSubscription(account, params, idempotencyKey) {
      calls.push({ op: "createSubscription", account, params, idempotencyKey });
      subSeq++;
      const trialEnd = typeof params.trial_end === "number" ? params.trial_end : null;
      return {
        ok: true,
        data: {
          id: `sub_mock_${subSeq}`,
          customer: (params.customer as string | undefined) ?? null,
          status: trialEnd ? "trialing" : "active",
          trial_end: trialEnd,
          current_period_end: trialEnd ?? Math.floor(Date.now() / 1000) + 28 * 86400,
        },
      };
    },
    async getSubscription(account, subscriptionId) {
      calls.push({ op: "getSubscription", account, subscriptionId });
      const found = subscriptionById[subscriptionId];
      if (!found) {
        return { ok: false, error: "No such subscription", status: 404 };
      }
      return { ok: true, data: found };
    },
  };

  return {
    adapter,
    calls,
    setCustomersByEmail(map: Record<string, StripeCustomer[]>) {
      customersByEmail = map;
    },
    setSubscriptions(map: Record<string, StripeSubscription>) {
      subscriptionById = map;
    },
  };
}

(async () => {
  const prevEnv = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    EMAIL_TOKEN_SECRET: process.env.EMAIL_TOKEN_SECRET,
  };

  process.env.STRIPE_SECRET_KEY = "sk_test_membership_unit";
  process.env.EMAIL_TOKEN_SECRET = "test-membership-switch-secret-32chars";

  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { setConnectFeeBps } = requireLocal("../billing/settings") as typeof import("../billing/settings");
  const { removeStripeConnection, saveStripeConnection } = requireLocal("./connection") as typeof import("./connection");
  const { computeMigrationTrialEnd } = requireLocal("./membershipsModel") as typeof import("./membershipsModel");
  const {
    attachStripeSubscriptionForMigratedCustomer,
    createMembershipSwitchCheckout,
    defaultStripeMembershipsAdapter,
    handleMembershipCheckoutCompleted,
    handleMembershipInvoiceFailed,
    handleMembershipInvoicePaid,
    handleMembershipSubscriptionDeleted,
    handleMembershipSubscriptionUpdated,
    membershipSwitchUrl,
    readMembershipSwitchToken,
    signMembershipSwitchToken,
  } = requireLocal("./memberships") as typeof import("./memberships");

  // Default production HTTP adapter exposes the complete seam.
  assert.equal(typeof defaultStripeMembershipsAdapter.listCustomersByEmail, "function");
  assert.equal(typeof defaultStripeMembershipsAdapter.createCustomer, "function");
  assert.equal(typeof defaultStripeMembershipsAdapter.createCheckoutSession, "function");
  assert.equal(typeof defaultStripeMembershipsAdapter.createSubscription, "function");
  assert.equal(typeof defaultStripeMembershipsAdapter.getSubscription, "function");

  const fakeStripe = createInMemoryStripeAdapter();

  const slug = "stripe-memberships-test";
  const dir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Stripe Memberships Test", `tenants/${slug}/${slug}.db`) as { id: number };

  try {
    const h = getTenantDbById(tid);
    const nowMs = Date.parse("2027-01-10T10:00:00Z");

    // ── 1. Token signing, round-trip, tamper & expiry rejection ───────────────
    {
      const tok = signMembershipSwitchToken(tid, 42, nowMs)!;
      assert.ok(tok, "token minted");
      assert.deepEqual(readMembershipSwitchToken(tok, nowMs + 1000), {
        tenantId: tid,
        clientMembershipId: 42,
      });
      const tampered = `${tok.slice(0, -2)}aa`;
      assert.equal(readMembershipSwitchToken(tampered, nowMs + 1000), null, "tampered token rejected");
      assert.equal(
        readMembershipSwitchToken(tok, nowMs + 31 * 24 * 3600 * 1000),
        null,
        "expired token rejected",
      );
      const url = membershipSwitchUrl("https://www.inspire.ie/", tid, 42)!;
      assert.ok(url.startsWith("https://www.inspire.ie/m/"), "clean base url without double slash");
    }

    // Seed clients, plan, and memberships
    const [plan4w] = h
      .insert(schema.membershipPlans)
      .values({
        name: "12 Sessions / 4 Weeks",
        priceCents: 16500,
        billingInterval: "week",
        billingCount: 4,
        unlimitedSessions: false,
        sessionsQuantity: 12,
        forSale: true,
      })
      .returning()
      .all();

    const [alice] = h
      .insert(schema.clients)
      .values({ firstName: "Alice", lastName: "Murphy", email: "alice@example.com", phone: "0871112233" })
      .returning()
      .all();
    const [bob] = h
      .insert(schema.clients)
      .values({ firstName: "Bob", lastName: "Kelly", email: "bob@example.com", phone: "0874445566" })
      .returning()
      .all();
    const [carol] = h
      .insert(schema.clients)
      .values({ firstName: "Carol", lastName: "Byrne", email: "carol@example.com", phone: "0877778899" })
      .returning()
      .all();

    const [cmAlice] = h
      .insert(schema.clientMemberships)
      .values({
        membershipId: plan4w!.id,
        clientId: alice!.id,
        membershipName: plan4w!.name,
        priceCents: 16500,
        status: "active",
        startDate: "2026-12-25",
        nextBillingDate: "2027-01-22", // 12 days after nowMs -> trial_end anchored
        billingInterval: "week",
        billingCount: 4,
      })
      .returning()
      .all();

    const [cmBob] = h
      .insert(schema.clientMemberships)
      .values({
        membershipId: plan4w!.id,
        clientId: bob!.id,
        membershipName: plan4w!.name,
        priceCents: 16500,
        status: "active",
        startDate: "2026-12-14",
        nextBillingDate: "2027-01-11", // <48h after nowMs -> no trial_end
        billingInterval: "week",
        billingCount: 4,
      })
      .returning()
      .all();

    const [cmExpired] = h
      .insert(schema.clientMemberships)
      .values({
        membershipId: plan4w!.id,
        clientId: carol!.id,
        membershipName: plan4w!.name,
        priceCents: 16500,
        status: "expired",
        startDate: "2026-01-01",
        nextBillingDate: null,
        billingInterval: "week",
        billingCount: 4,
      })
      .returning()
      .all();

    // ── 2. Stripe not connected yet -> stripe_not_ready ──────────────────────
    removeStripeConnection(tid);
    {
      const res = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
        stripe: fakeStripe.adapter,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, "stripe_not_ready");
    }

    // Connect a test Stripe account
    const accountId = "acct_test_inspire_1";
    saveStripeConnection(tid, accountId, false, {
      id: accountId,
      charges_enabled: true,
      details_submitted: true,
    });
    setConnectFeeBps(0, tid);

    // ── 3. createMembershipSwitchCheckout: >48h trial_end, 4-week cycle, 0 fee ─
    {
      fakeStripe.calls.length = 0;
      const res = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
        stripe: fakeStripe.adapter,
      });
      assert.equal(res.ok, true, JSON.stringify(res));
      if (res.ok) {
        assert.equal(res.alreadyMigrated, false);
        assert.equal(res.trialEnd, computeMigrationTrialEnd("2027-01-22", nowMs));
        assert.ok(res.url.startsWith("https://checkout.stripe.test/"));
      }

      assert.equal(fakeStripe.calls.length, 3);
      assert.equal(fakeStripe.calls[0]!.op, "listCustomersByEmail");
      assert.equal(fakeStripe.calls[0]!.account, accountId);
      assert.equal(fakeStripe.calls[0]!.email, "alice@example.com");

      assert.equal(fakeStripe.calls[1]!.op, "createCustomer");
      assert.equal(fakeStripe.calls[1]!.params?.email, "alice@example.com");

      const sessCall = fakeStripe.calls[2]!;
      assert.equal(sessCall.op, "createCheckoutSession");
      assert.equal(sessCall.account, accountId);
      assert.equal(sessCall.params?.mode, "subscription");
      assert.equal(sessCall.params?.customer, "cus_mock_1");
      const lineItems = sessCall.params?.line_items as Array<{
        price_data: { currency: string; unit_amount: number; recurring: { interval: string; interval_count: number } };
      }>;
      assert.equal(lineItems[0]!.price_data.currency, "eur");
      assert.equal(lineItems[0]!.price_data.unit_amount, 16500);
      assert.equal(lineItems[0]!.price_data.recurring.interval, "week");
      assert.equal(lineItems[0]!.price_data.recurring.interval_count, 4);
      const subData = sessCall.params?.subscription_data as Record<string, unknown>;
      assert.equal(subData.trial_end, computeMigrationTrialEnd("2027-01-22", nowMs));
      assert.equal(subData.application_fee_percent, undefined, "0 bps omits fee");
      const meta = sessCall.params?.metadata as Record<string, string>;
      assert.equal(meta.kind, "gym_membership");
      assert.equal(meta.client_membership_id, String(cmAlice!.id));

      const refreshed = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(refreshed.stripeCustomerId, "cus_mock_1");
      assert.equal(refreshed.stripeStatus, "pending_setup");
    }

    // Reusing persisted stripeCustomerId skips customer lookup & creation; non-zero bps attaches fee
    {
      setConnectFeeBps(150, tid);
      fakeStripe.calls.length = 0;
      const res = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs: nowMs + 15 * 60 * 1000,
        stripe: fakeStripe.adapter,
      });
      assert.equal(res.ok, true);
      assert.equal(fakeStripe.calls.length, 1, "reuses persisted customer without calling customer endpoints");
      assert.equal(fakeStripe.calls[0]!.params?.customer, "cus_mock_1");
      const subData = fakeStripe.calls[0]!.params?.subscription_data as Record<string, unknown>;
      assert.equal(subData.application_fee_percent, 1.5);
    }

    // <48h nextBillingDate omits trial_end; existing customer found by email is reused
    {
      setConnectFeeBps(0, tid);
      fakeStripe.setCustomersByEmail({
        "bob@example.com": [{ id: "cus_existing_bob", email: "bob@example.com" }],
      });
      fakeStripe.calls.length = 0;
      const res = await createMembershipSwitchCheckout(tid, cmBob!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
        stripe: fakeStripe.adapter,
      });
      assert.equal(res.ok, true);
      if (res.ok) assert.equal(res.trialEnd, null);
      assert.equal(fakeStripe.calls.length, 2, "lookup by email + checkout session, no createCustomer");
      assert.equal(fakeStripe.calls[1]!.params?.customer, "cus_existing_bob");
      const subData = fakeStripe.calls[1]!.params?.subscription_data as Record<string, unknown>;
      assert.equal(subData.trial_end, undefined, "omits trial_end when <48h");
    }

    // Expired membership is rejected
    {
      const res = await createMembershipSwitchCheckout(tid, cmExpired!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
        stripe: fakeStripe.adapter,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, "inactive");
    }

    // ── 4. handleMembershipCheckoutCompleted + idempotency ───────────────────
    {
      const trialEndSec = computeMigrationTrialEnd("2027-01-22", nowMs)!;
      fakeStripe.setSubscriptions({
        sub_alice_1: {
          id: "sub_alice_1",
          customer: "cus_mock_1",
          status: "trialing",
          trial_end: trialEndSec,
          current_period_end: trialEndSec,
        },
      });

      const out1 = await handleMembershipCheckoutCompleted(
        tid,
        accountId,
        {
          id: "cs_test_1",
          mode: "subscription",
          customer: "cus_mock_1",
          subscription: "sub_alice_1",
          payment_status: "no_payment_required",
          amount_total: 0,
          metadata: {
            kind: "gym_membership",
            tenant_id: String(tid),
            client_id: String(alice!.id),
            client_membership_id: String(cmAlice!.id),
          },
        },
        "evt_checkout_1",
        fakeStripe.adapter,
      );
      assert.deepEqual(out1, { status: "processed", clientMembershipId: cmAlice!.id });

      const updated = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(updated.stripeCustomerId, "cus_mock_1");
      assert.equal(updated.stripeSubscriptionId, "sub_alice_1");
      assert.equal(updated.stripeStatus, "trialing");
      assert.ok(updated.billingMigratedAt instanceof Date, "billingMigratedAt stamped");

      // Replaying the same eventId is idempotent
      const out2 = await handleMembershipCheckoutCompleted(
        tid,
        accountId,
        {
          id: "cs_test_1",
          customer: "cus_mock_1",
          subscription: "sub_alice_1",
          metadata: { client_membership_id: String(cmAlice!.id) },
        },
        "evt_checkout_1",
        fakeStripe.adapter,
      );
      assert.deepEqual(out2, { status: "duplicate" });

      // Already-migrated membership now refuses new card-switch checkout
      const again = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
        stripe: fakeStripe.adapter,
      });
      assert.equal(again.ok, false);
      if (!again.ok) assert.equal(again.code, "already_migrated");
    }

    // ── 5. handleMembershipInvoicePaid: EUR 0 trial vs EUR 165 renewal ───────
    {
      const nextPeriodEndSec = Math.floor(Date.parse("2027-02-19T09:00:00Z") / 1000);

      // EUR 0 trial invoice: NO payment row written
      const zeroOut = await handleMembershipInvoicePaid(
        tid,
        accountId,
        {
          id: "in_trial_0",
          subscription: "sub_alice_1",
          amount_paid: 0,
          currency: "eur",
          status: "paid",
          billing_reason: "subscription_create",
          lines: { data: [{ period: { end: computeMigrationTrialEnd("2027-01-22", nowMs)! } }] },
        },
        "evt_inv_trial_0",
        fakeStripe.adapter,
      );
      assert.deepEqual(zeroOut, {
        status: "processed",
        clientMembershipId: cmAlice!.id,
        recordedPayment: false,
      });
      const paysAfterZero = h
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.clientId, alice!.id))
        .all();
      assert.equal(paysAfterZero.length, 0, "EUR 0 trial invoice creates zero payment rows");

      // Paid EUR 165 renewal invoice (using Stripe 2025+ parent.subscription_details)
      const paidOut = await handleMembershipInvoicePaid(
        tid,
        accountId,
        {
          id: "in_renew_165",
          subscription: null,
          parent: { subscription_details: { subscription: "sub_alice_1" } },
          amount_paid: 16500,
          currency: "eur",
          status: "paid",
          billing_reason: "subscription_cycle",
          lines: { data: [{ period: { end: nextPeriodEndSec } }] },
        },
        "evt_inv_paid_1",
        fakeStripe.adapter,
      );
      assert.deepEqual(paidOut, {
        status: "processed",
        clientMembershipId: cmAlice!.id,
        recordedPayment: true,
      });

      const pays = h
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.clientId, alice!.id))
        .all();
      assert.equal(pays.length, 1, "one card payment row recorded via recordMoney");
      assert.equal(pays[0]!.paymentMethod, "card");
      assert.equal(pays[0]!.amountEur, 165);
      assert.equal(pays[0]!.notes, "Membership: 12 Sessions / 4 Weeks (Stripe in_renew_165)");

      const refreshedAlice = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(refreshedAlice.stripeStatus, "active");
      assert.equal(refreshedAlice.nextBillingDate, "2027-02-19");

      // Replaying same eventId does NOT double-insert payment
      const replay = await handleMembershipInvoicePaid(
        tid,
        accountId,
        {
          id: "in_renew_165",
          subscription: "sub_alice_1",
          amount_paid: 16500,
          currency: "eur",
          status: "paid",
        },
        "evt_inv_paid_1",
        fakeStripe.adapter,
      );
      assert.deepEqual(replay, { status: "duplicate" });
      assert.equal(
        h.select().from(schema.payments).where(eq(schema.payments.clientId, alice!.id)).all().length,
        1,
        "replay never writes a second payment row",
      );
    }

    // ── 6. Invoice failed, past_due recovery, subscription lifecycle, deleted ─
    {
      const failOut = await handleMembershipInvoiceFailed(
        tid,
        { id: "in_fail_1", subscription: "sub_alice_1", amount_due: 16500 },
        "evt_inv_fail_1",
      );
      assert.deepEqual(failOut, { status: "processed", clientMembershipId: cmAlice!.id });
      assert.equal(
        h.select().from(schema.clientMemberships).where(eq(schema.clientMemberships.id, cmAlice!.id)).get()!.stripeStatus,
        "past_due",
      );

      // A past_due Stripe subscription holds an open obligation, so switch checkout is
      // blocked to prevent creating a duplicate second subscription during Stripe retries.
      const pastDueCheckout = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
        stripe: fakeStripe.adapter,
      });
      assert.equal(pastDueCheckout.ok, false, "past_due Stripe membership blocks duplicate card-switch checkout");
      if (!pastDueCheckout.ok) assert.equal(pastDueCheckout.code, "past_due");

      // cancel_at_period_end -> ending
      const endSec = Math.floor(Date.parse("2027-03-19T09:00:00Z") / 1000);
      const endingOut = await handleMembershipSubscriptionUpdated(
        tid,
        { id: "sub_alice_1", status: "active", cancel_at_period_end: true, current_period_end: endSec },
        "evt_sub_ending_1",
      );
      assert.deepEqual(endingOut, { status: "processed", clientMembershipId: cmAlice!.id });
      const endingRow = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(endingRow.status, "ending");
      assert.equal(endingRow.endDate, "2027-03-19");

      // pause_collection -> frozen
      const resumeSec = Math.floor(Date.parse("2027-04-01T09:00:00Z") / 1000);
      const frozenOut = await handleMembershipSubscriptionUpdated(
        tid,
        {
          id: "sub_alice_1",
          status: "active",
          cancel_at_period_end: false,
          pause_collection: { behavior: "keep_as_draft", resumes_at: resumeSec },
        },
        "evt_sub_frozen_1",
      );
      assert.deepEqual(frozenOut, { status: "processed", clientMembershipId: cmAlice!.id });
      const frozenRow = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(frozenRow.status, "frozen");
      assert.equal(frozenRow.nextBillingDate, "2027-04-01");

      // Paid invoice while frozen unfreezes via canonical transition and clears stale endDate.
      const unfreezeViaPaid = await handleMembershipInvoicePaid(
        tid,
        accountId,
        {
          id: "in_unfreeze_0",
          subscription: "sub_alice_1",
          amount_paid: 0,
          currency: "eur",
          status: "paid",
          lines: { data: [{ period: { end: Math.floor(Date.parse("2027-04-29T09:00:00Z") / 1000) } }] },
        },
        "evt_inv_unfreeze_1",
        fakeStripe.adapter,
      );
      assert.deepEqual(unfreezeViaPaid, {
        status: "processed",
        clientMembershipId: cmAlice!.id,
        recordedPayment: false,
      });
      const unfrozenRow = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(unfrozenRow.status, "active");
      assert.equal(unfrozenRow.endDate, null, "unfreezing clears stale endDate");
      assert.equal(unfrozenRow.nextBillingDate, "2027-04-29");

      // Re-freeze and unpause via subscription.updated -> active again with null endDate.
      await handleMembershipSubscriptionUpdated(
        tid,
        {
          id: "sub_alice_1",
          status: "active",
          cancel_at_period_end: false,
          pause_collection: { behavior: "keep_as_draft", resumes_at: resumeSec },
        },
        "evt_sub_frozen_2",
      );
      const activeOut = await handleMembershipSubscriptionUpdated(
        tid,
        {
          id: "sub_alice_1",
          status: "active",
          cancel_at_period_end: false,
          pause_collection: null,
          current_period_end: Math.floor(Date.parse("2027-05-27T09:00:00Z") / 1000),
        },
        "evt_sub_active_1",
      );
      assert.deepEqual(activeOut, { status: "processed", clientMembershipId: cmAlice!.id });
      const activeRow = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(activeRow.status, "active");
      assert.equal(activeRow.endDate, null);
      assert.equal(activeRow.nextBillingDate, "2027-05-27");

      // Deleted -> cancelled + endedAt
      const delOut = await handleMembershipSubscriptionDeleted(
        tid,
        { id: "sub_alice_1", status: "canceled" },
        "evt_sub_del_1",
      );
      assert.deepEqual(delOut, { status: "processed", clientMembershipId: cmAlice!.id });
      const delRow = h
        .select()
        .from(schema.clientMemberships)
        .where(eq(schema.clientMemberships.id, cmAlice!.id))
        .get()!;
      assert.equal(delRow.status, "cancelled");
      assert.equal(delRow.stripeStatus, "canceled");
      assert.ok(delRow.endedAt instanceof Date);
    }

    // ── 7. Path A helper: attachStripeSubscriptionForMigratedCustomer ────────
    {
      const [cmPathA] = h
        .insert(schema.clientMemberships)
        .values({
          membershipId: plan4w!.id,
          clientId: bob!.id,
          membershipName: plan4w!.name,
          priceCents: 16500,
          status: "active",
          startDate: "2026-12-25",
          nextBillingDate: "2027-01-25",
          billingInterval: "week",
          billingCount: 4,
        })
        .returning()
        .all();

      fakeStripe.calls.length = 0;
      const attached = await attachStripeSubscriptionForMigratedCustomer(
        tid,
        cmPathA!.id,
        "cus_pan_migrated_99",
        nowMs,
        fakeStripe.adapter,
      );
      assert.equal(attached.ok, true, JSON.stringify(attached));
      if (attached.ok) {
        assert.equal(attached.subscriptionId, "sub_mock_1");
        assert.equal(attached.status, "trialing");
        assert.equal(attached.trialEnd, computeMigrationTrialEnd("2027-01-25", nowMs));
      }
      assert.equal(fakeStripe.calls.length, 1);
      assert.equal(fakeStripe.calls[0]!.op, "createSubscription");
      assert.equal(fakeStripe.calls[0]!.params?.customer, "cus_pan_migrated_99");
      assert.equal(
        fakeStripe.calls[0]!.params?.trial_end,
        computeMigrationTrialEnd("2027-01-25", nowMs),
      );

      const rowA = runWithTenant(tid, () =>
        h.select().from(schema.clientMemberships).where(eq(schema.clientMemberships.id, cmPathA!.id)).get()!,
      );
      assert.equal(rowA.stripeCustomerId, "cus_pan_migrated_99");
      assert.equal(rowA.stripeSubscriptionId, "sub_mock_1");
      assert.equal(rowA.stripeStatus, "trialing");
      assert.ok(rowA.billingMigratedAt instanceof Date);
    }

    console.log("stripe/memberships: token, checkout, trial_end, fees, webhooks, idempotency, Path A; all passed.");
  } finally {
    removeStripeConnection(tid);
    controlSqlite.prepare("DELETE FROM platform_settings WHERE key = ?").run(`connect_fee_bps_tenant_${tid}`);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(dir, { recursive: true, force: true });
    if (prevEnv.STRIPE_SECRET_KEY === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevEnv.STRIPE_SECRET_KEY;
    if (prevEnv.EMAIL_TOKEN_SECRET === undefined) delete process.env.EMAIL_TOKEN_SECRET;
    else process.env.EMAIL_TOKEN_SECRET = prevEnv.EMAIL_TOKEN_SECRET;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
