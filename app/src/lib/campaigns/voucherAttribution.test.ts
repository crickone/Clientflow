// Run: npm test -- src/lib/campaigns/voucherAttribution.test.ts
import assert from "node:assert/strict";

import {
  adSpecsTargetVouchers,
  countAnonymousVoucherBuyers,
  filterVoucherOrdersInWindow,
  voucherAttributionWindow,
} from "./voucherAttribution";

// 1. Detects /vouchers destination URL inside nested adSets -> ads -> creative.linkUrl.
{
  const voucherSpec = JSON.stringify({
    name: "Christmas Gift Vouchers 2026 - Sales",
    adSets: [
      {
        name: "Women",
        ads: [
          {
            name: "01 Socks",
            creative: { linkUrl: "https://www.optimalhealthatinspire.ie/vouchers" },
          },
        ],
      },
    ],
  });
  const offerSpec = JSON.stringify({
    name: "Black Friday Massage",
    adSets: [
      {
        name: "Women",
        ads: [
          {
            name: "01 Offer",
            creative: { linkUrl: "https://www.optimalhealthatinspire.ie/c/black-friday-massage-2026" },
          },
        ],
      },
    ],
  });
  assert.equal(adSpecsTargetVouchers([voucherSpec]), true);
  assert.equal(adSpecsTargetVouchers([offerSpec]), false);
  assert.equal(adSpecsTargetVouchers(["not json", null, undefined]), false);
  assert.equal(
    adSpecsTargetVouchers([
      JSON.stringify({ linkUrl: "https://app.adonisagent.ie/site/optimal-health/vouchers/" }),
    ]),
    true,
  );
}

// 2. Window starts on the earlier of createdAt vs startsOn and ends cleanly on endsOn.
{
  const w = voucherAttributionWindow(
    {
      startsOn: "2026-12-04",
      endsOn: "2026-12-24",
      createdAt: Date.parse("2026-12-03T15:00:00Z"),
    },
    Date.parse("2026-12-04T11:00:00Z"),
  );
  assert.deepEqual(w, { startIso: "2026-12-03", endIso: "2026-12-24" });
}

// 3. Filters strictly paid voucher orders inside the Irish-day window.
{
  const window = { startIso: "2026-12-03", endIso: "2026-12-24" };
  const orders = [
    {
      id: 1,
      status: "expired",
      valueCents: 5000,
      buyerEmail: "test@example.com",
      buyerPhone: null,
      createdAt: Date.parse("2026-12-03T16:00:00Z"),
      paidAt: null,
    },
    {
      id: 2,
      status: "paid",
      valueCents: 20000,
      buyerEmail: "john@example.com",
      buyerPhone: "447710511983",
      createdAt: Date.parse("2026-12-04T10:01:00Z"),
      paidAt: Date.parse("2026-12-04T10:02:00Z"),
    },
    {
      id: 3,
      status: "paid",
      valueCents: 10000,
      buyerEmail: "old@example.com",
      buyerPhone: null,
      createdAt: Date.parse("2026-11-20T10:00:00Z"),
      paidAt: Date.parse("2026-11-20T10:02:00Z"),
    },
  ];
  const kept = filterVoucherOrdersInWindow(orders, window);
  assert.deepEqual(kept.map((o) => o.id), [2]);
}

// 4. Deduplicates distinct anonymous voucher buyers by email, skipping anyone already on the campaign board.
{
  const n = countAnonymousVoucherBuyers([
    { id: 1, buyerEmail: "John@Example.com", clientId: null },
    { id: 2, buyerEmail: "john@example.com", clientId: null },
    { id: 3, buyerEmail: "jane@example.com", clientId: 42 },
  ]);
  assert.equal(n, 1);

  const dedupedWithBoard = countAnonymousVoucherBuyers(
    [
      { id: 1, buyerEmail: "John@Example.com", clientId: null },
      { id: 2, buyerEmail: "other@example.com", clientId: null },
    ],
    ["john@example.com"],
  );
  assert.equal(dedupedWithBoard, 1);
}

console.log("voucherAttribution.test.ts: all checks passed.");
