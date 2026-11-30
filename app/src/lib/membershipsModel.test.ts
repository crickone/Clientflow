// Run: npm test -- src/lib/membershipsModel.test.ts
import assert from "node:assert/strict";

import { addInterval, billingPeriod, currentBillingDate, membershipCycle, nextBillingFor } from "./membershipsModel";

// Rolls forward to the first billing date on or after today.
assert.equal(currentBillingDate("2026-01-10", "month", 1, "2026-06-01"), "2026-06-10");
assert.equal(currentBillingDate("2026-01-10", "month", 1, "2026-06-10"), "2026-06-10", "today's billing date is today");
assert.equal(currentBillingDate("2026-01-10", "month", 1, "2026-06-11"), "2026-07-10");
assert.equal(currentBillingDate("2026-06-01", "week", 4, "2026-06-01"), "2026-06-29", "the first bill is one cycle after the start");
assert.equal(currentBillingDate("2026-09-01", "month", 1, "2026-06-01"), "2026-10-01", "a start in the future bills one cycle after it");
assert.equal(currentBillingDate("2024-03-05", "year", 1, "2026-06-01"), "2027-03-05");
assert.equal(currentBillingDate("2026-05-01", "week", 2, "2026-06-01"), "2026-06-12");
// A month end bills on the last day of a shorter month, and is counted from
// the start each time so it does not drift to the 28th for good.
assert.equal(addInterval("2026-01-31", "month", 1), "2026-02-28");
assert.equal(addInterval("2024-02-29", "year", 1), "2025-02-28");
assert.equal(addInterval("2026-03-31", "month", -1), "2026-02-28");
assert.equal(currentBillingDate("2026-01-31", "month", 1, "2026-02-15"), "2026-02-28");
assert.equal(currentBillingDate("2026-01-31", "month", 1, "2026-03-01"), "2026-03-31");
assert.equal(currentBillingDate("2026-01-31", "month", 1, "2026-04-15"), "2026-04-30");

// The period holding today.
assert.deepEqual(billingPeriod("2026-01-10", "month", 1, "2026-06-01"), { start: "2026-05-10", end: "2026-06-10" });
assert.deepEqual(billingPeriod("2026-01-10", "month", 1, "2026-06-10"), { start: "2026-06-10", end: "2026-07-10" }, "on a billing day the new period has begun");
assert.deepEqual(billingPeriod("2026-06-01", "week", 4, "2026-06-03"), { start: "2026-06-01", end: "2026-06-29" });
assert.deepEqual(billingPeriod("2026-09-01", "month", 1, "2026-06-01"), { start: "2026-09-01", end: "2026-10-01" });

// Row helper: only active memberships have a next billing date; no plan keeps the stored one.
const row = { status: "active", startDate: "2026-01-10", nextBillingDate: "2026-02-10" };
assert.equal(nextBillingFor(row, { billingInterval: "month", billingCount: 1 }, "2026-06-01"), "2026-06-10");
assert.equal(nextBillingFor(row, null, "2026-06-01"), "2026-02-10");
assert.equal(nextBillingFor({ ...row, status: "cancelled" }, { billingInterval: "month", billingCount: 1 }, "2026-06-01"), null);


// The row's cycle snapshot wins over the plan's; with neither, the stored date.
{
  const plan = { billingInterval: "week" as const, billingCount: 2 };
  assert.deepEqual(membershipCycle({ billingInterval: "month", billingCount: 1 }, plan), { billingInterval: "month", billingCount: 1 });
  assert.deepEqual(membershipCycle({ billingInterval: null, billingCount: null }, plan), plan);
  assert.equal(membershipCycle({}, { billingInterval: null, billingCount: null }), null);
  const snap = { ...row, billingInterval: "month" as const, billingCount: 1 };
  assert.equal(nextBillingFor(snap, plan, "2026-06-01"), "2026-06-10", "snapshot: monthly from 10 January");
  assert.equal(nextBillingFor(snap, null, "2026-06-01"), "2026-06-10", "snapshot without a plan row");
}

console.log("membershipsModel.test.ts: ok");
