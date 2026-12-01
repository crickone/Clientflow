/**
 * Pure tests for per-treatment booking patterns: the start grid and the gap a
 * booking keeps after it. No I/O, no DB. The times these give a day are
 * tested through the Booking rules (bookingRules.test.ts).
 * Run: npm test -- src/lib/scheduling/slotPattern.test.ts
 */
import assert from "node:assert/strict";

import { hmToMin, minToHm } from "./clock";
import { firstConflict, type ResourceLimit } from "./resourceDemand";
import {
  firstGridStart,
  gapForTreatments,
  gapOf,
  gridForTreatments,
  gridOf,
  gridStarts,
  onSlotGrid,
  parseSlotPattern,
  startsNearest,
} from "./slotPattern";

const LIMITS = new Map<number, ResourceLimit>([[1, { id: 1, name: "Machine", concurrency: 1 }]]);
const WANTS_1 = new Map([[1, 1]]);

const INFRARED = gridOf({ slotIntervalMinutes: 20, slotOffsetMinutes: 10 })!;
const HBOT = gridOf({ slotIntervalMinutes: 60, slotOffsetMinutes: 0 })!;
const PEMF = gridOf({ slotIntervalMinutes: 30, slotOffsetMinutes: 15 })!;

// ------------------------------------------------------------------ the grid
assert.deepEqual(INFRARED, { intervalMinutes: 20, offsetMinutes: 10 });
assert.equal(gridOf({ slotIntervalMinutes: null, slotOffsetMinutes: 10 }), null, "no interval, no pattern");
assert.equal(gridOf(null), null);
assert.equal(gridOf({ slotIntervalMinutes: 3, slotOffsetMinutes: 0 }), null, "an interval out of range is ignored");
assert.deepEqual(gridOf({ slotIntervalMinutes: 30, slotOffsetMinutes: null }), { intervalMinutes: 30, offsetMinutes: 0 }, "no offset = on the hour");

assert.equal(onSlotGrid(hmToMin("09:10"), INFRARED), true);
assert.equal(onSlotGrid(hmToMin("14:10"), INFRARED), true);
assert.equal(onSlotGrid(hmToMin("09:00"), INFRARED), false);
assert.equal(onSlotGrid(hmToMin("09:20"), INFRARED), false);
assert.equal(onSlotGrid(hmToMin("10:00"), HBOT), true);
assert.equal(onSlotGrid(hmToMin("10:30"), HBOT), false);
assert.equal(onSlotGrid(hmToMin("09:45"), PEMF), true);

assert.equal(minToHm(firstGridStart(hmToMin("09:00"), INFRARED)), "09:10");
assert.equal(minToHm(firstGridStart(hmToMin("09:10"), INFRARED)), "09:10", "already on the grid stays");
assert.equal(minToHm(firstGridStart(hmToMin("09:11"), INFRARED)), "09:30");
assert.equal(minToHm(firstGridStart(hmToMin("09:00"), PEMF)), "09:15");

assert.deepEqual(gridStarts(hmToMin("09:00"), hmToMin("10:30"), 20, INFRARED).map(minToHm), ["09:10", "09:30", "09:50", "10:10"]);
assert.deepEqual(startsNearest(hmToMin("10:00"), [540, 590, 600, 610, 660].filter((m) => onSlotGrid(m, HBOT))).map(minToHm), ["10:00", "09:00", "11:00"]);
assert.deepEqual(startsNearest(600, [590, 610, 550]).map(minToHm), ["09:50", "10:10", "09:10"], "a tie goes to the earlier time");

// -------------------------------------------------------- the gap rule
// Each booking holds its resource until its end plus its own gap.
const conflict = (startHm: string, endHm: string, gap: number, booked: { s: string; e: string; gap?: number }) =>
  firstConflict({
    startMin: hmToMin(startHm),
    endMin: hmToMin(endHm),
    demand: WANTS_1,
    bufferMinutes: gap,
    limits: LIMITS,
    booked: [{ startMin: hmToMin(booked.s), endMin: hmToMin(booked.e), demand: WANTS_1, gapAfterMinutes: booked.gap }],
  }) != null;
assert.equal(conflict("11:00", "11:20", 0, { s: "10:00", e: "11:00", gap: 15 }), true, "a gap-0 booking cannot start inside the earlier booking's gap");
assert.equal(conflict("11:15", "11:35", 0, { s: "10:00", e: "11:00", gap: 15 }), false, "it can start once that gap has passed");
assert.equal(conflict("09:45", "10:00", 15, { s: "10:00", e: "11:00", gap: 0 }), true, "a booking's own gap must clear the next booking");
assert.equal(conflict("09:30", "09:45", 15, { s: "10:00", e: "11:00", gap: 0 }), false);
assert.equal(conflict("11:00", "12:00", 15, { s: "10:00", e: "11:00", gap: 0 }), false, "after a gap-0 booking the next can start at its end");
assert.equal(conflict("11:10", "12:00", 15, { s: "10:00", e: "11:00" }), true, "a span with no gap of its own takes the new booking's");

// ---------------------------------------------------- several treatments
assert.deepEqual(
  gridForTreatments([{ slotIntervalMinutes: 20, slotOffsetMinutes: 10 }, { slotIntervalMinutes: 60, slotOffsetMinutes: 0 }]),
  INFRARED,
  "the first treatment's grid",
);
assert.equal(gridForTreatments([{ slotIntervalMinutes: null, slotOffsetMinutes: null }, { slotIntervalMinutes: 60, slotOffsetMinutes: 0 }]), null);
assert.equal(gridForTreatments([]), null);
assert.equal(gapOf({ bufferMinutes: null }, 15), 15, "blank gap = the business default");
assert.equal(gapOf({ bufferMinutes: 0 }, 15), 0, "0 is a real gap");
assert.equal(gapForTreatments([{ bufferMinutes: 0 }, { bufferMinutes: null }], 15), 15, "the largest gap of the treatments");
assert.equal(gapForTreatments([{ bufferMinutes: 0 }, { bufferMinutes: 5 }], 15), 5);
assert.equal(gapForTreatments([], 15), 15);

// ------------------------------------------------------- form validation
assert.deepEqual(parseSlotPattern({ interval: "", offset: "", gap: "" }), {
  ok: true,
  value: { slotIntervalMinutes: null, slotOffsetMinutes: null, bufferMinutes: null },
});
assert.deepEqual(parseSlotPattern({ interval: "20", offset: "10", gap: "0" }), {
  ok: true,
  value: { slotIntervalMinutes: 20, slotOffsetMinutes: 10, bufferMinutes: 0 },
});
assert.deepEqual(parseSlotPattern({ interval: "60", offset: "", gap: "" }), {
  ok: true,
  value: { slotIntervalMinutes: 60, slotOffsetMinutes: 0, bufferMinutes: null },
});
assert.equal(parseSlotPattern({ interval: "4", offset: "", gap: "" }).ok, false, "interval below 5");
assert.equal(parseSlotPattern({ interval: "241", offset: "", gap: "" }).ok, false, "interval above 240");
assert.equal(parseSlotPattern({ interval: "20.5", offset: "", gap: "" }).ok, false, "whole minutes only");
assert.equal(parseSlotPattern({ interval: "20", offset: "20", gap: "" }).ok, false, "offset must be below the interval");
assert.equal(parseSlotPattern({ interval: "20", offset: "-1", gap: "" }).ok, false);
assert.equal(parseSlotPattern({ interval: "", offset: "10", gap: "" }).ok, false, "an offset needs an interval");
assert.equal(parseSlotPattern({ interval: "", offset: "", gap: "121" }).ok, false, "gap above 120");
assert.equal(parseSlotPattern({ interval: "", offset: "", gap: "-5" }).ok, false);
assert.equal(parseSlotPattern({ interval: "", offset: "", gap: "120" }).ok, true);

console.log("slotPattern: all checks passed.");
