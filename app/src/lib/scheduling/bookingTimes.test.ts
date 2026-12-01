/**
 * Pure tests for the treatment form's "Booking times" copy: preset choice,
 * start preview, gap hint and last start. No I/O, no DB.
 * Run: npm test -- src/lib/scheduling/bookingTimes.test.ts
 */
import assert from "node:assert/strict";

import {
  clock,
  customStartError,
  firstStartOn,
  gapHint,
  lastStartLine,
  latestClosingDay,
  presetOf,
  presetValues,
  startsPreview,
  typicalDay,
  type DayHours,
} from "./bookingTimes";

// ---- presets ---------------------------------------------------------------

assert.equal(presetOf("", ""), "any");
assert.equal(presetOf("60", "0"), "hour");
assert.equal(presetOf("60", ""), "hour", "blank offset reads as 0");
assert.equal(presetOf("30", "0"), "every30");
assert.equal(presetOf("20", "0"), "every20");
assert.equal(presetOf("20", "10"), "custom");
assert.equal(presetOf("45", "0"), "custom");
assert.equal(presetOf("", "10"), "custom", "an offset with no interval is not Any free time");

assert.deepEqual(presetValues("any"), { slotIntervalMinutes: "", slotOffsetMinutes: "" });
assert.deepEqual(presetValues("hour"), { slotIntervalMinutes: "60", slotOffsetMinutes: "0" });
assert.deepEqual(presetValues("every30"), { slotIntervalMinutes: "30", slotOffsetMinutes: "0" });
assert.deepEqual(presetValues("every20"), { slotIntervalMinutes: "20", slotOffsetMinutes: "0" });
assert.equal(presetValues("custom"), null);
for (const key of ["any", "hour", "every30", "every20"] as const) {
  const v = presetValues(key)!;
  assert.equal(presetOf(v.slotIntervalMinutes, v.slotOffsetMinutes), key, `${key} round-trips`);
}

// ---- custom validation -----------------------------------------------------

assert.equal(customStartError("20", "10"), null);
assert.equal(customStartError("20", ""), null);
assert.equal(customStartError("", ""), "Every must be a whole number from 5 to 240.");
assert.equal(customStartError("4", "0"), "Every must be a whole number from 5 to 240.");
assert.equal(customStartError("241", "0"), "Every must be a whole number from 5 to 240.");
assert.equal(customStartError("20", "20"), "Starting at must be less than Every.");
assert.equal(customStartError("20", "-1"), "Starting at must be a whole number, 0 or more.");

// ---- days ------------------------------------------------------------------

const WEEK: DayHours[] = [
  { dow: 0, closed: true },
  { dow: 1, closed: false, open: "09:00", close: "19:00" },
  { dow: 2, closed: false, open: "09:00", close: "19:00" },
  { dow: 3, closed: false, open: "09:00", close: "19:00" },
  { dow: 4, closed: false, open: "09:00", close: "20:00" },
  { dow: 5, closed: false, open: "09:00", close: "19:00" },
  { dow: 6, closed: false, open: "10:00", close: "14:00" },
];
assert.deepEqual(typicalDay(WEEK), { openMin: 540, closeMin: 1140 });
assert.deepEqual(latestClosingDay(WEEK), { openMin: 540, closeMin: 1200 });
assert.equal(typicalDay([{ dow: 0, closed: true }]), null);
assert.equal(latestClosingDay([]), null);

assert.equal(clock(9 * 60 + 5), "9:05");
assert.equal(clock(17 * 60 + 55), "17:55");

const NINE_TO_SEVEN = { openMin: 540, closeMin: 1140 };

// ---- start preview ---------------------------------------------------------

assert.equal(
  startsPreview({ interval: "", offset: "", durationMinutes: 60, gapMinutes: 0, day: NINE_TO_SEVEN }),
  "Bookable at any free 15-minute start",
);
assert.equal(
  startsPreview({ interval: "20", offset: "10", durationMinutes: 20, gapMinutes: 0, day: NINE_TO_SEVEN }),
  "Bookable at 9:10, 9:30, 9:50, 10:10 …",
);
assert.equal(
  startsPreview({ interval: "60", offset: "0", durationMinutes: 60, gapMinutes: 0, day: NINE_TO_SEVEN }),
  "Bookable at 9:00, 10:00, 11:00, 12:00 …",
);
// A short day shows only the starts that fit, with no trailing marker.
assert.equal(
  startsPreview({ interval: "60", offset: "0", durationMinutes: 60, gapMinutes: 0, day: { openMin: 540, closeMin: 720 } }),
  "Bookable at 9:00, 10:00, 11:00",
);
assert.equal(
  startsPreview({ interval: "60", offset: "0", durationMinutes: 240, gapMinutes: 0, day: { openMin: 540, closeMin: 720 } }),
  "No start fits between 9:00 and 12:00.",
);
// No open day: the preview runs from 9:00.
assert.equal(
  startsPreview({ interval: "30", offset: "15", durationMinutes: 30, gapMinutes: 0, day: null }),
  "Bookable at 9:15, 9:45, 10:15, 10:45 …",
);
// Values still being typed fall back to the Any free time line.
assert.equal(
  startsPreview({ interval: "3", offset: "", durationMinutes: 30, gapMinutes: 0, day: NINE_TO_SEVEN }),
  "Bookable at any free 15-minute start",
);

assert.equal(firstStartOn("20", "10", NINE_TO_SEVEN), 550);
assert.equal(firstStartOn("", "", { openMin: 490, closeMin: 1140 }), 495, "any free time starts on the next quarter hour");
assert.equal(firstStartOn("", "", null), 540);

// ---- gap hint --------------------------------------------------------------

assert.equal(
  gapHint({ gap: "", durationMinutes: 60, businessGapMinutes: 15, exampleStartMin: 540 }),
  "Blank uses your standard gap of 15 minutes.",
);
assert.equal(
  gapHint({ gap: "", durationMinutes: 60, businessGapMinutes: 0, exampleStartMin: 540 }),
  "Blank uses your standard gap of 0 minutes. Sessions can run back to back.",
);
assert.equal(
  gapHint({ gap: "5", durationMinutes: 60, businessGapMinutes: 15, exampleStartMin: 540 }),
  "A 60-minute session at 9:00 frees up at 10:05.",
);
assert.equal(gapHint({ gap: "0", durationMinutes: 60, businessGapMinutes: 15, exampleStartMin: 540 }), "Sessions can run back to back.");
assert.equal(gapHint({ gap: "1", durationMinutes: 0, businessGapMinutes: 15, exampleStartMin: 540 }), "Held for 1 minute after each session.");
assert.equal(gapHint({ gap: "x", durationMinutes: 60, businessGapMinutes: 15, exampleStartMin: 540 }), "");

// ---- last start ------------------------------------------------------------

// 60 minutes + 5 gap on a 9:00-19:00 day: 17:55 on a 5-minute grid.
assert.equal(
  lastStartLine({ interval: "5", offset: "0", durationMinutes: 60, gapMinutes: 5, day: NINE_TO_SEVEN }),
  "Last start on a 9:00-19:00 day: 17:55",
);
// Any free time steps by 15 minutes, so the same numbers give 17:45.
assert.equal(
  lastStartLine({ interval: "", offset: "", durationMinutes: 60, gapMinutes: 5, day: NINE_TO_SEVEN }),
  "Last start on a 9:00-19:00 day: 17:45",
);
// Infrared 20/10, 20 minutes, no gap: 18:30 is on the grid and ends 18:50.
assert.equal(
  lastStartLine({ interval: "20", offset: "10", durationMinutes: 20, gapMinutes: 0, day: NINE_TO_SEVEN }),
  "Last start on a 9:00-19:00 day: 18:30",
);
assert.equal(
  lastStartLine({ interval: "60", offset: "0", durationMinutes: 600, gapMinutes: 15, day: NINE_TO_SEVEN }),
  "No start fits on a 9:00-19:00 day.",
);
assert.equal(lastStartLine({ interval: "", offset: "", durationMinutes: 60, gapMinutes: 0, day: null }), null);
assert.equal(lastStartLine({ interval: "", offset: "", durationMinutes: 0, gapMinutes: 0, day: NINE_TO_SEVEN }), null);

console.log("bookingTimes: all checks passed.");
