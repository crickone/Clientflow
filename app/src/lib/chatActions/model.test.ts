// Run: npm test -- src/lib/chatActions/model.test.ts
import assert from "node:assert/strict";

import {
  buildConfirmationReply,
  mightHaveBookingIntent,
  parseSmartActionsJson,
  pickNearestFreeSlots,
} from "./model";

// 1. Pre-filter
assert.equal(
  mightHaveBookingIntent([{ direction: "inbound", content: "Hey thanks so much!" }], ["Infrared Therapy"]),
  false,
);
assert.equal(
  mightHaveBookingIntent([{ direction: "outbound", content: "Want to book Thursday at 2pm?" }], ["Infrared Therapy"]),
  false,
  "outbound-only thread should not trigger",
);
assert.equal(
  mightHaveBookingIntent([{ direction: "inbound", content: "Can I book infrared for Thursday at 2pm?" }], ["Infrared Therapy"]),
  true,
);
assert.equal(
  mightHaveBookingIntent([{ direction: "inbound", content: "Could I try HBOT?" }], ["HBOT", "Swedish massage"]),
  true,
);

// 2. Nearest free slots
const slots = [
  { time: "10:00", free: true },
  { time: "11:00", free: false },
  { time: "13:00", free: true },
  { time: "14:00", free: false },
  { time: "14:30", free: true },
  { time: "15:00", free: true },
  { time: "16:00", free: true },
  { time: "17:00", free: true },
];
assert.deepEqual(pickNearestFreeSlots(slots, "14:00", 4), ["13:00", "14:30", "15:00", "16:00"]);
assert.deepEqual(pickNearestFreeSlots(slots, null, 3), ["10:00", "13:00", "14:30"]);

// 3. JSON parsing & strict validation
const therapies = [
  { id: 2, name: "Infrared Therapy", durationMinutes: 30, priceEur: 50 },
  { id: 4, name: "Swedish massage", durationMinutes: 60, priceEur: 80 },
];
const upcoming = [
  {
    id: 55,
    date: "2026-12-17",
    startTime: "14:00",
    endTime: "14:30",
    status: "scheduled",
    therapyIds: [2],
    therapyNames: "Infrared Therapy",
    durationMinutes: 30,
  },
];

const bookActions = parseSmartActionsJson(
  '```json\n{"actions":[{"kind":"book","therapyId":2,"date":"2026-12-18","startTime":"15:00","reason":"Asked for infrared Friday at 3"}]}\n```',
  { therapies, upcoming, todayIso: "2026-12-15" },
);
assert.equal(bookActions.length, 1);
assert.equal(bookActions[0].kind, "book");
assert.equal(bookActions[0].therapyId, 2);
assert.equal(bookActions[0].date, "2026-12-18");
assert.equal(bookActions[0].startTime, "15:00");
assert.equal(bookActions[0].label, "Book Infrared Therapy · Fri 18 Dec 15:00");

// Hallucinated appointmentId dropped when >1 upcoming, or falls back safely if invalid
const badReschedule = parseSmartActionsJson(
  '{"actions":[{"kind":"cancel","appointmentId":999}]}',
  { therapies, upcoming: [], todayIso: "2026-12-15" },
);
assert.equal(badReschedule.length, 0, "cancel without real upcoming appointment is dropped");

// Past date nulled out on book
const pastBook = parseSmartActionsJson(
  '{"actions":[{"kind":"book","therapyName":"Swedish massage","date":"2026-12-01","startTime":"10:00"}]}',
  { therapies, upcoming, todayIso: "2026-12-15" },
);
assert.equal(pastBook[0].therapyId, 4);
assert.equal(pastBook[0].date, null);

// Reply draft
const reply = buildConfirmationReply({
  kind: "book",
  firstName: "Sarah",
  therapyName: "Infrared Therapy",
  date: "2026-12-18",
  startTime: "15:00",
});
assert.ok(reply.includes("Hi Sarah"));
assert.ok(reply.includes("Infrared Therapy"));
assert.ok(reply.includes("15:00"));

console.log("chatActions/model.test.ts: all assertions passed");
