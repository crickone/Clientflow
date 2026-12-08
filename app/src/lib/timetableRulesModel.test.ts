// Run: npm test -- src/lib/timetableRulesModel.test.ts
import assert from "node:assert/strict";

import { dublinToMs } from "./remindersModel";
import {
  DEFAULT_GYM_BOOKING_RULES,
  GYM_BOOKING_RULES_KEY,
  checkBookingWindowAndCutoff,
  checkCancelCutoff,
  formatCutoffDuration,
  parseGymBookingRules,
  priorityLeadMinutes,
} from "./timetableRulesModel";

// ── parseGymBookingRules & clamping ───────────────────────────────────────────

assert.equal(GYM_BOOKING_RULES_KEY, "gym_booking_rules");
assert.deepEqual(parseGymBookingRules(null), DEFAULT_GYM_BOOKING_RULES);
assert.deepEqual(parseGymBookingRules(undefined), DEFAULT_GYM_BOOKING_RULES);
assert.deepEqual(parseGymBookingRules(""), DEFAULT_GYM_BOOKING_RULES);
assert.deepEqual(parseGymBookingRules("{invalid"), DEFAULT_GYM_BOOKING_RULES);
assert.deepEqual(parseGymBookingRules("[]"), DEFAULT_GYM_BOOKING_RULES);
assert.deepEqual(parseGymBookingRules("null"), DEFAULT_GYM_BOOKING_RULES);

assert.deepEqual(
  parseGymBookingRules(
    JSON.stringify({
      bookingWindowDays: 0,
      defaultBookingCutoffMinutes: 99999,
      defaultCancelCutoffMinutes: -10,
      noShowFeeCents: 90000,
    }),
  ),
  {
    bookingWindowEnabled: true,
    bookingWindowDays: 1,
    bookingCutoffEnabled: true,
    defaultBookingCutoffMinutes: 2880,
    cancelCutoffEnabled: true,
    defaultCancelCutoffMinutes: 0,
    noShowFeeCents: 50000,
  },
);

assert.deepEqual(
  parseGymBookingRules(
    JSON.stringify({
      bookingWindowEnabled: false,
      bookingWindowDays: 14,
      noShowFeeCents: 500,
    }),
  ),
  {
    ...DEFAULT_GYM_BOOKING_RULES,
    bookingWindowEnabled: false,
    bookingWindowDays: 14,
    noShowFeeCents: 500,
  },
);

// ── priorityLeadMinutes ───────────────────────────────────────────────────────

assert.equal(priorityLeadMinutes(0, "day"), 0);
assert.equal(priorityLeadMinutes(-5, "hour"), 0);
assert.equal(priorityLeadMinutes(30, "minute"), 30);
assert.equal(priorityLeadMinutes(12, "hour"), 720);
assert.equal(priorityLeadMinutes(2, "day"), 2880);
assert.equal(priorityLeadMinutes(1, "week"), 10080);

// ── formatCutoffDuration ──────────────────────────────────────────────────────

assert.equal(formatCutoffDuration(1), "1 minute");
assert.equal(formatCutoffDuration(45), "45 minutes");
assert.equal(formatCutoffDuration(60), "1 hour");
assert.equal(formatCutoffDuration(120), "2 hours");
assert.equal(formatCutoffDuration(540), "9 hours");
assert.equal(formatCutoffDuration(90), "1 hour 30 minutes");

// ── checkBookingWindowAndCutoff: past & default 2h cutoff ─────────────────────

const rules = DEFAULT_GYM_BOOKING_RULES;

// Winter (GMT, UTC+0): 2026-01-15 18:00 Dublin = 18:00Z
const winterStart = dublinToMs("2026-01-15", "18:00");
assert.equal(winterStart, Date.UTC(2026, 0, 15, 18, 0));

// Past class (already started or exact start)
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart,
    rules,
  }),
  { ok: false, code: "past", error: "This class has already started." },
);
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart + 60_000,
    rules,
  }),
  { ok: false, code: "past", error: "This class has already started." },
);

// Inside default 2h cutoff (1h 59m before)
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 119 * 60_000,
    rules,
  }),
  { ok: false, code: "cutoff_passed", error: "Booking closes 2 hours before class starts." },
);

// Exactly at default 2h cutoff (allowed)
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 120 * 60_000,
    rules,
  }),
  { ok: true },
);

// ── per-class cutoff overrides (9h and 10h early-morning classes + 0 override) ─

// 6:00am class with 9h cutoff (540 min): 3h before is blocked, 9h before is allowed.
const earlyClass = dublinToMs("2026-01-16", "06:00");
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-16",
    sessionStartTime: "06:00",
    nowMs: earlyClass - 3 * 60 * 60_000,
    rules,
    classBookingCutoffMinutes: 540,
  }),
  { ok: false, code: "cutoff_passed", error: "Booking closes 9 hours before class starts." },
);
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-16",
    sessionStartTime: "06:00",
    nowMs: earlyClass - 540 * 60_000,
    rules,
    classBookingCutoffMinutes: 540,
  }),
  { ok: true },
);

// 10h override (600 min)
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-16",
    sessionStartTime: "06:00",
    nowMs: earlyClass - 599 * 60_000,
    rules,
    classBookingCutoffMinutes: 600,
  }),
  { ok: false, code: "cutoff_passed", error: "Booking closes 10 hours before class starts." },
);

// Explicit 0 override allows booking 1 minute before start even though tenant default is 120m.
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-16",
    sessionStartTime: "06:00",
    nowMs: earlyClass - 60_000,
    rules,
    classBookingCutoffMinutes: 0,
  }),
  { ok: true },
);

// Tenant default cutoff disabled -> allowed 5m before when no class override
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-16",
    sessionStartTime: "06:00",
    nowMs: earlyClass - 5 * 60_000,
    rules: { ...rules, bookingCutoffEnabled: false },
  }),
  { ok: true },
);

// ── booking window + priority booking lead extension ──────────────────────────

// 30 days + 1 minute in advance -> rejected for standard member
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - (30 * 24 * 60 + 1) * 60_000,
    rules,
  }),
  { ok: false, code: "too_early", error: "Bookings open 30 days in advance." },
);

// Exactly 30 days in advance -> allowed
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 30 * 24 * 60 * 60_000,
    rules,
  }),
  { ok: true },
);

// With 2-day priority lead extension: 31 days in advance succeeds, 32d + 1m rejected
const twoDaysMin = priorityLeadMinutes(2, "day");
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 31 * 24 * 60 * 60_000,
    rules,
    priorityExtraMinutes: twoDaysMin,
  }),
  { ok: true },
);
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - (32 * 24 * 60 + 1) * 60_000,
    rules,
    priorityExtraMinutes: twoDaysMin,
  }),
  { ok: false, code: "too_early", error: "Bookings open 32 days in advance." },
);

// Booking window disabled -> 60 days ahead allowed
assert.deepEqual(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 60 * 24 * 60 * 60_000,
    rules: { ...rules, bookingWindowEnabled: false },
  }),
  { ok: true },
);

// ── Europe/Dublin DST handling ────────────────────────────────────────────────

// Summer (IST, UTC+1): 2026-07-15 06:00 Dublin = 05:00Z
const summerStart = dublinToMs("2026-07-15", "06:00");
assert.equal(summerStart, Date.UTC(2026, 6, 15, 5, 0));
// At 04:01Z (05:01 IST, 59 min before class), default 2h booking cutoff blocks it.
assert.equal(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-07-15",
    sessionStartTime: "06:00",
    nowMs: Date.UTC(2026, 6, 15, 4, 1),
    rules,
  }).ok,
  false,
);
// At 03:00Z (04:00 IST, exactly 2h before class), allowed.
assert.equal(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-07-15",
    sessionStartTime: "06:00",
    nowMs: Date.UTC(2026, 6, 15, 3, 0),
    rules,
  }).ok,
  true,
);

// Across spring-forward night (2026-03-29 01:00 UTC -> 02:00 IST):
// 2026-03-29 06:00 IST = 05:00Z. At 2026-03-28 20:30 GMT (= 20:30Z), only 8h30m real time remains.
// A 9h (540m) cutoff must block it, while 20:00 GMT (= 20:00Z, exactly 9h real time) allows it.
assert.equal(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-03-29",
    sessionStartTime: "06:00",
    nowMs: Date.UTC(2026, 2, 28, 20, 30),
    rules,
    classBookingCutoffMinutes: 540,
  }).ok,
  false,
);
assert.equal(
  checkBookingWindowAndCutoff({
    sessionDate: "2026-03-29",
    sessionStartTime: "06:00",
    nowMs: Date.UTC(2026, 2, 28, 20, 0),
    rules,
    classBookingCutoffMinutes: 540,
  }).ok,
  true,
);

// ── checkCancelCutoff ─────────────────────────────────────────────────────────

// Past class cannot be cancelled
assert.deepEqual(
  checkCancelCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart,
    rules,
  }),
  { ok: false, code: "past", error: "This class has already started." },
);

// Inside 1h default cancel cutoff (59 min before)
assert.deepEqual(
  checkCancelCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 59 * 60_000,
    rules,
  }),
  {
    ok: false,
    code: "cancel_cutoff_passed",
    error: "Cancellations close 1 hour before class starts. Contact the gym if you cannot make it.",
  },
);

// Exactly at 1h default cancel cutoff -> allowed
assert.deepEqual(
  checkCancelCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 60 * 60_000,
    rules,
  }),
  { ok: true, withinRefundWindow: true },
);

// Per-class cancel cutoff override (180m = 3 hours)
assert.deepEqual(
  checkCancelCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 120 * 60_000,
    rules,
    classCancelCutoffMinutes: 180,
  }),
  {
    ok: false,
    code: "cancel_cutoff_passed",
    error: "Cancellations close 3 hours before class starts. Contact the gym if you cannot make it.",
  },
);

// Explicit 0 cancel cutoff override allows cancel 1 minute before start
assert.deepEqual(
  checkCancelCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 60_000,
    rules,
    classCancelCutoffMinutes: 0,
  }),
  { ok: true, withinRefundWindow: true },
);

// Disabled default cancel cutoff allows late cancel when no class override
assert.deepEqual(
  checkCancelCutoff({
    sessionDate: "2026-01-15",
    sessionStartTime: "18:00",
    nowMs: winterStart - 5 * 60_000,
    rules: { ...rules, cancelCutoffEnabled: false },
  }),
  { ok: true, withinRefundWindow: true },
);

console.log("timetableRulesModel.test.ts: ok");
