import assert from "node:assert/strict";
import {
  compareParsedValues,
  defaultDirForType,
  inferColumnSortType,
  isSkippableHeaderLabel,
  parseSortableValue,
} from "./tableSort";

// 1. Dates
assert.equal(parseSortableValue("25 Nov 2026").kind, "date");
assert.equal(parseSortableValue("1 Mar 2027 (expired)").kind, "date");
assert.equal(parseSortableValue("2026-12-03").kind, "date");
assert.equal(parseSortableValue("03/12/2026").kind, "date");
assert.equal(parseSortableValue("Fri, 1 Jan, 15:24").kind, "date");

const d1 = parseSortableValue("25 Nov 2026");
const d2 = parseSortableValue("1 Mar 2027");
assert.ok(compareParsedValues(d1, d2, "date", "asc") < 0);
assert.ok(compareParsedValues(d1, d2, "date", "desc") > 0);

// 2. Currency & numbers
const m1 = parseSortableValue("€64");
const m2 = parseSortableValue("€1,240.50");
const mNeg = parseSortableValue("-€25.00");
assert.equal(m1.kind, "number");
assert.equal(m2.kind, "number");
assert.equal(mNeg.kind, "number");
assert.ok(compareParsedValues(mNeg, m1, "number", "asc") < 0);
assert.ok(compareParsedValues(m1, m2, "number", "asc") < 0);
assert.ok(compareParsedValues(m1, m2, "number", "desc") > 0);

// 3. Package fractions ("2 of 10 20%" vs "1 of 1 100%")
const p0 = parseSortableValue("0 of 1 0%");
const p20 = parseSortableValue("2 of 10 20%");
const p40 = parseSortableValue("2 of 5 40%");
const p100 = parseSortableValue("1 of 1 100%");
assert.equal(inferColumnSortType([p0, p20, p40, p100]), "number");
const sortedPctDesc = [p0, p20, p100, p40].sort((a, b) => compareParsedValues(a, b, "number", "desc"));
assert.deepEqual(
  sortedPctDesc.map((v) => v.raw),
  ["1 of 1 100%", "2 of 5 40%", "2 of 10 20%", "0 of 1 0%"],
);

// 4. Ratios ("12/12 approved" vs "2/2 approved" tie-broken by numerator)
const r12 = parseSortableValue("12/12 approved");
const r2 = parseSortableValue("2/2 approved");
assert.ok(compareParsedValues(r12, r2, "number", "desc") < 0);

// 5. Phone numbers stay text, not numbers
assert.equal(parseSortableValue("+353 87 123 4567").kind, "text");
assert.equal(parseSortableValue("083 867 2844").kind, "text");
assert.equal(parseSortableValue("OH-2026-T9UP").kind, "text");

// 6. Decorative status bullets stripped cleanly
const sInUse = parseSortableValue("• In use");
const sComplete = parseSortableValue("• Complete");
assert.equal(sInUse.kind, "text");
assert.ok(compareParsedValues(sComplete, sInUse, "text", "asc") < 0);

// 7. Empty / placeholder values always sink to bottom in BOTH directions
const empty = parseSortableValue("—");
const named = parseSortableValue("Anna");
assert.equal(empty.kind, "empty");
assert.ok(compareParsedValues(named, empty, "text", "asc") < 0);
assert.ok(compareParsedValues(named, empty, "text", "desc") < 0);
assert.ok(compareParsedValues(empty, named, "text", "asc") > 0);
assert.ok(compareParsedValues(empty, named, "text", "desc") > 0);

// 8. Column type inference & defaults
assert.equal(defaultDirForType("text"), "asc");
assert.equal(defaultDirForType("number"), "desc");
assert.equal(defaultDirForType("date"), "desc");

// 9. Skip headers
assert.equal(isSkippableHeaderLabel(""), true);
assert.equal(isSkippableHeaderLabel("Actions"), true);
assert.equal(isSkippableHeaderLabel("Client"), false);
assert.equal(isSkippableHeaderLabel("Value left"), false);

console.log("tableSort.test.ts: ok");
