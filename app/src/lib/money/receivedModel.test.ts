// Run: npm test -- src/lib/money/receivedModel.test.ts
import assert from "node:assert/strict";

import { VOUCHER_SALE, type PaymentRow } from "@/lib/dashboard/metrics/finance";
import { moneyReceived, onDublinDays, onLocalDays, voucherSaleRows, type VoucherSale } from "./receivedModel";

const at = (iso: string) => Date.parse(iso);
const pay = (clientId: number, amount: number, method: string, atIso: string): PaymentRow => ({ clientId, amount, method, atMs: at(atIso) });
const sale = (amount: number, atIso: string, channel: "desk" | "online", o: Partial<VoucherSale> = {}): VoucherSale => ({
  amount,
  atMs: at(atIso),
  channel,
  buyerClientId: null,
  cancelled: false,
  ...o,
});

// 1 to 3 November 2026 (Irish winter time, so Dublin = UTC) plus a summer edge case below.
const payments: PaymentRow[] = [
  pay(1, 50, "cash", "2026-11-01T10:00:00Z"),
  pay(1, 30, "card", "2026-11-02T10:00:00Z"),
  pay(2, 20.5, "bank_transfer", "2026-11-03T10:00:00Z"),
  pay(2, 80, "voucher", "2026-11-02T11:00:00Z"),
  pay(3, 40, "package", "2026-11-02T12:00:00Z"),
  pay(3, 999, "card", "2026-10-31T10:00:00Z"),
];
const sales: VoucherSale[] = [
  sale(100, "2026-11-01T15:00:00Z", "desk", { buyerClientId: 1 }),
  sale(60, "2026-11-03T15:00:00Z", "online"),
  sale(70, "2026-11-02T15:00:00Z", "desk", { cancelled: true }),
  sale(25, "2026-11-04T15:00:00Z", "online"),
];

const r = moneyReceived(payments, sales, "2026-11-01", "2026-11-03");
assert.equal(r.total, 260.5, "cash + card + bank transfer + voucher sales; voucher and package methods and the cancelled voucher are out");
assert.equal(r.paymentsTotal, 100.5);
assert.equal(r.voucherSalesTotal, 160);
assert.equal(r.onlineVoucherTotal, 60);
assert.equal(r.onlineVoucherCount, 1);
assert.equal(r.count, 5, "three payments and two voucher sales");
assert.deepEqual(r.days, [
  { day: "2026-11-01", total: 150 },
  { day: "2026-11-02", total: 30 },
  { day: "2026-11-03", total: 80.5 },
]);

// Irish summer time: 23:30 UTC on 30 June is 00:30 on 1 July in Dublin.
const summer = moneyReceived([pay(1, 10, "card", "2026-06-30T23:30:00Z")], [sale(5, "2026-06-30T23:45:00Z", "online")], "2026-07-01", "2026-07-01");
assert.equal(summer.total, 15, "bucketed by the Dublin day");
assert.deepEqual(summer.days, [{ day: "2026-07-01", total: 15 }]);
assert.equal(moneyReceived([pay(1, 10, "card", "2026-06-30T23:30:00Z")], [], "2026-06-30", "2026-06-30").total, 0);

// Voucher sales as payment-shaped rows, cancelled ones dropped.
assert.deepEqual(voucherSaleRows(sales).map((x) => [x.clientId, x.amount, x.method]), [
  [1, 100, VOUCHER_SALE],
  [null, 60, VOUCHER_SALE],
  [null, 25, VOUCHER_SALE],
]);

// Rows kept to the Dublin days, each moved to noon UTC of its Dublin day.
const kept = onDublinDays([pay(1, 10, "card", "2026-06-30T23:30:00Z"), pay(1, 4, "card", "2026-07-02T09:00:00Z")], "2026-07-01", "2026-07-01");
assert.deepEqual(kept, [{ clientId: 1, amount: 10, method: "card", atMs: at("2026-07-01T12:00:00Z") }]);

// Non-Dublin tenant timezone: 2026-07-01T14:30:00Z is 00:30 on 2026-07-02 in Sydney (UTC+10).
const sydney = moneyReceived(
  [pay(1, 80, "card", "2026-07-01T14:30:00Z")],
  [],
  "2026-07-02",
  "2026-07-02",
  "Australia/Sydney",
);
assert.equal(sydney.total, 80);
assert.deepEqual(sydney.days, [{ day: "2026-07-02", total: 80 }]);
assert.equal(
  moneyReceived([pay(1, 80, "card", "2026-07-01T14:30:00Z")], [], "2026-07-01", "2026-07-01", "Australia/Sydney").total,
  0,
);
const sydneyRows = onLocalDays(
  [pay(1, 80, "card", "2026-07-01T14:30:00Z")],
  "2026-07-02",
  "2026-07-02",
  "Australia/Sydney",
);
assert.deepEqual(sydneyRows, [{ clientId: 1, amount: 80, method: "card", atMs: at("2026-07-02T12:00:00Z") }]);

// US West (UTC-7 in summer): 2026-07-02T03:00:00Z is 20:00 on 2026-07-01 in Los Angeles.
const la = moneyReceived(
  [pay(1, 45, "cash", "2026-07-02T03:00:00Z")],
  [],
  "2026-07-01",
  "2026-07-01",
  "America/Los_Angeles",
);
assert.equal(la.total, 45);
assert.deepEqual(la.days, [{ day: "2026-07-01", total: 45 }]);

assert.deepEqual(moneyReceived([], [], "2026-11-01", "2026-11-01"), {
  total: 0,
  count: 0,
  paymentsTotal: 0,
  voucherSalesTotal: 0,
  onlineVoucherTotal: 0,
  onlineVoucherCount: 0,
  days: [{ day: "2026-11-01", total: 0 }],
});

console.log("receivedModel.test.ts: ok");
