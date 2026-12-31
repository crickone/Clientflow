// Run: npm test -- src/lib/dashboard/metrics/vouchers.test.ts
//
// Pure unit tests for Gift Vouchers dashboard metrics: bought vs redeemed,
// live liability, redemption rate, channel split, status breakdown, and
// chronological activity feed. Zero DB / server imports.
import assert from "node:assert/strict";

import {
  boughtVsRedeemedByBucket,
  mergeVoucherActivity,
  summarizeVoucherPeriod,
  summarizeVoucherStanding,
  voucherSalesByChannel,
  type VoucherRedemptionEvent,
  type VoucherSaleEvent,
  type VoucherStandingRow,
} from "./vouchers";
import { seriesBuckets } from "./stats";

const DAY = 86_400_000;
const baseMs = Date.UTC(2026, 11, 10, 12, 0, 0);

const sales: VoucherSaleEvent[] = [
  {
    id: "desk:1",
    voucherId: 1,
    code: "GV-100",
    atMs: baseMs,
    amountCents: 10000,
    channel: "desk",
    buyerName: "Ann Murphy",
    recipientName: "Mary",
    itemLabel: "Gift voucher",
  },
  {
    id: "online:2",
    voucherId: 2,
    code: "GV-200",
    atMs: baseMs + DAY,
    amountCents: 15000,
    channel: "online",
    buyerName: "Bob Kelly",
    recipientName: "Tom",
    itemLabel: "Treatment voucher: HBOT",
  },
];

const redemptions: VoucherRedemptionEvent[] = [
  {
    id: "redemption:1",
    voucherId: 1,
    code: "GV-100",
    atMs: baseMs + 2 * DAY,
    amountCents: 4000,
    personName: "Mary Murphy",
    clientId: 10,
    detail: "Redeemed for Infrared Therapy",
  },
];

assert.deepEqual(summarizeVoucherPeriod(sales, redemptions), {
  boughtCents: 25000,
  boughtCount: 2,
  deskBoughtCents: 10000,
  deskBoughtCount: 1,
  onlineBoughtCents: 15000,
  onlineBoughtCount: 1,
  redeemedCents: 4000,
  redeemedCount: 1,
  netChangeCents: 21000,
});

assert.deepEqual(voucherSalesByChannel(sales), [
  { key: "online", label: "Online store", cents: 15000, count: 1 },
  { key: "desk", label: "Sold at desk", cents: 10000, count: 1 },
]);

const standingRows: VoucherStandingRow[] = [
  // Open unused €150
  { id: 1, code: "V1", valueCents: 15000, balanceCents: 15000, isRedeemed: false, expiryDate: "2027-06-01", source: "online" },
  // Partially used: €100 value, €60 left (€40 redeemed)
  { id: 2, code: "V2", valueCents: 10000, balanceCents: 6000, isRedeemed: false, expiryDate: "2027-06-01", source: "staff" },
  // Fully redeemed: €80 value, €0 left
  { id: 3, code: "V3", valueCents: 8000, balanceCents: 0, isRedeemed: true, expiryDate: "2027-06-01", source: "staff" },
  // Expired unused: €70 value, €70 left, expired yesterday
  { id: 4, code: "V4", valueCents: 7000, balanceCents: 7000, isRedeemed: false, expiryDate: "2026-12-01", source: "staff" },
];

const standing = summarizeVoucherStanding(standingRows, "2026-12-31");
assert.equal(standing.issuedCents, 40000);
assert.equal(standing.issuedCount, 4);
assert.equal(standing.redeemedAllTimeCents, 12000, "€40 partial + €80 full");
assert.equal(standing.redemptionRatePct, 30, "12000 / 40000 = 30%");
assert.equal(standing.outstandingCents, 21000, "€150 open + €60 partial; expired €70 excluded from live liability");
assert.equal(standing.openCount, 2);
assert.equal(standing.expiredUnusedCents, 7000);
assert.equal(standing.expiredCount, 1);
assert.deepEqual(
  standing.statusBuckets.map((b) => [b.key, b.count, b.valueCents]),
  [
    ["open", 1, 15000],
    ["partial", 1, 6000],
    ["redeemed", 1, 8000],
    ["expired", 1, 7000],
  ],
);

const buckets = seriesBuckets(baseMs - DAY, baseMs + 3 * DAY);
const series = boughtVsRedeemedByBucket(sales, redemptions, buckets);
assert.equal(
  Math.round(series.reduce((s, r) => s + r.Bought, 0) * 100),
  25000,
);
assert.equal(
  Math.round(series.reduce((s, r) => s + r.Redeemed, 0) * 100),
  4000,
);

const activity = mergeVoucherActivity(sales, redemptions, 10);
assert.deepEqual(
  activity.map((a) => [a.kind, a.code, a.amountCents]),
  [
    ["redeemed", "GV-100", 4000],
    ["bought", "GV-200", 15000],
    ["bought", "GV-100", 10000],
  ],
);

console.log("vouchers.test.ts: ok");
