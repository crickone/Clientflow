// Run: npm test -- src/lib/scheduling/blockOutsModel.test.ts
import assert from "node:assert/strict";

import {
  blockAppliesToLane,
  blockAppliesToTherapies,
  buildDayCalendarOverlay,
  computeQuickBlockTimes,
  formatBlockScopeLabel,
  parseBlockTherapyIds,
  serializeBlockTherapyIds,
  snapClickMinutes,
} from "./blockOutsModel";

// Parsing & serializing scoped therapy IDs.
assert.deepEqual(parseBlockTherapyIds(null), []);
assert.deepEqual(parseBlockTherapyIds(""), []);
assert.deepEqual(parseBlockTherapyIds("not-json"), []);
assert.deepEqual(parseBlockTherapyIds("[3, 1, 3, -1, 0, \"2\"]"), [3, 1, 2]);
assert.equal(serializeBlockTherapyIds([]), null);
assert.equal(serializeBlockTherapyIds([4, 4, 2]), "[4,2]");

// Applicability to requested bookings & Day calendar lanes.
assert.equal(blockAppliesToTherapies(undefined, [1]), true, "whole-clinic applies to any therapy");
assert.equal(blockAppliesToTherapies([], []), true, "whole-clinic applies even with empty therapy list");
assert.equal(blockAppliesToTherapies([3, 4], [3]), true, "matching scoped therapy is blocked");
assert.equal(blockAppliesToTherapies([3, 4], [1, 4]), true, "multi-treatment booking sharing a blocked therapy is blocked");
assert.equal(blockAppliesToTherapies([3, 4], [1, 2]), false, "unrelated therapies stay open");
assert.equal(blockAppliesToTherapies([3, 4], []), false, "scoped block does not apply to generic empty request");

assert.equal(blockAppliesToLane([], [1, 2]), true, "whole-clinic renders in every lane");
assert.equal(blockAppliesToLane([3], [3, 4]), true, "scoped block renders in matching lane");
assert.equal(blockAppliesToLane([3], [1, 2]), false, "scoped block stays out of other lanes");

// Scope labels (exact lane match vs individual names).
const therapies = new Map([
  [1, { name: "HBOT 60 min" }],
  [2, { name: "HBOT 90 min" }],
  [3, { name: "Infrared Therapy" }],
  [4, { name: "Sports Massage" }],
]);
const lanes = [
  { label: "HBOT", therapyIds: [1, 2] },
  { label: "Infrared", therapyIds: [3] },
];
assert.equal(formatBlockScopeLabel([], therapies, lanes), "Whole clinic");
assert.equal(formatBlockScopeLabel([1, 2], therapies, lanes), "HBOT");
assert.equal(formatBlockScopeLabel([3], therapies, lanes), "Infrared");
assert.equal(formatBlockScopeLabel([1, 4], therapies, lanes), "HBOT 60 min, Sports Massage");
assert.equal(formatBlockScopeLabel([1, 3, 4], therapies, lanes), "HBOT 60 min +2");

// Snapping clicked Y-coordinates to 15-minute slots.
assert.equal(snapClickMinutes(9 * 60 + 14, 15, 8 * 60, 20 * 60), 9 * 60);
assert.equal(snapClickMinutes(9 * 60 + 16, 15, 8 * 60, 20 * 60), 9 * 60 + 15);
assert.equal(snapClickMinutes(7 * 60 + 30, 15, 8 * 60, 20 * 60), 8 * 60, "clamped to openMin");
assert.equal(snapClickMinutes(20 * 60 + 5, 15, 8 * 60, 20 * 60), 19 * 60 + 45, "clamped inside closing");

assert.deepEqual(computeQuickBlockTimes(13 * 60 + 8, 60, 8 * 60, 20 * 60), {
  startTime: "13:00",
  endTime: "14:00",
});
assert.deepEqual(computeQuickBlockTimes(19 * 60 + 30, 60, 8 * 60, 20 * 60), {
  startTime: "19:30",
  endTime: "20:00",
});

// Day overlay separates outside-hours from clickable whole-clinic and scoped blocks.
const overlay = buildDayCalendarOverlay(
  new Date("2030-01-07T12:00:00"), // Monday (dow=1)
  [{ dow: 1, closed: false, open: "09:00", close: "18:00" }],
  [
    {
      id: 10,
      type: "one_off",
      date: "2030-01-07",
      endDate: "2030-01-07",
      dayOfWeek: null,
      daysOfWeek: null,
      therapyIds: null,
      startTime: "13:00",
      endTime: "14:00",
      reason: "Lunch",
      createdAt: new Date(),
    },
    {
      id: 11,
      type: "recurring",
      date: null,
      endDate: null,
      dayOfWeek: null,
      daysOfWeek: "1,3",
      therapyIds: "[1,2]",
      startTime: "15:00",
      endTime: "16:30",
      reason: "Chamber servicing",
      createdAt: new Date(),
    },
  ],
  8 * 60,
  20 * 60,
);
assert.equal(overlay.closed, false);
assert.deepEqual(overlay.outsideHours, [
  { s: 8 * 60, e: 9 * 60 },
  { s: 18 * 60, e: 20 * 60 },
]);
assert.equal(overlay.blocks.length, 2);
assert.equal(overlay.blocks[0].isWholeClinic, true);
assert.equal(overlay.blocks[1].isWholeClinic, false);
assert.deepEqual(overlay.blocks[1].therapyIds, [1, 2]);

console.log("blockOutsModel.test.ts: ok");
