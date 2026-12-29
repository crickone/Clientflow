// Run: npm test -- src/lib/clientapp/biometricCoach.test.ts
import assert from "node:assert/strict";

import { checkClinicalGuardrail } from "@/lib/adonis/autonomyPolicy";
import { buildBiometricRecommendations } from "./biometricCoach";

// 1. Low readiness + recovery package credit -> recommends using that exact credit
const lowWithPkg = buildBiometricRecommendations({
  todayIso: "2026-12-02",
  hasBookedToday: false,
  readiness: {
    score: 48,
    band: "recover",
    label: "Prioritise recovery",
    cue: "Lighter recovery signal today.",
    source: "device",
    day: "2026-12-02",
    metrics: { sleep: "5h 40m", hrvMs: 39 },
  },
  packages: [
    { id: 7, name: "Infrared Sauna 5-Pack", remainingSessions: 3, totalSessions: 5, expiryDate: "2026-12-10" },
  ],
});
assert.equal(lowWithPkg.length, 2);
assert.equal(lowWithPkg[0]!.id, "recover-use-credit");
assert.ok(lowWithPkg[0]!.body.includes("3 sessions"));
assert.equal(lowWithPkg[1]!.eyebrow, "EXPIRING CREDITS");

// 2. Peak readiness + not booked today -> encourages training window
const peak = buildBiometricRecommendations({
  todayIso: "2026-12-02",
  hasBookedToday: false,
  readiness: {
    score: 88,
    band: "peak",
    label: "Ready to push",
    cue: "Well recovered.",
    source: "device",
    day: "2026-12-02",
    metrics: { sleep: "8h 10m", hrvMs: 74 },
  },
  packages: [],
});
assert.equal(peak.length, 1);
assert.equal(peak[0]!.id, "peak-train-window");

// 3. Peak readiness when already booked today -> no redundant booking nudge
const peakBooked = buildBiometricRecommendations({
  todayIso: "2026-12-02",
  hasBookedToday: true,
  readiness: peak.length ? { score: 88, band: "peak", label: "Ready", cue: "", source: "device", day: "2026-12-02", metrics: {} } : null,
  packages: [],
});
assert.equal(peakBooked.length, 0);

// 4. Every cue passes clinical safety guardrail
for (const c of [...lowWithPkg, ...peak]) {
  assert.equal(checkClinicalGuardrail(`${c.title} ${c.body}`).flagged, false);
}

// 5. Clinic (appointments) mode routes package cues to /app/membership, never class-only /app/timetable
const clinicCues = buildBiometricRecommendations({
  todayIso: "2026-12-02",
  hasBookedToday: false,
  schedulingMode: "appointments",
  readiness: {
    score: 48,
    band: "recover",
    label: "Prioritise recovery",
    cue: "Lighter recovery signal today.",
    source: "device",
    day: "2026-12-02",
    metrics: { sleep: "5h 40m", hrvMs: 39 },
  },
  packages: [
    { id: 7, name: "Infrared Sauna 5-Pack", remainingSessions: 3, totalSessions: 5, expiryDate: "2026-12-10" },
  ],
});
assert.equal(clinicCues.length, 2);
assert.ok(clinicCues.every((c) => c.href === "/app/membership"), "Clinic package cues must not link to class-only /app/timetable");

// 6. Hybrid mode routes low-readiness recovery cues directly to /app/recovery and peak readiness to /app/timetable
const hybridRecover = buildBiometricRecommendations({
  todayIso: "2026-12-02",
  hasBookedToday: false,
  schedulingMode: "hybrid",
  readiness: {
    score: 45,
    band: "recover",
    label: "Prioritise recovery",
    cue: "Lighter recovery signal today.",
    source: "device",
    day: "2026-12-02",
    metrics: { sleep: "5h 30m", hrvMs: 36 },
  },
  packages: [
    { id: 9, name: "Infrared Sauna 5-Pack", remainingSessions: 2, totalSessions: 5, expiryDate: "2026-12-10" },
  ],
});
assert.equal(hybridRecover.length, 2);
assert.equal(hybridRecover[0]!.href, "/app/recovery", "Hybrid low-readiness recovery cue links to /app/recovery");
assert.equal(hybridRecover[1]!.href, "/app/recovery", "Hybrid expiring recovery pack links to /app/recovery");

const hybridPeak = buildBiometricRecommendations({
  todayIso: "2026-12-02",
  hasBookedToday: false,
  schedulingMode: "hybrid",
  readiness: {
    score: 90,
    band: "peak",
    label: "Ready to push",
    cue: "Well recovered.",
    source: "device",
    day: "2026-12-02",
    metrics: { sleep: "8h 15m", hrvMs: 76 },
  },
  packages: [],
});
assert.equal(hybridPeak.length, 1);
assert.equal(hybridPeak[0]!.href, "/app/timetable", "Hybrid peak readiness links to /app/timetable");

console.log("biometricCoach.test.ts: all checks passed.");
