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

const validTzCache = new Map<string, boolean>();
const isoDateFmtCache = new Map<string, Intl.DateTimeFormat>();
const hmFmtCache = new Map<string, Intl.DateTimeFormat>();
const moneyFmtCache = new Map<string, Intl.NumberFormat>();
const dayFmtCache = new Map<string, Intl.DateTimeFormat>();

function getIsoDateFmt(timeZone: string): Intl.DateTimeFormat {
  let fmt = isoDateFmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    if (isoDateFmtCache.size < 64) isoDateFmtCache.set(timeZone, fmt);
  }
  return fmt;
}

function getHmFmt(timeZone: string): Intl.DateTimeFormat {
  let fmt = hmFmtCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    if (hmFmtCache.size < 64) hmFmtCache.set(timeZone, fmt);
  }
  return fmt;
}

function getMoneyFmt(locale: string, currency: string, whole: boolean): Intl.NumberFormat {
  const key = `${locale}|${currency}|${whole ? 0 : 2}`;
  let fmt = moneyFmtCache.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    });
    if (moneyFmtCache.size < 64) moneyFmtCache.set(key, fmt);
  }
  return fmt;
}

function getUtcDayFmt(locale: string, kind: "short" | "long" | "md"): Intl.DateTimeFormat {
  const key = `${locale}|${kind}`;
  let fmt = dayFmtCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(
      locale,
      kind === "short"
        ? { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }
        : kind === "long"
          ? { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }
          : { day: "numeric", month: "short", timeZone: "UTC" },
    );
    if (dayFmtCache.size < 64) dayFmtCache.set(key, fmt);
  }
  return fmt;
}

export function isValidTimeZone(tz: string): boolean {
  const hit = validTzCache.get(tz);
  if (hit !== undefined) return hit;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    if (validTzCache.size < 128) validTzCache.set(tz, true);
    return true;
  } catch {
    if (validTzCache.size < 128) validTzCache.set(tz, false);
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

/** Default BCP-47 locale tag associated with a supported currency code. */
export function localeForCurrency(currency: string): string {
  switch (currency.trim().toUpperCase()) {
    case "GBP":
      return "en-GB";
    case "USD":
      return "en-US";
    case "AUD":
      return "en-AU";
    case "AED":
      return "en-AE";
    default:
      return "en-IE";
  }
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

/**
 * Format minor units (cents/pence) in an explicit currency & locale.
 * Uses `currencySymbol` + grouped thousands so PDFs, emails, and UI render
 * identically across all runtimes (including Helvetica WinAnsi in pdf-lib).
 */
export function formatCurrencyCents(
  minorUnits: number,
  currency = "EUR",
  locale?: string,
  opts?: { alwaysShowDecimals?: boolean; useGrouping?: boolean },
): string {
  const cur = currency.trim().toUpperCase() || "EUR";
  const loc = locale?.trim() || localeForCurrency(cur);
  const rounded = Math.round(minorUnits);
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const wholeNum = Math.floor(abs / 100);
  const frac = abs % 100;
  const whole = opts?.useGrouping === false ? String(wholeNum) : wholeNum.toLocaleString(loc);
  const showDecimals = opts?.alwaysShowDecimals || frac !== 0;
  return showDecimals
    ? `${sign}${currencySymbol(cur)}${whole}.${String(frac).padStart(2, "0")}`
    : `${sign}${currencySymbol(cur)}${whole}`;
}

/** Format minor units (cents/pence) using the tenant's regional currency & locale. */
export function formatRegionalMoney(
  minorUnits: number,
  region: RegionConfig = DEFAULT_REGION,
  opts?: { alwaysShowDecimals?: boolean },
): string {
  const whole = !opts?.alwaysShowDecimals && Math.round(minorUnits) % 100 === 0;
  return getMoneyFmt(region.locale, region.currency, whole).format(minorUnits / 100);
}

/** Format major units (e.g. 85 or 149.50) using the tenant's regional currency & locale. */
export function formatRegionalMajor(
  majorUnits: number,
  region: RegionConfig = DEFAULT_REGION,
  opts?: { alwaysShowDecimals?: boolean },
): string {
  return formatRegionalMoney(Math.round(majorUnits * 100), region, opts);
}

/** Local YYYY-MM-DD calendar day in any IANA timezone (defaults to Europe/Dublin). */
export function localDateIso(ms: number, timeZone: string = DEFAULT_REGION.timeZone): string {
  return getIsoDateFmt(timeZone).format(ms);
}

/** Local YYYY-MM-DD calendar day in the tenant's configured timezone. */
export function regionalDateIso(nowMs: number, region: RegionConfig = DEFAULT_REGION): string {
  return localDateIso(nowMs, region.timeZone);
}

/** Local 4-digit calendar year of an instant in `timeZone`. */
export function localYearOf(ms: number, timeZone: string = DEFAULT_REGION.timeZone): number {
  return Number(localDateIso(ms, timeZone).slice(0, 4));
}

function isoOrMsToUtcNoon(msOrIso: number | string, timeZone: string): Date | null {
  const iso = typeof msOrIso === "number" ? localDateIso(msOrIso, timeZone) : msOrIso;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
}

/** Format a local calendar day as "12 Mar 2026" (or locale equivalent). */
export function formatLocalShortDay(
  msOrIso: number | string,
  locale: string = DEFAULT_REGION.locale,
  timeZone: string = DEFAULT_REGION.timeZone,
): string {
  const d = isoOrMsToUtcNoon(msOrIso, timeZone);
  if (!d) return String(msOrIso);
  return getUtcDayFmt(locale, "short").format(d);
}

/** Format a local calendar day as "12 March 2026" (or locale equivalent). */
export function formatLocalLongDay(
  msOrIso: number | string,
  locale: string = DEFAULT_REGION.locale,
  timeZone: string = DEFAULT_REGION.timeZone,
): string {
  const d = isoOrMsToUtcNoon(msOrIso, timeZone);
  if (!d) return String(msOrIso);
  return getUtcDayFmt(locale, "long").format(d);
}

/** Format a local calendar day without year ("12 Mar"). */
export function formatLocalMonthDay(
  msOrIso: number | string,
  locale: string = DEFAULT_REGION.locale,
  timeZone: string = DEFAULT_REGION.timeZone,
): string {
  const d = isoOrMsToUtcNoon(msOrIso, timeZone);
  if (!d) return String(msOrIso);
  return getUtcDayFmt(locale, "md").format(d);
}

/** Check whether `nowMs` falls inside the tenant's compliant outbound calling window. */
export function isWithinCallingWindow(
  nowMs: number,
  region: RegionConfig = DEFAULT_REGION,
): boolean {
  const parts = getHmFmt(region.timeZone).formatToParts(new Date(nowMs));
  const hRaw = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mRaw = parts.find((p) => p.type === "minute")?.value ?? "00";
  const hm = `${hRaw === "24" ? "00" : hRaw}:${mRaw}`;
  return hm >= region.callingWindowStartHm && hm <= region.callingWindowEndHm;
}

/**
 * AdonisAgent SaaS billing VAT rate (in basis points) for a tenant's region.
 *
 * AdonisAgent bills from Ireland:
 *  - Irish tenants (`IE`) are billed at the platform Irish VAT rate (`platformIeVatRateBp`, default 23%).
 *  - Non-Irish tenants (UK, EU, US, AU, AE) are billed at 0% VAT (B2B export / reverse charge).
 *
 * Crucially, this is decoupled from `region.defaultTaxRateBp`, which controls only the
 * tenant's own accounting exports (e.g. a clinic setting 0% VAT-exempt clinical care).
 */
export function saasVatRateBp(region: RegionConfig, platformIeVatRateBp: number): number {
  if (region.presetId === "IE") {
    return Number.isFinite(platformIeVatRateBp) && platformIeVatRateBp >= 0
      ? Math.round(platformIeVatRateBp)
      : REGION_PRESETS.IE.defaultTaxRateBp;
  }
  return 0;
}

/** Short human label for a SaaS billing VAT rate ("23% VAT" or "0% VAT (B2B export)"). */
export function formatSaasTaxLabel(vatRateBp: number, taxLabel = "VAT"): string {
  if (vatRateBp <= 0) return `0% ${taxLabel} (B2B export)`;
  const pct = vatRateBp / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}% ${taxLabel}`;
}

/** Tenant-bound locale, currency, and calendar formatter interface. */
export interface TenantLocale {
  readonly region: RegionConfig;
  readonly presetId: RegionPresetId;
  readonly countryCode: string;
  readonly currency: RegionConfig["currency"];
  readonly currencyLower: string;
  readonly symbol: string;
  readonly locale: string;
  readonly timeZone: string;
  readonly taxLabel: string;
  readonly defaultTaxRateBp: number;
  formatCents(minorUnits: number, opts?: { alwaysShowDecimals?: boolean }): string;
  formatCentsExact(minorUnits: number): string;
  formatMajor(majorUnits: number, opts?: { alwaysShowDecimals?: boolean }): string;
  formatMajorExact(majorUnits: number): string;
  localDay(ms: number): string;
  todayIso(nowMs?: number): string;
  localYear(ms: number): number;
  inLocalDays(ms: number, startIso: string, endIso: string): boolean;
  formatShortDay(msOrIso: number | string): string;
  formatLongDay(msOrIso: number | string): string;
  formatMonthDay(msOrIso: number | string): string;
  isWithinCallingWindow(nowMs?: number): boolean;
}

/** Construct a bound `TenantLocale` value from a normalized `RegionConfig`. */
export function createTenantLocale(region: RegionConfig = DEFAULT_REGION): TenantLocale {
  const r = normalizeRegionConfig(region);
  const symbol = currencySymbol(r.currency);
  return {
    region: r,
    presetId: r.presetId,
    countryCode: r.countryCode,
    currency: r.currency,
    currencyLower: r.currency.toLowerCase(),
    symbol,
    locale: r.locale,
    timeZone: r.timeZone,
    taxLabel: r.taxLabel,
    defaultTaxRateBp: r.defaultTaxRateBp,
    formatCents: (minorUnits, opts) => formatRegionalMoney(minorUnits, r, opts),
    formatCentsExact: (minorUnits) =>
      formatCurrencyCents(minorUnits, r.currency, r.locale, { alwaysShowDecimals: true }),
    formatMajor: (majorUnits, opts) => formatRegionalMajor(majorUnits, r, opts),
    formatMajorExact: (majorUnits) =>
      formatCurrencyCents(Math.round(majorUnits * 100), r.currency, r.locale, {
        alwaysShowDecimals: true,
      }),
    localDay: (ms) => localDateIso(ms, r.timeZone),
    todayIso: (nowMs = Date.now()) => localDateIso(nowMs, r.timeZone),
    localYear: (ms) => localYearOf(ms, r.timeZone),
    inLocalDays: (ms, startIso, endIso) => {
      const d = localDateIso(ms, r.timeZone);
      return d >= startIso && d <= endIso;
    },
    formatShortDay: (msOrIso) => formatLocalShortDay(msOrIso, r.locale, r.timeZone),
    formatLongDay: (msOrIso) => formatLocalLongDay(msOrIso, r.locale, r.timeZone),
    formatMonthDay: (msOrIso) => formatLocalMonthDay(msOrIso, r.locale, r.timeZone),
    isWithinCallingWindow: (nowMs = Date.now()) => isWithinCallingWindow(nowMs, r),
  };
}
