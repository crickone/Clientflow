// Run: npm test -- src/lib/appointments/appointmentRowState.test.ts
//
// Past, next and upcoming for a day's appointment rows on the clinic
// Dashboard, the status words and the "N booked" count. Pure.
import assert from "node:assert/strict";
import { appointmentRowStates, appointmentStatusWord, bookedCount } from "./appointmentRowState";

const day = [
  { id: 1, startTime: "09:00", endTime: "09:45", status: "completed" },
  { id: 2, startTime: "10:30", endTime: "11:30", status: "confirmed" },
  { id: 3, startTime: "12:00", endTime: "12:45", status: "cancelled" },
  { id: 4, startTime: "14:15:00", endTime: "15:00:00", status: "scheduled" },
  { id: 5, startTime: "16:00", endTime: "16:45", status: "confirmed" },
];
const states = (now: string, items: Parameters<typeof appointmentRowStates>[0] = day) =>
  [...appointmentRowStates(items, now).entries()].map(([id, s]) => `${id}:${s}`).join(" ");

// Early morning: a completed or cancelled one is past whatever the time; the
// first not yet started is next.
assert.equal(states("08:00"), "1:past 2:next 3:past 4:upcoming 5:upcoming");
// In progress (10:30 to 11:30, now 10:45): plain, not dimmed and not next;
// the next one not yet started is next.
assert.equal(states("10:45"), "1:past 2:upcoming 3:past 4:next 5:upcoming");
// Once its end time has gone by, it is past (dimmed).
assert.equal(states("11:30"), "1:past 2:past 3:past 4:next 5:upcoming");
// Starting right now still counts as to come.
assert.equal(states("14:15"), "1:past 2:past 3:past 4:next 5:upcoming");
// The last one under way: plain, and nothing is next.
assert.equal(states("16:10"), "1:past 2:past 3:past 4:past 5:upcoming");
// After the last end, everything is past.
assert.equal(states("17:00"), "1:past 2:past 3:past 4:past 5:past");

// No end time: start plus the treatments' duration, else the start itself.
const noEnd = [
  { id: 11, startTime: "10:00", endTime: "", durationMinutes: 60, status: "confirmed" },
  { id: 12, startTime: "10:15", endTime: null, durationMinutes: 0, status: "confirmed" },
  { id: 13, startTime: "23:30", durationMinutes: 45, status: "scheduled" },
];
assert.equal(states("10:30", noEnd), "11:upcoming 12:past 13:next", "under way by duration; no duration: over once started");
assert.equal(states("11:00", noEnd), "11:past 12:past 13:next", "over once start plus duration has passed");
assert.equal(states("23:59", noEnd), "11:past 12:past 13:upcoming", "a duration running past midnight keeps it under way");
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
