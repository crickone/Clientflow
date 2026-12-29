// Run: npm test -- src/components/progress/trainingCalendarModel.test.ts
import assert from "node:assert/strict";

import { buildTrainingCalendar } from "./trainingCalendarModel";

// Today is Tuesday 2026-12-29
const data = buildTrainingCalendar({
  todayKey: "2026-12-29",
  weeks: 12,
  workouts: [
    { date: "2026-12-29", title: "Upper Strength" },
    { date: "2026-12-22", title: "Lower Body" },
    { date: "2026-08-01", title: "Too old" }, // outside 12 weeks -> ignored
    { date: "2026-12-31", title: "Future log" }, // future -> ignored
  ],
  classes: [
    { date: "2026-12-29", name: "6:30am Conditioning" },
    { date: "2026-12-28", name: "Strength & Sweat" },
    { date: "2026-11-18", name: "Engine" },
  ],
});

assert.equal(data.columns.length, 12, "always 12 week columns");
for (const col of data.columns) {
  assert.equal(col.days.length, 7, "every week column has 7 days Mon to Sun");
}

// Current week (last column) starts Monday 2026-12-28
const lastCol = data.columns[11];
assert.equal(lastCol.weekStart, "2026-12-28");
assert.equal(lastCol.days[0].date, "2026-12-28");
assert.equal(lastCol.days[0].kind, "class");
assert.equal(lastCol.days[1].date, "2026-12-29");
assert.equal(lastCol.days[1].isToday, true);
assert.equal(lastCol.days[1].kind, "both", "workout + class on same day marks as both");
assert.equal(lastCol.days[1].total, 2);
assert.equal(lastCol.days[2].date, "2026-12-30");
assert.equal(lastCol.days[2].isFuture, true, "future days in current week are flagged");
assert.equal(lastCol.days[2].kind, "none");

// Summary stats count unique active days and exact sessions within window
assert.equal(data.stats.activeDays, 4, "4 unique active days (Dec 29, Dec 28, Dec 22, Nov 18)");
assert.equal(data.stats.totalWorkouts, 2);
assert.equal(data.stats.totalClasses, 3);
assert.equal(data.stats.totalSessions, 5);
assert.equal(data.stats.activeWeeks, 3);
assert.equal(data.stats.thisWeekDays, 2);

// Empty activity produces clean zeroed 12-week calendar
const empty = buildTrainingCalendar({
  todayKey: "2026-12-29",
  workouts: [],
  classes: [],
});
assert.equal(empty.columns.length, 12);
assert.equal(empty.stats.activeDays, 0);
assert.equal(empty.stats.totalSessions, 0);
assert.equal(empty.stats.activeWeeks, 0);

console.log("trainingCalendarModel: ok");
