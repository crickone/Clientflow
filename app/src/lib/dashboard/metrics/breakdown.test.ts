// Run: npm test -- src/lib/dashboard/metrics/breakdown.test.ts
import assert from "node:assert/strict";

import {
  filterActivePackages,
  isPackageStalled,
  packageUsedPct,
  packageValueLeft,
  parseMoneyView,
  parsePackageUseFilter,
  revenueLines,
  spendByClient,
  sumAmounts,
  type PaymentLine,
} from "./breakdown";

const line = (id: number, clientId: number, clientName: string, method: string, amount: number): PaymentLine => ({
  id, atMs: id, clientId, clientName, method, amount, forWhat: "",
});

assert.equal(parseMoneyView("deferred"), "deferred");
assert.equal(parseMoneyView("nope"), null);
assert.equal(parseMoneyView(undefined), null);

const lines = [
  line(1, 1, "Ann", "card", 100),
  line(2, 1, "Ann", "cash", 50.1),
  line(3, 2, "Bob", "bank_transfer", 30),
  line(4, 2, "Bob", "voucher", 80),
  line(5, 3, "Cat", "package", 40),
];
assert.deepEqual(revenueLines(lines).map((l) => l.id), [1, 2, 3], "redemptions are not money received");
assert.equal(sumAmounts(lines), 300.1);
assert.deepEqual(
  spendByClient(lines),
  [
    { clientId: 1, clientName: "Ann", payments: 2, total: 150.1 },
    { clientId: 2, clientName: "Bob", payments: 1, total: 30 },
  ],
  "per client, money received only, largest first; a client with only redemptions is left out",
);

assert.equal(packageValueLeft({ totalSessions: 5, sessionsUsed: 2, pricePaid: 300 }), 180);
assert.equal(packageValueLeft({ totalSessions: 3, sessionsUsed: 1, pricePaid: 100 }), 66.67);
assert.equal(packageValueLeft({ totalSessions: 5, sessionsUsed: 7, pricePaid: 300 }), 0, "overused is never negative");
assert.equal(packageValueLeft({ totalSessions: 0, sessionsUsed: 0, pricePaid: 300 }), 0);
assert.equal(packageUsedPct({ totalSessions: 4, sessionsUsed: 1 }), 25);
assert.equal(packageUsedPct({ totalSessions: 4, sessionsUsed: 9 }), 100);

// Package use filters: all, used, unused, stalled
const NOW = Date.UTC(2027, 0, 1, 12, 0); // 2027-01-01
const pkgs = [
  { id: 1, totalSessions: 1, sessionsUsed: 0, purchaseDate: "2026-11-24", expiryDate: "2027-03-01" }, // unused + stalled (38d old, expires in 59d)
  { id: 2, totalSessions: 5, sessionsUsed: 1, purchaseDate: "2026-11-20", expiryDate: "2027-02-15" }, // used (20%) + stalled
  { id: 3, totalSessions: 1, sessionsUsed: 1, purchaseDate: "2026-11-25", expiryDate: "2027-03-01" }, // used (100%), not stalled
  { id: 4, totalSessions: 3, sessionsUsed: 0, purchaseDate: "2026-12-28", expiryDate: "2027-02-15" }, // unused, too recent (<30d) to be stalled
  { id: 5, totalSessions: 3, sessionsUsed: 0, purchaseDate: "2026-10-01", expiryDate: "2026-12-15" }, // unused, already expired (not stalled)
];
assert.equal(parsePackageUseFilter("stalled"), "stalled");
assert.equal(parsePackageUseFilter("bogus"), "all");
assert.equal(isPackageStalled(pkgs[0]!, NOW), true);
assert.equal(isPackageStalled(pkgs[1]!, NOW), true);
assert.equal(isPackageStalled(pkgs[2]!, NOW), false);
assert.equal(isPackageStalled(pkgs[3]!, NOW), false);
assert.equal(isPackageStalled(pkgs[4]!, NOW), false);
assert.deepEqual(filterActivePackages(pkgs, "all", NOW).map((p) => p.id), [1, 2, 3, 4, 5]);
assert.deepEqual(filterActivePackages(pkgs, "used", NOW).map((p) => p.id), [2, 3]);
assert.deepEqual(filterActivePackages(pkgs, "unused", NOW).map((p) => p.id), [1, 4, 5]);
assert.deepEqual(filterActivePackages(pkgs, "stalled", NOW).map((p) => p.id), [1, 2]);

console.log("breakdown.test.ts: ok");
