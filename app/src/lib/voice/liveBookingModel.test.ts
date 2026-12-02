// Run: npm test -- src/lib/voice/liveBookingModel.test.ts
import assert from "node:assert/strict";

import {
  formatSpokenAvailability,
  parseVoiceToolRequest,
  selectSpokenSlots,
  verifyVoiceToolSecret,
} from "./liveBookingModel";

// 1. Constant-time secret verification
assert.equal(verifyVoiceToolSecret("Bearer topsecret123", "topsecret123"), true);
assert.equal(verifyVoiceToolSecret("topsecret123", "topsecret123"), true);
assert.equal(verifyVoiceToolSecret("Bearer wrong", "topsecret123"), false);
assert.equal(verifyVoiceToolSecret(null, "topsecret123"), false);

// 2. Availability request parsing
const check = parseVoiceToolRequest({
  action: "check_availability",
  conversation_id: "conv_abc",
  date: "2026-12-03",
  duration_minutes: 60,
  therapy_ids: [2],
});
assert.equal(check.ok, true);
if (check.ok && check.data.action === "check_availability") {
  assert.equal(check.data.date, "2026-12-03");
  assert.deepEqual(check.data.therapyIds, [2]);
}

// 3. Booking request parsing + validation
const badBook = parseVoiceToolRequest({
  action: "book_appointment",
  conversation_id: "conv_abc",
  date: "2026-12-03",
  start_time: "25:00",
  first_name: "Ciara",
  phone: "+353871234567",
});
assert.equal(badBook.ok, false);

const goodBook = parseVoiceToolRequest({
  action: "book_appointment",
  conversation_id: "conv_abc",
  date: "2026-12-03",
  start_time: "14:00",
  duration_minutes: 45,
  therapy_ids: [1],
  first_name: "Ciara",
  last_name: "Murphy",
  phone: "+353871234567",
});
assert.equal(goodBook.ok, true);

// 4. Spoken slot sampling & formatting
const sampled = selectSpokenSlots(["09:00", "09:30", "10:00", "11:00", "12:00", "14:00", "15:00", "16:30", "18:00"], 5);
assert.equal(sampled.length, 5);
assert.equal(sampled[0], "09:00");
assert.equal(sampled[4], "18:00");

assert.ok(formatSpokenAvailability("2026-12-03", sampled, false).includes("09:00"));
assert.ok(formatSpokenAvailability("2026-12-03", [], true).includes("closed"));

console.log("liveBookingModel.test.ts: all checks passed.");
