import "server-only";

import { eq } from "drizzle-orm";

import { getVatRateBp } from "@/lib/billing/settings";
import { settings } from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenant";
import { readKey, readKeyForTenant, setKey } from "@/lib/settings";
import {
  createTenantLocale,
  DEFAULT_REGION,
  formatCurrencyCents,
  formatSaasTaxLabel,
  normalizeRegionConfig,
  saasVatRateBp,
  type RegionConfig,
  type TenantLocale,
} from "./region";

const REGION_KEY = "tenant_region_config";

/**
 * Fail-safe read of the ambient request tenant's region config.
 * Falls back to `DEFAULT_REGION` (IE) outside a tenant context or on DB error
 * so callers never need local `try/catch` fallbacks.
 */
export function getTenantRegion(): RegionConfig {
  try {
    return normalizeRegionConfig(readKey<Partial<RegionConfig> | null>(REGION_KEY, null));
  } catch {
    return DEFAULT_REGION;
  }
}

/** Fail-safe read of an explicit tenant's region config by tenant ID. */
export function getTenantRegionFor(tenantId: number): RegionConfig {
  try {
    return normalizeRegionConfig(
      readKeyForTenant<Partial<RegionConfig> | null>(tenantId, REGION_KEY, null),
    );
  } catch {
    return DEFAULT_REGION;
  }
}

/**
 * Fail-safe read of a tenant's region config directly from an explicit `TenantDb`
 * handle (used by `Money received`, `receipts/store`, and Adonis tools that receive
 * `h: TenantDb` without an ambient request context).
 */
export function getTenantRegionFromDb(h: TenantDb): RegionConfig {
  try {
    const row = h.select({ value: settings.value }).from(settings).where(eq(settings.key, REGION_KEY)).get();
    if (!row) return DEFAULT_REGION;
    return normalizeRegionConfig(JSON.parse(row.value) as Partial<RegionConfig>);
  } catch {
    return DEFAULT_REGION;
  }
}

/** Ambient request tenant's bound locale, currency, and calendar formatter. */
export function getTenantLocale(): TenantLocale {
  return createTenantLocale(getTenantRegion());
}

/** Explicit tenant's bound locale, currency, and calendar formatter by tenant ID. */
export function getTenantLocaleFor(tenantId: number): TenantLocale {
  return createTenantLocale(getTenantRegionFor(tenantId));
}

/** Explicit tenant's bound locale, currency, and calendar formatter from a `TenantDb` handle. */
export function getTenantLocaleFromDb(h: TenantDb): TenantLocale {
  return createTenantLocale(getTenantRegionFromDb(h));
}

export interface TenantBillingTaxPolicy {
  readonly region: RegionConfig;
  readonly locale: TenantLocale;
  readonly currency: RegionConfig["currency"];
  /** AdonisAgent SaaS subscription / top-up VAT rate in basis points (decoupled from accounting-export VAT). */
  readonly vatRateBp: number;
  /** Short tax label for billing UI (e.g. "23% VAT" or "0% VAT (B2B export)"). */
  readonly vatLabel: string;
  formatCents(cents: number, overrideCurrency?: string): string;
}

/**
 * Single source of truth for AdonisAgent SaaS billing currency and VAT policy.
 *
 * Replaces duplicated `resolveTenantBillingLocale` / `resolveCaptureLocale` /
 * `resolveTopupLocale` helpers across engine, capture, credit top-up, activation,
 * settings/billing, and billing emails.
 */
export function getTenantBillingTaxPolicy(tenantId: number): TenantBillingTaxPolicy {
  const region = getTenantRegionFor(tenantId);
  const locale = createTenantLocale(region);
  const vatRateBp = saasVatRateBp(region, getVatRateBp());
  const vatLabel = formatSaasTaxLabel(vatRateBp, "VAT");
  return {
    region,
    locale,
    currency: region.currency,
    vatRateBp,
    vatLabel,
    formatCents: (cents: number, overrideCurrency?: string) =>
      overrideCurrency && overrideCurrency.toUpperCase() !== region.currency
        ? formatCurrencyCents(cents, overrideCurrency, undefined, { alwaysShowDecimals: true })
        : locale.formatCentsExact(cents),
  };
}

export function saveTenantRegion(cfg: Partial<RegionConfig>): RegionConfig {
  const normalized = normalizeRegionConfig(cfg);
  setKey(REGION_KEY, normalized);
  return normalized;
}

export function saveTenantRegionToDb(h: TenantDb, cfg: Partial<RegionConfig>): RegionConfig {
  const normalized = normalizeRegionConfig(cfg);
  const json = JSON.stringify(normalized);
  h.insert(settings)
    .values({ key: REGION_KEY, value: json })
    .onConflictDoUpdate({ target: settings.key, set: { value: json } })
    .run();
  return normalized;
}
