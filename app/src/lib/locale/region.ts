/**
 * Global Region & Locale Engine.
 *
 * Centralizes timezone, currency, locale, VAT/sales-tax label, and compliant
 * outbound calling windows per tenant so new markets (UK, US, EU, AU, UAE) work
 * cleanly without hardcoding Europe/Dublin or EUR. Defaults to Ireland (IE).
 */

export type RegionPresetId = "IE" | "UK" | "US_EAST" | "US_WEST" | "EU" | "AU" | "AE";

export interface RegionConfig {
  presetId: RegionPresetId;
  countryCode: string;
  timeZone: string;
  currency: "EUR" | "GBP" | "USD" | "AUD" | "AED";
  locale: string;
  taxLabel: string;
  defaultTaxRateBp: number;
  callingWindowStartHm: string;
  callingWindowEndHm: string;
}

export const REGION_PRESETS: Record<RegionPresetId, RegionConfig> = {
  IE: {
    presetId: "IE",
    countryCode: "IE",
    timeZone: "Europe/Dublin",
    currency: "EUR",
    locale: "en-IE",
    taxLabel: "VAT",
    defaultTaxRateBp: 2300,
    callingWindowStartHm: "09:00",
    callingWindowEndHm: "20:00",
  },
  UK: {
    presetId: "UK",
    countryCode: "GB",
    timeZone: "Europe/London",
    currency: "GBP",
    locale: "en-GB",
    taxLabel: "VAT",
    defaultTaxRateBp: 2000,
    callingWindowStartHm: "09:00",
    callingWindowEndHm: "20:00",
  },
  US_EAST: {
    presetId: "US_EAST",
    countryCode: "US",
    timeZone: "America/New_York",
    currency: "USD",
    locale: "en-US",
    taxLabel: "Sales Tax",
    defaultTaxRateBp: 0,
    callingWindowStartHm: "09:00",
    callingWindowEndHm: "20:00",
  },
  US_WEST: {
    presetId: "US_WEST",
    countryCode: "US",
    timeZone: "America/Los_Angeles",
    currency: "USD",
    locale: "en-US",
    taxLabel: "Sales Tax",
    defaultTaxRateBp: 0,
    callingWindowStartHm: "09:00",
    callingWindowEndHm: "20:00",
  },
  EU: {
    presetId: "EU",
    countryCode: "DE",
    timeZone: "Europe/Berlin",
    currency: "EUR",
    locale: "en-IE",
    taxLabel: "VAT",
    defaultTaxRateBp: 1900,
    callingWindowStartHm: "09:00",
    callingWindowEndHm: "19:30",
  },
  AU: {
    presetId: "AU",
    countryCode: "AU",
    timeZone: "Australia/Sydney",
    currency: "AUD",
    locale: "en-AU",
    taxLabel: "GST",
    defaultTaxRateBp: 1000,
    callingWindowStartHm: "09:00",
    callingWindowEndHm: "20:00",
  },
  AE: {
    presetId: "AE",
    countryCode: "AE",
    timeZone: "Asia/Dubai",
    currency: "AED",
    locale: "en-AE",
    taxLabel: "VAT",
    defaultTaxRateBp: 500,
    callingWindowStartHm: "09:00",
    callingWindowEndHm: "21:00",
  },
};

export const DEFAULT_REGION: RegionConfig = REGION_PRESETS.IE;

const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeRegionConfig(raw: Partial<RegionConfig> | null | undefined): RegionConfig {
  const preset =
    raw?.presetId && raw.presetId in REGION_PRESETS
      ? REGION_PRESETS[raw.presetId]
      : DEFAULT_REGION;
  const timeZone =
    typeof raw?.timeZone === "string" && isValidTimeZone(raw.timeZone.trim())
      ? raw.timeZone.trim()
      : preset.timeZone;
  const startHm =
    typeof raw?.callingWindowStartHm === "string" && HM_RE.test(raw.callingWindowStartHm.trim())
      ? raw.callingWindowStartHm.trim()
      : preset.callingWindowStartHm;
  const endHm =
    typeof raw?.callingWindowEndHm === "string" && HM_RE.test(raw.callingWindowEndHm.trim())
      ? raw.callingWindowEndHm.trim()
      : preset.callingWindowEndHm;

  return {
    ...preset,
    ...(raw?.currency && ["EUR", "GBP", "USD", "AUD", "AED"].includes(raw.currency)
      ? { currency: raw.currency }
      : {}),
    ...(typeof raw?.locale === "string" && raw.locale.trim() ? { locale: raw.locale.trim() } : {}),
    ...(typeof raw?.taxLabel === "string" && raw.taxLabel.trim() ? { taxLabel: raw.taxLabel.trim() } : {}),
    ...(typeof raw?.defaultTaxRateBp === "number" &&
    Number.isFinite(raw.defaultTaxRateBp) &&
    raw.defaultTaxRateBp >= 0 &&
    raw.defaultTaxRateBp <= 5000
      ? { defaultTaxRateBp: Math.round(raw.defaultTaxRateBp) }
      : {}),
    timeZone,
    callingWindowStartHm: startHm,
    callingWindowEndHm: endHm,
  };
}

/** Currency symbol for a configured regional currency. */
export function currencySymbol(currency: string): string {
  switch (currency.trim().toUpperCase()) {
    case "GBP":
      return "£";
    case "USD":
      return "$";
    case "AUD":
      return "A$";
    case "AED":
      return "AED ";
    default:
      return "€";
  }
}

/** Format minor units (cents/pence) using the tenant's regional currency & locale. */
export function formatRegionalMoney(
  minorUnits: number,
  region: RegionConfig = DEFAULT_REGION,
  opts?: { alwaysShowDecimals?: boolean },
): string {
  const whole = !opts?.alwaysShowDecimals && minorUnits % 100 === 0;
  return new Intl.NumberFormat(region.locale, {
    style: "currency",
    currency: region.currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minorUnits / 100);
}

/** Format major units (e.g. 85 or 149.50) using the tenant's regional currency & locale. */
export function formatRegionalMajor(
  majorUnits: number,
  region: RegionConfig = DEFAULT_REGION,
  opts?: { alwaysShowDecimals?: boolean },
): string {
  return formatRegionalMoney(Math.round(majorUnits * 100), region, opts);
}

/** Local YYYY-MM-DD calendar day in the tenant's configured timezone. */
export function regionalDateIso(nowMs: number, region: RegionConfig = DEFAULT_REGION): string {
  return new Date(nowMs).toLocaleDateString("en-CA", { timeZone: region.timeZone });
}

/** Check whether `nowMs` falls inside the tenant's compliant outbound calling window. */
export function isWithinCallingWindow(
  nowMs: number,
  region: RegionConfig = DEFAULT_REGION,
): boolean {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: region.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(nowMs));
  const hRaw = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mRaw = parts.find((p) => p.type === "minute")?.value ?? "00";
  const hm = `${hRaw === "24" ? "00" : hRaw}:${mRaw}`;
  return hm >= region.callingWindowStartHm && hm <= region.callingWindowEndHm;
}
