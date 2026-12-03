// Run: npm test -- src/lib/campaigns/calendarModel.test.ts
import assert from "node:assert/strict";

import {
  buildMonthGrid,
  defaultScheduleInput,
  dublinDateIso,
  dublinInputValue,
  dublinTimeHm,
  initialCalendarMonth,
  partitionUndatedItems,
  shiftCalendarMonth,
  type CampaignCalendarItem,
} from "./calendarModel";

const makeItem = (over: Partial<CampaignCalendarItem>): CampaignCalendarItem => ({
  key: "item-1",
  assetId: 1,
  kind: "email",
  title: "Email 1",
  subtitle: "Email",
  status: "scheduled",
  whenMs: null,
  dateIso: null,
  timeLabel: null,
  channels: [],
  error: null,
  schedulable: true,
  scheduledPostId: null,
  externalId: 10,
  siteId: null,
  preview: { bodyText: "Hello", editHref: "/campaigns/10", editLabel: "Edit" },
  ...over,
});

// 1. Irish timezone formatting across winter (GMT) and summer (IST / UTC+1).
const winterMs = Date.UTC(2026, 11, 4, 10, 0); // 4 Dec 2026 10:00 UTC = 10:00 Dublin
assert.equal(dublinDateIso(winterMs), "2026-12-04");
assert.equal(dublinTimeHm(winterMs), "10:00");
assert.equal(dublinInputValue(winterMs), "2026-12-04T10:00");

const summerMs = Date.UTC(2026, 6, 15, 9, 0); // 15 Jul 2026 09:00 UTC = 10:00 Dublin (IST)
assert.equal(dublinDateIso(summerMs), "2026-07-15");
assert.equal(dublinTimeHm(summerMs), "10:00");
assert.equal(dublinInputValue(summerMs), "2026-07-15T10:00");

// 2. Opening month prefers campaign startsOn, then earliest dated item, then now.
assert.deepEqual(initialCalendarMonth({ startsOn: "2026-12-04" }, [], Date.UTC(2026, 10, 1)), { year: 2026, month: 12 });
assert.deepEqual(
  initialCalendarMonth(
    { startsOn: null },
    [makeItem({ dateIso: "2026-12-09" }), makeItem({ key: "b", dateIso: "2026-12-05" })],
    Date.UTC(2026, 10, 1),
  ),
  { year: 2026, month: 12 },
);
assert.deepEqual(initialCalendarMonth({ startsOn: null }, [], Date.UTC(2026, 10, 3, 12, 0)), { year: 2026, month: 11 });

// 3. Month navigation wraps across year boundaries cleanly.
assert.deepEqual(shiftCalendarMonth(2026, 12, 1), { year: 2027, month: 1 });
assert.deepEqual(shiftCalendarMonth(2026, 1, -1), { year: 2025, month: 12 });

// 4. Monday-first month grid buckets items, sorts chronologically, and marks campaign window.
const e1 = makeItem({ key: "e1", kind: "email", title: "Email 1", whenMs: Date.UTC(2026, 11, 4, 10, 0), dateIso: "2026-12-04", timeLabel: "10:00" });
const s1 = makeItem({ key: "s1", kind: "social", title: "Social 1", whenMs: Date.UTC(2026, 11, 4, 19, 0), dateIso: "2026-12-04", timeLabel: "19:00" });
const sEarlier = makeItem({ key: "s0", kind: "social", title: "Morning post", whenMs: Date.UTC(2026, 11, 4, 8, 30), dateIso: "2026-12-04", timeLabel: "08:30" });
const grid = buildMonthGrid(2026, 12, {
  items: [s1, e1, sEarlier],
  startsOn: "2026-12-04",
  endsOn: "2026-12-24",
  todayIso: "2026-12-03",
});
assert.equal(grid.label, "December 2026");
// Dec 1, 2026 is Tuesday -> Monday Nov 30 is first cell.
assert.equal(grid.weeks[0]![0]!.dateIso, "2026-11-30");
assert.equal(grid.weeks[0]![0]!.inMonth, false);
const dec3 = grid.weeks.flat().find((c) => c.dateIso === "2026-12-03")!;
assert.equal(dec3.isToday, true);
assert.equal(dec3.inCampaignWindow, false);
const dec4 = grid.weeks.flat().find((c) => c.dateIso === "2026-12-04")!;
assert.equal(dec4.inCampaignWindow, true);
assert.equal(dec4.isCampaignStart, true);
assert.deepEqual(dec4.items.map((i) => i.key), ["s0", "e1", "s1"], "day items sort chronologically");
const dec24 = grid.weeks.flat().find((c) => c.dateIso === "2026-12-24")!;
assert.equal(dec24.inCampaignWindow, true);
assert.equal(dec24.isCampaignEnd, true);

// 5. Partitioning undated items separates schedulable assets from evergreen reference assets.
const parts = partitionUndatedItems([
  e1,
  makeItem({ key: "unsched-email", dateIso: null, schedulable: true }),
  makeItem({ key: "offer", kind: "offer", dateIso: null, schedulable: false }),
]);
assert.deepEqual(parts.schedulable.map((i) => i.key), ["unsched-email"]);
assert.deepEqual(parts.evergreen.map((i) => i.key), ["offer"]);

// 6. Default schedule picker prefers future campaign start, else tomorrow 10:00 Dublin.
assert.equal(defaultScheduleInput("2026-12-10", Date.UTC(2026, 11, 3, 12, 0)), "2026-12-10T10:00");
assert.equal(defaultScheduleInput("2026-12-01", Date.UTC(2026, 11, 3, 12, 0)), "2026-12-04T10:00");

console.log("calendarModel.test.ts: all checks passed.");
