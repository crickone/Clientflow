import "server-only";

import { controlSqlite } from "@/lib/db/control";
import { clampFeeBps } from "@/lib/stripe/platformFee";

const DEFAULTS: Record<string, string> = {
  monthly_price_cents: "24900", // €249/mo ex-VAT; see migration 0003-base-price-249 for control DBs that stored the old €99
  vat_rate_bp: "2300",
  connect_fee_bps: "0", // default 0% platform take-rate on Stripe Connect checkouts
  billing_from_email: "billing@adonisagent.ie",
  billing_from_name: "AdonisAgent Billing",
};

export function getPlatformSetting(key: string): string | null {
  const row = controlSqlite
    .prepare("SELECT value FROM platform_settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value ?? DEFAULTS[key] ?? null;
}

export function setPlatformSetting(key: string, value: string): void {
  controlSqlite
    .prepare(
      "INSERT INTO platform_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, value);
}

export function getMonthlyPriceCents(): number {
  return Number(getPlatformSetting("monthly_price_cents"));
}
export function getVatRateBp(): number {
  return Number(getPlatformSetting("vat_rate_bp"));
}

/**
 * Effective Stripe Connect platform fee in basis points (0..1500).
 * Checks optional per-tenant override `connect_fee_bps_tenant_<id>` first,
 * falling back to platform-wide `connect_fee_bps` (default 0).
 */
export function getConnectFeeBps(tenantId?: number): number {
  if (tenantId !== undefined) {
    const override = getPlatformSetting(`connect_fee_bps_tenant_${tenantId}`);
    if (override !== null) return clampFeeBps(override);
  }
  return clampFeeBps(getPlatformSetting("connect_fee_bps"));
}

export function setConnectFeeBps(bps: number, tenantId?: number): void {
  const clamped = String(clampFeeBps(bps));
  const key = tenantId !== undefined ? `connect_fee_bps_tenant_${tenantId}` : "connect_fee_bps";
  setPlatformSetting(key, clamped);
}
