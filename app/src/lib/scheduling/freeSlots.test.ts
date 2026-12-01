/**
 * Pure tests for picking which free slots go in a message. No I/O, no DB.
 * Run: npm test -- src/lib/scheduling/freeSlots.test.ts
 *
 * Which times are free is tested through the Booking rules
 * (bookingRules.test.ts).
 */
import assert from "node:assert/strict";

import { spreadSlots, type FreeSlot } from "./freeSlots";

let passed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  assert.deepEqual(actual, expected, `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  passed++;
}

/** Every half hour 09:00-16:30 on each date, as the lead engine lists them. */
const dayOf = (date: string): FreeSlot[] =>
  Array.from({ length: 16 }, (_, i) => {
    const start = 9 * 60 + i * 30;
    const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    return { date, startTime: hm(start), endTime: hm(start + 20) };
  });

const manySameDay = dayOf("2026-10-05");
check("spread on one day still returns the count", spreadSlots(manySameDay, 2).length, 2);
check(
  "spread prefers one per day over three in one evening",
  spreadSlots([...dayOf("2026-10-05"), ...dayOf("2026-10-06"), ...dayOf("2026-10-07")], 3).map((s) => s.date),
  ["2026-10-05", "2026-10-06", "2026-10-07"],
);
check("spread of an empty list is empty", spreadSlots([], 2), []);
check("spread never invents slots", spreadSlots(manySameDay.slice(0, 1), 3).length, 1);
check("spread comes back in time order", spreadSlots([...dayOf("2026-10-06"), ...dayOf("2026-10-05")], 2).map((s) => s.date), ["2026-10-05", "2026-10-06"]);

console.log(`freeSlots: ${passed} checks passed.`);
