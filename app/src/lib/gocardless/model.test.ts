// Run: npm test -- src/lib/gocardless/model.test.ts
import assert from "node:assert/strict";
import crypto from "node:crypto";

import {
  computeGoCardlessStartDate,
  gocardlessApiBase,
  gocardlessConnectBase,
  isActiveOnGoCardless,
  schemeForCurrency,
  schemeLabel,
  toGoCardlessInterval,
} from "./model";
import { verifyGoCardlessSignature } from "./webhookSignature";

// 1. Environment URLs
assert.equal(gocardlessApiBase("sandbox"), "https://api-sandbox.gocardless.com");
assert.equal(gocardlessApiBase("live"), "https://api.gocardless.com");
assert.equal(gocardlessConnectBase("sandbox"), "https://connect-sandbox.gocardless.com");
assert.equal(gocardlessConnectBase("live"), "https://connect.gocardless.com");

// 2. HMAC-SHA256 webhook signature verification
const secret = "whsec_gc_test_998877";
const payload = JSON.stringify({ events: [{ id: "EV123", resource_type: "payments", action: "confirmed" }] });
const validSig = crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
assert.equal(verifyGoCardlessSignature(payload, validSig, secret), true);
assert.equal(verifyGoCardlessSignature(payload, validSig.toUpperCase(), secret), true);
assert.equal(verifyGoCardlessSignature(`${payload} `, validSig, secret), false);
assert.equal(verifyGoCardlessSignature(payload, "not-a-hex-digest", secret), false);
assert.equal(verifyGoCardlessSignature(payload, validSig, ""), false);
assert.equal(verifyGoCardlessSignature(payload, null, secret), false);

// 3. Currency -> Direct Debit scheme mapping
assert.equal(schemeForCurrency("EUR"), "sepa_core");
assert.equal(schemeForCurrency("eur"), "sepa_core");
assert.equal(schemeForCurrency("GBP"), "bacs");
assert.equal(schemeLabel("sepa_core"), "SEPA Core (EUR)");
assert.equal(schemeLabel("bacs"), "Bacs Direct Debit (GBP)");

// 4. Interval conversion
assert.deepEqual(toGoCardlessInterval("month", 1), { intervalUnit: "monthly", interval: 1 });
assert.deepEqual(toGoCardlessInterval("month", 3), { intervalUnit: "monthly", interval: 3 });
assert.deepEqual(toGoCardlessInterval("week", 2), { intervalUnit: "weekly", interval: 2 });
assert.deepEqual(toGoCardlessInterval("year", 1), { intervalUnit: "yearly", interval: 1 });
assert.deepEqual(toGoCardlessInterval("day", 30), { intervalUnit: "monthly", interval: 1 });
assert.deepEqual(toGoCardlessInterval("day", 14), { intervalUnit: "weekly", interval: 2 });

// 5. Migration start-date anchoring (prevents double-billing)
assert.equal(computeGoCardlessStartDate("2027-01-15", "2026-12-29"), "2027-01-15");
assert.equal(computeGoCardlessStartDate("2026-12-30", "2026-12-29"), null, "too close for SEPA/Bacs clearing");
assert.equal(computeGoCardlessStartDate("2026-12-01", "2026-12-29"), null, "past date falls back to earliest bankable");
assert.equal(computeGoCardlessStartDate(null, "2026-12-29"), null);

// 6. Standing predicate
assert.equal(isActiveOnGoCardless({ gocardlessSubscriptionId: "SB123", gocardlessStatus: "active" }), true);
assert.equal(isActiveOnGoCardless({ gocardlessSubscriptionId: "SB123", gocardlessStatus: "past_due" }), false);
assert.equal(isActiveOnGoCardless({ gocardlessSubscriptionId: null, gocardlessStatus: "active" }), false);

console.log("gocardless/model.test.ts: all checks passed.");
