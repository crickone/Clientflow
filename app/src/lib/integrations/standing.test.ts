// Run: npm test -- src/lib/integrations/standing.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("redirect() stub called in a test");
      },
      notFound: () => {
        throw new Error("notFound() stub called in a test");
      },
    };
  }
  if (request === "next/headers") {
    return {
      cookies: () => {
        throw new Error("no request scope");
      },
      headers: () => {
        throw new Error("no request scope");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = requireLocal(
    "../adonisMap/testSupport",
  ) as typeof import("../adonisMap/testSupport");
  const { controlSqlite } = requireLocal(
    "../db/control",
  ) as typeof import("../db/control");
  const { runWithTenant } = requireLocal(
    "../db/tenant",
  ) as typeof import("../db/tenant");
  const { setWhatsAppConfig } = requireLocal(
    "../whatsapp/config",
  ) as typeof import("../whatsapp/config");
  const { setVoiceAgentConfig } = requireLocal(
    "../voice/config",
  ) as typeof import("../voice/config");
  const {
    ensureInBodyConnection,
    recordInBodyTest,
    saveInBodyConnection,
  } = requireLocal("../inbody/connection") as typeof import("../inbody/connection");
  const {
    getTenantIntegrationStanding,
    hasAnyActiveIntegration,
  } = requireLocal("./standing") as typeof import("./standing");
  const { getIntegrationTiles } = requireLocal(
    "../onboarding/connections",
  ) as typeof import("../onboarding/connections");
  const { shouldRedirectToOnboarding } = requireLocal(
    "../onboarding/state",
  ) as typeof import("../onboarding/state");
  const { getSetupSummaryForTenant } = requireLocal(
    "../setup/steps",
  ) as typeof import("../setup/steps");
  const { checkRequirements, hasGoogleAccount } = requireLocal(
    "../dashboard/requirements",
  ) as typeof import("../dashboard/requirements");
  const {
    disconnectIntegration,
    listTenantIntegrations,
  } = requireLocal("../platform/integrations") as typeof import("../platform/integrations");

  const prevStripeKey = process.env.STRIPE_SECRET_KEY;
  const prevGcEnv = process.env.GOCARDLESS_ENVIRONMENT;
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.GOCARDLESS_ENVIRONMENT;

  const ts = Date.now();
  const slugA = `standing-a-${ts}`;
  const slugB = `standing-b-${ts}`;
  let passed = 0;

  function ok(label: string, cond: unknown) {
    assert.ok(cond, label);
    passed++;
  }

  try {
    await withScratchTenant(slugA, async (tenantA) => {
      await withScratchTenant(slugB, async (tenantB) => {
        try {
          // ── 1. Cross-tenant isolation: WhatsApp & Voice never leak ambient DB ──
          await runWithTenant(tenantA, () => {
            setWhatsAppConfig({
              token: "SECRET-wa-token-tenantA",
              channel: "ch-optimal-a",
              webhookSecret: "SECRET-wa-hook-tenantA",
              webhookHeaderMode: true,
            });
            setVoiceAgentConfig({
              fromNumber: "+353 87 123 4567",
              inboundEnabled: true,
            });
          });

          // While ambient tenant is A, inspecting B must see clean disconnected state!
          await runWithTenant(tenantA, () => {
            const standingB = getTenantIntegrationStanding(tenantB);
            assert.equal(standingB.whatsapp.state, "not_connected");
            assert.equal(standingB.voice.state, "not_connected");
            assert.equal(hasAnyActiveIntegration(standingB), false);

            const tilesB = new Map(
              getIntegrationTiles(tenantB, "/settings").map((t) => [t.id, t]),
            );
            assert.equal(tilesB.get("whatsapp")!.state, "not_connected");
            assert.equal(tilesB.get("whatsapp")!.connected, false);
            assert.equal(tilesB.get("voice")!.state, "not_connected");
            assert.equal(tilesB.get("voice")!.connected, false);
            assert.equal(
              shouldRedirectToOnboarding(tenantB),
              true,
              "fresh tenant B redirects to onboarding even when called under ambient tenant A",
            );
            passed++;
          });

          // While ambient tenant is B, inspecting A must still see A's WhatsApp & Voice!
          await runWithTenant(tenantB, () => {
            const standingA = getTenantIntegrationStanding(tenantA);
            assert.equal(standingA.whatsapp.state, "connected");
            assert.equal(standingA.whatsapp.identity, "ch-optimal-a");
            assert.equal(standingA.voice.state, "connected");
            assert.equal(standingA.voice.fromNumber, "+353871234567");
            assert.equal(hasAnyActiveIntegration(standingA), true);

            const tilesA = new Map(
              getIntegrationTiles(tenantA, "/settings").map((t) => [t.id, t]),
            );
            assert.equal(tilesA.get("whatsapp")!.connected, true);
            assert.equal(tilesA.get("voice")!.connected, true);
            assert.equal(tilesA.get("voice")!.accountLabel, "+353871234567");
            assert.equal(
              shouldRedirectToOnboarding(tenantA),
              false,
              "tenant A with WhatsApp/Voice active is never bounced back to first-sign-in onboarding",
            );
            passed++;
          });

          // ── 2. Google Business partial (no listing) vs full listing across all 5 surfaces ──
          controlSqlite
            .prepare(
              `INSERT INTO google_business_connections (tenant_id, email, refresh_token, access_token, scope, search_console_site, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              tenantA,
              "owner@optimal.ie",
              "SECRET-gbp-refresh-zzz",
              "SECRET-gbp-access-zzz",
              "https://www.googleapis.com/auth/business.manage",
              "https://optimal.ie/",
              Date.now(),
            );

          await runWithTenant(tenantA, async () => {
            const s1 = getTenantIntegrationStanding(tenantA);
            assert.equal(s1.googleBusiness.state, "needs_attention");
            assert.equal(s1.googleBusiness.hasAccount, true);
            assert.equal(s1.googleBusiness.hasListing, false);
            assert.equal(s1.googleBusiness.hasSearchConsole, true);
            assert.equal(s1.googleBusiness.hasAnalytics, false);

            const gbpTile = getIntegrationTiles(tenantA, "/settings").find(
              (t) => t.id === "google_business",
            )!;
            assert.equal(gbpTile.state, "needs_attention");
            assert.equal(gbpTile.connected, false);
            assert.equal(gbpTile.badgeText, "Pick listing");

            const setup1 = getSetupSummaryForTenant(tenantA);
            assert.equal(
              setup1.steps.find((s) => s.id === "google")!.done,
              false,
              "Setup marks Google Business incomplete until a listing is chosen",
            );

            const reqs1 = await checkRequirements(tenantA);
            assert.equal(reqs1.google, false);
            assert.equal(reqs1.searchConsole, true);
            assert.equal(reqs1.analytics, false);
            assert.equal(hasGoogleAccount(tenantA), true);

            const board1 = listTenantIntegrations(tenantA);
            assert.equal(
              board1.connections.find((c) => c.key === "google_business")!.state,
              "needs_attention",
            );
            passed++;

            // Now pick a listing + GA4 property -> every surface flips cleanly to connected!
            controlSqlite
              .prepare(
                `UPDATE google_business_connections
                 SET account_name = 'accounts/1', location_name = 'locations/99', location_title = 'Optimal Health Clonmel', ga4_property = 'properties/777'
                 WHERE tenant_id = ?`,
              )
              .run(tenantA);

            const s2 = getTenantIntegrationStanding(tenantA);
            assert.equal(s2.googleBusiness.state, "connected");
            assert.equal(s2.googleBusiness.identity, "Optimal Health Clonmel");
            assert.equal(
              getIntegrationTiles(tenantA, "/settings").find((t) => t.id === "google_business")!
                .connected,
              true,
            );
            assert.equal(
              getSetupSummaryForTenant(tenantA).steps.find((s) => s.id === "google")!.done,
              true,
            );
            const reqs2 = await checkRequirements(tenantA);
            assert.equal(reqs2.google, true);
            assert.equal(reqs2.analytics, true);
            assert.equal(
              listTenantIntegrations(tenantA).connections.find((c) => c.key === "google_business")!
                .state,
              "connected",
            );
            passed++;
          });

          // ── 3. Stripe & GoCardless needs_attention vs connected ──
          controlSqlite
            .prepare(
              `INSERT INTO stripe_connections (tenant_id, account_id, livemode, display_name, email, charges_enabled, connected_at, updated_at)
               VALUES (?, ?, 1, 'Optimal Health', 'pay@optimal.ie', 0, ?, ?)`,
            )
            .run(tenantA, "acct_live_pending_1", Date.now(), Date.now());
          controlSqlite
            .prepare(
              `INSERT INTO gocardless_connections (tenant_id, organisation_id, creditor_id, creditor_name, email, access_token, environment, schemes, verification_status, connected_at, updated_at)
               VALUES (?, ?, 'CR1', 'Optimal DD', 'dd@optimal.ie', 'SECRET-gc-token-zzz', 'live', '["sepa_core"]', 'action_required', ?, ?)`,
            )
            .run(tenantA, "OR_live_action_1", Date.now(), Date.now());

          const payPending = getTenantIntegrationStanding(tenantA);
          assert.equal(payPending.stripe.state, "needs_attention");
          assert.equal(payPending.stripe.canTakePayments, false);
          assert.equal(payPending.stripe.badgeText, "Charges pending");
          assert.equal(payPending.gocardless.state, "needs_attention");
          assert.equal(payPending.gocardless.canCollectDirectDebit, false);
          assert.equal(payPending.gocardless.badgeText, "Action required");

          const pendingTiles = new Map(
            getIntegrationTiles(tenantA, "/settings").map((t) => [t.id, t]),
          );
          assert.equal(pendingTiles.get("stripe")!.state, "needs_attention");
          assert.equal(pendingTiles.get("gocardless")!.state, "needs_attention");
          passed++;

          controlSqlite
            .prepare("UPDATE stripe_connections SET charges_enabled = 1 WHERE tenant_id = ?")
            .run(tenantA);
          controlSqlite
            .prepare(
              "UPDATE gocardless_connections SET verification_status = 'successful' WHERE tenant_id = ?",
            )
            .run(tenantA);

          const payReady = getTenantIntegrationStanding(tenantA);
          assert.equal(payReady.stripe.state, "connected");
          assert.equal(payReady.stripe.canTakePayments, true);
          assert.equal(payReady.gocardless.state, "connected");
          assert.equal(payReady.gocardless.canCollectDirectDebit, true);
          passed++;

          // ── 4. InBody placeholder stays not_connected; failed test flags needs_attention; zero secret leak ──
          const inbodyPlaceholder = ensureInBodyConnection(tenantB);
          assert.equal(
            getTenantIntegrationStanding(tenantB).inbody.state,
            "not_connected",
            "auto-created InBody webhook placeholder must NOT read as connected",
          );
          assert.equal(
            shouldRedirectToOnboarding(tenantB),
            true,
            "placeholder InBody row does not suppress first-sign-in onboarding",
          );

          saveInBodyConnection(tenantA, {
            account: "optimal-inbody",
            apiKey: "SECRET-inbody-api-key-zzz",
            region: "eur",
          });
          const inbodyFullRow = ensureInBodyConnection(tenantA);
          recordInBodyTest(tenantA, false, "Invalid API key");
          assert.equal(getTenantIntegrationStanding(tenantA).inbody.state, "needs_attention");
          assert.equal(
            getIntegrationTiles(tenantA, "/settings").find((t) => t.id === "inbody")!.badgeText,
            "Check API key",
          );

          recordInBodyTest(tenantA, true, null);
          assert.equal(getTenantIntegrationStanding(tenantA).inbody.state, "connected");
          passed++;

          // ── 5. Custom Email is no longer masked when Gmail is also connected ──
          controlSqlite
            .prepare(
              "INSERT INTO gmail_connections (tenant_id, email, refresh_token, access_token, scope, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            )
            .run(
              tenantA,
              "hello@optimal.ie",
              "SECRET-gmail-ref-zzz",
              "SECRET-gmail-acc-zzz",
              "https://www.googleapis.com/auth/gmail.modify",
              Date.now(),
            );
          controlSqlite
            .prepare(
              `INSERT INTO imap_connections (tenant_id, email, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, username, password_enc, created_at)
               VALUES (?, ?, 'imap.optimal.ie', 993, 1, 'smtp.optimal.ie', 465, 1, 'bookings@optimal.ie', 'SECRET-imap-pass-zzz', ?)`,
            )
            .run(tenantA, "bookings@optimal.ie", Date.now());

          const emailTiles = new Map(
            getIntegrationTiles(tenantA, "/settings").map((t) => [t.id, t]),
          );
          assert.equal(emailTiles.get("gmail")!.state, "connected");
          assert.equal(
            emailTiles.get("email_domain")!.state,
            "connected",
            "Custom Email tile stays connected even when Gmail is also connected",
          );
          assert.equal(emailTiles.get("email_domain")!.accountLabel, "bookings@optimal.ie");
          passed++;

          // ── 6. Zero-secret guarantee across standing snapshot & Platform Console ──
          const standingWire = JSON.stringify(getTenantIntegrationStanding(tenantA));
          const boardWire = JSON.stringify(listTenantIntegrations(tenantA));
          const secrets = [
            "SECRET-wa-token-tenantA",
            "SECRET-wa-hook-tenantA",
            "SECRET-gbp-refresh-zzz",
            "SECRET-gbp-access-zzz",
            "SECRET-gc-token-zzz",
            "SECRET-inbody-api-key-zzz",
            "SECRET-gmail-ref-zzz",
            "SECRET-gmail-acc-zzz",
            "SECRET-imap-pass-zzz",
            inbodyFullRow.webhookSecret,
            inbodyPlaceholder.webhookSecret,
          ];
          for (const secret of secrets) {
            ok(`standing snapshot never leaks secret (${secret.slice(0, 14)})`, !standingWire.includes(secret));
            ok(`platform board never leaks secret (${secret.slice(0, 14)})`, !boardWire.includes(secret));
          }

          // ── 7. Platform Console sees all 10 tools & supports safe control-plane disconnects ──
          const boardBefore = listTenantIntegrations(tenantA);
          const keys = new Set(boardBefore.connections.map((c) => c.key));
          for (const expectedKey of [
            "gmail",
            "imap",
            "sending_domain",
            "google_business",
            "facebook",
            "meta_posting",
            "stripe",
            "gocardless",
            "whatsapp",
            "voice",
            "inbody",
          ]) {
            ok(`platform board includes ${expectedKey}`, keys.has(expectedKey));
          }

          assert.equal((await disconnectIntegration(tenantA, "whatsapp")).ok, false, "WhatsApp stays read-only on console");
          assert.equal((await disconnectIntegration(tenantA, "voice")).ok, false, "Voice stays read-only on console");
          assert.equal((await disconnectIntegration(tenantA, "google_business")).ok, true);
          assert.equal((await disconnectIntegration(tenantA, "stripe")).ok, true);
          assert.equal((await disconnectIntegration(tenantA, "gocardless")).ok, true);
          assert.equal((await disconnectIntegration(tenantA, "inbody")).ok, true);

          const afterDisconnect = getTenantIntegrationStanding(tenantA);
          assert.equal(afterDisconnect.googleBusiness.state, "not_connected");
          assert.equal(afterDisconnect.stripe.state, "not_connected");
          assert.equal(afterDisconnect.gocardless.state, "not_connected");
          assert.equal(afterDisconnect.inbody.state, "not_connected");
          passed++;
        } finally {
          for (const tid of [tenantA, tenantB]) {
            for (const table of [
              "gmail_connections",
              "imap_connections",
              "google_business_connections",
              "facebook_pages",
              "stripe_connections",
              "gocardless_connections",
              "inbody_connections",
              "sending_domains",
            ]) {
              try {
                controlSqlite.prepare(`DELETE FROM ${table} WHERE tenant_id = ?`).run(tid);
              } catch {
                // ignore missing table
              }
            }
          }
        }
      });
    });

    console.log(`standing.test.ts: ${passed} assertions passed`);
  } finally {
    if (prevStripeKey !== undefined) process.env.STRIPE_SECRET_KEY = prevStripeKey;
    else delete process.env.STRIPE_SECRET_KEY;
    if (prevGcEnv !== undefined) process.env.GOCARDLESS_ENVIRONMENT = prevGcEnv;
    else delete process.env.GOCARDLESS_ENVIRONMENT;
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
