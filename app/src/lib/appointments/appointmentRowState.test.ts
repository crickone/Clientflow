// Run: npm test -- src/lib/appointments/appointmentRowState.test.ts
//
// Past, next and upcoming for a day's appointment rows on the clinic
// Dashboard, the status words and the "N booked" count. Pure.
import assert from "node:assert/strict";
import { appointmentRowStates, appointmentStatusWord, bookedCount } from "./appointmentRowState";

const day = [
  { id: 1, startTime: "09:00", status: "completed" },
  { id: 2, startTime: "10:30", status: "confirmed" },
  { id: 3, startTime: "12:00", status: "cancelled" },
  { id: 4, startTime: "14:15:00", status: "scheduled" },
  { id: 5, startTime: "16:00", status: "confirmed" },
];
const states = (now: string, items = day) => [...appointmentRowStates(items, now).entries()].map(([id, s]) => `${id}:${s}`).join(" ");

// Early morning: a completed or cancelled one is past whatever the time; the
// first still to come is next.
assert.equal(states("08:00"), "1:past 2:next 3:past 4:upcoming 5:upcoming");
// Once a start time has gone by, that appointment is past (dimmed).
assert.equal(states("10:45"), "1:past 2:past 3:past 4:next 5:upcoming");
// Starting right now still counts as to come.
assert.equal(states("14:15"), "1:past 2:past 3:past 4:next 5:upcoming");
// After the last start, nothing is next.
assert.equal(states("17:00"), "1:past 2:past 3:past 4:past 5:past");
// A no-show later in the day is never next.
assert.equal(states("08:00", [{ id: 7, startTime: "09:00", status: "no_show" }, { id: 8, startTime: "11:00", status: "scheduled" }]), "7:past 8:next");
// Rows come in time order, but next is the earliest even if they do not.
assert.equal(states("08:00", [{ id: 9, startTime: "15:00", status: "scheduled" }, { id: 10, startTime: "11:00", status: "scheduled" }]), "9:upcoming 10:next");
assert.equal(appointmentRowStates([], "12:00").size, 0);

assert.equal(appointmentStatusWord("no_show"), "No-show");
assert.equal(appointmentStatusWord("confirmed"), "Confirmed");
assert.equal(appointmentStatusWord("something_new"), "something_new");

assert.equal(bookedCount(day), 4, "cancelled ones are not booked");
assert.equal(bookedCount([]), 0);

console.log("appointmentRowState.test.ts: ok");
