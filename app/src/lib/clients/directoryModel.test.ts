// Run: npm test -- src/lib/clients/directoryModel.test.ts
//
// The Members list's pure rules: which plan shows, the filter chips, the
// column words for a gym and a clinic, and the date text. Pure.
import assert from "node:assert/strict";

import { VOCAB } from "../vocabulary";
import {
  addDaysIso,
  countDirectoryFacets,
  dayLabel,
  directoryLabels,
  endsText,
  filterByActivity,
  filterByFacets,
  lastText,
  leftText,
  nextText,
  parseBookingFilter,
  parseDirectoryFilter,
  parseDirectorySort,
  parsePlanFilter,
  phoneLastLine,
  phonePlanText,
  pickPlan,
  sortDirectoryRows,
  type DirectoryFacts,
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
assert.equal(dayLabel("2027-01-04", "2026-12-31"), "Mon 4 Jan");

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

// Facet filters (plan, planName, booking) + counts + sorting.
assert.equal(parsePlanFilter("has"), "has");
assert.equal(parsePlanFilter("none"), "none");
assert.equal(parsePlanFilter("ending"), "ending");
assert.equal(parsePlanFilter("nope"), "all");
assert.equal(parseBookingFilter("upcoming"), "upcoming");
assert.equal(parseBookingFilter("none"), "none");
assert.equal(parseBookingFilter(undefined), "all");
assert.equal(parseDirectorySort("plan"), "plan");
assert.equal(parseDirectorySort("unknown"), null);

const samplePeople = [
  { id: 1, firstName: "Claire", lastName: "McCarthy" },
  { id: 2, firstName: "Peggy", lastName: "Lahart" },
  { id: 3, firstName: "Sean", lastName: "Nugent" },
  { id: 4, firstName: "Ineta", lastName: "Maher" },
];
const sampleFacts = new Map<number, DirectoryFacts>([
  [1, { plan: null, last: { kind: "appointment", id: 10, date: "2026-12-01", time: "16:00", name: "HBOT" }, next: null }],
  [
    2,
    {
      plan: { kind: "package", id: 1, name: "Infrared 10 Pack", endDate: "2027-06-01", left: 6, state: "active" },
      last: { kind: "appointment", id: 11, date: "2026-12-01", time: "18:10", name: "Infrared" },
      next: { kind: "appointment", id: 21, date: "2026-12-04", time: "12:30", name: "Infrared" },
    },
  ],
  [
    3,
    {
      plan: { kind: "package", id: 2, name: "Infrared 5 Pack", endDate: "2027-06-01", left: 2, state: "active" },
      last: null,
      next: null,
    },
  ],
  [
    4,
    {
      plan: { kind: "package", id: 3, name: "HBOT 5 Pack", endDate: "2026-12-10", left: 3, state: "ending" },
      last: { kind: "appointment", id: 12, date: "2026-11-30", time: "14:00", name: "HBOT" },
      next: { kind: "appointment", id: 22, date: "2026-12-02", time: "11:00", name: "HBOT" },
    },
  ],
]);

assert.deepEqual(filterByFacets(samplePeople, sampleFacts, { plan: "has" }).map((r) => r.id), [2, 3, 4]);
assert.deepEqual(filterByFacets(samplePeople, sampleFacts, { plan: "none" }).map((r) => r.id), [1]);
assert.deepEqual(filterByFacets(samplePeople, sampleFacts, { plan: "ending" }).map((r) => r.id), [3, 4], "low <=2 left or ending state");
assert.deepEqual(filterByFacets(samplePeople, sampleFacts, { plan: "has", booking: "none" }).map((r) => r.id), [3], "composable: has package + not booked");
assert.deepEqual(filterByFacets(samplePeople, sampleFacts, { planName: "HBOT 5 Pack" }).map((r) => r.id), [4]);

const facetCounts = countDirectoryFacets(samplePeople, sampleFacts);
assert.equal(facetCounts.withPlan, 3);
assert.equal(facetCounts.withoutPlan, 1);
assert.equal(facetCounts.endingOrLow, 2);
assert.equal(facetCounts.booked, 2);
assert.equal(facetCounts.notBooked, 2);
assert.equal(facetCounts.planNames.length, 3);

// Sorting pushes nulls to the bottom regardless of direction.
assert.deepEqual(
  sortDirectoryRows(samplePeople, sampleFacts, new Map(), "plan", "asc").map((r) => r.id),
  [4, 2, 3, 1],
  "plan asc: HBOT 5 Pack -> Infrared 10 Pack -> Infrared 5 Pack -> No package last",
);
assert.deepEqual(
  sortDirectoryRows(samplePeople, sampleFacts, new Map(), "next", "asc").map((r) => r.id),
  [4, 2, 1, 3],
  "next asc: soonest upcoming booking first, unbooked last",
);
assert.deepEqual(
  sortDirectoryRows(samplePeople, sampleFacts, new Map(), "last", "desc").map((r) => r.id),
  [2, 1, 4, 3],
  "last desc: most recent visit first, never last",
);

console.log("directory model: ok");
