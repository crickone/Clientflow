// Run: npm test -- src/lib/bodyLogsModel.test.ts
import assert from "node:assert/strict";

import {
  formatBodyDelta,
  formatBodyValue,
  metricPoints,
  metricSummary,
  parseBodyLogInput,
  timestampForDay,
  type BodyLogEntry,
} from "./bodyLogsModel";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

const emptyRes = parseBodyLogInput({});
check("rejects empty submission with no measurements", !emptyRes.ok);

const badWeight = parseBodyLogInput({ weightKg: "12" });
check("rejects out-of-range weight", !badWeight.ok);

const good = parseBodyLogInput({ weightKg: "81.46", waistCm: "84", notes: "  Morning fasted  ", day: "2026-12-16" });
check(
  "parses and rounds valid input",
  good.ok &&
    good.value.weightKg === 81.5 &&
    good.value.waistCm === 84 &&
    good.value.hipsCm === null &&
    good.value.notes === "Morning fasted" &&
    good.value.day === "2026-12-16",
);

const logs: BodyLogEntry[] = [
  { id: 3, loggedAt: 3000, day: "2026-12-16", weightKg: 79.2, waistCm: 81.5, hipsCm: null, chestCm: null, armCm: null, thighCm: null, notes: null },
  { id: 1, loggedAt: 1000, day: "2026-12-01", weightKg: 81.0, waistCm: 84.0, hipsCm: 99, chestCm: null, armCm: null, thighCm: null, notes: null },
  { id: 2, loggedAt: 2000, day: "2026-12-08", weightKg: 80.1, waistCm: null, hipsCm: null, chestCm: null, armCm: null, thighCm: null, notes: null },
];

const pts = metricPoints(logs, "weightKg");
check("metricPoints sorts chronologically", pts.length === 3 && pts[0].value === 81 && pts[2].value === 79.2);

const wSum = metricSummary(logs, "weightKg")!;
check("metricSummary computes latest and delta", wSum.latest === 79.2 && wSum.earliest === 81 && wSum.delta === -1.8 && wSum.count === 3);

const hSum = metricSummary(logs, "hipsCm")!;
check("single measurement has null delta", hSum.latest === 99 && hSum.delta === null && hSum.count === 1);

check("absent measurement returns null", metricSummary(logs, "chestCm") === null);
check("formats values cleanly", formatBodyValue("weightKg", 80.0) === "80 kg" && formatBodyValue("waistCm", 81.5) === "81.5 cm");
check("formats deltas with sign", formatBodyDelta("weightKg", -1.8) === "-1.8 kg" && formatBodyDelta("armCm", 0.5) === "+0.5 cm" && formatBodyDelta("weightKg", 0) === "0 kg");
check("timestampForDay parses YYYY-MM-DD", timestampForDay("2026-12-16", 0) === Date.parse("2026-12-16T12:00:00Z"));

console.log(`bodyLogsModel.test.ts: ${passed} passed`);
