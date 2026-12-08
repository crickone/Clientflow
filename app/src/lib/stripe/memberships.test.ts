// Run: npm test -- src/lib/stripe/memberships.test.ts
//
// End-to-end tests for Stripe Connect recurring gym membership billing and
// zero-double-bill card migration using a local mock Stripe HTTP server and a
// scratch tenant SQLite DB.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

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

interface CapturedReq {
  method: string;
  path: string;
  query: URLSearchParams;
  account: string | undefined;
  idempotencyKey: string | undefined;
  body: URLSearchParams;
}

(async () => {
  const prevEnv = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_API_BASE: process.env.STRIPE_API_BASE,
    EMAIL_TOKEN_SECRET: process.env.EMAIL_TOKEN_SECRET,
  };

  const requests: CapturedReq[] = [];
  let mockCustomersByEmail: Record<string, Array<{ id: string; email: string }>> = {};
  let mockSubscriptionById: Record<string, Record<string, unknown>> = {};
  let custSeq = 0;
  let sessSeq = 0;
  let subSeq = 0;

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const rec: CapturedReq = {
        method: req.method || "GET",
        path: url.pathname,
        query: url.searchParams,
        account: req.headers["stripe-account"] as string | undefined,
        idempotencyKey: req.headers["idempotency-key"] as string | undefined,
        body: new URLSearchParams(rawBody),
      };
      requests.push(rec);

      res.setHeader("content-type", "application/json");
      if (rec.method === "GET" && rec.path === "/v1/customers") {
        const email = rec.query.get("email") || "";
        res.end(JSON.stringify({ data: mockCustomersByEmail[email] ?? [] }));
        return;
      }
      if (rec.method === "POST" && rec.path === "/v1/customers") {
        custSeq++;
        res.end(
          JSON.stringify({
            id: `cus_mock_${custSeq}`,
            email: rec.body.get("email"),
            name: rec.body.get("name"),
          }),
        );
        return;
      }
      if (rec.method === "POST" && rec.path === "/v1/checkout/sessions") {
        sessSeq++;
        res.end(
          JSON.stringify({
            id: `cs_test_${sessSeq}`,
            url: `https://checkout.stripe.test/c/pay/cs_test_${sessSeq}`,
            mode: rec.body.get("mode"),
          }),
        );
        return;
      }
      if (rec.method === "POST" && rec.path === "/v1/subscriptions") {
        subSeq++;
        const trialEnd = rec.body.get("trial_end");
        res.end(
          JSON.stringify({
            id: `sub_mock_${subSeq}`,
            customer: rec.body.get("customer"),
            status: trialEnd ? "trialing" : "active",
            trial_end: trialEnd ? Number(trialEnd) : null,
            current_period_end: trialEnd ? Number(trialEnd) : Math.floor(Date.now() / 1000) + 28 * 86400,
          }),
        );
        return;
      }
      if (rec.method === "GET" && rec.path.startsWith("/v1/subscriptions/")) {
        const id = decodeURIComponent(rec.path.slice("/v1/subscriptions/".length));
        const found = mockSubscriptionById[id];
        if (found) {
          res.end(JSON.stringify(found));
        } else {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: { message: "No such subscription" } }));
        }
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: `Unhandled mock route ${rec.method} ${rec.path}` } }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  process.env.STRIPE_API_BASE = `http://127.0.0.1:${addr.port}`;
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
    handleMembershipCheckoutCompleted,
    handleMembershipInvoiceFailed,
    handleMembershipInvoicePaid,
    handleMembershipSubscriptionDeleted,
    handleMembershipSubscriptionUpdated,
    membershipSwitchUrl,
    readMembershipSwitchToken,
    signMembershipSwitchToken,
  } = requireLocal("./memberships") as typeof import("./memberships");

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
      requests.length = 0;
      const res = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
      });
      assert.equal(res.ok, true, JSON.stringify(res));
      if (res.ok) {
        assert.equal(res.alreadyMigrated, false);
        assert.equal(res.trialEnd, computeMigrationTrialEnd("2027-01-22", nowMs));
        assert.ok(res.url.startsWith("https://checkout.stripe.test/"));
      }

      // Should have listed by email, created customer, and created checkout session
      assert.equal(requests.length, 3);
      assert.equal(requests[0]!.path, "/v1/customers");
      assert.equal(requests[0]!.method, "GET");
      assert.equal(requests[0]!.account, accountId);

      assert.equal(requests[1]!.path, "/v1/customers");
      assert.equal(requests[1]!.method, "POST");
      assert.equal(requests[1]!.body.get("email"), "alice@example.com");

      const sessReq = requests[2]!;
      assert.equal(sessReq.path, "/v1/checkout/sessions");
      assert.equal(sessReq.account, accountId);
      assert.equal(sessReq.body.get("mode"), "subscription");
      assert.equal(sessReq.body.get("customer"), "cus_mock_1");
      assert.equal(sessReq.body.get("line_items[0][price_data][currency]"), "eur");
      assert.equal(sessReq.body.get("line_items[0][price_data][unit_amount]"), "16500");
      assert.equal(sessReq.body.get("line_items[0][price_data][recurring][interval]"), "week");
      assert.equal(sessReq.body.get("line_items[0][price_data][recurring][interval_count]"), "4");
      assert.equal(
        sessReq.body.get("subscription_data[trial_end]"),
        String(computeMigrationTrialEnd("2027-01-22", nowMs)),
      );
      assert.equal(sessReq.body.get("subscription_data[application_fee_percent]"), null, "0 bps omits fee");
      assert.equal(sessReq.body.get("metadata[kind]"), "gym_membership");
      assert.equal(sessReq.body.get("metadata[client_membership_id]"), String(cmAlice!.id));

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
      requests.length = 0;
      const res = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs: nowMs + 15 * 60 * 1000,
      });
      assert.equal(res.ok, true);
      assert.equal(requests.length, 1, "reuses persisted customer without calling /v1/customers");
      assert.equal(requests[0]!.body.get("customer"), "cus_mock_1");
      assert.equal(requests[0]!.body.get("subscription_data[application_fee_percent]"), "1.5");
    }

    // <48h nextBillingDate omits trial_end; existing customer found by email is reused
    {
      setConnectFeeBps(0, tid);
      mockCustomersByEmail = { "bob@example.com": [{ id: "cus_existing_bob", email: "bob@example.com" }] };
      requests.length = 0;
      const res = await createMembershipSwitchCheckout(tid, cmBob!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
      });
      assert.equal(res.ok, true);
      if (res.ok) assert.equal(res.trialEnd, null);
      assert.equal(requests.length, 2, "lookup by email + checkout session, no createCustomer");
      assert.equal(requests[1]!.body.get("customer"), "cus_existing_bob");
      assert.equal(requests[1]!.body.get("subscription_data[trial_end]"), null, "omits trial_end when <48h");
    }

    // Expired membership is rejected
    {
      const res = await createMembershipSwitchCheckout(tid, cmExpired!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, "inactive");
    }

    // ── 4. handleMembershipCheckoutCompleted + idempotency ───────────────────
    {
      const trialEndSec = computeMigrationTrialEnd("2027-01-22", nowMs)!;
      mockSubscriptionById = {
        sub_alice_1: {
          id: "sub_alice_1",
          customer: "cus_mock_1",
          status: "trialing",
          trial_end: trialEndSec,
          current_period_end: trialEndSec,
        },
      };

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
      );
      assert.deepEqual(out2, { status: "duplicate" });

      // Already-migrated membership now refuses new card-switch checkout
      const again = await createMembershipSwitchCheckout(tid, cmAlice!.id, {
        successUrl: "https://www.inspire.ie/m/t?done=1",
        cancelUrl: "https://www.inspire.ie/m/t?cancelled=1",
        nowMs,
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
      );
      assert.deepEqual(replay, { status: "duplicate" });
      assert.equal(
        h.select().from(schema.payments).where(eq(schema.payments.clientId, alice!.id)).all().length,
        1,
        "replay never writes a second payment row",
      );
    }

    // ── 6. Invoice failed, subscription updated (ending/frozen/active), deleted ─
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

      // Unpause -> active again
      const activeOut = await handleMembershipSubscriptionUpdated(
        tid,
        {
          id: "sub_alice_1",
          status: "active",
          cancel_at_period_end: false,
          pause_collection: null,
          current_period_end: Math.floor(Date.parse("2027-04-29T09:00:00Z") / 1000),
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
      assert.equal(activeRow.nextBillingDate, "2027-04-29");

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

      requests.length = 0;
      const attached = await attachStripeSubscriptionForMigratedCustomer(
        tid,
        cmPathA!.id,
        "cus_pan_migrated_99",
        nowMs,
      );
      assert.equal(attached.ok, true, JSON.stringify(attached));
      if (attached.ok) {
        assert.equal(attached.subscriptionId, "sub_mock_1");
        assert.equal(attached.status, "trialing");
        assert.equal(attached.trialEnd, computeMigrationTrialEnd("2027-01-25", nowMs));
      }
      assert.equal(requests.length, 1);
      assert.equal(requests[0]!.path, "/v1/subscriptions");
      assert.equal(requests[0]!.body.get("customer"), "cus_pan_migrated_99");
      assert.equal(
        requests[0]!.body.get("trial_end"),
        String(computeMigrationTrialEnd("2027-01-25", nowMs)),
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevEnv.STRIPE_SECRET_KEY === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevEnv.STRIPE_SECRET_KEY;
    if (prevEnv.STRIPE_API_BASE === undefined) delete process.env.STRIPE_API_BASE;
    else process.env.STRIPE_API_BASE = prevEnv.STRIPE_API_BASE;
    if (prevEnv.EMAIL_TOKEN_SECRET === undefined) delete process.env.EMAIL_TOKEN_SECRET;
    else process.env.EMAIL_TOKEN_SECRET = prevEnv.EMAIL_TOKEN_SECRET;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
