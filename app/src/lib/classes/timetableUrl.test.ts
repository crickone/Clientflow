// Run: npm test -- src/lib/classes/timetableUrl.test.ts
//
// Which view the Timetable shows for a URL, and which week it loads. Pure.
import assert from "node:assert/strict";
import { mondayOf, resolveTimetableUrl } from "./timetableUrl";

const today = "2026-12-01"; // a Tuesday

assert.equal(mondayOf("2026-12-01"), "2026-11-30");
assert.equal(mondayOf("2026-11-30"), "2026-11-30");
assert.equal(mondayOf("2026-12-06"), "2026-11-30"); // Sunday belongs to the week before
assert.equal(mondayOf("2027-01-01"), "2026-12-28"); // across a year

// No view named: auto (week on wide screens, today's list on phones).
assert.deepEqual(resolveTimetableUrl({}, today), {
  mode: "auto",
  weekStart: "2026-11-30",
  dayIso: today,
  initialSessionId: null,
});
// A week named without a view: still auto; the phone list shows that week's Monday.
assert.deepEqual(resolveTimetableUrl({ week: "2026-12-10" }, today), {
  mode: "auto",
  weekStart: "2026-12-07",
  dayIso: "2026-12-07",
  initialSessionId: null,
});
// A day named without a view: auto, loading that day's week.
assert.deepEqual(resolveTimetableUrl({ day: "2026-12-18" }, today), {
  mode: "auto",
  weekStart: "2026-12-14",
  dayIso: "2026-12-18",
  initialSessionId: null,
});

// A URL that names a view keeps it.
assert.equal(resolveTimetableUrl({ view: "week" }, today).mode, "week");
assert.equal(resolveTimetableUrl({ view: "day" }, today).mode, "day");
assert.equal(resolveTimetableUrl({ view: "day" }, today).dayIso, today);

// Day view: the day decides the loaded week, even when ?week= disagrees
// (stepping from a Sunday to the next Monday must load the new week).
assert.deepEqual(resolveTimetableUrl({ view: "day", day: "2026-12-07", week: "2026-11-30" }, today), {
  mode: "day",
  weekStart: "2026-12-07",
  dayIso: "2026-12-07",
  initialSessionId: null,
});

// The Dashboard's class link opens that class's booking list.
assert.deepEqual(resolveTimetableUrl({ view: "day", day: "2026-12-01", session: "42" }, today), {
  mode: "day",
  weekStart: "2026-11-30",
  dayIso: "2026-12-01",
  initialSessionId: 42,
});

// Junk is ignored.
assert.equal(resolveTimetableUrl({ session: "abc" }, today).initialSessionId, null);
assert.equal(resolveTimetableUrl({ session: "-3" }, today).initialSessionId, null);
assert.equal(resolveTimetableUrl({ view: "month" }, today).mode, "auto");
assert.equal(resolveTimetableUrl({ view: "day", day: "2026-02-30" }, today).dayIso, today);
assert.equal(resolveTimetableUrl({ week: "next" }, today).weekStart, "2026-11-30");

console.log("timetableUrl.test.ts: ok");
