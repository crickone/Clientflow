// Run: npm test -- src/lib/locale/region.test.ts
import assert from "node:assert/strict";

import {
  createTenantLocale,
  currencySymbol,
  DEFAULT_REGION,
  formatCurrencyCents,
  formatRegionalMajor,
  formatRegionalMoney,
  formatSaasTaxLabel,
  isWithinCallingWindow,
  localDateIso,
  localYearOf,
  normalizeRegionConfig,
  REGION_PRESETS,
  regionalDateIso,
  saasVatRateBp,
} from "./region";

assert.equal(DEFAULT_REGION.timeZone, "Europe/Dublin");
assert.equal(DEFAULT_REGION.currency, "EUR");

// 1. Multi-region currency formatting & symbols
assert.equal(currencySymbol("EUR"), "€");
assert.equal(currencySymbol("GBP"), "£");
assert.equal(currencySymbol("USD"), "$");
assert.ok(formatRegionalMoney(24900, REGION_PRESETS.IE).includes("249"));
assert.ok(formatRegionalMoney(19900, REGION_PRESETS.UK).includes("£199"));
assert.equal(formatRegionalMajor(149, REGION_PRESETS.UK), "£149");
assert.equal(formatRegionalMajor(149.5, REGION_PRESETS.UK), "£149.50");
assert.equal(REGION_PRESETS.UK.defaultTaxRateBp, 2000);
assert.ok(formatRegionalMoney(15050, REGION_PRESETS.US_EAST).includes("$150.50"));
assert.equal(formatCurrencyCents(123456, "GBP", "en-GB", { alwaysShowDecimals: true }), "£1,234.56");
assert.equal(formatCurrencyCents(-2000, "EUR", "en-IE", { alwaysShowDecimals: true }), "-€20.00");
assert.equal(formatCurrencyCents(24900, "GBP", undefined, { useGrouping: false }), "£249");

// 2. Timezone date & calling windows across US East vs Australia
const utcNoon = Date.parse("2026-12-02T14:30:00Z"); // 09:30 NY, 01:30+1 Sydney
assert.equal(regionalDateIso(utcNoon, REGION_PRESETS.US_EAST), "2026-12-02");
assert.equal(regionalDateIso(utcNoon, REGION_PRESETS.AU), "2026-12-03");
assert.equal(localDateIso(utcNoon, "Australia/Sydney"), "2026-12-03");
assert.equal(localYearOf(Date.parse("2026-12-31T14:00:00Z"), "Australia/Sydney"), 2027);
assert.equal(localYearOf(Date.parse("2026-12-31T14:00:00Z"), "Europe/Dublin"), 2026);
assert.equal(isWithinCallingWindow(utcNoon, REGION_PRESETS.US_EAST), true);
assert.equal(isWithinCallingWindow(utcNoon, REGION_PRESETS.AU), false);

// 3. Invalid timezone falls back gracefully to preset default
const safe = normalizeRegionConfig({ presetId: "UK", timeZone: "Not/A_Zone" });
assert.equal(safe.timeZone, "Europe/London");
assert.equal(safe.currency, "GBP");

// 4. SaaS VAT policy is decoupled from the tenant's accounting-export defaultTaxRateBp
const ieClinicalExempt = normalizeRegionConfig({ presetId: "IE", defaultTaxRateBp: 0 });
assert.equal(saasVatRateBp(ieClinicalExempt, 2300), 2300, "IE SaaS billing keeps platform VAT even when clinical export VAT is 0%");
assert.equal(saasVatRateBp(REGION_PRESETS.UK, 2300), 0, "UK SaaS billing is 0% B2B export regardless of UK 20% export default");
assert.equal(saasVatRateBp(REGION_PRESETS.US_EAST, 2300), 0);
assert.equal(saasVatRateBp(REGION_PRESETS.EU, 2300), 0);
assert.equal(saasVatRateBp(REGION_PRESETS.AU, 2300), 0);
assert.equal(formatSaasTaxLabel(2300), "23% VAT");
assert.equal(formatSaasTaxLabel(0), "0% VAT (B2B export)");

// 5. Bound TenantLocale helper
const ukLocale = createTenantLocale(REGION_PRESETS.UK);
assert.equal(ukLocale.currency, "GBP");
assert.equal(ukLocale.currencyLower, "gbp");
assert.equal(ukLocale.symbol, "£");
assert.equal(ukLocale.formatCentsExact(24900), "£249.00");
assert.equal(ukLocale.formatMajorExact(1250.5), "£1,250.50");
assert.equal(ukLocale.formatLongDay("2026-03-12"), "12 March 2026");
assert.equal(ukLocale.formatShortDay("2026-03-12"), "12 Mar 2026");
assert.equal(ukLocale.inLocalDays(Date.parse("2026-07-01T14:30:00Z"), "2026-07-01", "2026-07-01"), true);

const auLocale = createTenantLocale(REGION_PRESETS.AU);
assert.equal(auLocale.localDay(Date.parse("2026-07-01T14:30:00Z")), "2026-07-02");

console.log("region.test.ts: all checks passed.");
