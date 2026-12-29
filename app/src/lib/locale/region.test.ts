// Run: npm test -- src/lib/locale/region.test.ts
import assert from "node:assert/strict";

import {
  currencySymbol,
  DEFAULT_REGION,
  formatRegionalMajor,
  formatRegionalMoney,
  isWithinCallingWindow,
  normalizeRegionConfig,
  REGION_PRESETS,
  regionalDateIso,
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

// 2. Timezone date & calling windows across US East vs Australia
const utcNoon = Date.parse("2026-12-02T14:30:00Z"); // 09:30 NY, 01:30+1 Sydney
assert.equal(regionalDateIso(utcNoon, REGION_PRESETS.US_EAST), "2026-12-02");
assert.equal(regionalDateIso(utcNoon, REGION_PRESETS.AU), "2026-12-03");
assert.equal(isWithinCallingWindow(utcNoon, REGION_PRESETS.US_EAST), true);
assert.equal(isWithinCallingWindow(utcNoon, REGION_PRESETS.AU), false);

// 3. Invalid timezone falls back gracefully to preset default
const safe = normalizeRegionConfig({ presetId: "UK", timeZone: "Not/A_Zone" });
assert.equal(safe.timeZone, "Europe/London");
assert.equal(safe.currency, "GBP");

console.log("region.test.ts: all checks passed.");
