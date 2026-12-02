/**
 * Pure Stripe Connect platform application fee math.
 *
 * Fee is expressed in basis points (100 bps = 1.00%). Default platform setting
 * is 0 bps (businesses keep 100% minus Stripe's own fee) until configured in
 * platform_settings (`connect_fee_bps` or per-tenant `connect_fee_bps_tenant_<id>`).
 */

export const MAX_CONNECT_FEE_BPS = 1500; // 15.00% hard ceiling

export function clampFeeBps(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : 0;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_CONNECT_FEE_BPS, Math.round(n));
}

/** Compute Stripe `application_fee_amount` in minor units (cents), or 0 when disabled. */
export function computeApplicationFeeCents(amountCents: number, feeBps: number): number {
  const bps = clampFeeBps(feeBps);
  if (bps === 0 || !Number.isFinite(amountCents) || amountCents <= 1) return 0;
  const raw = Math.round((amountCents * bps) / 10_000);
  if (raw <= 0) return 0;
  return Math.min(Math.floor(amountCents) - 1, raw);
}

/**
 * Attach `application_fee_amount` to Stripe Checkout `payment_intent_data`
 * ONLY when feeCents > 0 (leaving payloads untouched when fee is 0%).
 */
export function withApplicationFee<T extends Record<string, unknown>>(
  paymentIntentData: T,
  feeCents: number,
): T & { application_fee_amount?: number } {
  if (!Number.isFinite(feeCents) || feeCents <= 0) {
    return paymentIntentData;
  }
  return { ...paymentIntentData, application_fee_amount: Math.floor(feeCents) };
}
