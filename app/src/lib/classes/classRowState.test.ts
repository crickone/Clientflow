// Run: npm test -- src/lib/classes/classRowState.test.ts
//
// Past, next and upcoming for a day's class rows. Pure.
import assert from "node:assert/strict";
import { classRowStates, classSessionHref, dayClassRowStates, dublinHHMM } from "./classRowState";

const day = [
  { id: 1, time: "07:00", endTime: "08:00" },
  { id: 2, time: "09:30", endTime: "10:30" },
  { id: 3, time: "12:15", endTime: "13:00" },
  { id: 4, time: "18:00", endTime: "19:00" },
];
const states = (now: string) => [...classRowStates(day, now).entries()].map(([id, s]) => `${id}:${s}`).join(" ");

// Before the first class: the first one is next, the rest upcoming.
assert.equal(states("06:00"), "1:next 2:upcoming 3:upcoming 4:upcoming");
// After the first has finished: it is past, the 09:30 is next.
assert.equal(states("08:45"), "1:past 2:next 3:upcoming 4:upcoming");
// While a class is running it is neither past nor next.
assert.equal(states("09:45"), "1:past 2:upcoming 3:next 4:upcoming");
// A class that ends exactly now is finished.
assert.equal(states("10:30"), "1:past 2:past 3:next 4:upcoming");
// A class starting exactly now has started, so the next one is the 18:00.
assert.equal(states("12:15"), "1:past 2:past 3:upcoming 4:next");
// After the last class: all past, nothing next.
assert.equal(states("21:00"), "1:past 2:past 3:past 4:past");

// Input order does not decide which is next.
const shuffled = classRowStates([day[3], day[1], day[0]], "08:45");
assert.equal(shuffled.get(2), "next");
assert.equal(shuffled.get(4), "upcoming");

// No end time: never treated as finished.
assert.equal(classRowStates([{ id: 9, time: "07:00" }], "23:00").get(9), "upcoming");
assert.equal(classRowStates([], "09:00").size, 0);

assert.equal(classSessionHref("2026-12-01", 42), "/timetable?view=day&day=2026-12-01&session=42");
// 2026-12-01 09:05 UTC is 09:05 in Dublin (winter time); 2026-07-01 09:05 UTC is 10:05.
assert.equal(dublinHHMM(new Date("2026-12-01T09:05:00Z")), "09:05");
assert.equal(dublinHHMM(new Date("2026-07-01T09:05:00Z")), "10:05");

// Any day (the Timetable's phone list): a day gone by is all past, a later
// day all plain, today by the clock; a cancelled class is dimmed, never next.
type DayClass = (typeof day)[number] & { cancelled?: boolean };
const dayStates = (dayIso: string, now: string | null, list: DayClass[] = day) =>
  [...dayClassRowStates(list, dayIso, "2026-12-01", now).entries()].map(([id, s]) => `${id}:${s}`).join(" ");
assert.equal(dayStates("2026-11-30", "08:45"), "1:past 2:past 3:past 4:past");
assert.equal(dayStates("2026-12-02", "08:45"), "1:upcoming 2:upcoming 3:upcoming 4:upcoming");
assert.equal(dayStates("2026-12-01", "08:45"), "1:past 2:next 3:upcoming 4:upcoming");
// No clock yet: nothing next, nothing finished today.
assert.equal(dayStates("2026-12-01", null), "1:upcoming 2:upcoming 3:upcoming 4:upcoming");
// The 09:30 is cancelled: dimmed, and the 12:15 is next.
assert.equal(
  dayStates("2026-12-01", "08:45", [day[0], { ...day[1], cancelled: true }, day[2], day[3]]),
  "1:past 2:past 3:next 4:upcoming",
);

console.log("classRowState.test.ts: ok");
