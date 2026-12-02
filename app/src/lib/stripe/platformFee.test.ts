// Run: npm test -- src/lib/stripe/platformFee.test.ts
import assert from "node:assert/strict";

import {
  clampFeeBps,
  computeApplicationFeeCents,
  MAX_CONNECT_FEE_BPS,
  withApplicationFee,
} from "./platformFee";

assert.equal(clampFeeBps(0), 0);
assert.equal(clampFeeBps(-50), 0);
assert.equal(clampFeeBps("150"), 150);
assert.equal(clampFeeBps(99999), MAX_CONNECT_FEE_BPS);
assert.equal(clampFeeBps(undefined), 0);

// 0 bps -> 0 fee
assert.equal(computeApplicationFeeCents(10000, 0), 0);
// 1.5% (150 bps) on €100.00 -> €1.50 (150 cents)
assert.equal(computeApplicationFeeCents(10000, 150), 150);
// 2.5% (250 bps) on €50.00 -> €1.25 (125 cents)
assert.equal(computeApplicationFeeCents(5000, 250), 125);
// Tiny amount never equals or exceeds gross amount
assert.equal(computeApplicationFeeCents(1, 1500), 0);
assert.equal(computeApplicationFeeCents(10, 1500), 2);

// Payload attachment: omitted when 0, included when > 0
const base = { description: "Offer", metadata: { order_id: "1" } };
const zero = withApplicationFee(base, 0);
assert.equal("application_fee_amount" in zero, false);
const nonZero = withApplicationFee(base, 150);
assert.equal(nonZero.application_fee_amount, 150);
assert.equal(nonZero.description, "Offer");

console.log("platformFee.test.ts: all checks passed.");
