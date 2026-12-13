// Run: npm test -- src/lib/clients/directoryModel.test.ts
//
// The Members list's pure rules: which plan shows, the filter chips, the
// column words for a gym and a clinic, and the date text. Pure.
import assert from "node:assert/strict";

import { VOCAB } from "../vocabulary";
import {
  addDaysIso,
  dayLabel,
  directoryLabels,
  endsText,
  filterByActivity,
  lastText,
  leftText,
  nextText,
  parseDirectoryFilter,
  phoneLastLine,
  phonePlanText,
  pickPlan,
  type PlanCandidate,
} from "./directoryModel";

const today = "2026-12-01"; // a Tuesday

// Dates.
assert.equal(addDaysIso("2026-12-31", 1), "2027-01-01");
assert.equal(addDaysIso("2026-03-01", -1), "2026-02-28");
assert.equal(dayLabel(today, today), "Today");
assert.equal(dayLabel("2026-11-30", today), "Yesterday");
assert.equal(dayLabel("2026-12-02", today), "Tomorrow");
assert.equal(dayLabel("2026-11-28", today), "Sat 28 Nov");
assert.equal(dayLabel("2025-11-28", today), "Fri 28 Nov 2025");

const cls = { kind: "class" as const, id: 1, date: today, time: "07:00", name: "Strength" };
assert.equal(lastText(cls, today), "Today, 07:00");
assert.equal(lastText({ ...cls, date: "2026-11-28" }, today), "Sat 28 Nov");
assert.equal(nextText({ ...cls, date: "2026-12-09", time: "18:00" }, today), "Wed 9 Dec, 18:00");
assert.equal(nextText({ ...cls, date: "2026-12-02", time: "09:30" }, today), "Tomorrow, 09:30");

// Plans: an active membership first.
const membership: PlanCandidate = { kind: "membership", id: 3, name: "Unlimited monthly", endDate: null, left: null };
const pack = (id: number, endDate: string | null, left: number | null = 4): PlanCandidate => ({ kind: "package", id, name: `Pack ${id}`, endDate, left });
assert.equal(pickPlan([], today), null);
assert.equal(pickPlan([pack(1, "2026-12-04"), membership], today)?.name, "Unlimited monthly", "a membership wins over a package");
assert.equal(pickPlan([membership, { ...membership, id: 9, name: "Annual" }], today)?.name, "Annual", "the newest membership");
assert.equal(pickPlan([membership], today)?.state, "active", "a membership has no end date, so it is active");
// Frozen & ending memberships still appear (never hidden as "No membership"), ranked active > ending > frozen.
const frozenMem: PlanCandidate = { kind: "membership", id: 10, name: "3x per week", endDate: null, left: null, membershipStatus: "frozen", resumesDate: "2026-12-10" };
const endingMem: PlanCandidate = { kind: "membership", id: 11, name: "2x per week", endDate: "2026-12-15", left: null, membershipStatus: "ending" };
assert.equal(pickPlan([frozenMem], today)?.state, "frozen");
assert.equal(endsText(pickPlan([frozenMem], today)!, today), "Frozen · resumes Thu 10 Dec");
assert.equal(pickPlan([frozenMem, endingMem], today)?.name, "2x per week", "ending membership beats frozen");
assert.equal(pickPlan([frozenMem, endingMem, membership], today)?.name, "Unlimited monthly", "active beats ending & frozen");
// Otherwise the package that ends soonest; no end date comes last.
assert.equal(pickPlan([pack(1, null), pack(2, "2027-06-01"), pack(3, "2027-02-01")], today)?.id, 3);
// Ending soon: within 30 days (the Plans expiring tile's window).
assert.equal(pickPlan([pack(1, "2026-12-31")], today)?.state, "ending");
assert.equal(pickPlan([pack(1, "2027-01-01")], today)?.state, "active");
const ending = pickPlan([pack(1, "2026-12-04")], today)!;
assert.equal(endsText(ending, today), "Ends Fri 4 Dec");
assert.equal(endsText(pickPlan([pack(1, "2026-12-02")], today)!, today), "Ends tomorrow");
assert.equal(endsText(pickPlan([pack(1, "2027-06-01")], today)!, today), null);
assert.equal(leftText(ending), "4 left");
assert.equal(leftText(pickPlan([membership], today)!), null);

// Filters: Lapsed is also reached by the older "inactive" link.
assert.equal(parseDirectoryFilter(undefined), "all");
assert.equal(parseDirectoryFilter("active"), "active");
assert.equal(parseDirectoryFilter("at-risk"), "at-risk");
assert.equal(parseDirectoryFilter("at_risk"), "at-risk");
assert.equal(parseDirectoryFilter("lapsed"), "lapsed");
assert.equal(parseDirectoryFilter("inactive"), "lapsed");
assert.equal(parseDirectoryFilter("nonsense"), "all");
const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
const active = new Set([2]);
const atRisk = new Set([1, 2]);
assert.deepEqual(filterByActivity(rows, active, "active").map((r) => r.id), [2]);
assert.deepEqual(filterByActivity(rows, active, "at-risk", atRisk).map((r) => r.id), [1, 2]);
assert.deepEqual(filterByActivity(rows, active, "lapsed").map((r) => r.id), [1, 3]);
assert.deepEqual(filterByActivity(rows, active, "all").map((r) => r.id), [1, 2, 3]);

// Column words.
const gym = directoryLabels("gym", VOCAB.gym);
assert.deepEqual([gym.person, gym.plan, gym.last, gym.next], ["Member", "Membership", "Last attended", "Next booking"]);
assert.equal(gym.noPlan, "No membership");
const clinic = directoryLabels("clinic", VOCAB.clinic);
assert.deepEqual([clinic.person, clinic.plan, clinic.last, clinic.next], ["Client", "Package", "Last visit", "Next appointment"]);
assert.equal(clinic.noPlan, "No package");
assert.equal(gym.noneBooked, "None booked");

// Phone lines.
assert.equal(phoneLastLine(cls, today, gym), "Attended today, Strength");
assert.equal(phoneLastLine({ ...cls, date: "2026-11-28" }, today, gym), "Attended Sat 28 Nov");
assert.equal(phoneLastLine(null, today, gym), "Never attended");
assert.equal(phoneLastLine(null, today, clinic), "Never visited");
assert.equal(phonePlanText(ending, today, gym), "Ends Fri 4 Dec");
assert.equal(phonePlanText(pickPlan([pack(1, "2027-06-01")], today), today, gym), "4 left");
assert.equal(phonePlanText(pickPlan([membership], today), today, gym), "Unlimited monthly");
assert.equal(phonePlanText(null, today, gym), "No membership");

console.log("directory model: ok");
