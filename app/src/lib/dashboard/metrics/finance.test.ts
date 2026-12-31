// Run: npm test -- src/lib/dashboard/metrics/finance.test.ts
import assert from "node:assert/strict";
import {
  churnPct,
  gainedLostByBucket,
  isMoneyReceived,
  isRevenueMethod,
  methodTotals,
  parseTherapyIds,
  redemptionSummary,
  revenueByBucket,
  revenueMethodTotals,
  revenueSummary,
  splitAcrossTherapies,
  topSpenders,
  windowEndIso,
  wasActiveAt,
  VOUCHER_SALE,
  type PaymentRow,
} from "./finance";
import { seriesBuckets } from "./stats";

const DAY = 86_400_000;
const p = (clientId: number, amount: number, method: string, atMs = 0): PaymentRow => ({ clientId, amount, method, atMs });

assert.ok(isRevenueMethod("cash") && isRevenueMethod("card") && isRevenueMethod("bank_transfer"));
assert.ok(!isRevenueMethod("voucher") && !isRevenueMethod("package"));

const rows = [p(1, 50, "cash"), p(1, 30, "card"), p(2, 20.5, "bank_transfer"), p(3, 99, "voucher"), p(3, 40, "package")];
assert.deepEqual(revenueSummary(rows), { total: 100.5, count: 3, clients: 2, clientTotal: 100.5 }, "voucher and package are not revenue");
assert.deepEqual(revenueSummary([]), { total: 0, count: 0, clients: 0, clientTotal: 0 });

// A gift voucher sold is money received; one with no client is in the total, not the per-client part.
assert.ok(isMoneyReceived(VOUCHER_SALE) && isMoneyReceived("card") && !isMoneyReceived("voucher") && !isMoneyReceived("package"));
assert.ok(!isRevenueMethod(VOUCHER_SALE), "a voucher sale is not a payment method");
const withSales = [...rows, p(1, 25, VOUCHER_SALE), { clientId: null, amount: 60, method: VOUCHER_SALE, atMs: 0 }];
assert.deepEqual(revenueSummary(withSales), { total: 185.5, count: 5, clients: 2, clientTotal: 125.5 });
assert.deepEqual(topSpenders(withSales, 8), [{ clientId: 1, total: 105 }, { clientId: 2, total: 20.5 }], "a sale with no client is left out");
assert.deepEqual(methodTotals([{ clientId: null, amount: 60, method: VOUCHER_SALE, atMs: 0 }]), [{ label: "Gift voucher sold", value: 60 }]);

assert.deepEqual(topSpenders(rows, 8), [{ clientId: 1, total: 80 }, { clientId: 2, total: 20.5 }]);
assert.equal(topSpenders(rows, 1).length, 1);

assert.deepEqual(methodTotals(rows), [
  { label: "Voucher redeemed", value: 99 },
  { label: "Cash", value: 50 },
  { label: "Package credit", value: 40 },
  { label: "Card", value: 30 },
  { label: "Bank transfer", value: 20.5 },
]);

assert.deepEqual(
  revenueMethodTotals(withSales),
  [
    { label: "Gift voucher sold", value: 85 },
    { label: "Cash", value: 50 },
    { label: "Card", value: 30 },
    { label: "Bank transfer", value: 20.5 },
  ],
  "revenueMethodTotals excludes voucher and package redemptions so totals never double-count",
);
assert.deepEqual(redemptionSummary(withSales), { count: 2, total: 139 });

const buckets = seriesBuckets(0, 3 * DAY);
assert.deepEqual(
  revenueByBucket([p(1, 10, "cash", 1), p(1, 5, "card", DAY + 1), p(1, 99, "voucher", DAY + 2), p(1, 7, "cash", 10 * DAY)], buckets),
  [10, 5, 0],
);

assert.deepEqual(parseTherapyIds("[1,2]"), [1, 2]);
assert.deepEqual(parseTherapyIds("nope"), []);
assert.deepEqual(parseTherapyIds(null), []);
assert.deepEqual(parseTherapyIds('{"a":1}'), []);

assert.deepEqual(splitAcrossTherapies(90, [1, 2, 3]), [{ id: 1, amount: 30 }, { id: 2, amount: 30 }, { id: 3, amount: 30 }]);
const odd = splitAcrossTherapies(100, [1, 2, 3]);
assert.equal(Math.round(odd.reduce((s, x) => s + x.amount, 0) * 100), 10000, "parts sum to the total");
assert.deepEqual(odd.map((x) => x.amount), [33.34, 33.33, 33.33]);
assert.deepEqual(splitAcrossTherapies(60, []), [{ id: null, amount: 60 }]);

assert.equal(churnPct(2, 8), 25);
assert.equal(churnPct(0, 0), null, "no members at the start means no rate");

assert.ok(wasActiveAt({ createdAtMs: 5, endedAtMs: null }, 10));
assert.ok(wasActiveAt({ createdAtMs: 5, endedAtMs: 10 }, 10), "ended exactly at the start still counts");
assert.ok(!wasActiveAt({ createdAtMs: 5, endedAtMs: 9 }, 10));
assert.ok(!wasActiveAt({ createdAtMs: 10, endedAtMs: null }, 10), "created at the start is not yet a member");

const gl = gainedLostByBucket([1, DAY + 1, DAY + 2], [2 * DAY + 5], buckets);
assert.deepEqual(gl.map((r) => [r.Gained, r.Lost]), [[1, 0], [2, 0], [0, 1]]);

assert.equal(windowEndIso("2026-10-02", 14), "2026-10-15", "next 14 days inclusive of today is today + 13");
assert.equal(windowEndIso("2026-10-02", 1), "2026-10-02");

console.log("finance.test.ts: ok");
