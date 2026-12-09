// Run: npm test -- src/lib/membershipsModel.test.ts
import assert from "node:assert/strict";

import {
  addInterval,
  anchoredUsagePeriod,
  billingPeriod,
  currentBillingDate,
  FITNESS_CATEGORIES,
  membershipCycle,
  nextBillingFor,
} from "./membershipsModel";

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

// Day interval support.
assert.equal(addInterval("2026-06-01", "day", 10), "2026-06-11");
assert.equal(addInterval("2026-02-27", "day", 3), "2026-03-02");
assert.equal(addInterval("2026-06-10", "day", -5), "2026-06-05");
assert.equal(currentBillingDate("2026-06-01", "day", 14, "2026-06-20"), "2026-06-29");
assert.deepEqual(anchoredUsagePeriod("2026-06-01", null, "day", 7, "2026-06-10"), { start: "2026-06-08", end: "2026-06-15" });
assert.deepEqual(anchoredUsagePeriod("2026-01-10", null, "week", 1, "2026-01-17"), { start: "2026-01-17", end: "2026-01-24" });

// Frozen memberships return their stored resume billing date; ending memberships return null.
assert.equal(
  nextBillingFor(
    { status: "frozen", startDate: "2026-01-10", nextBillingDate: "2026-08-01" },
    { billingInterval: "month", billingCount: 1 },
    "2026-06-01",
  ),
  "2026-08-01",
  "frozen keeps its stored resume billing date",
);
assert.equal(
  nextBillingFor(
    { status: "frozen", startDate: "2026-01-10", nextBillingDate: null },
    { billingInterval: "month", billingCount: 1 },
    "2026-06-01",
  ),
  null,
  "frozen without a resume date returns null",
);
assert.equal(
  nextBillingFor(
    { status: "ending", startDate: "2026-01-10", nextBillingDate: "2026-07-10" },
    { billingInterval: "month", billingCount: 1 },
    "2026-06-01",
  ),
  null,
  "ending will not rebill",
);
assert.ok(FITNESS_CATEGORIES.includes("Strength and Conditioning"));

// Migrated / freeze-shifted active billing anchors and future-starting plans.
assert.equal(
  nextBillingFor(
    { status: "active", startDate: "2026-05-25", nextBillingDate: "2027-01-03", billingInterval: "week", billingCount: 4 },
    null,
    "2026-12-08",
  ),
  "2027-01-03",
  "shifted future nextBillingDate is honored directly",
);
assert.equal(
  nextBillingFor(
    { status: "active", startDate: "2026-05-25", nextBillingDate: "2027-01-03", billingInterval: "week", billingCount: 4 },
    null,
    "2027-01-05",
  ),
  "2027-01-31",
  "once a shifted nextBillingDate passes, it rolls forward from the shifted anchor",
);
assert.equal(
  nextBillingFor(
    { status: "active", startDate: "2026-12-26", nextBillingDate: "2026-12-26", billingInterval: "week", billingCount: 4 },
    null,
    "2026-12-08",
  ),
  "2026-12-26",
  "future-starting transition plan keeps its first bill on its startDate",
);
assert.equal(
  nextBillingFor(
    { status: "active", startDate: "2026-01-31", nextBillingDate: "2026-02-28", billingInterval: "month", billingCount: 1 },
    null,
    "2026-03-01",
  ),
  "2026-03-31",
  "unshifted month-end anchor still never drifts",
);
assert.deepEqual(
  anchoredUsagePeriod("2026-05-25", "2027-01-03", "week", 4, "2026-12-08"),
  { start: "2026-12-06", end: "2027-01-03" },
  "shifted billing anchor aligns the current 4-week credit window",
);
assert.deepEqual(
  anchoredUsagePeriod("2026-05-25", "2027-01-03", "week", 4, "2027-01-05"),
  { start: "2027-01-03", end: "2027-01-31" },
  "shifted anchor rolls credit window forward after nextBillingDate passes",
);
assert.deepEqual(
  anchoredUsagePeriod("2026-12-26", "2026-12-26", "week", 4, "2026-12-08"),
  { start: "2026-12-26", end: "2027-01-23" },
  "future-starting plan returns its first period",
);

console.log("membershipsModel.test.ts: ok");
