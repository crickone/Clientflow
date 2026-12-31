// Run: npm test -- src/lib/dashboard/metrics/salesLedger.test.ts
//
// Pure unit tests for the Sales ledger classification, summary, breakdown,
// top-buyer ranking, and time-series bucketing rules. Zero DB / server imports.
import assert from "node:assert/strict";

import {
  classifyPaymentSale,
  filterSales,
  itemGroupLabel,
  parseSaleCategory,
  parseSalePaymentRail,
  parseSalePaymentType,
  parseSalesDrillView,
  railFromRawMethod,
  salesByBucket,
  salesByCategory,
  salesByCustomerDetail,
  salesByItem,
  salesByPaymentRail,
  salesByPaymentType,
  summarizeSales,
  topSalesCustomers,
  type SaleRecord,
} from "./salesLedger";
import { buildSalesDrillHref } from "../salesHref";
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

// 4. Drill-down parsers, item grouping, filtering, item breakdown, buyer detail, and href builder
assert.equal(parseSaleCategory("treatment"), "treatment");
assert.equal(parseSaleCategory("bogus"), null);
assert.equal(parseSalePaymentRail("gocardless_dd"), "gocardless_dd");
assert.equal(parseSalePaymentRail("nope"), null);
assert.equal(parseSalePaymentType("deposit"), "deposit");
assert.equal(parseSalePaymentType("nope"), null);
assert.equal(parseSalesDrillView("buyers"), "buyers");
assert.equal(parseSalesDrillView("other"), "all");

assert.equal(
  itemGroupLabel({ category: "gift_voucher", itemLabel: "Gift voucher (OH-8492)" }),
  "Gift voucher",
  "strips unique voucher code for clean item rollups",
);
assert.equal(
  itemGroupLabel({ category: "gift_voucher", itemLabel: "Voucher: HBOT (GV-123)" }),
  "Voucher: HBOT",
);
assert.equal(
  itemGroupLabel({ category: "treatment", itemLabel: "Lymphatic drainage" }),
  "Lymphatic drainage",
);

const extraSales: SaleRecord[] = [
  ...sales,
  {
    id: "voucher:6",
    atMs: baseMs + 3 * DAY,
    clientId: 4,
    clientName: "Dan Doyle",
    itemLabel: "Gift voucher (OH-9999)",
    category: "gift_voucher",
    paymentType: "one_off",
    paymentRail: "card",
    grossCents: 10000,
    refundedCents: 0,
    netCents: 10000,
    state: "paid",
  },
];

// Filtering by category, method, type, and exact item group
assert.equal(filterSales(extraSales, { category: "gift_voucher" }).length, 2);
assert.equal(filterSales(extraSales, { category: "gift_voucher", method: "cash" }).length, 1);
assert.equal(filterSales(extraSales, { type: "deposit" }).length, 1);
assert.equal(filterSales(extraSales, { item: "Gift voucher" }).length, 2, "matches both coded gift vouchers under normalized group label");
assert.equal(filterSales(extraSales, { item: "HBOT" }).length, 1);

// salesByItem rolls up both gift vouchers into one row with 2 buyers & €150.00
const byItem = salesByItem(extraSales);
assert.deepEqual(
  byItem.map((r) => [r.item, r.category, r.count, r.uniqueBuyers, r.netCents]),
  [
    ["Gift voucher", "gift_voucher", 2, 2, 15000],
    ["Intro 3-Pack", "online_offer", 1, 1, 9000],
    ["Unlimited Monthly", "membership", 1, 1, 8900],
    ["HBOT", "treatment", 1, 1, 2500],
  ],
);

// salesByCustomerDetail summarises what each buyer purchased and marks repeat buyers
const buyers = salesByCustomerDetail(extraSales, new Set([1]));
assert.deepEqual(
  buyers.map((b) => [b.clientName, b.isRepeat, b.count, b.netCents, b.itemsSummary]),
  [
    ["Bob Kelly", true, 2, 11500, "HBOT, Intro 3-Pack"],
    ["Dan Doyle", false, 1, 10000, "Gift voucher"],
    ["Ann Murphy", true, 1, 8900, "Unlimited Monthly"],
    ["Walk-in Buyer", false, 1, 5000, "Gift voucher"],
  ],
);

// buildSalesDrillHref preserves range, custom bounds, tab, view, and slice filters
assert.equal(
  buildSalesDrillHref({
    range: { key: "30d", fromIso: "2026-12-01", toIso: "2026-12-31" },
    tab: 2,
    view: "categories",
    category: "treatment",
    item: "Lymphatic drainage",
  }),
  "/dashboard/sales?range=30d&view=categories&category=treatment&item=Lymphatic+drainage&tab=2",
);
assert.equal(
  buildSalesDrillHref({
    range: { key: "custom", fromIso: "2026-12-01", toIso: "2026-12-15" },
    tab: 0,
    method: "gocardless_dd",
  }),
  "/dashboard/sales?range=custom&from=2026-12-01&to=2026-12-15&method=gocardless_dd",
);

console.log("salesLedger.test.ts: ok");
