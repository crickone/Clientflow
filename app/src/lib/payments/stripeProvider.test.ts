// Run: npm test -- src/lib/payments/stripeProvider.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

// Stub `server-only` so tsx can load stripeProvider directly.
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "server-only") return {};
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

process.env.STRIPE_SECRET_KEY = "sk_test_saas_billing";
process.env.STRIPE_API_BASE = "http://stripe.billing.test";
process.env.APP_URL = "https://app.adonisagent.ie";

import {
  buildStripeCaptureParams,
  classifyStripeChargeError,
  encodeStripeToken,
  formatCardExpiry,
  parseStripeToken,
  resolvePaymentProviderName,
} from "./stripeProviderModel";

type Recorded = { url: string; method: string; body: URLSearchParams; headers: Record<string, string> };
const calls: Recorded[] = [];
let nextResponse: { status: number; body: unknown } | null = null;

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const body = new URLSearchParams(String(init?.body ?? ""));
  const headers = (init?.headers ?? {}) as Record<string, string>;
  calls.push({ url, method, body, headers });

  if (nextResponse) {
    const r = nextResponse;
    nextResponse = null;
    return new Response(JSON.stringify(r.body), { status: r.status });
  }
  if (url.endsWith("/v1/customers")) {
    return new Response(JSON.stringify({ id: "cus_tenant_42" }), { status: 200 });
  }
  if (url.endsWith("/v1/checkout/sessions")) {
    return new Response(JSON.stringify({ id: "cs_test_99", url: "https://checkout.stripe.test/cs_test_99" }), { status: 200 });
  }
  if (url.includes("/v1/checkout/sessions/cs_test_paid")) {
    return new Response(
      JSON.stringify({
        id: "cs_test_paid",
        status: "complete",
        customer: "cus_tenant_42",
        metadata: { session_ref: "cs_ref_1" },
        payment_intent: {
          id: "pi_activation_1",
          status: "succeeded",
          payment_method: {
            id: "pm_visa_4242",
            card: { last4: "4242", exp_month: 7, exp_year: 2029 },
          },
        },
      }),
      { status: 200 },
    );
  }
  if (url.endsWith("/v1/payment_intents")) {
    return new Response(JSON.stringify({ id: "pi_renew_1", status: "succeeded" }), { status: 200 });
  }
  if (url.endsWith("/v1/refunds")) {
    return new Response(JSON.stringify({ id: "re_1", status: "succeeded" }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
}) as typeof fetch;

(async () => {
  // 1. Pure model checks
  const tok = encodeStripeToken("cus_123", "pm_456");
  assert.equal(tok, "stripe:cus_123:pm_456");
  assert.deepEqual(parseStripeToken(tok), { customerId: "cus_123", paymentMethodId: "pm_456" });
  assert.equal(parseStripeToken("tok_dev_ok"), null);
  assert.equal(parseStripeToken("stripe:bad:pm_1"), null);
  assert.equal(formatCardExpiry(4, 2028), "04/28");
  assert.equal(formatCardExpiry(12, 2030), "12/30");

  assert.equal(classifyStripeChargeError({ code: "expired_card", message: "Expired" }).reason, "expired_card");
  assert.equal(classifyStripeChargeError({ decline_code: "insufficient_funds", message: "Low funds" }).reason, "declined");
  assert.equal(classifyStripeChargeError({ code: "api_connection_error", message: "Network" }).reason, "error");

  assert.equal(resolvePaymentProviderName({ PAYMENT_PROVIDER: "stripe" }), "stripe");
  assert.equal(resolvePaymentProviderName({ PAYMENT_PROVIDER: "dev" }), "dev");
  assert.equal(resolvePaymentProviderName({ NODE_ENV: "production", STRIPE_SECRET_KEY: "sk_live_x" }), "stripe");
  assert.equal(resolvePaymentProviderName({ NODE_ENV: "test", STRIPE_SECRET_KEY: "sk_test_x" }), "dev");

  const payParams = buildStripeCaptureParams({
    customerId: "cus_1",
    tenantId: 5,
    amountCents: 30627,
    currency: "GBP",
    imageUrl: "https://app.adonisagent.ie/adonis-logo-dark.png",
    sessionRef: "cs_a",
    successUrl: "https://app.test/ok",
    cancelUrl: "https://app.test/cancel",
  });
  assert.equal(payParams.mode, "payment");
  assert.equal("payment_method_types" in payParams, false, "uses Stripe Automatic Payment Methods (Link + Apple Pay + cards)");
  const setupParams = buildStripeCaptureParams({
    customerId: "cus_1",
    tenantId: 5,
    amountCents: null,
    sessionRef: "cs_b",
    successUrl: "https://app.test/ok",
    cancelUrl: "https://app.test/cancel",
  });
  assert.equal(setupParams.mode, "setup");
  assert.equal("payment_method_types" in setupParams, false);

  // 2. End-to-end provider fetch flow
  const { stripeProvider, retrieveStripeCaptureOutcome } = requireLocal("./stripeProvider") as typeof import("./stripeProvider");

  const start = await stripeProvider.createCaptureSession({
    tenantId: 42,
    amountCents: 30627,
    returnUrl: "/dashboard",
    sessionRef: "cs_ref_1",
  });
  assert.equal(start.sessionRef, "cs_ref_1");
  assert.equal(start.redirectUrl, "https://checkout.stripe.test/cs_test_99");
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.body.get("mode"), "payment");
  assert.equal(calls[1]!.body.get("payment_intent_data[setup_future_usage]"), "off_session");
  assert.equal(calls[1]!.body.get("line_items[0][price_data][unit_amount]"), "30627");

  const outcome = await retrieveStripeCaptureOutcome("cs_test_paid", "cs_ref_1");
  assert.equal(outcome.ok, true);
  assert.equal(outcome.token, "stripe:cus_tenant_42:pm_visa_4242");
  assert.equal(outcome.last4, "4242");
  assert.equal(outcome.expiry, "07/29");
  assert.equal(outcome.chargeRef, "pi_activation_1");

  // Tampered session_ref must fail verification
  const tampered = await retrieveStripeCaptureOutcome("cs_test_paid", "cs_wrong_ref");
  assert.equal(tampered.ok, false);

  // Off-session recurring charge success
  const charged = await stripeProvider.chargeToken({
    token: outcome.token!,
    amountCents: 30627,
    currency: "EUR",
    invoiceRef: "inv_42_2026_12",
  });
  assert.deepEqual(charged, { ok: true, gatewayRef: "pi_renew_1" });
  const piCall = calls[calls.length - 1]!;
  assert.equal(piCall.body.get("off_session"), "true");
  assert.equal(piCall.body.get("confirm"), "true");
  assert.equal(piCall.headers["Idempotency-Key"], "saas-charge-inv_42_2026_12");

  // Off-session expired card mapping
  nextResponse = {
    status: 402,
    body: { error: { code: "expired_card", message: "Your card has expired." } },
  };
  const expired = await stripeProvider.chargeToken({
    token: outcome.token!,
    amountCents: 30627,
    currency: "EUR",
    invoiceRef: "inv_42_2027_01",
  });
  assert.deepEqual(expired, { ok: false, reason: "expired_card", message: "Your card has expired." });

  // Refund
  const refRes = await stripeProvider.refund("pi_renew_1", 30627);
  assert.deepEqual(refRes, { ok: true });

  console.log("stripeProvider.test.ts: all checks passed.");
})();
