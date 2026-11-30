// Run: npm test -- src/lib/dashboard/range.test.ts
//
// Dashboard date ranges: every window is whole days ending on the Dublin
// date, toMs is exclusive, toIso inclusive; the previous period is the same length immediately
// before; a bad custom range falls back to 30 days rather than throwing.
import assert from "node:assert/strict";
import { deltaPct, MAX_CUSTOM_RANGE_DAYS, parseRangeKey, previousRange, resolveRange } from "./range";

const now = new Date("2026-10-02T15:00:00Z");

const today = resolveRange("today", now);
assert.equal(today.fromIso, "2026-10-02");
assert.equal(today.toIso, "2026-10-02");
assert.equal(today.days, 1);
assert.equal(today.toMs - today.fromMs, 86_400_000);

const week = resolveRange("7d", now);
assert.equal(week.fromIso, "2026-09-26");
assert.equal(week.toIso, "2026-10-02");
assert.equal(week.days, 7);

assert.equal(resolveRange("30d", now).fromIso, "2026-09-03");
assert.equal(resolveRange("90d", now).days, 90);

const month = resolveRange("month", now);
assert.equal(month.fromIso, "2026-10-01");
assert.equal(month.days, 2);

const prev = previousRange(week);
assert.equal(prev.fromIso, "2026-09-19");
assert.equal(prev.toIso, "2026-09-25");
assert.equal(prev.days, 7);
assert.equal(prev.toMs, week.fromMs);

const custom = resolveRange("custom", now, { from: "2026-09-01", to: "2026-09-10" });
assert.equal(custom.fromIso, "2026-09-01");
assert.equal(custom.toIso, "2026-09-10");
assert.equal(custom.days, 10);
assert.equal(custom.label, "1 Sep - 10 Sep");

const badCustom = resolveRange("custom", now, { from: "2026-09-10", to: "2026-09-01" });
assert.equal(badCustom.key, "30d", "reversed custom range falls back to 30d");
assert.equal(resolveRange("custom", now, { from: "nope" }).key, "30d");
assert.equal(MAX_CUSTOM_RANGE_DAYS, 366);
assert.equal(
  resolveRange("custom", now, { from: "2026-02-31", to: "2026-03-05" }).key,
  "30d",
  "impossible date falls back to 30d",
);
assert.equal(resolveRange("custom", now, { from: "0001-01-01", to: "9999-12-31" }).key, "30d");
const maxSpan = resolveRange("custom", now, { from: "2025-01-01", to: "2026-01-01" });
assert.equal(maxSpan.key, "custom", "exactly 366 days accepted");
assert.equal(maxSpan.days, 366);
assert.equal(resolveRange("custom", now, { from: "2025-01-01", to: "2026-01-02" }).key, "30d", "367 days rejected");

assert.equal(parseRangeKey("7d"), "7d");
assert.equal(parseRangeKey("custom"), "custom");
assert.equal(parseRangeKey("bogus"), null);
assert.equal(parseRangeKey(undefined), null);

// "Today" is the Dublin date: 00:30 in Dublin on 2 July is still 1 July in UTC.
const lateUtc = new Date("2026-07-01T23:30:00Z");
assert.equal(resolveRange("today", lateUtc).fromIso, "2026-07-02", "today is the Dublin date");
assert.equal(resolveRange("today", lateUtc).toIso, "2026-07-02");
assert.equal(resolveRange("7d", lateUtc).toIso, "2026-07-02", "a window ends on the Dublin date");
const newMonth = resolveRange("month", new Date("2026-06-30T23:30:00Z"));
assert.equal(newMonth.fromIso, "2026-07-01", "this month is the Dublin month");
assert.equal(newMonth.days, 1);
// In winter Dublin is on UTC, so nothing moves.
assert.equal(resolveRange("today", new Date("2026-12-01T23:30:00Z")).fromIso, "2026-12-01");

assert.equal(deltaPct(12, 10), 20);
assert.equal(deltaPct(5, 10), -50);
assert.equal(deltaPct(5, 0), null, "no baseline means no percentage");
assert.equal(deltaPct(0, 0), null);

console.log("range.test.ts: ok");
