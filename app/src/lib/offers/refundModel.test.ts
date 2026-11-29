// Run: npm test -- src/lib/offers/refundModel.test.ts
//
// What a Stripe refund does to an online order: Stripe reports the total
// refunded on the charge so far, and the order keeps what it has already
// taken off. Full, partial, a second partial reaching full, a repeat webhook
// and a refund above the order amount.
import assert from "node:assert/strict";

import { refundPlan, stripeRefundedCents } from "./refundModel";

let checks = 0;
const check = {
  deepEqual(a: unknown, b: unknown, msg?: string) {
    assert.deepEqual(a, b, msg);
    checks++;
  },
  equal(a: unknown, b: unknown, msg?: string) {
    assert.equal(a, b, msg);
    checks++;
  },
};

check.deepEqual(refundPlan(6400, 0, 6400), { kind: "full", paymentAmountCents: 0, refundedCents: 6400 }, "full refund");
check.deepEqual(refundPlan(6400, 0, 1400), { kind: "partial", paymentAmountCents: 5000, refundedCents: 1400 }, "partial refund");
check.deepEqual(refundPlan(6400, 1400, 6400), { kind: "full", paymentAmountCents: 0, refundedCents: 6400 }, "a second partial reaching full");
check.deepEqual(refundPlan(6400, 1400, 3000), { kind: "partial", paymentAmountCents: 3400, refundedCents: 3000 }, "a second partial");
check.deepEqual(refundPlan(6400, 1400, 1400), { kind: "none", paymentAmountCents: 5000, refundedCents: 1400 }, "a repeat webhook changes nothing");
check.deepEqual(refundPlan(6400, 1400, 0), { kind: "none", paymentAmountCents: 5000, refundedCents: 1400 }, "a lower figure never gives money back");
check.deepEqual(refundPlan(6400, 6400, 6400), { kind: "none", paymentAmountCents: 0, refundedCents: 6400 }, "already fully refunded");
check.deepEqual(refundPlan(6400, 0, 9999), { kind: "full", paymentAmountCents: 0, refundedCents: 6400 }, "a refund above the amount is clamped");
check.deepEqual(refundPlan(6400, 0, Number.NaN), { kind: "none", paymentAmountCents: 6400, refundedCents: 0 }, "no figure, no change");

// The charge's figure: amount_refunded, or the whole thing when Stripe says the charge is refunded.
check.equal(stripeRefundedCents({ amount_refunded: 1400, refunded: false }), 1400);
check.equal(stripeRefundedCents({ amount_refunded: 6400, refunded: true }), Number.MAX_SAFE_INTEGER, "a fully refunded charge is all of the order");
check.equal(stripeRefundedCents({ refunded: true }), Number.MAX_SAFE_INTEGER, "refunded with no figure counts as all of it");
check.equal(stripeRefundedCents({ refunded: false }), 0);
check.equal(stripeRefundedCents({ amount_refunded: "12" }), 0, "a figure that is not a number is ignored");

console.log(`refundModel: ${checks} checks passed.`);
