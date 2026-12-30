import "server-only";

import { getAppBaseUrl } from "@/lib/appUrl";
import { formEncode } from "@/lib/stripe/encode";
import type { CaptureOutcome } from "@/lib/billing/capture";
import type { ChargeResult, OneOffCheckoutStart, OneOffCheckoutVerification, PaymentProvider } from "./provider";
import {
  buildStripeCaptureParams,
  classifyStripeChargeError,
  encodeStripeToken,
  formatCardExpiry,
  parseStripeToken,
} from "./stripeProviderModel";

function stripeBase(): string {
  return `${(process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/+$/, "")}/v1`;
}

function appOrigin(): string {
  return getAppBaseUrl().replace(/\/+$/, "");
}

function platformStripeKey(): string {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe");
  return key;
}

interface StripeApiError {
  code?: string;
  decline_code?: string;
  message?: string;
}

async function stripeCall<T>(
  path: string,
  opts: { method?: "GET" | "POST"; params?: Record<string, unknown>; idempotencyKey?: string } = {},
): Promise<{ ok: true; data: T } | { ok: false; error: StripeApiError; status?: number }> {
  const key = platformStripeKey();
  const method = opts.method ?? "GET";
  const body = opts.params ? formEncode(opts.params) : "";
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  let url = `${stripeBase()}${path}`;
  if (method === "GET" && body) url += `${url.includes("?") ? "&" : "?"}${body}`;
  if (method !== "GET") headers["Content-Type"] = "application/x-www-form-urlencoded";

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: method === "GET" ? undefined : body,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      const err = (json?.error ?? {}) as StripeApiError;
      return {
        ok: false,
        error: {
          code: err.code,
          decline_code: err.decline_code,
          message: err.message || `Stripe returned HTTP ${res.status}`,
        },
        status: res.status,
      };
    }
    return { ok: true, data: json as T };
  } catch (e) {
    return {
      ok: false,
      error: {
        message: e instanceof Error && e.name === "TimeoutError" ? "Stripe timed out" : "Could not reach Stripe",
      },
    };
  }
}

interface StripeCustomer {
  id: string;
}

interface StripeCheckoutSession {
  id: string;
  url?: string | null;
  status?: string;
  payment_status?: string;
  customer?: string | { id: string } | null;
  metadata?: Record<string, string>;
  payment_intent?:
    | string
    | {
        id: string;
        status?: string;
        payment_method?:
          | string
          | {
              id: string;
              card?: { last4?: string; exp_month?: number; exp_year?: number };
            };
      }
    | null;
  setup_intent?:
    | string
    | {
        id: string;
        status?: string;
        payment_method?:
          | string
          | {
              id: string;
              card?: { last4?: string; exp_month?: number; exp_year?: number };
            };
      }
    | null;
}

interface StripePaymentIntent {
  id: string;
  status: string;
}

/**
 * Stripe Billing adapter for AdonisAgent SaaS subscriptions, add-ons, and
 * prepaid credit auto-topups. Uses hosted Stripe Checkout for card capture and
 * off-session PaymentIntents for recurring/auto-topup charges.
 */
export const stripeProvider: PaymentProvider = {
  name: "stripe",

  async createCaptureSession({
    tenantId,
    amountCents,
    currency,
    productName,
    productDescription,
    returnUrl,
    sessionRef,
  }) {
    const cust = await stripeCall<StripeCustomer>("/customers", {
      method: "POST",
      params: {
        description: `AdonisAgent Tenant #${tenantId}`,
        metadata: { tenant_id: String(tenantId), source: "adonis_saas_billing" },
      },
      idempotencyKey: `saas-customer-${tenantId}-${sessionRef}`,
    });
    if (!cust.ok) {
      throw new Error(`Stripe customer creation failed: ${cust.error.message}`);
    }

    const origin = appOrigin();
    const safeReturn = returnUrl.startsWith("/") ? returnUrl : `/${returnUrl}`;
    const successUrl = `${origin}/api/billing/stripe-return?ref=${encodeURIComponent(sessionRef)}&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${origin}${safeReturn}`;
    const imageUrl = origin.startsWith("https://") ? `${origin}/adonis-logo-dark.png` : null;

    const session = await stripeCall<StripeCheckoutSession>("/checkout/sessions", {
      method: "POST",
      params: buildStripeCaptureParams({
        customerId: cust.data.id,
        tenantId,
        amountCents,
        currency,
        productName,
        productDescription,
        imageUrl,
        sessionRef,
        successUrl,
        cancelUrl,
      }),
      idempotencyKey: `saas-capture-${sessionRef}`,
    });
    if (!session.ok || !session.data.url) {
      throw new Error(`Stripe capture checkout failed: ${session.ok ? "no checkout url" : session.error.message}`);
    }

    return { redirectUrl: session.data.url, sessionRef };
  },

  async createOneOffCheckout({
    tenantId,
    amountCents,
    currency,
    name,
    description,
    ref,
    successUrl,
    cancelUrl,
    metadata,
  }): Promise<OneOffCheckoutStart> {
    const res = await stripeCall<StripeCheckoutSession>("/checkout/sessions", {
      method: "POST",
      idempotencyKey: `credit-topup-${ref}`,
      params: {
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: (currency ?? "eur").toLowerCase(),
              unit_amount: amountCents,
              product_data: { name, description },
            },
          },
        ],
        client_reference_id: ref,
        metadata: {
          tenant_id: String(tenantId),
          session_ref: ref,
          ...(metadata ?? {}),
        },
        success_url: successUrl,
        cancel_url: cancelUrl,
      },
    });
    if (!res.ok || !res.data.url) {
      return { ok: false, error: res.ok ? "Stripe did not return a checkout URL." : (res.error.message ?? "Stripe error") };
    }
    return { ok: true, redirectUrl: res.data.url };
  },

  async verifyOneOffCheckout({ sessionId, expectedRef }): Promise<OneOffCheckoutVerification> {
    if (!sessionId.startsWith("cs_")) return { ok: false };
    const verified = await stripeCall<StripeCheckoutSession>(
      `/checkout/sessions/${encodeURIComponent(sessionId)}`,
    );
    if (
      !verified.ok ||
      verified.data.status !== "complete" ||
      verified.data.payment_status !== "paid" ||
      (verified.data.metadata?.session_ref && verified.data.metadata.session_ref !== expectedRef)
    ) {
      return { ok: false };
    }
    const pi = verified.data.payment_intent;
    const gatewayRef = (typeof pi === "string" ? pi : pi?.id) || verified.data.id;
    return { ok: true, gatewayRef };
  },

  async chargeToken({ token, amountCents, currency, invoiceRef }): Promise<ChargeResult> {
    const parsed = parseStripeToken(token);
    if (!parsed) {
      return { ok: false, reason: "error", message: "Invalid stored Stripe card token" };
    }

    const res = await stripeCall<StripePaymentIntent>("/payment_intents", {
      method: "POST",
      params: {
        amount: amountCents,
        currency: currency.toLowerCase(),
        customer: parsed.customerId,
        payment_method: parsed.paymentMethodId,
        off_session: "true",
        confirm: "true",
        description: `AdonisAgent ${invoiceRef}`,
        metadata: { invoice_ref: invoiceRef, source: "adonis_saas_billing" },
      },
      idempotencyKey: `saas-charge-${invoiceRef}`,
    });

    if (!res.ok) {
      return classifyStripeChargeError(res.error);
    }
    if (res.data.status !== "succeeded") {
      return {
        ok: false,
        reason: "declined",
        message: `Payment did not complete (status: ${res.data.status})`,
      };
    }
    return { ok: true, gatewayRef: res.data.id };
  },

  async refund(gatewayRef: string, amountCents: number): Promise<{ ok: boolean }> {
    const res = await stripeCall<{ id: string; status: string }>("/refunds", {
      method: "POST",
      params: {
        payment_intent: gatewayRef,
        amount: amountCents,
      },
      idempotencyKey: `saas-refund-${gatewayRef}-${amountCents}`,
    });
    return { ok: res.ok && res.data.status !== "failed" };
  },
};

/**
 * Verify a completed Stripe Checkout session after redirect back to
 * `/api/billing/stripe-return` and turn it into a `CaptureOutcome`.
 */
export async function retrieveStripeCaptureOutcome(
  sessionId: string,
  expectedRef: string,
): Promise<CaptureOutcome> {
  if (!sessionId.startsWith("cs_")) return { ok: false };
  const res = await stripeCall<StripeCheckoutSession>(
    `/checkout/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: "GET",
      params: {
        expand: ["payment_intent.payment_method", "setup_intent.payment_method"],
      },
    },
  );
  if (!res.ok) return { ok: false };
  const s = res.data;
  if (s.status !== "complete") return { ok: false };
  if (s.metadata?.session_ref && s.metadata.session_ref !== expectedRef) return { ok: false };

  const customerId = typeof s.customer === "string" ? s.customer : s.customer?.id ?? null;
  if (!customerId) return { ok: false };

  const pi = typeof s.payment_intent === "object" && s.payment_intent ? s.payment_intent : null;
  const si = typeof s.setup_intent === "object" && s.setup_intent ? s.setup_intent : null;

  if (pi && pi.status && pi.status !== "succeeded") return { ok: false };
  if (!pi && si && si.status && si.status !== "succeeded") return { ok: false };

  const rawPm = pi?.payment_method ?? si?.payment_method ?? null;
  const pmId = typeof rawPm === "string" ? rawPm : rawPm?.id ?? null;
  if (!pmId) return { ok: false };

  const card = typeof rawPm === "object" && rawPm ? rawPm.card : undefined;

  return {
    ok: true,
    token: encodeStripeToken(customerId, pmId),
    last4: card?.last4 ?? "0000",
    expiry: formatCardExpiry(card?.exp_month, card?.exp_year),
    chargeRef: pi?.id ?? si?.id ?? s.id,
  };
}
