import "server-only";
import crypto from "node:crypto";

import { getAppBaseUrl } from "@/lib/appUrl";
import { controlSqlite } from "@/lib/db/control";
import { formEncode } from "@/lib/stripe/encode";
import { getPaymentProvider } from "@/lib/payments/provider";
import { computeVat } from "./money";
import { getVatRateBp } from "./settings";
import { getBilling, logEvent } from "./engine";
import { grantAiCredits } from "@/lib/ai/creditsLedger";
import { grantCredits as grantEmailCredits } from "@/lib/email/credits";
import { grantVoiceCredits } from "@/lib/voice/credits";

export type CreditProduct = "ai" | "email" | "voice";

export const CREDIT_PRODUCT_LABEL: Record<CreditProduct, string> = {
  ai: "AI credits",
  email: "Email credits",
  voice: "Voice credits",
};

const PRODUCT_TABLE: Record<CreditProduct, "ai_credits" | "email_credits" | "voice_credits"> = {
  ai: "ai_credits",
  email: "email_credits",
  voice: "voice_credits",
};

export const MIN_TOPUP_CENTS = 1000; // €10
export const MAX_TOPUP_CENTS = 50_000; // €500

const AUTO_TOPUP_COOLDOWN_MS = 5 * 60 * 1000;
const inFlightAutoTopup = new Set<string>();
const failedAutoTopupUntil = new Map<string, number>();

function grantForProduct(
  product: CreditProduct,
  tenantId: number,
  cents: number,
  actor: string,
  reason: "topup" | "auto_topup",
): void {
  if (product === "ai") {
    grantAiCredits(tenantId, cents, actor, reason);
  } else if (product === "email") {
    grantEmailCredits(tenantId, cents, actor, reason);
  } else {
    grantVoiceCredits(tenantId, cents, actor, reason);
  }
}

function stripeBase(): string {
  return `${(process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/+$/, "")}/v1`;
}

async function platformStripeRequest<T>(
  path: string,
  opts: { method?: "GET" | "POST"; params?: Record<string, unknown>; idempotencyKey?: string } = {},
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return { ok: false, error: "Stripe is not configured." };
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
      const msg = (json?.error as { message?: string } | undefined)?.message || `Stripe HTTP ${res.status}`;
      return { ok: false, error: msg };
    }
    return { ok: true, data: json as T };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not reach Stripe" };
  }
}

/**
 * Start a self-serve Stripe Checkout session for a one-off prepaid credit top-up
 * on Vantaige Limited's platform Stripe account. `netCents` is the ex-VAT credit
 * added to the balance; Irish VAT is added to the Stripe charge total.
 */
export async function startCreditTopup(
  tenantId: number,
  product: CreditProduct,
  netCents: number,
  returnPath = "/agents",
): Promise<{ ok: true; redirectUrl: string; ref: string } | { ok: false; error: string }> {
  if (!Number.isInteger(netCents) || netCents < MIN_TOPUP_CENTS || netCents > MAX_TOPUP_CENTS) {
    return {
      ok: false,
      error: `Top-up amount must be between €${(MIN_TOPUP_CENTS / 100).toFixed(0)} and €${(MAX_TOPUP_CENTS / 100).toFixed(0)}.`,
    };
  }
  const { grossCents } = computeVat(netCents, getVatRateBp());
  const ref = `ct_${crypto.randomBytes(12).toString("hex")}`;

  controlSqlite
    .prepare(
      `INSERT INTO credit_topup_sessions (ref, tenant_id, product, net_cents, gross_cents, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .run(ref, tenantId, product, netCents, grossCents, Date.now());

  const base = getAppBaseUrl();
  const safeReturn = returnPath.startsWith("/") ? returnPath : "/agents";

  if (getPaymentProvider().name === "dev") {
    return {
      ok: true,
      ref,
      redirectUrl: `${base}/api/billing/credits/return?ref=${encodeURIComponent(ref)}&session_id=cs_dev_${ref}&return=${encodeURIComponent(safeReturn)}`,
    };
  }

  const label = CREDIT_PRODUCT_LABEL[product];
  const successUrl = `${base}/api/billing/credits/return?ref=${encodeURIComponent(ref)}&session_id={CHECKOUT_SESSION_ID}&return=${encodeURIComponent(safeReturn)}`;
  const cancelUrl = `${base}${safeReturn}`;
  const res = await platformStripeRequest<{ id: string; url?: string | null }>("/checkout/sessions", {
    method: "POST",
    idempotencyKey: `credit-topup-${ref}`,
    params: {
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: grossCents,
            product_data: {
              name: `AdonisAgent ${label} top-up (€${(netCents / 100).toFixed(2)} credit)`,
              description: "Prepaid usage credit (VAT inclusive)",
            },
          },
        },
      ],
      client_reference_id: ref,
      metadata: {
        kind: "saas_credit_topup",
        tenant_id: String(tenantId),
        product,
        session_ref: ref,
      },
      success_url: successUrl,
      cancel_url: cancelUrl,
    },
  });

  if (!res.ok || !res.data.url) {
    controlSqlite.prepare("UPDATE credit_topup_sessions SET status = 'failed' WHERE ref = ?").run(ref);
    return { ok: false, error: res.ok ? "Stripe did not return a checkout URL." : res.error };
  }
  return { ok: true, ref, redirectUrl: res.data.url };
}

interface TopupRow {
  ref: string;
  tenant_id: number;
  product: CreditProduct;
  net_cents: number;
  gross_cents: number;
  status: string;
}

/**
 * Verify a completed Stripe Checkout session and atomically grant prepaid
 * credits exactly once. Safe against refreshes and duplicate callbacks.
 */
export async function completeCreditTopup(
  ref: string,
  sessionId: string,
): Promise<{ ok: boolean; product?: CreditProduct; netCents?: number }> {
  const row = controlSqlite
    .prepare("SELECT ref, tenant_id, product, net_cents, gross_cents, status FROM credit_topup_sessions WHERE ref = ?")
    .get(ref) as TopupRow | undefined;
  if (!row) return { ok: false };
  if (row.status === "complete") {
    return { ok: true, product: row.product, netCents: row.net_cents };
  }
  if (row.status !== "pending") return { ok: false };

  let gatewayRef = sessionId;
  if (getPaymentProvider().name !== "dev") {
    if (!sessionId.startsWith("cs_")) return { ok: false };
    const verified = await platformStripeRequest<{
      id: string;
      status?: string;
      payment_status?: string;
      payment_intent?: string | null;
      metadata?: Record<string, string>;
    }>(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
    if (
      !verified.ok ||
      verified.data.status !== "complete" ||
      verified.data.payment_status !== "paid" ||
      (verified.data.metadata?.session_ref && verified.data.metadata.session_ref !== ref)
    ) {
      return { ok: false };
    }
    gatewayRef = verified.data.payment_intent || verified.data.id;
  }

  const credited = controlSqlite.transaction(() => {
    const upd = controlSqlite
      .prepare("UPDATE credit_topup_sessions SET status = 'complete', gateway_ref = ? WHERE ref = ? AND status = 'pending'")
      .run(gatewayRef, ref);
    if (upd.changes !== 1) return false;
    grantForProduct(row.product, row.tenant_id, row.net_cents, `stripe:${gatewayRef}`, "topup");
    logEvent(
      row.tenant_id,
      "credit_topup",
      { product: row.product, netCents: row.net_cents, grossCents: row.gross_cents, gatewayRef },
      "self_serve",
    );
    return true;
  })();

  if (!credited) return { ok: true, product: row.product, netCents: row.net_cents };
  return { ok: true, product: row.product, netCents: row.net_cents };
}

/**
 * Automatic off-session credit top-up execution. Fired asynchronously after a
 * metered credit debit pushes `newBalanceCents` at or below the tenant's
 * configured threshold. Never throws into the caller's hot path.
 */
export function triggerAutoTopupIfNeeded(
  tenantId: number,
  product: CreditProduct,
  newBalanceCents: number,
): void {
  const table = PRODUCT_TABLE[product];
  const cfg = controlSqlite
    .prepare(
      `SELECT auto_topup_enabled, auto_topup_threshold_cents, auto_topup_amount_cents
       FROM ${table} WHERE tenant_id = ?`,
    )
    .get(tenantId) as
    | { auto_topup_enabled: number; auto_topup_threshold_cents: number; auto_topup_amount_cents: number }
    | undefined;

  if (!cfg || !cfg.auto_topup_enabled || cfg.auto_topup_amount_cents <= 0) return;
  if (newBalanceCents > cfg.auto_topup_threshold_cents) return;

  const billing = getBilling(tenantId);
  if (!billing || !billing.cardToken || billing.status !== "active") return;

  const lockKey = `${tenantId}:${product}`;
  const now = Date.now();
  if (inFlightAutoTopup.has(lockKey)) return;
  const blockedUntil = failedAutoTopupUntil.get(lockKey) ?? 0;
  if (now < blockedUntil) return;

  inFlightAutoTopup.add(lockKey);
  const netCents = cfg.auto_topup_amount_cents;
  const { grossCents } = computeVat(netCents, getVatRateBp());
  const bucket = Math.floor(now / AUTO_TOPUP_COOLDOWN_MS);
  const invoiceRef = `autotopup-${product}-${tenantId}-${bucket}`;

  void (async () => {
    try {
      const res = await getPaymentProvider().chargeToken({
        token: billing.cardToken!,
        amountCents: grossCents,
        currency: "EUR",
        invoiceRef,
      });
      if (res.ok) {
        grantForProduct(product, tenantId, netCents, `auto_topup:${res.gatewayRef}`, "auto_topup");
        logEvent(
          tenantId,
          "credit_auto_topup",
          { product, netCents, grossCents, gatewayRef: res.gatewayRef },
          "system",
        );
      } else {
        failedAutoTopupUntil.set(lockKey, Date.now() + AUTO_TOPUP_COOLDOWN_MS);
        logEvent(
          tenantId,
          "credit_auto_topup_failed",
          { product, netCents, grossCents, reason: res.reason, message: res.message },
          "system",
        );
        console.warn(`[billing] auto-topup failed (${product}, tenant ${tenantId}): ${res.message}`);
      }
    } catch (err) {
      failedAutoTopupUntil.set(lockKey, Date.now() + AUTO_TOPUP_COOLDOWN_MS);
      console.error(`[billing] auto-topup threw (${product}, tenant ${tenantId}):`, err);
    } finally {
      inFlightAutoTopup.delete(lockKey);
    }
  })();
}
