/**
 * Pure unit tests for free-slot arithmetic. No I/O, no DB.
 * Run: npm test -- src/lib/scheduling/freeSlots.test.ts
 */
import assert from "node:assert/strict";

import { computeFreeSlots, spreadSlots, type DayAvailability } from "./freeSlots";
import { hmToMin, minToHm } from "./clock";
import type { ResourceLimit } from "./resourceDemand";

/** The clinic shape: one machine, concurrency 1. Resource 99 is a second, unrelated machine. */
const LIMITS = new Map<number, ResourceLimit>([
  [1, { id: 1, name: "HBOT chamber", concurrency: 1 }],
  [99, { id: 99, name: "Other machine", concurrency: 1 }],
]);
const WANTS_1 = new Map([[1, 1]]);

let passed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  assert.deepEqual(actual, expected, `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  passed++;
}

const day = (date: string, over: Partial<DayAvailability> = {}): DayAvailability => ({
  date,
  closed: false,
  openMin: hmToMin("09:00"),
  closeMin: hmToMin("17:00"),
  busy: [],
  ...over,
});

const base = {
  durationMinutes: 20,
  bufferMinutes: 0,
  granularityMinutes: 30,
  demand: WANTS_1,
  limits: LIMITS,
  earliest: { date: "2026-10-05", min: 0 },
  limit: 100,
};

// ---------------------------------------------------------------- time maths
check("hmToMin", hmToMin("18:30"), 1110);
check("minToHm", minToHm(1110), "18:30");
check("minToHm pads", minToHm(65), "01:05");

// ------------------------------------------------------------- the empty day
const empty = computeFreeSlots({ ...base, days: [day("2026-10-05")] });
check("empty 09:00-17:00 day, 20min on a 30min grid", empty.length, 16);
check("first slot is opening time", empty[0], { date: "2026-10-05", startTime: "09:00", endTime: "09:20" });
check("last slot ends by closing", empty[empty.length - 1], { date: "2026-10-05", startTime: "16:30", endTime: "16:50" });

// A slot that would run past closing is never offered.
check(
  "nothing overruns closing time",
  computeFreeSlots({ ...base, durationMinutes: 45, days: [day("2026-10-05", { closeMin: hmToMin("10:00") })] }),
  [{ date: "2026-10-05", startTime: "09:00", endTime: "09:45" }],
);

check("closed days contribute nothing", computeFreeSlots({ ...base, days: [day("2026-10-05", { closed: true })] }), []);

// ------------------------------------------------------------------- clashes
const booked = day("2026-10-05", {
  openMin: hmToMin("09:00"),
  closeMin: hmToMin("11:00"),
  busy: [{ startMin: hmToMin("09:30"), endMin: hmToMin("10:00"), demand: new Map([[1, 1]]) }],
});
check(
  "a booking wanting the same resource blocks its own span only",
  computeFreeSlots({ ...base, days: [booked] }).map((s) => s.startTime),
  ["09:00", "10:00", "10:30"],
);

check(
  "a booking wanting a DIFFERENT resource does not block",
  computeFreeSlots({
    ...base,
    days: [day("2026-10-05", {
      closeMin: hmToMin("11:00"),
      busy: [{ startMin: hmToMin("09:30"), endMin: hmToMin("10:00"), demand: new Map([[99, 1]]) }],
    })],
  }).map((s) => s.startTime),
  ["09:00", "09:30", "10:00", "10:30"],
);

// A block-out closes the place, so availability.ts expands it into a span
// demanding EVERY known resource. A span demanding nothing blocks nothing —
// that is the arithmetic, and it is why the expansion has to happen upstream.
check(
  "a block-out (expanded to every resource) blocks the whole span",
  computeFreeSlots({
    ...base,
    days: [day("2026-10-05", {
      closeMin: hmToMin("11:00"),
      busy: [{ startMin: hmToMin("09:30"), endMin: hmToMin("10:00"), demand: new Map([[1, 1], [99, 1]]) }],
    })],
  }).map((s) => s.startTime),
  ["09:00", "10:00", "10:30"],
);
check(
  "a span demanding nothing blocks nothing",
  computeFreeSlots({
    ...base,
    days: [day("2026-10-05", {
      closeMin: hmToMin("11:00"),
      busy: [{ startMin: hmToMin("09:30"), endMin: hmToMin("10:00"), demand: new Map() }],
    })],
  }).map((s) => s.startTime),
  ["09:00", "09:30", "10:00", "10:30"],
);

// Half-open spans: a 09:00-09:20 slot does NOT clash with a 09:20 booking.
check(
  "touching spans do not overlap",
  computeFreeSlots({
    ...base,
    days: [day("2026-10-05", {
      closeMin: hmToMin("10:00"),
      busy: [{ startMin: hmToMin("09:20"), endMin: hmToMin("09:40"), demand: new Map([[1, 1]]) }],
    })],
  }).map((s) => s.startTime),
  ["09:00"],
);

// ------------------------------------------------------------------- buffers
check(
  "buffer pushes a slot away from an existing booking",
  computeFreeSlots({
    ...base,
    bufferMinutes: 15,
    days: [day("2026-10-05", {
      // 11:15 leaves 10:30's turnaround room before closing (the closing rule).
      closeMin: hmToMin("11:15"),
      busy: [{ startMin: hmToMin("09:30"), endMin: hmToMin("10:00"), demand: new Map([[1, 1]]) }],
    })],
  }).map((s) => s.startTime),
  ["10:30"],
);

// ------------------------------------------------------------- the lead time
check(
  "nothing before `earliest` on the same day",
  computeFreeSlots({
    ...base,
    earliest: { date: "2026-10-05", min: hmToMin("14:00") },
    days: [day("2026-10-05")],
  })[0].startTime,
  "14:00",
);

check(
  "an earliest that is off-grid rounds UP, never back",
  computeFreeSlots({
    ...base,
    earliest: { date: "2026-10-05", min: hmToMin("14:07") },
    days: [day("2026-10-05")],
  })[0].startTime,
  "14:30",
);

check(
  "days before `earliest` are skipped entirely",
  computeFreeSlots({
    ...base,
    earliest: { date: "2026-10-06", min: 0 },
    days: [day("2026-10-05"), day("2026-10-06")],
  }).every((s) => s.date === "2026-10-06"),
  true,
);

// ---------------------------------------------------------------- the limits
check("limit caps the total", computeFreeSlots({ ...base, limit: 3, days: [day("2026-10-05")] }).length, 3);
check(
  "maxPerDay spreads across days",
  computeFreeSlots({ ...base, maxPerDay: 2, days: [day("2026-10-05"), day("2026-10-06")] }).map((s) => `${s.date} ${s.startTime}`),
  ["2026-10-05 09:00", "2026-10-05 09:30", "2026-10-06 09:00", "2026-10-06 09:30"],
);
check("days come back in date order", computeFreeSlots({ ...base, days: [day("2026-10-07"), day("2026-10-05")] })[0].date, "2026-10-05");

// Guards: nonsense in, empty out, rather than an infinite loop.
check("zero duration yields nothing", computeFreeSlots({ ...base, durationMinutes: 0, days: [day("2026-10-05")] }), []);
check("zero granularity yields nothing", computeFreeSlots({ ...base, granularityMinutes: 0, days: [day("2026-10-05")] }), []);
check("zero limit yields nothing", computeFreeSlots({ ...base, limit: 0, days: [day("2026-10-05")] }), []);

// ------------------------------------------------------------------- spread
const manySameDay = computeFreeSlots({ ...base, days: [day("2026-10-05")] });
check("spread on one day still returns the count", spreadSlots(manySameDay, 2).length, 2);
check(
  "spread prefers one per day over three in one evening",
  spreadSlots(
    computeFreeSlots({ ...base, days: [day("2026-10-05"), day("2026-10-06"), day("2026-10-07")] }),
    3,
  ).map((s) => s.date),
  ["2026-10-05", "2026-10-06", "2026-10-07"],
);
check("spread of an empty list is empty", spreadSlots([], 2), []);
check("spread never invents slots", spreadSlots(manySameDay.slice(0, 1), 3).length, 1);

// ── Staff rule through the same seam ──────────────────────────────────────
{
  const sday = (staff?: { cover: import("./staffDemand").DayCover; booked: import("./staffDemand").StaffedSpan[] }) => ({
    date: "2030-01-07", closed: false, openMin: 9 * 60, closeMin: 12 * 60, busy: [], staff,
  });
  const sbase = {
    durationMinutes: 60, bufferMinutes: 0, granularityMinutes: 60, demand: new Map([[1, 1]]),
    limits: new Map(), earliest: { date: "2030-01-01", min: 0 }, limit: 10,
  };
  const massageAt10 = { startMin: 600, endMin: 660, staffing: "whole" as const, label: "Massage" };
  const ONE = { mode: "shifts" as const, shifts: [{ startMin: 540, endMin: 720 }] };
  const times = (s: { startTime: string }[]) => s.map((x) => x.startTime);

  check("no staff info = today", times(computeFreeSlots({ ...sbase, days: [sday()] })), ["09:00", "10:00", "11:00"]);
  check("rota off = today", times(computeFreeSlots({ ...sbase, days: [sday({ cover: { mode: "off" }, booked: [massageAt10] })] })), ["09:00", "10:00", "11:00"]);
  check("one on: the massage hour is not offered", times(computeFreeSlots({ ...sbase, staffing: "setup", days: [sday({ cover: ONE, booked: [massageAt10] })] })), ["09:00", "11:00"]);
  check("nobody on: nothing offered", times(computeFreeSlots({ ...sbase, staffing: "setup", days: [sday({ cover: { mode: "shifts", shifts: [] }, booked: [] })] })), []);
}

console.log(`freeSlots: ${passed} checks passed.`);
