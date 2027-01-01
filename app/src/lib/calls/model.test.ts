import assert from "node:assert/strict";
import {
  buildIceServers,
  callInitials,
  formatCallDuration,
  formatRoomCodeFromBytes,
  isValidRoomCode,
  parseSummaryJson,
} from "./model";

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

console.log("calls/model.test.ts: ok");
