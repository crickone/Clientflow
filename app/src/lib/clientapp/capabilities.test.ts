// Run: npm test -- src/lib/clientapp/capabilities.test.ts
import assert from "node:assert/strict";

import { parseFeatureFlags } from "@/lib/features";
import { buildBiometricRecommendations } from "./biometricCoach";
import { resolveClientAppCapabilities } from "./capabilities";
import { buildClinicHomeModel } from "./clinicHomeModel";

const baseFlags = parseFeatureFlags({});

// 1. Pure clinic (appointments) hides workouts/nutrition/classes and enables 1:1 self-booking
const clinic = resolveClientAppCapabilities({
  venueType: "clinic",
  schedulingMode: "appointments",
  flags: { ...baseFlags, calendar: true, timetable: true, workout: true, nutrition: true },
});
assert.equal(clinic.isClinicOnly, true);
assert.equal(clinic.isHybrid, false);
assert.equal(clinic.canSelfBookAppointments, true);
assert.equal(clinic.showClasses, false);
assert.equal(clinic.showRecoveryTab, false);
assert.equal(clinic.showWorkouts, false);
assert.equal(clinic.showNutrition, false);

// 2. Pure gym (timetable) disables 1:1 self-booking and recovery tab
const gym = resolveClientAppCapabilities({
  venueType: "gym",
  schedulingMode: "timetable",
  flags: { ...baseFlags, calendar: true, timetable: true, workout: true, nutrition: true },
});
assert.equal(gym.isClinicOnly, false);
assert.equal(gym.isHybrid, false);
assert.equal(gym.canSelfBookAppointments, false);
assert.equal(gym.showClasses, true);
assert.equal(gym.showRecoveryTab, false);
assert.equal(gym.showWorkouts, true);

// 3. Hybrid gym enables both classes and Recovery Suite when calendar module is on
const hybrid = resolveClientAppCapabilities({
  venueType: "gym",
  schedulingMode: "hybrid",
  flags: { ...baseFlags, calendar: true, timetable: true, workout: true, nutrition: true },
});
assert.equal(hybrid.isClinicOnly, false);
assert.equal(hybrid.isHybrid, true);
assert.equal(hybrid.canSelfBookAppointments, true);
assert.equal(hybrid.showClasses, true);
assert.equal(hybrid.showRecoveryTab, true);

// 4. Hybrid with calendar module switched off blocks 1:1 self-booking and hides Recovery tab
const hybridNoCal = resolveClientAppCapabilities({
  venueType: "gym",
  schedulingMode: "hybrid",
  flags: { ...baseFlags, calendar: false, timetable: true },
});
assert.equal(hybridNoCal.isHybrid, false);
assert.equal(hybridNoCal.canSelfBookAppointments, false);
assert.equal(hybridNoCal.showRecoveryTab, false);

// 5. Clinic Peak Readiness cue never links to hidden /app/workouts
const peakClinic = buildBiometricRecommendations({
  todayIso: "2026-12-02",
  hasBookedToday: false,
  schedulingMode: "appointments",
  capabilities: clinic,
  readiness: {
    score: 91,
    band: "peak",
    label: "Ready to push",
    cue: "Well recovered.",
    source: "device",
    day: "2026-12-02",
    metrics: {},
  },
  packages: [],
});
assert.equal(peakClinic.length, 1);
assert.equal(peakClinic[0]!.href, "/app", "Clinic peak cue links to /app, never hidden /app/workouts");

// 6. ClinicHomeModel subtracts held bookings, excludes expired packs, picks earliest expiry, and uses tenant currency
const model = buildClinicHomeModel({
  todayIso: "2026-12-15",
  currency: "GBP",
  locale: "en-GB",
  therapies: [
    { id: 1, name: "HBOT", colourHex: "#58a6ff", defaultDurationMinutes: 60, defaultPriceEur: 95, description: null },
  ],
  packages: [
    // Expired pack must be excluded from bookable credits
    { id: "bundle-10", kind: "therapy", name: "Old HBOT", therapyId: 1, therapyName: "HBOT", totalSessions: 5, sessionsUsed: 1, booked: 0, unlimitedSessions: false, expiryDate: "2026-12-01" },
    // Fully held pack (3 total - 1 used - 2 booked = 0 available) must be excluded
    { id: "bundle-11", kind: "therapy", name: "Held HBOT", therapyId: 1, therapyName: "HBOT", totalSessions: 3, sessionsUsed: 1, booked: 2, unlimitedSessions: false, expiryDate: "2027-01-10" },
    // Later-expiring pack
    { id: "bundle-12", kind: "therapy", name: "Later HBOT", therapyId: 1, therapyName: "HBOT", totalSessions: 5, sessionsUsed: 0, booked: 0, unlimitedSessions: false, expiryDate: "2027-09-01" },
    // Earlier-expiring usable pack (2 left after 1 booked) -> should be picked as matchingPackageId
    { id: "bundle-13", kind: "therapy", name: "Soon HBOT", therapyId: 1, therapyName: "HBOT", totalSessions: 4, sessionsUsed: 1, booked: 1, unlimitedSessions: false, expiryDate: "2027-02-01" },
  ],
  photoFor: () => null,
  phone: null,
  bookingUrl: null,
});

assert.equal(model.credits.totalCreditsLeft, 7, "5 (Later) + 2 (Soon after 1 held) = 7; expired and fully-held excluded");
assert.equal(model.therapies[0]!.priceLabel, "£95");
assert.equal(model.therapies[0]!.creditsLeft, 7);
assert.equal(model.therapies[0]!.options[0]!.matchingPackageId, 13, "picks earliest-expiring usable pack");

console.log("capabilities.test.ts: all checks passed.");
