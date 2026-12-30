import "server-only";

/** Result of a merchant-initiated charge on a stored card token. */
export type ChargeResult =
  | { ok: true; gatewayRef: string }
  | { ok: false; reason: "declined" | "expired_card" | "error"; message: string };

export interface CaptureStart {
  redirectUrl: string;
  sessionRef: string;
}

export type OneOffCheckoutStart =
  | { ok: true; redirectUrl: string }
  | { ok: false; error: string };

export type OneOffCheckoutVerification =
  | { ok: true; gatewayRef: string }
  | { ok: false };

/**
 * Gateway abstraction. Card capture and one-off top-ups are HOSTED (we redirect
 * the payer to the provider's page — no PAN ever touches this codebase).
 * Recurring charges and auto-topups are merchant-initiated on the stored token.
 */
export interface PaymentProvider {
  name: "dev" | "stripe" | "cardstream";
  createCaptureSession(opts: {
    tenantId: number;
    /** Gross amount to charge on completion; null = save card only. */
    amountCents: number | null;
    currency?: string;
    productName?: string;
    productDescription?: string;
    returnUrl: string;
    /** Caller-generated capture_sessions.ref — the provider round-trips it. */
    sessionRef: string;
  }): Promise<CaptureStart>;
  createOneOffCheckout(opts: {
    tenantId: number;
    amountCents: number;
    currency?: string;
    name: string;
    description: string;
    ref: string;
    /** May contain `{CHECKOUT_SESSION_ID}` placeholder for the provider to fill. */
    successUrl: string;
    cancelUrl: string;
    metadata?: Record<string, string>;
  }): Promise<OneOffCheckoutStart>;
  verifyOneOffCheckout(opts: {
    sessionId: string;
    expectedRef: string;
  }): Promise<OneOffCheckoutVerification>;
  chargeToken(opts: {
    token: string;
    amountCents: number;
    currency: string;
    invoiceRef: string;
  }): Promise<ChargeResult>;
  refund(gatewayRef: string, amountCents: number): Promise<{ ok: boolean }>;
}

import { devProvider } from "./devProvider";
import { stripeProvider } from "./stripeProvider";
import { resolvePaymentProviderName } from "./stripeProviderModel";

/**
 * Active SaaS billing provider.
 * - `PAYMENT_PROVIDER=stripe` -> Stripe Checkout + off-session PaymentIntents.
 * - `PAYMENT_PROVIDER=dev` -> deterministic local dev mock.
 * - Unset -> Stripe in production when `STRIPE_SECRET_KEY` is configured, else dev.
 */
export function getPaymentProvider(): PaymentProvider {
  const which = resolvePaymentProviderName({
    PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    NODE_ENV: process.env.NODE_ENV,
  });
  if (which === "dev") return devProvider;
  if (which === "stripe") return stripeProvider;
  throw new Error(`Unknown PAYMENT_PROVIDER: ${which}`);
}
