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
  matchTherapies,
  namesLine,
  planBulkUpdate,
  quickPick,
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
eq(p.value.lines, ["Price: EUR 50 -> 55 on 2, EUR 40 -> 45 on 1, EUR 80 -> 85 on 1"], "price grouped by old and new, biggest group first");

p = plan({ price: { mode: "set", amount: 50 } });
assert.ok(p.ok);
eq(p.value.lines, ["Price: EUR 40 -> 50 on 1, EUR 80 -> 50 on 1, already EUR 50 on 2"], "set price notes the rows already there");

p = plan({ price: { mode: "decrease", amount: 45 } });
eq(p, { ok: false, error: "The price of Infrared Sauna would go below EUR 0." }, "a price below 0 is refused by name");

p = plan({ price: { mode: "increase", amount: 2.5 } }, [rows[0]]);
assert.ok(p.ok);
eq(p.value.lines, ["Price: EUR 80 -> 82.50 on 1 treatment"], "cents shown, one treatment");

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

// ── the tool's selector and set ──
eq(matchTherapies(rows, { nameContains: "massage" }).map((r) => r.id), [1, 2, 4], "nameContains, any case");
eq(matchTherapies(rows, { therapyIds: [3, 4] }).map((r) => r.id), [3, 4], "ids");
eq(matchTherapies(rows, { therapyIds: [3, 4], nameContains: "massage" }).map((r) => r.id), [4], "both must match");
eq(matchTherapies(rows, {}), [], "no selector matches nothing");
eq(matchTherapies(rows, { nameContains: "  " }), [], "a blank name matches nothing");

eq(fromToolSet({ startPreset: "hourly", gapStandard: true, priceIncreaseBy: 5 }), { start: { preset: "hour" }, gap: "standard", price: { mode: "increase", amount: 5 } }, "hourly is the editor's On the hour");
eq(fromToolSet({ startEvery: 20, startingAt: 10, gapMinutes: 0, staffing: "setup", durationMinutes: 45, active: false }), {
  start: { every: 20, startingAt: 10 },
  gap: 0,
  staffing: "setup",
  durationMinutes: 45,
  isActive: false,
}, "custom start, gap 0 and the rest");
eq(fromToolSet(undefined), {}, "no set");
const req = checkBulkChanges(fromToolSet({ startPreset: "every30", priceDecreaseBy: 5 }));
assert.ok(req.ok);
eq(describeRequest(req.value), ["Start times: Every 30 minutes", "Price: down by EUR 5"], "the request alone");

eq(namesLine(["A", "B", "C"]), "A, B and C", "short list");
eq(namesLine(["A", "B", "C", "D", "E", "F", "G"]), "A, B, C, D, E and 2 more", "first 5 and N more");

console.log(`therapies bulk: ${checks} checks passed.`);
