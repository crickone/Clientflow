import assert from "node:assert/strict";
import {
  buildIceServers,
  callInitials,
  formatCallDuration,
  formatCountdownLabel,
  formatRoomCodeFromBytes,
  isUpcomingCall,
  isValidRoomCode,
  parseSummaryJson,
} from "./model";
import { buildCallIcs, buildGoogleCalendarUrl } from "./ics";

const code = formatRoomCodeFromBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
assert.equal(isValidRoomCode(code), true);
assert.equal(isValidRoomCode("abc-defg-hij"), true);
assert.equal(isValidRoomCode("../etc/passwd"), false);
assert.equal(isValidRoomCode("short"), false);

assert.equal(formatCallDuration(0), "0:00");
assert.equal(formatCallDuration(65), "1:05");
assert.equal(formatCallDuration(3661), "1:01:01");

assert.equal(callInitials("Christopher Walshe"), "CW");
assert.equal(callInitials("christopher.walshe1994@gmail.com"), "CW");
assert.equal(callInitials("Anna"), "AN");

const stunOnly = buildIceServers({});
assert.equal(stunOnly.length, 3);
const withTurn = buildIceServers({
  CALLS_TURN_URL: "turn:turn.example.com:3478,turns:turn.example.com:5349",
  CALLS_TURN_USERNAME: "u1",
  CALLS_TURN_CREDENTIAL: "p1",
});
assert.equal(withTurn.length, 4);
assert.deepEqual(withTurn[3], {
  urls: ["turn:turn.example.com:3478", "turns:turn.example.com:5349"],
  username: "u1",
  credential: "p1",
});

const parsed = parseSummaryJson('```json\n{"summary":"Discussed Q1 gym promo.","actionItems":["Send price sheet","Book follow-up"]}\n```');
assert.equal(parsed.summary, "Discussed Q1 gym promo.");
assert.deepEqual(parsed.actionItems, ["Send price sheet", "Book follow-up"]);

const now = Date.UTC(2027, 0, 2, 12, 0, 0);
const in25m = now + 25 * 60_000;
assert.equal(isUpcomingCall({ status: "scheduled", scheduledFor: in25m, durationMin: 30 }, now), true);
assert.equal(isUpcomingCall({ status: "ended", scheduledFor: in25m, durationMin: 30 }, now), false);
assert.equal(formatCountdownLabel(in25m, now), "In 25 min");
assert.equal(formatCountdownLabel(now + 26 * 3600_000, now), "Tomorrow");

const ics = buildCallIcs({
  code: "abc-defg-hij",
  title: "Q1 Planning; Team",
  description: "Review roadmap\nConfirm launch",
  businessName: "Adonis",
  hostName: "Christopher",
  hostEmail: "chris@adonisagent.ie",
  joinUrl: "https://app.adonisagent.ie/meet/abc-defg-hij",
  scheduledFor: Date.UTC(2027, 0, 3, 14, 0, 0),
  durationMin: 45,
  attendees: ["dj@example.com"],
});
assert.ok(ics.includes("BEGIN:VCALENDAR"));
assert.ok(ics.includes("METHOD:REQUEST"));
assert.ok(ics.includes("DTSTART:20270103T140000Z"));
assert.ok(ics.includes("DTEND:20270103T144500Z"));
assert.ok(ics.includes("SUMMARY:Q1 Planning\\; Team"));
assert.ok(ics.includes("ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:dj@example.com"));
assert.ok(ics.includes("TRIGGER:-PT15M"));

const gcal = buildGoogleCalendarUrl({
  code: "abc-defg-hij",
  title: "Q1 Planning",
  businessName: "Adonis",
  hostName: "Christopher",
  joinUrl: "https://app.adonisagent.ie/meet/abc-defg-hij",
  scheduledFor: Date.UTC(2027, 0, 3, 14, 0, 0),
  durationMin: 30,
});
assert.ok(gcal.startsWith("https://calendar.google.com/calendar/render?"));
assert.ok(gcal.includes("20270103T140000Z%2F20270103T143000Z"));

console.log("calls/model.test.ts: ok");
