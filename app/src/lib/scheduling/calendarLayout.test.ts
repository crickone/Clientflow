// Run: npm test -- src/lib/scheduling/calendarLayout.test.ts
import assert from "node:assert/strict";

import {
  CALENDAR_HOUR_PX,
  buildAllTherapyLanes,
  buildDayLanes,
  buildLegendGroups,
  hmToMin,
  packDaySlots,
  type CalendarTherapyLike,
} from "./calendarLayout";

const HBOT = 1;
const INFRARED = 2;
const HFEM = 3;
const MASSAGE = 4;

// 1. Optimal Health Friday 4 Dec scenario:
//    10:00-11:00 HBOT, 10:00-11:30 Pamper yourself,
//    10:10-10:30 Infrared, 10:15-10:45 HFEM, 10:30-10:50 Infrared.
//    10:30 Infrared MUST stack directly under 10:10 Infrared (same column!),
//    so total cluster columns = 4 (not 5!).
{
  const slots = packDaySlots(
    [
      { id: 1, startMin: hmToMin("10:00"), endMin: hmToMin("11:00"), therapyId: HBOT },
      { id: 2, startMin: hmToMin("10:00"), endMin: hmToMin("11:30"), therapyId: MASSAGE },
      { id: 3, startMin: hmToMin("10:10"), endMin: hmToMin("10:30"), therapyId: INFRARED },
      { id: 4, startMin: hmToMin("10:15"), endMin: hmToMin("10:45"), therapyId: HFEM },
      { id: 5, startMin: hmToMin("10:30"), endMin: hmToMin("10:50"), therapyId: INFRARED },
    ],
    hmToMin("09:00"),
    CALENDAR_HOUR_PX / 60,
  );
  const byId = new Map(slots.map((s) => [s.id, s]));
  assert.equal(byId.get(3)!.cols, 4, "Back-to-back 20-min Infrared must not create a 5th column");
  assert.equal(
    byId.get(5)!.col,
    byId.get(3)!.col,
    "10:30 Infrared must stack directly under 10:10 Infrared in the same lane",
  );
  assert.ok(
    byId.get(5)!.topPx >= byId.get(3)!.topPx + byId.get(3)!.heightPx,
    "10:30 Infrared card must not visually overlap 10:10 Infrared card",
  );
  assert.equal(byId.get(3)!.compact, false, "20-min Infrared at 108px/hr fits 2 lines without compact clipping");
}

// 2. Same-therapy lane affinity even when an earlier column of a different therapy also freed up.
{
  const slots = packDaySlots(
    [
      { id: 10, startMin: hmToMin("10:00"), endMin: hmToMin("10:30"), therapyId: HBOT },
      { id: 11, startMin: hmToMin("10:00"), endMin: hmToMin("11:00"), therapyId: MASSAGE },
      { id: 12, startMin: hmToMin("10:10"), endMin: hmToMin("10:30"), therapyId: INFRARED },
      // At 10:30, BOTH col 0 (HBOT) and col 2 (Infrared) are free.
      // The 10:30 Infrared must still choose col 2 (Infrared), not col 0!
      { id: 13, startMin: hmToMin("10:30"), endMin: hmToMin("10:50"), therapyId: INFRARED },
    ],
    hmToMin("09:00"),
  );
  const byId = new Map(slots.map((s) => [s.id, s]));
  assert.equal(byId.get(13)!.col, byId.get(12)!.col, "Same-therapy affinity beats leftmost free column");
}

// 3. Rightward span expansion: a trailing booking widens across unused right columns.
{
  const slots = packDaySlots(
    [
      { id: 20, startMin: hmToMin("10:00"), endMin: hmToMin("11:00"), therapyId: HBOT },
      { id: 21, startMin: hmToMin("10:00"), endMin: hmToMin("10:30"), therapyId: INFRARED },
      { id: 22, startMin: hmToMin("10:00"), endMin: hmToMin("10:30"), therapyId: HFEM },
      // Starts at 10:30 when col 1 and col 2 are both free -> spans col 1..2 (width = 2/3).
      { id: 23, startMin: hmToMin("10:30"), endMin: hmToMin("11:00"), therapyId: INFRARED },
    ],
    hmToMin("09:00"),
  );
  const byId = new Map(slots.map((s) => [s.id, s]));
  assert.equal(byId.get(23)!.colSpan, 2, "Trailing slot should expand into free columns to its right");
  assert.ok(Math.abs(byId.get(23)!.widthPct - (200 / 3)) < 0.01);
}

// 4. Separate non-overlapping afternoon booking gets 100% width.
{
  const slots = packDaySlots(
    [
      { id: 30, startMin: hmToMin("10:00"), endMin: hmToMin("11:00"), therapyId: HBOT },
      { id: 31, startMin: hmToMin("10:00"), endMin: hmToMin("11:00"), therapyId: INFRARED },
      { id: 32, startMin: hmToMin("14:30"), endMin: hmToMin("16:00"), therapyId: MASSAGE },
    ],
    hmToMin("09:00"),
  );
  const byId = new Map(slots.map((s) => [s.id, s]));
  assert.equal(byId.get(32)!.cols, 1);
  assert.equal(byId.get(32)!.widthPct, 100);
}

// 5. Legend & Day lanes collapse 14 identical-colour massage variants into 1 group while preserving distinct machines.
{
  const list: CalendarTherapyLike[] = [
    { id: 1, name: "HBOT", colourHex: "#5B95FF" },
    { id: 2, name: "Infrared", colourHex: "#EF4444" },
    { id: 3, name: "HFEM", colourHex: "#A855F7" },
    { id: 4, name: "Swedish massage", colourHex: "#2DD4BF" },
    { id: 5, name: "Swedish massage (30 min)", colourHex: "#2DD4BF" },
    { id: 6, name: "Deep tissue massage", colourHex: "#2DD4BF" },
    { id: 7, name: "Reflexology", colourHex: "#2DD4BF" },
    { id: 8, name: "Pamper yourself", colourHex: "#2DD4BF" },
  ];
  const counts = new Map<number, number>([
    [1, 1],
    [2, 2],
    [3, 1],
    [8, 2],
  ]);
  const legend = buildLegendGroups(list, counts);
  assert.equal(legend.length, 4, "Should collapse 8 therapies with 4 colours into 4 legend chips");
  assert.equal(legend[0].label, "HBOT");
  assert.equal(legend[1].label, "Infrared");
  assert.equal(legend[1].bookedCount, 2);
  assert.equal(legend[2].label, "HFEM");
  assert.equal(legend[3].label, "Massage & therapies");
  assert.equal(legend[3].therapyIds.length, 5);
  assert.equal(legend[3].bookedCount, 2);

  const lanes = buildDayLanes(list, new Set([1, 2, 3, 8]));
  assert.equal(lanes.length, 4);
  assert.deepEqual(
    lanes.map((l) => l.label),
    ["HBOT", "Infrared", "HFEM", "Massage & therapies"],
  );
  assert.equal(lanes[1].primaryTherapyId, 2);
  assert.equal(lanes[3].primaryTherapyId, null);

  const allLanes = buildAllTherapyLanes(list);
  assert.equal(allLanes.length, list.length, "All-therapies mode creates one lane per active therapy");
  assert.equal(allLanes[4].label, "Swedish massage (30 min)");
  assert.equal(allLanes[4].primaryTherapyId, 5);
}

console.log("calendarLayout.test.ts: all checks passed.");
