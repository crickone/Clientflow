/**
 * Pure tests for daily treatment limits and the closing rule. No I/O, no DB.
 * Run: npm test -- src/lib/scheduling/dayLimits.test.ts
 */
import assert from "node:assert/strict";

import { computeFreeSlots, type DayAvailability } from "./freeSlots";
import { hmToMin, minToHm } from "./clock";
import {
  countTowards,
  dayLimitReason,
  firstFullLimit,
  limitSentence,
  limitsForDay,
  parseDayLimit,
  parseIds,
  type DayBooking,
  type DayLimit,
} from "./dayLimits";
import { endsTooCloseToClosing, gapForTreatments, lastStartBeforeClosing } from "./slotPattern";

// Thursday 2030-01-10. Massages are 1, 2, 3; HBOT is 9.
const THU = "2030-01-10";
const THURSDAY = 4;
const MASSAGES = [1, 2, 3];

const weekly: DayLimit = { id: 1, weekday: THURSDAY, date: null, therapyIds: MASSAGES, maxBookings: 3 };
const b = (id: number, therapyIds: number[], status = "scheduled"): DayBooking => ({ id, therapyIds, status });

// ── Counting.
{
  const day = [
    b(1, [1]),
    b(2, [2]),
    b(3, [1, 2]), // two limited treatments: counts once
    b(4, [9]), // HBOT: not limited
    b(5, [3], "cancelled"), // cancelled: does not count
    b(6, [3], "no_show"), // no-show: the time was taken, counts
  ];
  assert.equal(countTowards(weekly, day), 4, "1, 2, 3 (once) and the no-show");
  assert.equal(countTowards(weekly, day, 3), 3, "the booking being moved does not count against itself");
  assert.equal(countTowards(weekly, []), 0);
}

// ── Full or not.
{
  const two = [b(1, [1]), b(2, [2])];
  const three = [...two, b(3, [3])];
  assert.equal(firstFullLimit({ limits: [weekly], bookings: two, therapyIds: [1] }), null, "a third massage fits");
  const full = firstFullLimit({ limits: [weekly], bookings: three, therapyIds: [2] });
  assert.ok(full, "a fourth massage does not");
  assert.equal(full.count, 3);
  assert.equal(firstFullLimit({ limits: [weekly], bookings: three, therapyIds: [9] }), null, "HBOT is not limited");
  assert.equal(firstFullLimit({ limits: [weekly], bookings: three, therapyIds: [9, 1] })?.limit.id, 1, "HBOT with a massage is");
  // Moving one of the three within the day: it does not count twice.
  assert.equal(firstFullLimit({ limits: [weekly], bookings: three, therapyIds: [3], excludeId: 3 }), null);
  // Limit 0 closes those treatments for the day.
  assert.ok(firstFullLimit({ limits: [{ ...weekly, maxBookings: 0 }], bookings: [], therapyIds: [1] }));
  assert.equal(firstFullLimit({ limits: [weekly], bookings: three, therapyIds: [] }), null, "no treatments: nothing to limit");

  assert.equal(
    dayLimitReason(full, ["Deep tissue massage", "Sports massage"]),
    "Day limit reached: no more than 3 bookings of Deep tissue massage, Sports massage that day.",
  );
  assert.equal(
    dayLimitReason({ limit: { ...weekly, maxBookings: 1 }, count: 1 }, ["Sports massage"]),
    "Day limit reached: no more than 1 booking of Sports massage that day.",
  );
}

// ── A date limit overrides the weekly one on that date.
{
  const xmasEve: DayLimit = { id: 2, weekday: null, date: THU, therapyIds: MASSAGES, maxBookings: 6 };
  const hbotThu: DayLimit = { id: 3, weekday: THURSDAY, date: null, therapyIds: [9], maxBookings: 4 };
  const fri: DayLimit = { id: 4, weekday: 5, date: null, therapyIds: MASSAGES, maxBookings: 1 };
  const all = [weekly, xmasEve, hbotThu, fri];

  assert.deepEqual(limitsForDay(all, THU, THURSDAY).map((l) => l.id), [2, 3], "the date limit replaces the weekly massage limit; HBOT's stays");
  assert.deepEqual(limitsForDay(all, "2030-01-17", THURSDAY).map((l) => l.id), [1, 3], "the next Thursday is back to weekly");
  assert.deepEqual(limitsForDay(all, "2030-01-11", 5).map((l) => l.id), [4]);
  assert.deepEqual(limitsForDay(all, "2030-01-12", 6), []);

  // A date limit that covers fewer treatments leaves the weekly one in place.
  const partial: DayLimit = { id: 5, weekday: null, date: THU, therapyIds: [1], maxBookings: 1 };
  assert.deepEqual(limitsForDay([weekly, partial], THU, THURSDAY).map((l) => l.id), [5, 1]);

  // With 4 massages booked: 3 would refuse on a plain Thursday, 6 lets a fifth in.
  const four = [b(1, [1]), b(2, [2]), b(3, [3]), b(4, [1])];
  assert.ok(firstFullLimit({ limits: limitsForDay(all, "2030-01-17", THURSDAY), bookings: four, therapyIds: [1] }));
  assert.equal(firstFullLimit({ limits: limitsForDay(all, THU, THURSDAY), bookings: four, therapyIds: [1] }), null);
}

// ── Stored ids, the settings form, the sentence.
{
  assert.deepEqual(parseIds("[1,2,2,\"3\"]"), [1, 2, 3]);
  assert.deepEqual(parseIds("nonsense"), []);
  assert.deepEqual(parseIds(null), []);

  assert.equal(parseDayLimit({ weekday: 4, date: null, therapyIds: [1], maxBookings: 3 }).ok, true);
  assert.equal(parseDayLimit({ weekday: null, date: THU, therapyIds: [1], maxBookings: 0 }).ok, true);
  assert.equal(parseDayLimit({ weekday: 4, date: THU, therapyIds: [1], maxBookings: 3 }).ok, false, "not both");
  assert.equal(parseDayLimit({ weekday: null, date: null, therapyIds: [1], maxBookings: 3 }).ok, false, "one of them");
  assert.equal(parseDayLimit({ weekday: 7, date: null, therapyIds: [1], maxBookings: 3 }).ok, false);
  assert.equal(parseDayLimit({ weekday: 4, date: null, therapyIds: [], maxBookings: 3 }).ok, false, "a treatment");
  assert.equal(parseDayLimit({ weekday: 4, date: null, therapyIds: [1], maxBookings: 2.5 }).ok, false);
  assert.equal(parseDayLimit({ weekday: 4, date: null, therapyIds: [1], maxBookings: NaN }).ok, false);
  // From the browser: wrong types are refused with a plain message, never thrown.
  const err = (raw: unknown) => {
    const r = parseDayLimit(raw);
    assert.equal(r.ok, false, JSON.stringify(raw));
    return r.ok ? "" : r.error;
  };
  assert.equal(err({ weekday: "", date: null, therapyIds: [1], maxBookings: 3 }), "Pick a weekday.", "an empty weekday is not Sunday");
  assert.equal(err({ weekday: "4", date: null, therapyIds: [1], maxBookings: 3 }), "Pick a weekday.");
  assert.equal(err({ weekday: "abc", date: null, therapyIds: [1], maxBookings: 3 }), "Pick a weekday.");
  assert.equal(err({ weekday: 4.5, date: null, therapyIds: [1], maxBookings: 3 }), "Pick a weekday.");
  assert.equal(err({ weekday: -1, date: null, therapyIds: [1], maxBookings: 3 }), "Pick a weekday.");
  assert.equal(err({ weekday: null, date: "2030-02-30", therapyIds: [1], maxBookings: 3 }), "Pick a real date.");
  assert.equal(err({ weekday: null, date: "2030-13-01", therapyIds: [1], maxBookings: 3 }), "Pick a real date.");
  assert.equal(err({ weekday: null, date: "24/12/2030", therapyIds: [1], maxBookings: 3 }), "Pick a real date.");
  assert.equal(err({ weekday: null, date: 20301224, therapyIds: [1], maxBookings: 3 }), "Pick a real date.");
  assert.equal(err({ weekday: 4, date: null, therapyIds: "1,2", maxBookings: 3 }), "Pick treatments from the list.");
  assert.equal(err({ weekday: 4, date: null, therapyIds: [1, "x"], maxBookings: 3 }), "Pick treatments from the list.");
  assert.equal(err({ weekday: 4, date: null, therapyIds: [0], maxBookings: 3 }), "Pick treatments from the list.");
  assert.equal(err({ weekday: 4, date: null, therapyIds: [1], maxBookings: "" }), "Bookings: a whole number from 0 to 200.", "an empty count is not 0");
  assert.equal(err({ weekday: 4, date: null, therapyIds: [1], maxBookings: "3" }), "Bookings: a whole number from 0 to 200.");
  assert.equal(err({ weekday: 4, date: null, therapyIds: [1], maxBookings: 201 }), "Bookings: a whole number from 0 to 200.");
  assert.equal(err(null), "Pick a weekday or a date.");
  assert.equal(err("nonsense"), "Pick a weekday or a date.");
  assert.equal(parseDayLimit({ weekday: 0, date: null, therapyIds: [1], maxBookings: 3 }).ok, true, "Sunday is 0");
  assert.equal(parseDayLimit({ weekday: null, date: "2032-02-29", therapyIds: [1], maxBookings: 3 }).ok, true, "a leap day");
  assert.deepEqual(
    parseDayLimit({ weekday: 4, date: "", therapyIds: [2, 2, 1], maxBookings: 3 }),
    { ok: true, value: { weekday: 4, date: null, therapyIds: [2, 1], maxBookings: 3 } },
    "an empty date is no date; repeated ids once",
  );

  assert.equal(limitSentence(weekly, ["Deep tissue massage", "Sports massage"]), "No more than 3 bookings of Deep tissue massage, Sports massage on Thursdays.");
  assert.equal(limitSentence({ weekday: null, date: THU, maxBookings: 1 }, ["Sports massage"], "Thu 10 Jan 2030"), "No more than 1 booking of Sports massage on Thu 10 Jan 2030.");
}

// ── The closing rule: start + duration + turnaround <= close.
{
  const close = hmToMin("18:00");
  // A treatment with its own turnaround of 0: the last 60-minute start is 17:00.
  const ownZero = gapForTreatments([{ bufferMinutes: 0 }], 15);
  assert.equal(minToHm(lastStartBeforeClosing(close, 60, ownZero)), "17:00");
  // Turnaround null: the business 15 minutes, so 16:45.
  const businessGap = gapForTreatments([{ bufferMinutes: null }], 15);
  assert.equal(businessGap, 15);
  assert.equal(minToHm(lastStartBeforeClosing(close, 60, businessGap)), "16:45");
  // Its own 30 minutes: 16:30.
  assert.equal(minToHm(lastStartBeforeClosing(close, 60, gapForTreatments([{ bufferMinutes: 30 }], 15))), "16:30");

  assert.equal(endsTooCloseToClosing(hmToMin("16:45"), 60, 15, close), false);
  assert.equal(endsTooCloseToClosing(hmToMin("17:00"), 60, 15, close), true, "ends at 18:00, turnaround runs past");
  assert.equal(endsTooCloseToClosing(hmToMin("17:00"), 60, 0, close), false);
  assert.equal(endsTooCloseToClosing(hmToMin("17:30"), 60, 15, close), false, "runs past closing itself: the opening-hours refusal, not this one");

  // The search keeps to it.
  const day: DayAvailability = { date: THU, closed: false, openMin: hmToMin("16:00"), closeMin: close, busy: [] };
  const search = (bufferMinutes: number, over: Partial<DayAvailability> = {}) =>
    computeFreeSlots({
      days: [{ ...day, ...over }],
      durationMinutes: 60,
      bufferMinutes,
      granularityMinutes: 15,
      demand: new Map([[1, 1]]),
      limits: new Map(),
      earliest: { date: THU, min: 0 },
      limit: 100,
    }).map((s) => s.startTime);
  assert.deepEqual(search(15), ["16:00", "16:15", "16:30", "16:45"]);
  assert.deepEqual(search(0), ["16:00", "16:15", "16:30", "16:45", "17:00"]);
  assert.deepEqual(search(0, { limitReached: true }), [], "a full day offers nothing");
}

console.log("dayLimits: all checks passed.");
