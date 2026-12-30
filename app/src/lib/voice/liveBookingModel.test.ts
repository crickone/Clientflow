// Run: npm test -- src/lib/voice/liveBookingModel.test.ts
import assert from "node:assert/strict";

import {
  formatMissingTherapyPrompt,
  formatSpokenAvailability,
  formatSpokenClassAvailability,
  isVoiceToolAllowedForMode,
  selectSpokenSlots,
  spokenToolModeMismatch,
  voiceToolNamesForMode,
} from "./liveBookingModel";

// 1. Spoken slot sampling & formatting
const sampled = selectSpokenSlots(
  ["09:00", "09:30", "10:00", "11:00", "12:00", "14:00", "15:00", "16:30", "18:00"],
  5,
);
assert.equal(sampled.length, 5);
assert.equal(sampled[0], "09:00");
assert.equal(sampled[4], "18:00");

assert.ok(formatSpokenAvailability("2026-12-03", sampled, false).includes("09:00"));
assert.ok(formatSpokenAvailability("2026-12-03", [], true).includes("closed"));

// 2. Gym & Hybrid spoken class availability formatting
const classMsg = formatSpokenClassAvailability("2026-12-30", [
  { sessionId: 10, name: "Strength & Conditioning", startTime: "07:00", spotsLeft: 3, capacity: 8 },
  { sessionId: 11, name: "Intro Session", startTime: "18:00", spotsLeft: 1, capacity: 4 },
]);
assert.ok(classMsg.includes("Strength & Conditioning at 07:00 (3 spots left)"));
assert.ok(classMsg.includes("Intro Session at 18:00 (1 spot left)"));
assert.ok(formatSpokenClassAvailability("2026-12-30", []).includes("no open classes"));

// 3. Missing / unmatched therapy prompt
const therapyPrompt = formatMissingTherapyPrompt(["Red Light & Infrared", "Hyperbaric Oxygen"]);
assert.ok(therapyPrompt.includes("Red Light & Infrared"));
assert.ok(therapyPrompt.includes("Hyperbaric Oxygen"));
assert.ok(formatMissingTherapyPrompt([]).includes("callback"));

// 4. Mode-scoped Voice AI tools + runtime enforcement
assert.deepEqual(voiceToolNamesForMode("appointments"), [
  "check_availability",
  "book_appointment",
  "transfer_to_human",
  "mark_do_not_call",
  "end_call",
]);
assert.deepEqual(voiceToolNamesForMode("timetable"), [
  "check_class_availability",
  "book_class_trial",
  "transfer_to_human",
  "mark_do_not_call",
  "end_call",
]);
const hybridTools = voiceToolNamesForMode("hybrid");
assert.ok(hybridTools.includes("book_appointment") && hybridTools.includes("book_class_trial"));

assert.equal(isVoiceToolAllowedForMode("appointments", "book_appointment"), true);
assert.equal(isVoiceToolAllowedForMode("appointments", "book_class_trial"), false);
assert.equal(isVoiceToolAllowedForMode("timetable", "book_class_trial"), true);
assert.equal(isVoiceToolAllowedForMode("timetable", "book_appointment"), false);
assert.equal(isVoiceToolAllowedForMode("hybrid", "book_appointment"), true);
assert.equal(isVoiceToolAllowedForMode("hybrid", "book_class_trial"), true);
assert.equal(isVoiceToolAllowedForMode("appointments", "end_call"), true);

assert.ok(spokenToolModeMismatch("appointments", "book_class_trial").includes("1:1 appointments"));
assert.ok(spokenToolModeMismatch("timetable", "book_appointment").includes("group classes"));

console.log("liveBookingModel.test.ts: all checks passed.");
