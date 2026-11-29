// Run: npm test -- src/lib/campaigns/campaignMoney.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  campaignLeadCount,
  campaignMoney,
  campaignWindow,
  convertMrrCents,
  offlineConvertIds,
  type CampaignOrder,
  type ConvertPayment,
} from "./campaignMoney";

const window = { startIso: "2026-11-01", endIso: "2026-12-31" };
const order = (clientId: number | null, amountCents: number, o: Partial<CampaignOrder> = {}): CampaignOrder => ({
  clientId,
  amountCents,
  refundedCents: 0,
  status: "paid",
  paymentId: null,
  ...o,
});
let payId = 1;
const pay = (clientId: number, amountEur: number, method: string, atIso: string, id = payId++, notes: string | null = null): ConvertPayment => ({
  id,
  clientId,
  amountEur,
  method,
  atMs: Date.parse(atIso),
  notes,
});

test("one buyer, two orders: two sales, one convert, both amounts in cash", () => {
  const r = campaignMoney({ orders: [order(1, 5000), order(1, 3000)], offlineConverts: [], offlinePayments: [], window });
  assert.equal(r.sales, 2);
  assert.equal(r.converts, 1);
  assert.equal(r.cashCents, 8000);
});

test("a refunded order is no sale and no cash", () => {
  const r = campaignMoney({ orders: [order(1, 5000, { status: "refunded", refundedCents: 5000 })], offlineConverts: [], offlinePayments: [], window });
  assert.deepEqual([r.sales, r.converts, r.cashCents], [0, 0, 0]);
});

test("a paid order refunded in full is no sale", () => {
  const r = campaignMoney({ orders: [order(1, 5000, { refundedCents: 5000 })], offlineConverts: [], offlinePayments: [], window });
  assert.deepEqual([r.sales, r.converts, r.cashCents], [0, 0, 0]);
});

test("a partial refund keeps the sale and counts the amount kept", () => {
  const r = campaignMoney({ orders: [order(1, 5000, { refundedCents: 1500 })], offlineConverts: [], offlinePayments: [], window });
  assert.equal(r.sales, 1);
  assert.equal(r.converts, 1);
  assert.equal(r.cashCents, 3500);
});

test("a won lead with no order and a card payment in the window is an offline sale", () => {
  const r = campaignMoney({
    orders: [],
    offlineConverts: [7],
    offlinePayments: [pay(7, 120, "card", "2026-11-10T10:00:00Z")],
    window,
  });
  assert.equal(r.sales, 1);
  assert.equal(r.converts, 1);
  assert.equal(r.cashCents, 12000);
  assert.deepEqual(r.offlineConverts, [7]);
});

test("a payment outside the window is left out", () => {
  const r = campaignMoney({
    orders: [],
    offlineConverts: [7],
    offlinePayments: [pay(7, 50, "cash", "2026-10-15T10:00:00Z"), pay(7, 60, "cash", "2027-01-02T10:00:00Z")],
    window,
  });
  assert.equal(r.sales, 1, "still a convert");
  assert.equal(r.cashCents, 0);
});

test("payment days are Irish days: 23:30 UTC on 31 Dec is 31 Dec in Dublin (winter, UTC+0)", () => {
  const r = campaignMoney({ orders: [], offlineConverts: [7], offlinePayments: [pay(7, 10, "card", "2026-12-31T23:30:00Z")], window });
  assert.equal(r.cashCents, 1000);
});

test("summer Dublin day: 23:30 UTC on 31 Jul is 1 Aug in Dublin (UTC+1), so it falls outside a window ending 31 Jul", () => {
  const summer = { startIso: "2026-07-01", endIso: "2026-07-31" };
  const r = campaignMoney({
    orders: [],
    offlineConverts: [7],
    offlinePayments: [
      pay(7, 10, "card", "2026-07-31T23:30:00Z"), // 1 Aug in Dublin: out
      pay(7, 20, "card", "2026-07-30T23:30:00Z"), // 31 Jul in Dublin: in
    ],
    window: summer,
  });
  assert.equal(r.cashCents, 2000);
});

test("a payment noted Online: with no payment_id link is an online sale, never offline cash", () => {
  const r = campaignMoney({
    orders: [],
    offlineConverts: [7],
    offlinePayments: [pay(7, 50, "card", "2026-11-10T10:00:00Z", 601, "Online: Intro pack"), pay(7, 30, "card", "2026-11-11T10:00:00Z", 602, "Front desk")],
    window,
  });
  assert.equal(r.sales, 1, "still an offline convert");
  assert.equal(r.cashCents, 3000);
});

test("a won lead whose only payment is noted Online: contributes no offline cash", () => {
  const r = campaignMoney({
    orders: [],
    offlineConverts: [7],
    offlinePayments: [pay(7, 50, "card", "2026-11-10T10:00:00Z", 603, "Online: Intro pack")],
    window,
  });
  assert.equal(r.cashCents, 0);
});

test("a client with a refunded order for the campaign is a refunded buyer, not an offline convert", () => {
  const r = campaignMoney({
    orders: [order(5, 5000, { status: "refunded", refundedCents: 5000 })],
    offlineConverts: [5],
    offlinePayments: [pay(5, 40, "card", "2026-11-10T10:00:00Z")],
    window,
  });
  assert.deepEqual([r.sales, r.converts, r.cashCents], [0, 0, 0]);
  assert.deepEqual(r.offlineConverts, []);
});

test("offlineConvertIds: drops buyers and fully refunded clients, keeps the rest once", () => {
  const ids = offlineConvertIds(
    [
      order(1, 5000),
      order(2, 5000, { status: "refunded", refundedCents: 5000 }),
      order(3, 5000, { refundedCents: 5000 }),
      order(4, 5000, { refundedCents: 1000 }),
      order(5, 5000, { status: "pending" }),
    ],
    [1, 2, 3, 4, 5, 6, 6],
  );
  assert.deepEqual(ids, [5, 6]);
});

test("a voucher-method payment is a redemption and is left out", () => {
  const r = campaignMoney({
    orders: [],
    offlineConverts: [7],
    offlinePayments: [pay(7, 80, "voucher", "2026-11-10T10:00:00Z"), pay(7, 40, "package", "2026-11-11T10:00:00Z")],
    window,
  });
  assert.equal(r.cashCents, 0);
});

test("a won lead who bought online is not also an offline convert", () => {
  const r = campaignMoney({
    orders: [order(3, 5000, { paymentId: 99 })],
    offlineConverts: [3],
    offlinePayments: [pay(3, 50, "card", "2026-11-10T10:00:00Z", 99), pay(3, 20, "card", "2026-11-12T10:00:00Z")],
    window,
  });
  assert.equal(r.sales, 1);
  assert.equal(r.converts, 1);
  assert.equal(r.cashCents, 5000, "only the order; their other payments are not added");
  assert.deepEqual(r.offlineConverts, []);
});

test("a payment owned by another offer order is never counted twice", () => {
  const r = campaignMoney({
    orders: [],
    offlineConverts: [7],
    offlinePayments: [pay(7, 50, "card", "2026-11-10T10:00:00Z", 501), pay(7, 30, "card", "2026-11-11T10:00:00Z", 502)],
    window,
    orderPaymentIds: [501],
  });
  assert.equal(r.cashCents, 3000);
});

test("online and offline together", () => {
  const r = campaignMoney({
    orders: [order(1, 5000), order(2, 4000, { status: "refunded", refundedCents: 4000 }), order(null, 2500)],
    offlineConverts: [7, 7, 8],
    offlinePayments: [pay(7, 100, "card", "2026-11-10T10:00:00Z"), pay(8, 25.5, "bank_transfer", "2026-11-20T10:00:00Z")],
    window,
  });
  assert.equal(r.sales, 2 + 2, "two paid orders, two offline converts");
  assert.equal(r.converts, 2 + 2, "buyer 1, a buyer with no client, clients 7 and 8");
  assert.equal(r.cashCents, 5000 + 2500 + 10000 + 2550);
});

test("nothing → zeros", () => {
  const r = campaignMoney({ orders: [], offlineConverts: [], offlinePayments: [], window });
  assert.deepEqual([r.sales, r.converts, r.cashCents], [0, 0, 0]);
});

// ── window ──────────────────────────────────────────────────────────────

test("window: starts_on to ends_on + 30 days", () => {
  assert.deepEqual(campaignWindow({ startsOn: "2026-11-01", endsOn: "2026-11-30", createdAt: new Date("2026-10-01T10:00:00Z") }, Date.parse("2026-11-15T10:00:00Z")), {
    startIso: "2026-11-01",
    endIso: "2026-12-30",
  });
});

test("window: no start date uses the Irish day the campaign was made; no end date runs to today", () => {
  // 23:30 UTC on 5 October is 00:30 on 6 October in Dublin (summer time).
  assert.deepEqual(campaignWindow({ startsOn: null, endsOn: null, createdAt: new Date("2026-10-05T23:30:00Z") }, Date.parse("2026-11-15T10:00:00Z")), {
    startIso: "2026-10-06",
    endIso: "2026-11-15",
  });
});

// ── leads ───────────────────────────────────────────────────────────────

test("leads: inbox-only and unfinished checkouts are left out; a buyer counts once", () => {
  const n = campaignLeadCount(
    [
      { id: 1, clientId: null, source: "form", inboxOnly: false },
      { id: 2, clientId: null, source: "form", inboxOnly: true },
      { id: 3, clientId: null, source: "checkout", inboxOnly: false },
      { id: 4, clientId: 10, source: "offer", inboxOnly: false },
      { id: 5, clientId: 10, source: "form", inboxOnly: false },
      { id: 6, clientId: 11, source: "checkout", inboxOnly: false },
    ],
    [10, 11],
  );
  // lead 1, buyer 10 once, buyer 11 (a checkout card that went on to pay)
  assert.equal(n, 3);
});

test("leads: a buyer with no card on the board still counts as a lead", () => {
  assert.equal(campaignLeadCount([{ id: 1, clientId: null, source: "form", inboxOnly: false }], [20]), 2);
});

// ── MRR ─────────────────────────────────────────────────────────────────

test("MRR: active memberships started in the window only", () => {
  const mrr = convertMrrCents(
    [
      { priceCents: 5000, status: "active", startDate: "2026-11-05" },
      { priceCents: 4000, status: "active", startDate: "2026-10-01" },
      { priceCents: 3000, status: "cancelled", startDate: "2026-11-06" },
      { priceCents: 2000, status: "expired", startDate: "2026-11-07" },
      { priceCents: 1000, status: "active", startDate: "2027-02-01" },
    ],
    window,
  );
  assert.equal(mrr, 5000);
});
