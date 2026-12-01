// Run: npm test -- src/lib/therapies/bulk.test.ts
//
// The pure rules behind bulk editing treatments: the quick picks, the checks
// on a requested change (the single editor's parseSlotPattern rules), the new
// values per row and the summary lines the operator reads before applying.
import assert from "node:assert/strict";

import {
  checkBulkChanges,
  describeRequest,
  fromToolSet,
  matchesSnapshot,
  matchTherapies,
  namesLine,
  planBulkUpdate,
  quickPick,
  snapshotRows,
  type BulkTherapyRow,
} from "./bulk";

let checks = 0;
const eq = (a: unknown, b: unknown, msg: string) => {
  assert.deepEqual(a, b, msg);
  checks++;
};

const row = (id: number, name: string, over: Partial<BulkTherapyRow> = {}): BulkTherapyRow => ({
  id,
  name,
  defaultDurationMinutes: 60,
  defaultPriceEur: 80,
  isActive: true,
  staffing: "whole",
  slotIntervalMinutes: null,
  slotOffsetMinutes: null,
  bufferMinutes: null,
  ...over,
});

const rows = [
  row(1, "Swedish Massage"),
  row(2, "Deep tissue MASSAGE", { defaultDurationMinutes: 30, defaultPriceEur: 50 }),
  row(3, "Infrared Sauna", { defaultDurationMinutes: 30, defaultPriceEur: 40, slotIntervalMinutes: 20, slotOffsetMinutes: 10 }),
  row(4, "Hot stone massage", { defaultDurationMinutes: 90, defaultPriceEur: 50, bufferMinutes: 10 }),
];

// ── quick picks ──
eq(quickPick(rows, "massages"), [1, 2, 4], "All massages: name contains massage, any case");
eq(quickPick(rows, "min30"), [2, 3], "All 30-minute");
eq(quickPick(rows, "min60"), [1], "All 60-minute");
eq(quickPick(rows, "none"), [], "None");

// ── checks ──
eq(checkBulkChanges({}), { ok: false, error: "Pick at least one change." }, "nothing picked is refused");
eq(checkBulkChanges({ start: { preset: "hour" } }), { ok: true, value: { start: { slotIntervalMinutes: 60, slotOffsetMinutes: 0 } } }, "a preset stores its values");
eq(checkBulkChanges({ start: { preset: "any" } }), { ok: true, value: { start: { slotIntervalMinutes: null, slotOffsetMinutes: null } } }, "Any free time clears the pattern");
eq(checkBulkChanges({ start: { every: "20", startingAt: "10" } }).ok, true, "a custom pattern passes");
eq(checkBulkChanges({ start: { every: "20", startingAt: "25" } }), { ok: false, error: "Starting at must be less than Every." }, "parseSlotPattern's rule");
eq(checkBulkChanges({ start: { every: "", startingAt: "" } }), { ok: false, error: "Every must be a whole number from 5 to 240." }, "custom needs Every");
eq(checkBulkChanges({ gap: "standard" }), { ok: true, value: { gap: { bufferMinutes: null } } }, "Standard gap stores blank");
eq(checkBulkChanges({ gap: 121 }).ok, false, "gap over 120 is refused");
eq(checkBulkChanges({ price: { mode: "increase", amount: "0" } }).ok, false, "an increase of 0 is refused");
eq(checkBulkChanges({ price: { mode: "set", amount: "-1" } }).ok, false, "a negative price is refused");
eq(checkBulkChanges({ durationMinutes: "45.5" }).ok, false, "length must be whole minutes");

// ── the summary ──
const plan = (input: Parameters<typeof checkBulkChanges>[0], on = rows) => {
  const c = checkBulkChanges(input);
  assert.ok(c.ok);
  return planBulkUpdate(on, c.value, { businessGapMinutes: 15 });
};

let p = plan({ gap: 10 });
assert.ok(p.ok);
eq(p.value.lines, ["Gap after each session: Standard (15) -> 10 on 3 treatments, already 10 on 1"], "gap line, with the one already set");
eq(p.value.updates.map((u) => u.id), [1, 2, 3], "only rows that change are written");
eq(p.value.updates[0].set, { bufferMinutes: 10 }, "only the asked-for column");

p = plan({ gap: 10 }, rows.slice(0, 3));
assert.ok(p.ok);
eq(p.value.lines, ["Gap after each session: Standard (15) -> 10 on 3 treatments"], "the task's example line");

p = plan({ price: { mode: "increase", amount: 5 } });
assert.ok(p.ok);
eq(p.value.lines, ["Price: €50 -> €55 on 2, €40 -> €45 on 1, €80 -> €85 on 1"], "price grouped by old and new, biggest group first");

p = plan({ price: { mode: "set", amount: 50 } });
assert.ok(p.ok);
eq(p.value.lines, ["Price: €40 -> €50 on 1, €80 -> €50 on 1, already €50 on 2"], "set price notes the rows already there");

p = plan({ price: { mode: "decrease", amount: 45 } });
eq(p, { ok: false, error: "The price of Infrared Sauna would go below €0." }, "a price below 0 is refused by name");

p = plan({ price: { mode: "increase", amount: 2.5 } }, [rows[0]]);
assert.ok(p.ok);
eq(p.value.lines, ["Price: €80 -> €82.50 on 1 treatment"], "cents shown, one treatment");

p = plan({ start: { preset: "hour" }, staffing: "setup", durationMinutes: 60, isActive: false });
assert.ok(p.ok);
eq(
  p.value.lines,
  [
    "Start times: Any free time -> On the hour on 3, Every 20 minutes from :10 -> On the hour on 1",
    "Who it needs: Whole time -> Sets it up on 4 treatments",
    "Session length: 30 min -> 60 min on 2, 90 min -> 60 min on 1, already 60 min on 1",
    "Active: Active -> Inactive on 4 treatments",
  ],
  "one line per field, in the editor's order",
);
eq(p.value.updates.find((u) => u.id === 3)!.set, { slotIntervalMinutes: 60, slotOffsetMinutes: 0, staffing: "setup", defaultDurationMinutes: 60, isActive: false }, "untouched columns are left out");

p = plan({ staffing: "whole" });
assert.ok(p.ok);
eq([p.value.updates.length, p.value.lines], [0, ["Who it needs: no change, already Whole time on 4"]], "nothing to change");

p = planBulkUpdate(rows.slice(0, 1), { gap: { bufferMinutes: 5 } }, { businessGapMinutes: 0, noun: { one: "class", many: "classes" } });
assert.ok(p.ok);
eq(p.value.lines, ["Gap after each session: Standard (0) -> 5 on 1 class"], "the tenant's own word");

// ── stored start values, normalised once ──
// An interval with no offset starts on :00, so On the hour is no change for it;
// no interval is Any free time, whatever offset is stored.
const legacy = [row(5, "Legacy hourly", { slotIntervalMinutes: 60, slotOffsetMinutes: null }), row(6, "Stray offset", { slotOffsetMinutes: 15 })];
p = plan({ start: { preset: "hour" } }, legacy.slice(0, 1));
assert.ok(p.ok);
eq([p.value.updates, p.value.lines], [[], ["Start times: no change, already On the hour on 1"]], "null offset with an interval is :00: no write, and the summary agrees");
p = plan({ start: { preset: "any" } }, legacy.slice(1));
assert.ok(p.ok);
eq([p.value.updates, p.value.lines], [[], ["Start times: no change, already Any free time on 1"]], "no interval is Any free time whatever the offset");
p = plan({ start: { every: 30, startingAt: 0 } }, legacy);
assert.ok(p.ok);
eq(p.value.updates.map((u) => u.set), [{ slotIntervalMinutes: 30, slotOffsetMinutes: 0 }, { slotIntervalMinutes: 30, slotOffsetMinutes: 0 }], "a real change writes both columns");
eq(p.value.lines, ["Start times: Any free time -> Every 30 minutes on 1, On the hour -> Every 30 minutes on 1"], "and the summary lists both");

// ── the tool's selector and set ──
const ids = (r: ReturnType<typeof matchTherapies<BulkTherapyRow>>) => (r.ok ? r.value.map((x) => x.id) : r.error);
eq(ids(matchTherapies(rows, { nameContains: "massage" })), [1, 2, 4], "nameContains, any case");
eq(ids(matchTherapies(rows, { therapyIds: [3, 4] })), [3, 4], "ids");
eq(ids(matchTherapies(rows, { therapyIds: [3, 4], nameContains: "massage" })), [4], "both must match");
eq(ids(matchTherapies(rows, {})), [], "no selector matches nothing");
eq(ids(matchTherapies(rows, { nameContains: "  " })), [], "a blank name matches nothing");
eq(ids(matchTherapies(rows, { therapyIds: [3, 999] })), "Treatment #999 does not exist.", "an unknown id is refused, never dropped");
eq(ids(matchTherapies(rows, { therapyIds: [998, 999], nameContains: "massage" })), "Treatments #998, #999 do not exist.", "several unknown ids");
eq(ids(matchTherapies(rows, { therapyIds: ["3"] })), "therapyIds must be whole numbers, 1 or more.", "a wrongly typed id is refused");
eq(ids(matchTherapies(rows, { therapyIds: 3 })), "therapyIds must be a list of treatment ids.", "ids must be a list");

eq(fromToolSet({ startPreset: "hourly", gapStandard: true, priceIncreaseBy: 5 }), { ok: true, value: { start: { preset: "hour" }, gap: "standard", price: { mode: "increase", amount: 5 } } }, "hourly is the editor's On the hour");
eq(fromToolSet({ startEvery: 20, startingAt: 10, gapMinutes: 0, staffing: "setup", durationMinutes: 45, active: false }), {
  ok: true,
  value: {
    start: { every: 20, startingAt: 10 },
    gap: 0,
    staffing: "setup",
    durationMinutes: 45,
    isActive: false,
  },
}, "custom start, gap 0 and the rest");
eq(fromToolSet(undefined), { ok: true, value: {} }, "no set");
eq(fromToolSet({ gapStandard: false, gapMinutes: 5 }), { ok: true, value: { gap: 5 } }, "gapStandard false with minutes is fine");
const refused = (set: unknown) => {
  const r = fromToolSet(set);
  return r.ok ? "accepted" : r.error;
};
eq(refused({ startPreset: "every30", startEvery: 20 }), "Give startPreset, or startEvery with startingAt. Not both.", "preset with startEvery");
eq(refused({ startPreset: "every30", startingAt: 10 }), "Give startPreset, or startEvery with startingAt. Not both.", "preset with startingAt");
eq(refused({ startingAt: 10 }), "startingAt needs startEvery.", "startingAt alone");
eq(refused({ gapStandard: true, gapMinutes: 10 }), "Give gapStandard or gapMinutes. Not both.", "standard gap with minutes");
eq(refused({ priceSet: 50, priceIncreaseBy: 5 }), "Give only one of priceSet, priceIncreaseBy and priceDecreaseBy.", "two price changes");
eq(refused({ priceIncreaseBy: 5, priceDecreaseBy: 5 }), "Give only one of priceSet, priceIncreaseBy and priceDecreaseBy.", "up and down");
eq(refused({ active: "false" }), "active must be true or false.", "active as a string");
eq(refused({ gapStandard: "yes" }), "gapStandard must be true or false.", "gapStandard as a string");
eq(refused({ priceSet: Number.NaN }), "priceSet must be a number.", "NaN price");
eq(refused({ durationMinutes: Number.POSITIVE_INFINITY }), "durationMinutes must be a number.", "infinite length");
eq(refused({ gapMinutes: "10" }), "gapMinutes must be a number.", "a number as a string");
eq(refused([1]), "set must be an object of the fields to change.", "set as a list");

// ── the frozen snapshot ──
const snap = snapshotRows([rows[0], rows[3]], { price: { mode: "increase", amount: 5 }, start: { preset: "hour" } });
eq(
  snap,
  [
    { id: 1, name: "Swedish Massage", slotIntervalMinutes: null, slotOffsetMinutes: null, defaultPriceEur: 80 },
    { id: 4, name: "Hot stone massage", slotIntervalMinutes: null, slotOffsetMinutes: null, defaultPriceEur: 50 },
  ],
  "id, name and the columns the change touches",
);
const roundTrip = JSON.parse(JSON.stringify(snap)) as unknown;
eq(matchesSnapshot([rows[0], rows[3]], roundTrip), true, "the same rows match after a JSON round trip");
eq(matchesSnapshot([rows[3], rows[0]], roundTrip), true, "order does not matter");
eq(matchesSnapshot([rows[0], { ...rows[3], defaultPriceEur: 55 }], roundTrip), false, "a changed price");
eq(matchesSnapshot([rows[0], { ...rows[3], name: "Hot stones" }], roundTrip), false, "a renamed treatment");
eq(matchesSnapshot([rows[0], { ...rows[3], bufferMinutes: 0 }], roundTrip), true, "a column the change does not touch");
eq(matchesSnapshot([rows[0]], roundTrip), false, "one fewer treatment");
eq(matchesSnapshot([rows[0], rows[3], rows[1]], roundTrip), false, "one more treatment");
eq(matchesSnapshot([rows[0], rows[3]], [snap[0], snap[0]]), false, "a repeated id");
eq(matchesSnapshot([rows[0]], [{ id: 1, colour: "x" }]), false, "an unknown column");
eq(matchesSnapshot([], []), true, "nothing matched then or now");
eq(matchesSnapshot([], "nope"), false, "a snapshot of the wrong shape");
const asked = fromToolSet({ startPreset: "every30", priceDecreaseBy: 5 });
assert.ok(asked.ok);
const req = checkBulkChanges(asked.value);
assert.ok(req.ok);
eq(describeRequest(req.value), ["Start times: Every 30 minutes", "Price: down by €5"], "the request alone");

eq(namesLine(["A", "B", "C"]), "A, B and C", "short list");
eq(namesLine(["A", "B", "C", "D", "E", "F", "G"]), "A, B, C, D, E and 2 more", "first 5 and N more");

console.log(`therapies bulk: ${checks} checks passed.`);
