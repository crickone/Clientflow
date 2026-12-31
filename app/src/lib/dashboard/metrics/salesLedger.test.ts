// Run: npm test -- src/lib/dashboard/metrics/salesLedger.test.ts
//
// Pure unit tests for the Sales ledger classification, summary, breakdown,
// top-buyer ranking, and time-series bucketing rules. Zero DB / server imports.
import assert from "node:assert/strict";

import {
  classifyPaymentSale,
  railFromRawMethod,
  salesByBucket,
  salesByCategory,
  salesByPaymentRail,
  salesByPaymentType,
  summarizeSales,
  topSalesCustomers,
  type SaleRecord,
} from "./salesLedger";
import { seriesBuckets } from "./stats";

// 1. railFromRawMethod
assert.equal(railFromRawMethod("bank_transfer", "Membership: Pro (GoCardless Direct Debit)"), "gocardless_dd");
assert.equal(railFromRawMethod("card", "Membership: Pro (Stripe)"), "stripe_card");
assert.equal(railFromRawMethod("online_card", null), "stripe_card");
assert.equal(railFromRawMethod("card", "Desk terminal"), "card");
assert.equal(railFromRawMethod("cash", null), "cash");
assert.equal(railFromRawMethod("bank_transfer", "SEPA transfer"), "bank_transfer");
assert.equal(railFromRawMethod("other", null), "desk");

// 2. classifyPaymentSale
assert.deepEqual(
  classifyPaymentSale({
    paymentMethod: "card",
    notes: "Membership: Unlimited Monthly (Stripe)",
    appointmentId: null,
    appointmentServices: null,
    packageId: null,
    packageName: null,
  }),
  {
    category: "membership",
    itemLabel: "Unlimited Monthly",
    paymentType: "recurring",
    paymentRail: "stripe_card",
  },
);

assert.deepEqual(
  classifyPaymentSale({
    paymentMethod: "bank_transfer",
    notes: "Membership: Gold Plan (GoCardless)",
    appointmentId: null,
    appointmentServices: null,
    packageId: null,
    packageName: null,
  }),
  {
    category: "membership",
    itemLabel: "Gold Plan",
    paymentType: "recurring",
    paymentRail: "gocardless_dd",
  },
);

assert.deepEqual(
  classifyPaymentSale({
    paymentMethod: "online_card",
    notes: "Online: Summer Recovery Pass (Stripe Checkout)",
    appointmentId: null,
    appointmentServices: null,
    packageId: null,
    packageName: null,
  }),
  {
    category: "online_offer",
    itemLabel: "Summer Recovery Pass",
    paymentType: "one_off",
    paymentRail: "stripe_card",
  },
);

assert.deepEqual(
  classifyPaymentSale({
    paymentMethod: "card",
    notes: null,
    appointmentId: null,
    appointmentServices: null,
    packageId: 42,
    packageName: "5-Session HBOT Pack",
    packagePlanType: "prepaid_sessions",
  }),
  {
    category: "package",
    itemLabel: "5-Session HBOT Pack",
    paymentType: "one_off",
    paymentRail: "card",
  },
);

assert.deepEqual(
  classifyPaymentSale({
    paymentMethod: "card",
    notes: "Booking deposit",
    appointmentId: 7,
    appointmentServices: "HBOT, Red Light",
    packageId: null,
    packageName: null,
  }),
  {
    category: "treatment",
    itemLabel: "HBOT, Red Light",
    paymentType: "deposit",
    paymentRail: "card",
  },
);

assert.deepEqual(
  classifyPaymentSale({
    paymentMethod: "cash",
    notes: "Balance paid at desk",
    appointmentId: 7,
    appointmentServices: "HBOT",
    packageId: null,
    packageName: null,
  }),
  {
    category: "treatment",
    itemLabel: "HBOT",
    paymentType: "balance",
    paymentRail: "cash",
  },
);

assert.deepEqual(
  classifyPaymentSale({
    paymentMethod: "bank_transfer",
    notes: "Retail protein tub",
    appointmentId: null,
    appointmentServices: null,
    packageId: null,
    packageName: null,
  }),
  {
    category: "other",
    itemLabel: "Retail protein tub",
    paymentType: "one_off",
    paymentRail: "bank_transfer",
  },
);

// 3. summarizeSales, breakdowns, top buyers, and bucketing
const DAY = 86_400_000;
const baseMs = Date.UTC(2026, 5, 10, 12, 0, 0);

const sales: SaleRecord[] = [
  {
    id: "payment:1",
    atMs: baseMs,
    clientId: 1,
    clientName: "Ann Murphy",
    itemLabel: "Unlimited Monthly",
    category: "membership",
    paymentType: "recurring",
    paymentRail: "gocardless_dd",
    grossCents: 8900,
    refundedCents: 0,
    netCents: 8900,
    state: "paid",
  },
  {
    id: "offer:2",
    atMs: baseMs + DAY,
    clientId: 2,
    clientName: "Bob Kelly",
    itemLabel: "Intro 3-Pack",
    category: "online_offer",
    paymentType: "one_off",
    paymentRail: "stripe_card",
    grossCents: 12000,
    refundedCents: 3000,
    netCents: 9000,
    state: "partially_refunded",
  },
  {
    id: "offer:3",
    atMs: baseMs + DAY,
    clientId: 3,
    clientName: "Cara Walsh",
    itemLabel: "Cancelled Pass",
    category: "online_offer",
    paymentType: "one_off",
    paymentRail: "stripe_card",
    grossCents: 6000,
    refundedCents: 6000,
    netCents: 0,
    state: "refunded",
  },
  {
    id: "voucher:4",
    atMs: baseMs + 2 * DAY,
    clientId: null,
    clientName: "Walk-in Buyer",
    itemLabel: "Gift voucher (GV-1)",
    category: "gift_voucher",
    paymentType: "one_off",
    paymentRail: "cash",
    grossCents: 5000,
    refundedCents: 0,
    netCents: 5000,
    state: "paid",
  },
  {
    id: "payment:5",
    atMs: baseMs + 2 * DAY,
    clientId: 2,
    clientName: "Bob Kelly",
    itemLabel: "HBOT",
    category: "treatment",
    paymentType: "deposit",
    paymentRail: "card",
    grossCents: 2500,
    refundedCents: 0,
    netCents: 2500,
    state: "paid",
  },
];

// Ann bought before this period; Bob bought twice in this period; Walk-in bought once; Cara fully refunded (excluded from buyers).
const summary = summarizeSales(sales, new Set([1]));
assert.deepEqual(summary, {
  netSalesCents: 25400,
  grossSalesCents: 34400,
  refundedCents: 9000,
  activeSaleCount: 4,
  refundedCount: 2,
  recurringCount: 1,
  oneOffCount: 3,
  avgSaleCents: 6350,
  uniqueBuyers: 3,
  newBuyers: 1,
  repeatBuyers: 2,
});

assert.deepEqual(
  salesByCategory(sales).map((r) => [r.key, r.netCents, r.count]),
  [
    ["online_offer", 9000, 1],
    ["membership", 8900, 1],
    ["gift_voucher", 5000, 1],
    ["treatment", 2500, 1],
  ],
);

assert.deepEqual(
  salesByPaymentRail(sales).map((r) => [r.key, r.netCents, r.count]),
  [
    ["stripe_card", 9000, 1],
    ["gocardless_dd", 8900, 1],
    ["cash", 5000, 1],
    ["card", 2500, 1],
  ],
);

assert.deepEqual(
  salesByPaymentType(sales).map((r) => [r.key, r.netCents, r.count]),
  [
    ["one_off", 14000, 2],
    ["recurring", 8900, 1],
    ["deposit", 2500, 1],
  ],
);

assert.deepEqual(
  topSalesCustomers(sales, 8).map((c) => [c.clientName, c.netCents, c.count]),
  [
    ["Bob Kelly", 11500, 2],
    ["Ann Murphy", 8900, 1],
    ["Walk-in Buyer", 5000, 1],
  ],
);

const buckets = seriesBuckets(baseMs - DAY, baseMs + 3 * DAY);
const totals = salesByBucket(sales, buckets);
assert.equal(
  Math.round(totals.reduce((sum, v) => sum + v, 0) * 100),
  25400,
  "bucket totals sum cleanly to net sales",
);

// Empty ledger
assert.equal(summarizeSales([]).avgSaleCents, null);
assert.equal(summarizeSales([]).uniqueBuyers, 0);

console.log("salesLedger.test.ts: ok");
