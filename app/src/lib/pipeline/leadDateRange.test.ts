import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_TIME, inLeadRange, leadRangeBounds, leadRangeLabel, parseLeadRange, serializeLeadRange } from "./leadDateRange";

// 2 Dec 2026, 10:00 Dublin (GMT in winter).
const NOW = Date.parse("2026-12-02T10:00:00Z");

test("presets resolve to Dublin days, both ends inclusive", () => {
  assert.equal(leadRangeBounds(ALL_TIME, NOW), null);
  assert.deepEqual(leadRangeBounds({ key: "today" }, NOW), { from: "2026-12-02", to: "2026-12-02" });
  assert.deepEqual(leadRangeBounds({ key: "7d" }, NOW), { from: "2026-11-26", to: "2026-12-02" });
  assert.deepEqual(leadRangeBounds({ key: "30d" }, NOW), { from: "2026-11-03", to: "2026-12-02" });
  assert.deepEqual(leadRangeBounds({ key: "month" }, NOW), { from: "2026-12-01", to: "2026-12-02" });
  assert.deepEqual(leadRangeBounds({ key: "lastMonth" }, NOW), { from: "2026-11-01", to: "2026-11-30" });
});

test("last month crosses the year and knows February", () => {
  assert.deepEqual(leadRangeBounds({ key: "lastMonth" }, Date.parse("2027-01-15T12:00:00Z")), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(leadRangeBounds({ key: "lastMonth" }, Date.parse("2028-03-01T12:00:00Z")), { from: "2028-02-01", to: "2028-02-29" });
});

test("today follows the Irish date, not UTC", () => {
  // 23:30 UTC on 14 Jul is 00:30 on 15 Jul in Dublin (IST, UTC+1).
  const lateSummer = Date.parse("2026-07-14T23:30:00Z");
  assert.deepEqual(leadRangeBounds({ key: "today" }, lateSummer), { from: "2026-07-15", to: "2026-07-15" });
});

test("a lead at 23:30 UTC in summer belongs to the next Irish day", () => {
  const lead = Date.parse("2026-07-14T23:30:00Z");
  assert.equal(inLeadRange(lead, { from: "2026-07-15", to: "2026-07-15" }), true);
  assert.equal(inLeadRange(lead, { from: "2026-07-14", to: "2026-07-14" }), false);
  // In winter Dublin is on UTC, so 23:30 UTC stays on the same day.
  const winter = Date.parse("2026-12-01T23:30:00Z");
  assert.equal(inLeadRange(winter, { from: "2026-12-01", to: "2026-12-01" }), true);
});

test("both ends of a range are included", () => {
  const b = { from: "2026-11-03", to: "2026-11-09" };
  assert.equal(inLeadRange(Date.parse("2026-11-03T00:00:00Z"), b), true);
  assert.equal(inLeadRange(Date.parse("2026-11-09T23:59:59Z"), b), true);
  assert.equal(inLeadRange(Date.parse("2026-11-02T23:59:59Z"), b), false);
  assert.equal(inLeadRange(Date.parse("2026-11-10T00:00:00Z"), b), false);
  assert.equal(inLeadRange(Date.parse("1999-01-01T00:00:00Z"), null), true);
});

test("labels name the preset, or the custom days plainly", () => {
  assert.equal(leadRangeLabel(ALL_TIME, NOW), "All time");
  assert.equal(leadRangeLabel({ key: "7d" }, NOW), "Last 7 days");
  assert.equal(leadRangeLabel({ key: "custom", from: "2026-11-03", to: "2026-11-09" }, NOW), "3 Nov to 9 Nov");
  assert.equal(leadRangeLabel({ key: "custom", from: "2026-11-03", to: "2026-11-03" }, NOW), "3 Nov");
  assert.equal(leadRangeLabel({ key: "custom", from: "2025-12-20", to: "2026-01-05" }, NOW), "20 Dec 2025 to 5 Jan");
});

test("stored ranges round-trip; anything malformed is all time", () => {
  for (const r of [ALL_TIME, { key: "today" as const }, { key: "lastMonth" as const }, { key: "custom" as const, from: "2026-11-03", to: "2026-11-09" }]) {
    assert.deepEqual(parseLeadRange(serializeLeadRange(r)), r);
  }
  assert.deepEqual(parseLeadRange("custom:2026-11-09:2026-11-03"), { key: "custom", from: "2026-11-03", to: "2026-11-09" });
  assert.deepEqual(parseLeadRange(null), ALL_TIME);
  assert.deepEqual(parseLeadRange(""), ALL_TIME);
  assert.deepEqual(parseLeadRange("90d"), ALL_TIME);
  assert.deepEqual(parseLeadRange("custom:2026-02-30:2026-03-01"), ALL_TIME);
  assert.deepEqual(parseLeadRange("custom:nope:2026-03-01"), ALL_TIME);
});
