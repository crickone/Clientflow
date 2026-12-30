// Run: npm test -- src/lib/gocardless/memberships.test.ts
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { GoCardlessMembershipsAdapter } from "./memberships";

const requireLocal = createRequire(import.meta.url);

// Provide ephemeral test secrets before loading token crypto / signed tokens
if (!process.env.SESSION_SECRET) process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef";
process.env.GOCARDLESS_CLIENT_ID = "gc_client_test";
process.env.GOCARDLESS_CLIENT_SECRET = "gc_secret_test";
process.env.GOCARDLESS_ENV = "sandbox";

const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
const { db, schema } = requireLocal("../db") as typeof import("../db");
const { REGION_PRESETS } = requireLocal("../locale/region") as typeof import("../locale/region");
const { saveTenantRegion } = requireLocal("../locale/regionStore") as typeof import("../locale/regionStore");
const {
  getGoCardlessConnection,
  removeGoCardlessConnection,
  saveGoCardlessConnection,
  tenantForGoCardlessOrg,
} = requireLocal("./connection") as typeof import("./connection");
const {
  finalizeDirectDebitMandate,
  processGoCardlessWebhookEvent,
  readDirectDebitSetupToken,
  signDirectDebitSetupToken,
  startDirectDebitSetupFlow,
} = requireLocal("./memberships") as typeof import("./memberships");

const s = h.makeScratchTenant("gocardless-memberships-test");

(async () => {
  try {
    // 1. Save encrypted GoCardless sandbox connection in control DB
    const orgId = `OR_TEST_${Date.now()}`;
    saveGoCardlessConnection({
      tenantId: s.tid,
      organisationId: orgId,
      accessToken: "sandbox_token_secret_abc",
      environment: "sandbox",
      email: "owner@testgym.ie",
      creditor: {
        id: "CR001",
        name: "Test Performance Gym",
        verification_status: "successful",
        scheme_identifiers: [{ scheme: "sepa_core", status: "active" }],
      },
    });

    const conn = getGoCardlessConnection(s.tid);
    assert.ok(conn, "connection saved and loaded");
    assert.equal(conn.creditorName, "Test Performance Gym");
    assert.deepEqual(conn.schemes, ["sepa_core"]);
    assert.equal(tenantForGoCardlessOrg(orgId), s.tid, "webhook org maps strictly to owning tenant");

    // 2. Create a client + active monthly membership anchored to future renewal date
    let cmId = 0;
    let clientId = 0;
    runWithTenant(s.tid, () => {
      clientId = db
        .insert(schema.clients)
        .values({ firstName: "Niamh", lastName: "Byrne", email: "niamh@example.ie", phone: "+353871112233" })
        .returning({ id: schema.clients.id })
        .get().id;
      const planId = db
        .insert(schema.membershipPlans)
        .values({
          name: "Unlimited SGPT",
          priceCents: 14900,
          billingInterval: "month",
          billingCount: 1,
          unlimitedSessions: true,
          sessionsQuantity: 0,
        })
        .returning({ id: schema.membershipPlans.id })
        .get().id;
      cmId = db
        .insert(schema.clientMemberships)
        .values({
          membershipId: planId,
          clientId,
          membershipName: "Unlimited SGPT",
          priceCents: 14900,
          status: "active",
          startDate: "2026-12-01",
          nextBillingDate: "2027-02-01",
        })
        .returning({ id: schema.clientMemberships.id })
        .get().id;
    });

    // 3. Token round-trip
    const token = signDirectDebitSetupToken(s.tid, cmId);
    assert.ok(token, "signed DD token created");
    assert.deepEqual(readDirectDebitSetupToken(token!), { tenantId: s.tid, clientMembershipId: cmId });

    // 4. Fake GoCardless API adapter
    let subCalls = 0;
    let capturedStartDate: string | null | undefined;
    const fakeAdapter: GoCardlessMembershipsAdapter = {
      createBillingRequest: async () => ({
        ok: true,
        data: { id: "BRQ_100", status: "ready_to_fulfil" },
      }),
      createBillingRequestFlow: async () => ({
        ok: true,
        data: { id: "BRF_100", authorisation_url: "https://pay-sandbox.gocardless.com/flow/BRF_100" },
      }),
      getBillingRequest: async () => ({
        ok: true,
        data: {
          id: "BRQ_100",
          status: "fulfilled",
          links: { customer: "CU_100", mandate_request_mandate: "MD_100" },
        },
      }),
      createGoCardlessSubscription: async (_env, _tok, opts) => {
        subCalls++;
        capturedStartDate = opts.startDate;
        return {
          ok: true,
          data: {
            id: "SB_100",
            status: "active",
            amount: opts.amountCents,
            currency: opts.currency,
            upcoming_payments: [{ charge_date: "2027-02-01", amount: opts.amountCents }],
          },
        };
      },
      getGoCardlessPayment: async () => ({
        ok: true,
        data: {
          id: "PM_200",
          amount: 14900,
          currency: "EUR",
          charge_date: "2027-02-01",
          status: "confirmed",
          links: { mandate: "MD_100", subscription: "SB_100" },
        },
      }),
    };

    // 5. Start hosted Direct Debit flow
    const started = await startDirectDebitSetupFlow(
      s.tid,
      cmId,
      { redirectUri: "https://app.example.ie/dd/tok?done=1", exitUri: "https://app.example.ie/dd/tok?cancelled=1" },
      { adapter: fakeAdapter },
    );
    assert.equal(started.ok, true);
    if (started.ok) {
      assert.equal(started.billingRequestId, "BRQ_100");
      assert.ok(started.authorisationUrl.includes("BRF_100"));
    }

    // 6. Complete return -> creates subscription anchored to 2027-02-01 (no double-billing)
    const done1 = await finalizeDirectDebitMandate(s.tid, cmId, { adapter: fakeAdapter });
    assert.equal(done1.ok, true);
    if (done1.ok) {
      assert.equal(done1.subscriptionId, "SB_100");
      assert.equal(done1.mandateId, "MD_100");
    }
    assert.equal(subCalls, 1);
    assert.equal(capturedStartDate, "2027-02-01", "subscription start date honours nextBillingDate");

    // Repeat call is idempotent (does not create second subscription)
    const done2 = await finalizeDirectDebitMandate(s.tid, cmId, { adapter: fakeAdapter });
    assert.equal(done2.ok, true);
    assert.equal(subCalls, 1, "idempotent finalize creates subscription only once");

    // 7. Webhook: payments.confirmed records payment + advances nextBillingDate to 2027-03-01
    const w1 = await processGoCardlessWebhookEvent(
      s.tid,
      {
        id: "EV_CONFIRM_1",
        resource_type: "payments",
        action: "confirmed",
        links: { organisation: orgId, payment: "PM_200", subscription: "SB_100" },
      },
      fakeAdapter,
    );
    assert.equal(w1.status, "processed");

    // Duplicate payments.paid_out for same PM_200 must dedupe cleanly
    const w2 = await processGoCardlessWebhookEvent(
      s.tid,
      {
        id: "EV_PAIDOUT_2",
        resource_type: "payments",
        action: "paid_out",
        links: { organisation: orgId, payment: "PM_200", subscription: "SB_100" },
      },
      fakeAdapter,
    );
    assert.equal(w2.status, "duplicate", "paid_out for already-confirmed payment dedupes cleanly");

    runWithTenant(s.tid, () => {
      const row = db.select().from(schema.clientMemberships).all().find((r) => r.id === cmId)!;
      assert.equal(row.nextBillingDate, "2027-03-01", "nextBillingDate advanced by 1 month");
      assert.equal(row.gocardlessStatus, "active");
      const pays = db.select().from(schema.payments).all();
      assert.equal(pays.length, 1, "exactly one renewal payment recorded");
      assert.equal(pays[0]!.paymentMethod, "bank_transfer");
      assert.equal(pays[0]!.amountEur, 149);
    });

    // 8. Webhook: payments.failed marks Direct Debit past_due (keeps membership active, blocks duplicate setup)
    const wFail = await processGoCardlessWebhookEvent(
      s.tid,
      {
        id: "EV_FAIL_3",
        resource_type: "payments",
        action: "failed",
        links: { organisation: orgId, payment: "PM_200", subscription: "SB_100" },
        details: { description: "Insufficient funds" },
      },
      fakeAdapter,
    );
    assert.equal(wFail.status, "processed");
    runWithTenant(s.tid, () => {
      const row = db.select().from(schema.clientMemberships).all().find((r) => r.id === cmId)!;
      assert.equal(row.status, "active", "single failed payment keeps membership active while past_due");
      assert.equal(row.gocardlessStatus, "past_due");
    });

    const pastDueBlocked = await startDirectDebitSetupFlow(
      s.tid,
      cmId,
      { redirectUri: "https://app.example.ie/dd/tok?done=1", exitUri: "https://app.example.ie/dd/tok?cancelled=1" },
      { adapter: fakeAdapter },
    );
    assert.equal(pastDueBlocked.ok, false, "past_due membership blocked from opening a second subscription");
    if (!pastDueBlocked.ok) assert.equal(pastDueBlocked.code, "past_due");

    // 9. Webhook: mandates.cancelled transitions membership status to cancelled (matching Stripe)
    const wCancel = await processGoCardlessWebhookEvent(
      s.tid,
      {
        id: "EV_CANCEL_4",
        resource_type: "mandates",
        action: "cancelled",
        links: { organisation: orgId, mandate: "MD_100" },
      },
      fakeAdapter,
    );
    assert.equal(wCancel.status, "processed");
    runWithTenant(s.tid, () => {
      const row = db.select().from(schema.clientMemberships).all().find((r) => r.id === cmId)!;
      assert.equal(row.gocardlessStatus, "cancelled");
      assert.equal(row.status, "cancelled", "cancelled Direct Debit mandate cancels membership (matches Stripe)");
      assert.ok(row.endedAt instanceof Date, "endedAt stamped via canonical Member standing transition");
    });

    // 10. UK region tenant automatically gets GBP + Bacs scheme on GoCardless
    let ukCapturedScheme = "";
    let ukCapturedCurrency = "";
    let ukSubCurrency = "";
    runWithTenant(s.tid, () => {
      saveTenantRegion(REGION_PRESETS.UK);
    });
    let ukCmId = 0;
    runWithTenant(s.tid, () => {
      ukCmId = db
        .insert(schema.clientMemberships)
        .values({
          clientId,
          membershipName: "UK Unlimited",
          priceCents: 12900,
          status: "active",
          startDate: "2026-12-01",
          nextBillingDate: "2027-02-01",
        })
        .returning({ id: schema.clientMemberships.id })
        .get().id;
    });
    const ukAdapter: GoCardlessMembershipsAdapter = {
      ...fakeAdapter,
      createBillingRequest: async (_env, _tok, opts) => {
        ukCapturedScheme = opts.scheme;
        ukCapturedCurrency = opts.currency;
        return { ok: true, data: { id: "BRQ_UK_1", status: "ready_to_fulfil" } };
      },
      createGoCardlessSubscription: async (_env, _tok, opts) => {
        ukSubCurrency = opts.currency;
        return {
          ok: true,
          data: { id: "SB_UK_1", status: "active", amount: opts.amountCents, currency: opts.currency },
        };
      },
    };
    const ukStart = await startDirectDebitSetupFlow(
      s.tid,
      ukCmId,
      { redirectUri: "https://app.example.co.uk/dd/tok?done=1", exitUri: "https://app.example.co.uk/dd/tok?cancelled=1" },
      { adapter: ukAdapter },
    );
    assert.equal(ukStart.ok, true);
    assert.equal(ukCapturedScheme, "bacs", "UK tenant defaults to Bacs Direct Debit scheme");
    assert.equal(ukCapturedCurrency, "GBP", "UK tenant defaults to GBP currency");
    const ukDone = await finalizeDirectDebitMandate(s.tid, ukCmId, { adapter: ukAdapter });
    assert.equal(ukDone.ok, true);
    assert.equal(ukSubCurrency, "GBP", "UK subscription created in GBP");

    console.log("gocardless/memberships.test.ts: all checks passed.");
  } finally {
    removeGoCardlessConnection(s.tid);
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
