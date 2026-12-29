// Run: npm test -- src/lib/clientapp/conciergeModel.test.ts
import assert from "node:assert/strict";

import { answerMemberConcierge, type ConciergeContext } from "./conciergeModel";

const ctx: ConciergeContext = {
  businessName: "Optimal Health",
  firstName: "Ciara",
  membership: { name: "Unlimited Studio", status: "active", priceEur: "€149", nextBillingDate: "2026-12-15" },
  packages: [
    { id: 1, name: "HBOT 10-Pack", remainingSessions: 4, totalSessions: 10, expiryDate: "2027-02-01" },
  ],
  nextClass: { name: "Reformer Strength", date: "2026-12-03", startTime: "07:30" },
  readiness: {
    score: 82,
    band: "peak",
    label: "Ready to push",
    cue: "Well recovered.",
    source: "device",
    day: "2026-12-02",
    metrics: { sleep: "7h 50m", hrvMs: 68 },
  },
  latestScan: { dateLabel: "28 Nov", weightKg: 64.2, smmKg: 27.4, pbfPct: 22.1 },
  weekAttended: 2,
  weekBooked: 3,
};

// 1. Clinical safety guardrail blocks medical questions immediately
const med = answerMemberConcierge("I have sharp chest pain and feel dizzy, what should I do?", ctx);
assert.equal(med.intent, "clinical_guardrail");
assert.ok(med.answer.includes("cannot give medical"));

// 2. Remaining package credits
const credits = answerMemberConcierge("How many sessions do I have left on my pack?", ctx);
assert.equal(credits.intent, "credits");
assert.ok(credits.answer.includes("HBOT 10-Pack: 4 of 10 left"));

// 3. Schedule / reschedule
const sched = answerMemberConcierge("When is my next class and how do I reschedule?", ctx);
assert.equal(sched.intent, "schedule");
assert.ok(sched.answer.includes("Reformer Strength"));
assert.equal(sched.links[0]!.href, "/app/timetable");

// 4. Biometrics & InBody
const bio = answerMemberConcierge("How is my recovery and InBody looking?", ctx);
assert.equal(bio.intent, "biometrics");
assert.ok(bio.answer.includes("82/100"));
assert.ok(bio.answer.includes("27.4 kg muscle"));

// 5. Receipts
const receipts = answerMemberConcierge("Where can I download receipts for VHI insurance?", ctx);
assert.equal(receipts.intent, "receipts");
assert.equal(receipts.links[0]!.href, "/app/receipts");

// 6. When InBody is disabled, biometrics intent does not link to /app/body
const bioNoScans = answerMemberConcierge("How is my recovery looking?", { ...ctx, bodyScansEnabled: false });
assert.equal(bioNoScans.intent, "biometrics");
assert.ok(bioNoScans.links.every((l) => l.href !== "/app/body"), "Should omit /app/body when body scans are off");

// 7. Clinic (appointments) mode routes credit & schedule queries to /app or /app/membership, never /app/timetable
const clinicCredits = answerMemberConcierge("How many sessions left on my bundle?", {
  ...ctx,
  schedulingMode: "appointments",
});
assert.equal(clinicCredits.intent, "credits");
assert.equal(clinicCredits.links[0]!.href, "/app/membership");
assert.ok(clinicCredits.links.every((l) => l.href !== "/app/timetable"), "Clinic credits never link to /app/timetable");

const clinicSched = answerMemberConcierge("When is my next appointment and can I book a slot?", {
  ...ctx,
  schedulingMode: "appointments",
  nextAppointment: { name: "HBOT", date: "2026-12-30", startTime: "10:00" },
});
assert.equal(clinicSched.intent, "schedule");
assert.ok(clinicSched.answer.includes("HBOT"), "Clinic schedule names upcoming appointment");
assert.ok(clinicSched.links.every((l) => l.href !== "/app/timetable"), "Clinic schedule never links to /app/timetable");
assert.equal(clinicSched.links[0]!.href, "/app");

// 8. Hybrid mode reports both upcoming class & recovery appointment and links to both tabs
const hybridSched = answerMemberConcierge("When is my next class or recovery appointment?", {
  ...ctx,
  schedulingMode: "hybrid",
  nextAppointment: { name: "Infrared Sauna", date: "2026-12-30", startTime: "18:00" },
});
assert.equal(hybridSched.intent, "schedule");
assert.ok(hybridSched.answer.includes("Reformer Strength"), "Hybrid schedule names upcoming class");
assert.ok(hybridSched.answer.includes("Infrared Sauna"), "Hybrid schedule names upcoming recovery session");
assert.ok(hybridSched.links.some((l) => l.href === "/app/timetable"), "Hybrid schedule links to /app/timetable");
assert.ok(hybridSched.links.some((l) => l.href === "/app/recovery"), "Hybrid schedule links to /app/recovery");

const hybridCredits = answerMemberConcierge("How many credits do I have left?", {
  ...ctx,
  schedulingMode: "hybrid",
});
assert.equal(hybridCredits.intent, "credits");
assert.ok(hybridCredits.links.some((l) => l.href === "/app/recovery"), "Hybrid credits link to /app/recovery");
assert.ok(hybridCredits.links.some((l) => l.href === "/app/timetable"), "Hybrid credits link to /app/timetable");

console.log("conciergeModel.test.ts: all checks passed.");
