import type { ChargeResult } from "./provider";

export interface ParsedStripeToken {
  customerId: string;
  paymentMethodId: string;
}

const TOKEN_PREFIX = "stripe:";

/** Encode a Stripe customer + off-session payment method into a single card_token string. */
export function encodeStripeToken(customerId: string, paymentMethodId: string): string {
  return `${TOKEN_PREFIX}${customerId.trim()}:${paymentMethodId.trim()}`;
}

/** Parse a stored `stripe:<cus_...>:<pm_...>` card token, or null if invalid. */
export function parseStripeToken(token: string): ParsedStripeToken | null {
  if (!token || !token.startsWith(TOKEN_PREFIX)) return null;
  const rest = token.slice(TOKEN_PREFIX.length);
  const idx = rest.indexOf(":");
  if (idx <= 0 || idx === rest.length - 1) return null;
  const customerId = rest.slice(0, idx).trim();
  const paymentMethodId = rest.slice(idx + 1).trim();
  if (!customerId.startsWith("cus_") || !paymentMethodId.startsWith("pm_")) return null;
  return { customerId, paymentMethodId };
}

/** Classify a Stripe API error payload into our Billing Engine ChargeResult reason. */
export function classifyStripeChargeError(err: {
  code?: string;
  decline_code?: string;
  message?: string;
} | null): Extract<ChargeResult, { ok: false }> {
  const code = (err?.decline_code || err?.code || "").toLowerCase();
  const message = err?.message?.trim() || "Card charge failed";
  if (code === "expired_card") {
    return { ok: false, reason: "expired_card", message };
  }
  if (
    code === "card_declined" ||
    code === "insufficient_funds" ||
    code === "do_not_honor" ||
    code === "generic_decline" ||
    code === "incorrect_cvc" ||
    code === "authentication_required" ||
    code === "lost_card" ||
    code === "stolen_card" ||
    code === "fraudulent"
  ) {
    return { ok: false, reason: "declined", message };
  }
  return { ok: false, reason: "error", message };
}

/** Build Stripe Checkout Session params for either initial paid activation or card-only setup. */
export function buildStripeCaptureParams(opts: {
  customerId: string;
  tenantId: number;
  amountCents: number | null;
  sessionRef: string;
  successUrl: string;
  cancelUrl: string;
  currency?: string;
  productName?: string;
  productDescription?: string;
  imageUrl?: string | null;
}): Record<string, unknown> {
  const currency = (opts.currency ?? "eur").toLowerCase();
  const metadata = {
    kind: "saas_billing_capture",
    tenant_id: String(opts.tenantId),
    session_ref: opts.sessionRef,
  };

  if (opts.amountCents !== null && opts.amountCents > 0) {
    const productData: Record<string, unknown> = {
      name: opts.productName?.trim() || "Adonis Platform",
      description:
        opts.productDescription?.trim() ||
        "All-in-one gym and wellness OS for bookings, memberships, Direct Debit, branded mobile app, and AI Content Studio.",
    };
    if (opts.imageUrl && opts.imageUrl.startsWith("https://")) {
      productData.images = [opts.imageUrl];
    }

    // Omit `payment_method_types` so Stripe Checkout enables Automatic Payment
    // Methods (Card + Link 1-tap autofill + Apple Pay / Google Pay) compatible
    // with `setup_future_usage: "off_session"`.
    return {
      mode: "payment",
      customer: opts.customerId,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency,
            unit_amount: opts.amountCents,
            product_data: productData,
          },
        },
      ],
      payment_intent_data: {
        setup_future_usage: "off_session",
        metadata,
      },
      metadata,
      client_reference_id: opts.sessionRef,
      success_url: opts.successUrl,
      cancel_url: opts.cancelUrl,
    };
  }

  return {
    mode: "setup",
    customer: opts.customerId,
    setup_intent_data: {
      metadata,
    },
    metadata,
    client_reference_id: opts.sessionRef,
    success_url: opts.successUrl,
    cancel_url: opts.cancelUrl,
  };
}

/** Format Stripe card exp_month + exp_year into MM/YY for tenant_billing.card_expiry. */
export function formatCardExpiry(expMonth?: number | null, expYear?: number | null): string {
  if (!expMonth || !expYear) return "12/29";
  const mm = String(expMonth).padStart(2, "0");
  const yy = String(expYear % 100).padStart(2, "0");
  return `${mm}/${yy}`;
}

/** Resolve which billing provider name is active from env (pure, testable). */
export function resolvePaymentProviderName(env: {
  PAYMENT_PROVIDER?: string;
  STRIPE_SECRET_KEY?: string;
  NODE_ENV?: string;
}): "dev" | "stripe" | "cardstream" | string {
  const explicit = env.PAYMENT_PROVIDER?.trim().toLowerCase();
  if (explicit) return explicit;
  if (env.NODE_ENV === "production" && env.STRIPE_SECRET_KEY?.trim()) {
    return "stripe";
  }
  return "dev";
}
