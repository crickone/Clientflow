/**
 * The Booking rules through their interface: `offer` and `check` on hand-built
 * day plans. Pure, no I/O, no DB.
 * Run: npm test -- src/lib/scheduling/bookingRules.test.ts
 *
 * The tenant side (the plan loaded from a real diary, and every caller) is
 * bookingRulesTenant.test.ts.
 */
import assert from "node:assert/strict";

import { BOOKING_STEP_MINUTES, blocksCoverDay, check, offer, type DayPlan, type OfferRequest, type PlanTreatment } from "./bookingRules";
import { hmToMin, minToHm } from "./clock";
import { onSlotGrid } from "./slotPattern";

const DATE = "2030-01-07";

/** A treatment. Machine 1 unless `uses` says otherwise; no pattern, the business gap. */
const T = (id: number, over: Partial<PlanTreatment> = {}): PlanTreatment => ({
  id,
  name: `Treatment ${id}`,
  staffing: "whole",
  slotIntervalMinutes: null,
  slotOffsetMinutes: null,
  bufferMinutes: null,
  uses: [{ resourceId: 1, units: 1 }],
  ...over,
});

const MACHINE = 1; // treatment on resource 1
const OTHER = 2; // treatment on resource 99
const INFRARED = 3; // 20 / 10, gap 0
const HBOT = 4; // 60 / 0, gap 0
const PEMF = 5; // 30 / 15
const LIMITED = 6; // a massage with a daily limit

const TREATMENTS = new Map<number, PlanTreatment>([
  [MACHINE, T(MACHINE, { name: "Machine session" })],
  [OTHER, T(OTHER, { name: "Other session", uses: [{ resourceId: 99, units: 1 }] })],
  [INFRARED, T(INFRARED, { name: "Infrared", slotIntervalMinutes: 20, slotOffsetMinutes: 10, bufferMinutes: 0 })],
  [HBOT, T(HBOT, { name: "HBOT", slotIntervalMinutes: 60, slotOffsetMinutes: 0, bufferMinutes: 0 })],
  [PEMF, T(PEMF, { name: "PEMF", slotIntervalMinutes: 30, slotOffsetMinutes: 15 })],
  [LIMITED, T(LIMITED, { name: "Deep tissue massage", uses: [{ resourceId: 7, units: 1 }] })],
]);

const plan = (over: Partial<DayPlan> = {}): DayPlan => ({
  date: DATE,
  hours: { open: "09:00", close: "17:00", openMin: hmToMin("09:00"), closeMin: hmToMin("17:00") },
  blockOuts: [],
  bookings: [],
  businessGapMinutes: 0,
  treatments: TREATMENTS,
  resources: new Map([
    [1, { id: 1, name: "HBOT chamber", concurrency: 1 }],
    [99, { id: 99, name: "Other machine", concurrency: 1 }],
  ]),
  cover: { mode: "off" },
  dayLimits: [],
  ...over,
});
const hours = (open: string, close: string): DayPlan["hours"] => ({ open, close, openMin: hmToMin(open), closeMin: hmToMin(close) });
const booking = (id: number, start: string, end: string, therapyIds: number[]) => ({ id, startMin: hmToMin(start), endMin: hmToMin(end), therapyIds });

/** All times offered, and the free ones. */
const all = (p: DayPlan, req: OfferRequest) => offer(p, req).times.map((t) => t.time);
const free = (p: DayPlan, req: OfferRequest) => offer(p, req).times.filter((t) => t.free).map((t) => t.time);
const ok = (p: DayPlan, start: string, durationMinutes: number, therapyIds: number[], more: object = {}) =>
  check(p, { start, durationMinutes, therapyIds, ...more }).ok;

// ─── The default grid, and block-outs closing a whole day ───────────────────
assert.equal(BOOKING_STEP_MINUTES, 15);
assert.equal(blocksCoverDay("09:00", "17:00", []), false);
assert.equal(blocksCoverDay("09:00", "17:00", [{ startTime: "00:00", endTime: "23:59" }]), true, "an all-day block closes the day");
assert.equal(blocksCoverDay("09:00", "17:00", [{ startTime: "09:00", endTime: "13:00" }]), false, "a morning block leaves the afternoon");
assert.equal(
  blocksCoverDay("09:00", "17:00", [
    { startTime: "12:00", endTime: "17:30" },
    { startTime: "08:00", endTime: "12:00" },
  ]),
  true,
  "two blocks meeting end to end cover the day, in any order",
);
assert.equal(
  blocksCoverDay("09:00", "17:00", [
    { startTime: "09:00", endTime: "12:00" },
    { startTime: "12:15", endTime: "17:00" },
  ]),
  false,
  "a 15-minute gap keeps the day open",
);
assert.equal(blocksCoverDay("09:00", "09:00", []), true, "an empty window is closed");


// ─── The start times offered ────────────────────────────────────────────────
{
  const p = plan({ hours: hours("09:00", "19:00") });
  const day = all(p, { therapyIds: [MACHINE], durationMinutes: 60 });
  assert.equal(day[0], "09:00", "first start is opening time");
  assert.equal(day[1], "09:15", "then every 15 minutes");
  assert.equal(day.at(-1), "18:00", "the last start still ends by closing");
  assert.equal(day.length, 37);
  assert.equal(offer(p, { therapyIds: [MACHINE], durationMinutes: 60 }).stepMinutes, 15);

  const short = plan({ hours: hours("09:00", "10:00") });
  assert.deepEqual(all(short, { therapyIds: [MACHINE], durationMinutes: 45 }), ["09:00", "09:15"], "a session never runs past close");
  assert.deepEqual(all(short, { therapyIds: [MACHINE], durationMinutes: 60 }), ["09:00"], "a session may end exactly at close");
  assert.deepEqual(all(short, { therapyIds: [MACHINE], durationMinutes: 90 }), [], "too long for the day");
  assert.deepEqual(all(plan({ hours: hours("08:10", "09:00") }), { therapyIds: [MACHINE], durationMinutes: 30 }), ["08:15", "08:30"], "an off-grid opening starts at the next grid line");
  assert.deepEqual(all(short, { therapyIds: [MACHINE], durationMinutes: 30, stepMinutes: 30 }), ["09:00", "09:30"], "the grid can be changed");
  assert.deepEqual(all(p, { therapyIds: [MACHINE], durationMinutes: 0 }), [], "no length, no times");
  assert.deepEqual(all(p, { therapyIds: [MACHINE], durationMinutes: 30, stepMinutes: 0 }), [], "no grid, no times");

  // The treatment's own pattern.
  assert.deepEqual(all(plan({ hours: hours("09:00", "10:30") }), { therapyIds: [INFRARED], durationMinutes: 20 }), ["09:10", "09:30", "09:50", "10:10"]);
  assert.deepEqual(all(plan({ hours: hours("09:00", "12:00") }), { therapyIds: [HBOT], durationMinutes: 60 }), ["09:00", "10:00", "11:00"]);
  assert.deepEqual(free(plan({ hours: hours("09:00", "10:45") }), { therapyIds: [PEMF], durationMinutes: 30 }), ["09:15", "09:45", "10:15"], "PEMF at :15 and :45");
  assert.equal(offer(plan(), { therapyIds: [INFRARED], durationMinutes: 20 }).stepMinutes, 20);
  assert.deepEqual(all(plan(), { therapyIds: [INFRARED, HBOT], durationMinutes: 20 }).slice(0, 2), ["09:10", "09:30"], "several treatments: the first one's grid");

  // A lead time: nothing before it, an off-grid floor rounds up.
  assert.equal(free(plan(), { therapyIds: [MACHINE], durationMinutes: 20, stepMinutes: 30, fromMin: hmToMin("14:00") })[0], "14:00");
  assert.equal(free(plan(), { therapyIds: [MACHINE], durationMinutes: 20, stepMinutes: 30, fromMin: hmToMin("14:07") })[0], "14:30");

  // Closed days, and block-outs covering the whole opening window.
  assert.deepEqual(offer(plan({ hours: null }), { therapyIds: [MACHINE], durationMinutes: 20 }), { closed: true, stepMinutes: 15, times: [] });
  const covered = plan({ blockOuts: [{ startTime: "00:00", endTime: "23:59", reason: "Holiday" }] });
  assert.deepEqual(offer(covered, { therapyIds: [MACHINE], durationMinutes: 20 }), { closed: true, stepMinutes: 15, times: [] });
  assert.equal(offer(plan({ blockOuts: [{ startTime: "09:00", endTime: "13:00", reason: "Morning" }] }), { therapyIds: [MACHINE], durationMinutes: 20 }).closed, false);
}

// ─── Opening hours ──────────────────────────────────────────────────────────
{
  assert.deepEqual(check(plan({ hours: null }), { start: "10:00", durationMinutes: 30, therapyIds: [MACHINE] }), { ok: false, code: "closed", reason: "Clinic is closed that day." });
  assert.deepEqual(check(plan(), { start: "16:45", durationMinutes: 30, therapyIds: [MACHINE] }), { ok: false, code: "outside_hours", reason: "Outside opening hours (09:00–17:00)." });
  assert.equal(ok(plan(), "08:45", 30, [MACHINE]), false);
}

// ─── Rooms and machines, and the gap ────────────────────────────────────────
{
  const busy = plan({ hours: hours("09:00", "11:00"), bookings: [booking(1, "09:30", "10:00", [MACHINE])] });
  const req = { therapyIds: [MACHINE], durationMinutes: 20, stepMinutes: 30 };
  assert.deepEqual(free(busy, req), ["09:00", "10:00", "10:30"], "a booking on the same machine blocks its own span only");
  assert.deepEqual(free(busy, { ...req, therapyIds: [OTHER] }), ["09:00", "09:30", "10:00", "10:30"], "a different machine does not block");
  assert.deepEqual(free(busy, { ...req, therapyIds: [] }), ["09:00", "09:30", "10:00", "10:30"], "no treatments consumes nothing");
  const taken = offer(busy, req).times.find((t) => t.time === "09:30")!;
  assert.deepEqual(taken, { time: "09:30", free: false, code: "resource", reason: "HBOT chamber is already in use at that time." });
  assert.deepEqual(free(plan({ hours: hours("09:00", "10:00"), bookings: [booking(1, "09:20", "09:40", [MACHINE])] }), req), ["09:00"], "touching spans do not overlap");

  // The booking being moved does not clash with itself.
  assert.equal(ok(busy, "09:30", 20, [MACHINE]), false);
  assert.equal(ok(busy, "09:30", 20, [MACHINE], { excludeAppointmentId: 1 }), true);

  // The business gap either side of a booking with no gap of its own.
  const buffered = plan({ hours: hours("09:00", "11:15"), businessGapMinutes: 15, bookings: [booking(1, "09:30", "10:00", [MACHINE])] });
  assert.deepEqual(free(buffered, req), ["10:30"], "the buffer pushes a slot away from a booking, and closing leaves 10:30 its turnaround");

  // An unmapped treatment falls back to one at a time.
  const unmapped = new Map(TREATMENTS);
  unmapped.set(8, T(8, { name: "Unmapped", uses: [] }));
  const single = plan({ treatments: unmapped, bookings: [booking(1, "10:00", "11:00", [8])] });
  assert.equal(ok(single, "10:30", 60, [8]), false, "a second at once is refused");
  assert.equal(ok(single, "10:30", 60, [MACHINE]), true, "another treatment is not");

  // Concurrency above one.
  const rooms = plan({ resources: new Map([[1, { id: 1, name: "Treatment rooms", concurrency: 2 }]]), bookings: [booking(1, "10:00", "11:00", [MACHINE])] });
  assert.equal(ok(rooms, "10:00", 60, [MACHINE]), true, "two rooms, one in use");
  const two = { ...rooms, bookings: [...rooms.bookings, booking(2, "10:00", "11:00", [MACHINE])] };
  assert.deepEqual(check(two, { start: "10:00", durationMinutes: 60, therapyIds: [MACHINE] }), { ok: false, code: "resource", reason: "Treatment rooms is fully booked at that time (2 at once)." });
}

// ─── Per-treatment patterns and gaps ────────────────────────────────────────
{
  // Infrared: every 20 from :10, gap 0, lunch blocked 13:00-14:00.
  const lunch = plan({ blockOuts: [{ startTime: "13:00", endTime: "14:00", reason: "Lunch" }] });
  const ir = free(lunch, { therapyIds: [INFRARED], durationMinutes: 20 });
  assert.deepEqual(ir.slice(0, 4), ["09:10", "09:30", "09:50", "10:10"]);
  assert.ok(ir.includes("12:30") && !ir.includes("12:50") && !ir.includes("13:10"), "nothing that runs into lunch");
  assert.equal(ir[ir.indexOf("12:30") + 1], "14:10", "after lunch the next start is 14:10");
  assert.ok(ir.every((t) => onSlotGrid(hmToMin(t), { intervalMinutes: 20, offsetMinutes: 10 })));

  // Back to back with gap 0.
  const irBooked = plan({ hours: hours("09:00", "10:30"), bookings: [booking(1, "09:30", "09:50", [INFRARED])] });
  assert.deepEqual(free(irBooked, { therapyIds: [INFRARED], durationMinutes: 20 }), ["09:10", "09:50", "10:10"]);
  const hbot = plan({ hours: hours("09:00", "13:00"), bookings: [booking(1, "10:00", "11:00", [HBOT])] });
  assert.deepEqual(free(hbot, { therapyIds: [HBOT], durationMinutes: 60 }), ["09:00", "11:00", "12:00"]);

  // The business 15 minutes on a treatment with none of its own.
  const massage = plan({ hours: hours("09:00", "13:15"), businessGapMinutes: 15, bookings: [booking(1, "10:00", "11:00", [MACHINE])] });
  assert.deepEqual(free(massage, { therapyIds: [MACHINE], durationMinutes: 60 }), ["11:15", "11:30", "11:45", "12:00"]);

  // A gap-0 booking cannot start inside an earlier booking's gap, and its own gap 0 lets the next start at its end.
  const mixed = plan({ businessGapMinutes: 15, bookings: [booking(1, "10:00", "11:00", [MACHINE])] });
  assert.equal(ok(mixed, "11:00", 20, [HBOT]), false, "inside the 15 minutes the massage keeps");
  const hbotFirst = plan({ businessGapMinutes: 15, bookings: [booking(1, "10:00", "11:00", [HBOT])] });
  assert.equal(ok(hbotFirst, "11:00", 60, [HBOT]), true);
}

// ─── Block-outs: the session is hard, the turnaround before one is soft ─────
{
  // A massage (business gap 15) before a 13:00 lunch block.
  const lunch = plan({ businessGapMinutes: 15, blockOuts: [{ startTime: "13:00", endTime: "14:00", reason: "Lunch" }] });
  const soft = {
    ok: false,
    code: "turnaround_into_blockout",
    reason: "Too close to Lunch: it needs 15 minutes' turnaround before 13:00.",
    canOverride: true,
  };
  assert.deepEqual(check(lunch, { start: "12:00", durationMinutes: 60, therapyIds: [MACHINE] }), soft, "its 15-minute turnaround runs into lunch");
  assert.deepEqual(check(lunch, { start: "12:00", durationMinutes: 60, therapyIds: [MACHINE], override: true }), { ok: true }, "staff may book anyway, as before closing");
  assert.equal(ok(lunch, "11:45", 60, [MACHINE]), true, "turnaround done by 13:00");
  assert.equal(ok(lunch, "12:00", 60, [HBOT]), true, "HBOT keeps no gap: it can run right up to lunch");
  // The session itself overlapping a block-out: hard, never overridden.
  const hard = { ok: false, code: "blocked", reason: "Blocked: Lunch" };
  assert.deepEqual(check(lunch, { start: "12:30", durationMinutes: 60, therapyIds: [MACHINE] }), hard);
  assert.deepEqual(check(lunch, { start: "12:30", durationMinutes: 60, therapyIds: [MACHINE], override: true }), hard);
  assert.deepEqual(check(lunch, { start: "13:30", durationMinutes: 30, therapyIds: [MACHINE], override: true }), hard, "during lunch");
  assert.equal(ok(lunch, "14:00", 60, [MACHINE]), true, "the minute lunch ends: nothing to clean up after a block-out");
  // A block-out applies whatever the booking consumes, even nothing.
  assert.equal(check(lunch, { start: "12:30", durationMinutes: 40, therapyIds: [] }).ok, false);
  assert.equal(check(lunch, { start: "12:30", durationMinutes: 20, therapyIds: [] }).ok, false, "its business-gap turnaround too");
  // A clash wins over the soft rule: "Book anyway" never books over it.
  const clashing = { ...lunch, bookings: [booking(1, "11:00", "12:30", [MACHINE])] };
  assert.equal(check(clashing, { start: "12:00", durationMinutes: 60, therapyIds: [MACHINE], override: true }).ok, false);
  // The offered times mark it the way they mark the closing zone: taken, but can be booked anyway.
  const times = offer(lunch, { therapyIds: [MACHINE], durationMinutes: 60 }).times;
  assert.deepEqual(times.find((t) => t.time === "12:00"), { time: "12:00", free: false, code: soft.code, reason: soft.reason, canOverride: true });
  assert.deepEqual(times.find((t) => t.time === "12:30"), { time: "12:30", free: false, code: "blocked", reason: "Blocked: Lunch" });
  const freeTimes = times.filter((t) => t.free).map((t) => t.time);
  assert.ok(freeTimes.includes("11:45") && !freeTimes.includes("12:00") && freeTimes.includes("14:00"));

  // Scoped block-out: blocks only its targeted treatment(s), keeping all other rooms open.
  const hbotServicing = plan({
    businessGapMinutes: 15,
    blockOuts: [{ startTime: "13:00", endTime: "15:00", reason: "HBOT servicing", therapyIds: [HBOT] }],
  });
  assert.deepEqual(
    check(hbotServicing, { start: "13:00", durationMinutes: 60, therapyIds: [HBOT] }),
    { ok: false, code: "blocked", reason: "Blocked: HBOT servicing" },
    "HBOT is blocked during its own servicing window",
  );
  assert.equal(
    ok(hbotServicing, "13:00", 60, [MACHINE]),
    true,
    "unrelated treatment stays bookable during HBOT servicing",
  );
  assert.equal(
    ok(hbotServicing, "12:00", 60, [MACHINE]),
    true,
    "turnaround before another treatment's scoped block is not refused",
  );
  assert.equal(
    ok(hbotServicing, "13:00", 60, [MACHINE, HBOT]),
    false,
    "multi-treatment booking including a blocked treatment is refused",
  );
  // Full-day scoped block closes only the scoped treatment in offer(), not other treatments.
  const hbotClosedAllDay = plan({
    blockOuts: [{ startTime: "00:00", endTime: "23:59", reason: "HBOT maintenance", therapyIds: [HBOT] }],
  });
  assert.equal(offer(hbotClosedAllDay, { therapyIds: [HBOT], durationMinutes: 60 }).closed, true);
  assert.equal(offer(hbotClosedAllDay, { therapyIds: [MACHINE], durationMinutes: 60 }).closed, false);
  assert.ok(free(hbotClosedAllDay, { therapyIds: [MACHINE], durationMinutes: 60 }).length > 0);
}

// ─── Staff on the rota ──────────────────────────────────────────────────────
{
  const massageAt10 = booking(1, "10:00", "11:00", [OTHER]);
  const staffed = (cover: DayPlan["cover"]) => plan({ hours: hours("09:00", "12:00"), cover, bookings: [massageAt10] });
  const req = { therapyIds: [MACHINE], durationMinutes: 60, stepMinutes: 60 };
  assert.deepEqual(free(staffed({ mode: "off" }), req), ["09:00", "10:00", "11:00"], "rota off: as before");
  const one = staffed({ mode: "shifts", shifts: [{ startMin: 540, endMin: 720 }] });
  assert.deepEqual(free(one, req), ["09:00", "11:00"], "one on: the massage hour is not offered");
  assert.deepEqual(check(one, { start: "10:00", durationMinutes: 60, therapyIds: [MACHINE] }), {
    ok: false,
    code: "staff",
    reason: "Only one therapist on at 10:00 and Other session is booked then.",
  });
  assert.deepEqual(free(staffed({ mode: "shifts", shifts: [] }), req), [], "nobody on: nothing offered");
  // "setup" treatments share one person.
  const setup = new Map(TREATMENTS);
  setup.set(MACHINE, { ...T(MACHINE), staffing: "setup" });
  setup.set(OTHER, { ...T(OTHER, { uses: [{ resourceId: 99, units: 1 }] }), staffing: "setup" });
  assert.equal(ok({ ...one, treatments: setup }, "10:00", 60, [MACHINE]), true);
}

// ─── The closing rule and the daily limits: staff may book past them ────────
{
  const p = plan({ hours: hours("16:00", "18:00"), businessGapMinutes: 15 });
  assert.deepEqual(free(p, { therapyIds: [MACHINE], durationMinutes: 60 }), ["16:00", "16:15", "16:30", "16:45"]);
  assert.deepEqual(free(p, { therapyIds: [HBOT], durationMinutes: 60 }), ["16:00", "17:00"], "HBOT keeps no gap: 17:00 is its last start");
  const late = offer(p, { therapyIds: [MACHINE], durationMinutes: 60 }).times.find((t) => t.time === "17:00");
  assert.deepEqual(late, {
    time: "17:00",
    free: false,
    code: "near_closing",
    reason: "Finishes too close to closing: it needs 15 minutes' turnaround before 18:00.",
    canOverride: true,
  });
  assert.deepEqual(check(p, { start: "17:00", durationMinutes: 60, therapyIds: [MACHINE], override: true }), { ok: true });

  // No more than 2 massages on this day; two are booked.
  const limit = { id: 1, weekday: null, date: DATE, therapyIds: [LIMITED], maxBookings: 2 };
  const full = plan({ dayLimits: [limit], bookings: [booking(1, "09:00", "10:00", [LIMITED]), booking(2, "10:00", "11:00", [LIMITED])] });
  assert.deepEqual(check(full, { start: "13:00", durationMinutes: 60, therapyIds: [LIMITED] }), {
    ok: false,
    code: "day_limit",
    reason: "Day limit reached: no more than 2 bookings of Deep tissue massage that day.",
    canOverride: true,
  });
  assert.equal(ok(full, "13:00", 60, [LIMITED], { override: true }), true, "Book anyway");
  assert.equal(ok(full, "13:00", 60, [LIMITED], { excludeAppointmentId: 2 }), true, "moving one of the two within the day");
  assert.equal(ok(full, "13:00", 60, [MACHINE]), true, "other treatments are not limited");
  assert.deepEqual(free(full, { therapyIds: [LIMITED], durationMinutes: 60 }), [], "a full day offers nothing free");
  assert.equal(offer(full, { therapyIds: [LIMITED], durationMinutes: 60 }).times.every((t) => t.time < "11:00" || t.canOverride), true, "every later time can still be booked anyway");
  // A clash wins over the overridable rules: "Book anyway" never books over it.
  const clash = check(full, { start: "09:00", durationMinutes: 60, therapyIds: [LIMITED], override: true });
  assert.deepEqual(clash, { ok: false, code: "resource", reason: "resource #7 is already in use at that time." });
}

// ─── The start grid, when the caller keeps to it ────────────────────────────
{
  const p = plan({ bookings: [booking(1, "10:00", "11:00", [HBOT])] });
  assert.equal(ok(p, "11:30", 60, [HBOT]), true, "staff typing a time by hand: off the grid is fine");
  assert.deepEqual(check(p, { start: "10:30", durationMinutes: 60, therapyIds: [HBOT], enforceGrid: true }), {
    ok: false,
    code: "off_grid",
    reason: "10:30 is off this treatment's start times (every 60 minutes from :00). Nearest free times that day: 09:00, 11:00.",
    nearest: ["09:00", "11:00"],
  });
  assert.equal(ok(p, "11:00", 60, [HBOT], { enforceGrid: true }), true, "on the grid and free");
  assert.equal(ok(p, "10:00", 60, [HBOT], { enforceGrid: true }), false, "on the grid but taken");
  assert.equal(ok(p, "10:05", 60, [OTHER], { enforceGrid: true }), true, "no pattern: any start is on it");
  // The grid comes first, even on a closed day.
  const closed = check(plan({ hours: null }), { start: "09:05", durationMinutes: 20, therapyIds: [INFRARED], enforceGrid: true });
  assert.deepEqual(closed, {
    ok: false,
    code: "off_grid",
    reason: "09:05 is off this treatment's start times (every 20 minutes from :10). Nothing on that pattern is free that day.",
    nearest: [],
  });
  // A booking being moved does not hide its own old time from the nearest list.
  const moving = check(p, { start: "10:30", durationMinutes: 60, therapyIds: [HBOT], enforceGrid: true, excludeAppointmentId: 1 });
  assert.ok(!moving.ok && moving.nearest?.join() === "10:00,11:00", JSON.stringify(moving));
}

// ─── Property: offer and check never disagree ───────────────────────────────
// Seeded random days: hours, block-outs, bookings, a rota, limits, gaps. For
// every candidate `offer` lists: a free time passes `check` (also with the
// grid enforced), a refused time carries a code and a reason, and both are
// exactly what `check` says. An off-grid start refused with the grid enforced
// names only nearest times that are free and on the grid.
{
  let seed = 20301207;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = <X>(xs: X[]): X => xs[int(0, xs.length - 1)];
  const ids = [...TREATMENTS.keys()];

  let freeSeen = 0;
  let refusedSeen = 0;
  const codesSeen = new Set<string>();
  for (let n = 0; n < 60; n++) {
    const open = int(7, 10) * 60 + pick([0, 15, 30]);
    const close = int(16, 21) * 60 + pick([0, 30]);
    const treatments = new Map(
      [...TREATMENTS].map(([id, t]) => [id, { ...t, bufferMinutes: pick([null, 0, 5, 10, 15]), staffing: pick(["whole", "setup"] as const) }]),
    );
    const bookings = Array.from({ length: int(0, 8) }, (_, i) => {
      const s = int(open / 5, (close - 30) / 5) * 5;
      return booking(i + 1, minToHm(s), minToHm(s + pick([20, 30, 45, 60])), [pick(ids)]);
    });
    const blockOuts = Array.from({ length: int(0, 2) }, () => {
      const s = int(open / 15, (close - 15) / 15) * 15;
      return { startTime: minToHm(s), endTime: minToHm(s + pick([15, 30, 60])), reason: "Closed" };
    });
    const p: DayPlan = plan({
      hours: rand() < 0.1 ? null : hours(minToHm(open), minToHm(close)),
      businessGapMinutes: pick([0, 10, 15]),
      treatments,
      bookings,
      blockOuts,
      resources: new Map([[1, { id: 1, name: "Rooms", concurrency: int(1, 3) }]]),
      cover: pick<DayPlan["cover"]>([{ mode: "off" }, { mode: "assumeOne", openMin: open, closeMin: close }, { mode: "shifts", shifts: [{ startMin: open, endMin: close - 60 }] }]),
      dayLimits: rand() < 0.3 ? [{ id: 1, weekday: null, date: DATE, therapyIds: [LIMITED], maxBookings: int(0, 2) }] : [],
    });

    for (const therapyIds of [[pick(ids)], [pick(ids), pick(ids)], []]) {
      const durationMinutes = pick([20, 30, 45, 60]);
      const excludeAppointmentId = bookings.length > 0 && rand() < 0.3 ? bookings[0].id : undefined;
      const day = offer(p, { therapyIds, durationMinutes, excludeAppointmentId });
      for (const t of day.times) {
        const verdict = check(p, { start: t.time, durationMinutes, therapyIds, excludeAppointmentId });
        const gridded = check(p, { start: t.time, durationMinutes, therapyIds, excludeAppointmentId, enforceGrid: true });
        assert.deepEqual(gridded, verdict, "every offered start is on the grid the check enforces");
        if (t.free) {
          freeSeen++;
          assert.deepEqual(verdict, { ok: true }, `offered ${t.time} as free but check refuses it`);
        } else {
          refusedSeen++;
          assert.ok(t.code && t.reason, `refused ${t.time} carries a code and a reason`);
          codesSeen.add(t.code);
          assert.ok(!verdict.ok && verdict.code === t.code && verdict.reason === t.reason && verdict.canOverride === t.canOverride);
          // "Book anyway" books exactly the times marked so; never a hard refusal.
          const anyway = check(p, { start: t.time, durationMinutes, therapyIds, excludeAppointmentId, override: true });
          assert.equal(anyway.ok, t.canOverride === true, `${t.time} ${t.code}: override ${anyway.ok ? "books" : "refuses"}`);
        }
      }
      // Off the grid, enforced: the nearest times named are free and on the grid.
      const start = minToHm(open + int(0, 40));
      const refused = check(p, { start, durationMinutes, therapyIds, excludeAppointmentId, enforceGrid: true });
      if (!refused.ok && refused.code === "off_grid") {
        const freeTimes = new Set(day.times.filter((t) => t.free).map((t) => t.time));
        for (const t of refused.nearest ?? []) assert.ok(freeTimes.has(t), `nearest ${t} is offered as free`);
      }
    }
  }
  assert.ok(freeSeen > 500 && refusedSeen > 500, `the seeded days exercise both sides (${freeSeen} free, ${refusedSeen} refused)`);
  for (const code of ["turnaround_into_blockout", "staff", "day_limit", "near_closing", "resource", "blocked"]) {
    assert.ok(codesSeen.has(code), `the seeded days exercise "${code}" (saw ${[...codesSeen].join(", ")})`);
  }
}

console.log("bookingRules: all checks passed.");
