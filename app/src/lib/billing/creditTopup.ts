import "server-only";
import crypto from "node:crypto";

import { getAppBaseUrl } from "@/lib/appUrl";
import { controlSqlite } from "@/lib/db/control";
import { currencySymbol } from "@/lib/locale/region";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { getPaymentProvider, type PaymentProvider } from "@/lib/payments/provider";
import { computeVat } from "./money";
import { getVatRateBp } from "./settings";
import { getBilling, logEvent } from "./engine";
import {
  grantProductCredits,
  registerAutoTopupHandler,
  type AutoTopupConfig,
  type CreditProduct,
} from "./prepaidLedger";

export type { CreditProduct };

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

/**
 * Start a self-serve Checkout session for a one-off prepaid credit top-up
 * through the active `PaymentProvider` seam (`stripeProvider` or `devProvider`).
 * `netCents` is the ex-VAT credit added to the balance; Irish VAT is added to
 * the charged total.
 */
function resolveTopupLocale(tenantId: number): { currency: string; vatRateBp: number } {
  try {
    const region = getTenantRegionFor(tenantId);
    const vatRateBp = region.presetId === "IE" ? getVatRateBp() : region.defaultTaxRateBp;
    return { currency: region.currency, vatRateBp };
  } catch {
    return { currency: "EUR", vatRateBp: getVatRateBp() };
  }
}

export async function startCreditTopup(
  tenantId: number,
  product: CreditProduct,
  netCents: number,
  returnPath = "/agents",
  provider: PaymentProvider = getPaymentProvider(),
): Promise<{ ok: true; redirectUrl: string; ref: string } | { ok: false; error: string }> {
  const { currency, vatRateBp } = resolveTopupLocale(tenantId);
  const sym = currencySymbol(currency);
  if (!Number.isInteger(netCents) || netCents < MIN_TOPUP_CENTS || netCents > MAX_TOPUP_CENTS) {
    return {
      ok: false,
      error: `Top-up amount must be between ${sym}${(MIN_TOPUP_CENTS / 100).toFixed(0)} and ${sym}${(MAX_TOPUP_CENTS / 100).toFixed(0)}.`,
    };
  }
  const { grossCents } = computeVat(netCents, vatRateBp);
  const ref = `ct_${crypto.randomBytes(12).toString("hex")}`;

  controlSqlite
    .prepare(
      `INSERT INTO credit_topup_sessions (ref, tenant_id, product, net_cents, gross_cents, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .run(ref, tenantId, product, netCents, grossCents, Date.now());

  const base = getAppBaseUrl();
  const safeReturn = returnPath.startsWith("/") ? returnPath : "/agents";
  const label = CREDIT_PRODUCT_LABEL[product];
  const successUrl = `${base}/api/billing/credits/return?ref=${encodeURIComponent(ref)}&session_id={CHECKOUT_SESSION_ID}&return=${encodeURIComponent(safeReturn)}`;
  const cancelUrl = `${base}${safeReturn}`;

  const res = await provider.createOneOffCheckout({
    tenantId,
    amountCents: grossCents,
    currency,
    name: `AdonisAgent ${label} top-up (${sym}${(netCents / 100).toFixed(2)} credit)`,
    description: "Prepaid usage credit (VAT inclusive)",
    ref,
    successUrl,
    cancelUrl,
    metadata: {
      kind: "saas_credit_topup",
      product,
    },
  });

  if (!res.ok) {
    controlSqlite.prepare("UPDATE credit_topup_sessions SET status = 'failed' WHERE ref = ?").run(ref);
    return { ok: false, error: res.error };
  }
  return { ok: true, ref, redirectUrl: res.redirectUrl };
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
 * Verify a completed Checkout session via `PaymentProvider` and atomically
 * grant prepaid credits exactly once. Safe against refreshes and duplicate callbacks.
 */
export async function completeCreditTopup(
  ref: string,
  sessionId: string,
  provider: PaymentProvider = getPaymentProvider(),
): Promise<{ ok: boolean; product?: CreditProduct; netCents?: number }> {
  const row = controlSqlite
    .prepare("SELECT ref, tenant_id, product, net_cents, gross_cents, status FROM credit_topup_sessions WHERE ref = ?")
    .get(ref) as TopupRow | undefined;
  if (!row) return { ok: false };
  if (row.status === "complete") {
    return { ok: true, product: row.product, netCents: row.net_cents };
  }
  if (row.status !== "pending") return { ok: false };

  const verified = await provider.verifyOneOffCheckout({ sessionId, expectedRef: ref });
  if (!verified.ok) return { ok: false };
  const gatewayRef = verified.gatewayRef;

  controlSqlite.transaction(() => {
    const upd = controlSqlite
      .prepare("UPDATE credit_topup_sessions SET status = 'complete', gateway_ref = ? WHERE ref = ? AND status = 'pending'")
      .run(gatewayRef, ref);
    if (upd.changes !== 1) return;
    grantProductCredits(row.product, row.tenant_id, row.net_cents, `${provider.name}:${gatewayRef}`, "topup");
    logEvent(
      row.tenant_id,
      "credit_topup",
      { product: row.product, netCents: row.net_cents, grossCents: row.gross_cents, gatewayRef },
      "self_serve",
    );
  })();

  return { ok: true, product: row.product, netCents: row.net_cents };
}

/**
 * Execute one off-session auto-topup charge directly (awaitable for tests;
 * wrapped fire-and-forget by `triggerAutoTopupIfNeeded` on the spend hot path).
 */
export async function runAutoTopupIfNeeded(
  tenantId: number,
  product: CreditProduct,
  newBalanceCents: number,
  opts: { cfg?: AutoTopupConfig; provider?: PaymentProvider } = {},
): Promise<{ charged: boolean; reason?: string }> {
  let cfg = opts.cfg;
  if (!cfg) {
    const table = PRODUCT_TABLE[product];
    const row = controlSqlite
      .prepare(
        `SELECT auto_topup_enabled, auto_topup_threshold_cents, auto_topup_amount_cents
         FROM ${table} WHERE tenant_id = ?`,
      )
      .get(tenantId) as
      | { auto_topup_enabled: number; auto_topup_threshold_cents: number; auto_topup_amount_cents: number }
      | undefined;
    cfg = {
      enabled: !!row?.auto_topup_enabled,
      thresholdCents: row?.auto_topup_threshold_cents ?? 0,
      amountCents: row?.auto_topup_amount_cents ?? 0,
    };
  }

  if (!cfg.enabled || cfg.amountCents <= 0) return { charged: false, reason: "disabled" };
  if (newBalanceCents > cfg.thresholdCents) return { charged: false, reason: "above_threshold" };

  const billing = getBilling(tenantId);
  if (!billing || !billing.cardToken || billing.status !== "active") {
    return { charged: false, reason: "no_active_card" };
  }

  const lockKey = `${tenantId}:${product}`;
  const now = Date.now();
  if (inFlightAutoTopup.has(lockKey)) return { charged: false, reason: "in_flight" };
  const blockedUntil = failedAutoTopupUntil.get(lockKey) ?? 0;
  if (now < blockedUntil) return { charged: false, reason: "cooldown" };

  inFlightAutoTopup.add(lockKey);
  const netCents = cfg.amountCents;
  const { currency, vatRateBp } = resolveTopupLocale(tenantId);
  const { grossCents } = computeVat(netCents, vatRateBp);
  const bucket = Math.floor(now / AUTO_TOPUP_COOLDOWN_MS);
  const invoiceRef = `autotopup-${product}-${tenantId}-${bucket}`;
  const provider = opts.provider ?? getPaymentProvider();

  try {
    const res = await provider.chargeToken({
      token: billing.cardToken,
      amountCents: grossCents,
      currency,
      invoiceRef,
    });
    if (res.ok) {
      grantProductCredits(product, tenantId, netCents, `auto_topup:${res.gatewayRef}`, "auto_topup");
      logEvent(
        tenantId,
        "credit_auto_topup",
        { product, netCents, grossCents, gatewayRef: res.gatewayRef },
        "system",
      );
      return { charged: true };
    }
    failedAutoTopupUntil.set(lockKey, Date.now() + AUTO_TOPUP_COOLDOWN_MS);
    logEvent(
      tenantId,
      "credit_auto_topup_failed",
      { product, netCents, grossCents, reason: res.reason, message: res.message },
      "system",
    );
    console.warn(`[billing] auto-topup failed (${product}, tenant ${tenantId}): ${res.message}`);
    return { charged: false, reason: res.reason };
  } catch (err) {
    failedAutoTopupUntil.set(lockKey, Date.now() + AUTO_TOPUP_COOLDOWN_MS);
    console.error(`[billing] auto-topup threw (${product}, tenant ${tenantId}):`, err);
    return { charged: false, reason: "error" };
  } finally {
    inFlightAutoTopup.delete(lockKey);
  }
}

/** Fire-and-forget trigger called by `prepaidLedger.spend()` when a debit crosses the threshold. */
export function triggerAutoTopupIfNeeded(
  tenantId: number,
  product: CreditProduct,
  newBalanceCents: number,
  cfg?: AutoTopupConfig,
): void {
  void runAutoTopupIfNeeded(tenantId, product, newBalanceCents, { cfg });
}

// Register once on module load — no circular dynamic imports needed in product ledgers.
registerAutoTopupHandler((tenantId, product, newBalanceCents, cfg) => {
  triggerAutoTopupIfNeeded(tenantId, product, newBalanceCents, cfg);
});
