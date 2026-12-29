// Run: npx tsx src/components/clientapp/home/smartPillsModel.test.ts
import assert from "node:assert/strict";

import { buildSmartPills } from "./smartPillsModel";

const base = {
  venueMode: "gym" as const,
  hasWeekSchedule: true,
  hasProgressTab: false,
  habits: { done: 3, total: 4 },
  checkin: { due: true, daysLate: 0 },
  creditsLeft: null,
  canFreestyle: true,
  usualRebookCount: 2,
  gaaTeamSheetsCount: 0,
};

// Gym mode: high-frequency actions, zero overlap with bottom nav (no Classes, Nutrition, Workouts, Profile)
const gym = buildSmartPills(base);
assert.deepEqual(
  gym.map((p) => p.key),
  ["week", "habits", "checkin", "rebook", "progress", "freestyle"],
);
assert.equal(gym.find((p) => p.key === "week")?.kind, "action");
assert.equal(gym.find((p) => p.key === "habits")?.count, "3/4");
assert.equal(gym.find((p) => p.key === "checkin")?.dot, true, "due check-in gets live accent dot");
assert.equal(gym.find((p) => p.key === "checkin")?.accent, true);

// Non-due check-in stays quiet (no dot, no accent)
const quietCheckin = buildSmartPills({ ...base, checkin: { due: false, daysLate: 0 }, hasProgressTab: true, usualRebookCount: 0 });
assert.equal(quietCheckin.find((p) => p.key === "checkin")?.dot, false);
assert.equal(quietCheckin.find((p) => p.key === "progress"), undefined, "no Progress pill when Progress is already a bottom tab");
assert.equal(quietCheckin.find((p) => p.key === "rebook"), undefined, "no Rebook pill when nothing to rebook");

// Clinic mode: Credits, Receipts, Ask, Check-in, Habits
const clinic = buildSmartPills({
  ...base,
  venueMode: "clinic",
  hasWeekSchedule: false,
  hasProgressTab: true,
  creditsLeft: 4,
  canFreestyle: false,
  usualRebookCount: 0,
});
assert.deepEqual(
  clinic.map((p) => p.key),
  ["credits", "receipts", "assistant", "checkin", "habits"],
);
assert.equal(clinic[0].label, "4 Credits");

// GAA mode: Team Sheets first when published
const gaa = buildSmartPills({
  ...base,
  venueMode: "gaa",
  gaaTeamSheetsCount: 2,
});
assert.deepEqual(
  gaa.map((p) => p.key),
  ["teamsheets", "week", "checkin", "habits", "progress", "freestyle"],
);
assert.equal(gaa[0].count, "2");
assert.equal(gaa[0].accent, true);

console.log("smartPillsModel: ok");
