// Run: npm test -- src/lib/scheduling/mode.test.ts
import assert from "node:assert/strict";

import {
  hasAppointments,
  hasTimetable,
  isHybridMode,
  isSchedulingMode,
  modeAllows,
} from "./mode";

assert.equal(isSchedulingMode("appointments"), true);
assert.equal(isSchedulingMode("timetable"), true);
assert.equal(isSchedulingMode("hybrid"), true);
assert.equal(isSchedulingMode("other"), false);
assert.equal(isSchedulingMode(null), false);

assert.equal(hasAppointments("appointments"), true);
assert.equal(hasAppointments("timetable"), false);
assert.equal(hasAppointments("hybrid"), true);

assert.equal(hasTimetable("appointments"), false);
assert.equal(hasTimetable("timetable"), true);
assert.equal(hasTimetable("hybrid"), true);

assert.equal(isHybridMode("hybrid"), true);
assert.equal(isHybridMode("appointments"), false);
assert.equal(isHybridMode("timetable"), false);

assert.equal(modeAllows(undefined, "appointments"), true);
assert.equal(modeAllows("appointments", "appointments"), true);
assert.equal(modeAllows("appointments", "timetable"), false);
assert.equal(modeAllows("appointments", "hybrid"), true);
assert.equal(modeAllows("timetable", "hybrid"), true);
assert.equal(modeAllows("timetable", "appointments"), false);

console.log("scheduling/mode.test.ts: all checks passed.");
