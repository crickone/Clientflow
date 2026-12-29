// Run: npm test -- src/lib/clientapp/clinicHomeModel.test.ts
import assert from "node:assert/strict";

import { buildClinicHomeModel } from "./clinicHomeModel";

const res = buildClinicHomeModel({
  therapies: [
    { id: 1, name: "HBOT", colourHex: "#58a6ff", defaultDurationMinutes: 60, defaultPriceEur: 95, description: "Hyperbaric Oxygen Therapy — cellular recovery" },
    { id: 2, name: "Infrared Therapy", colourHex: "#f0883e", defaultDurationMinutes: 15, defaultPriceEur: 65, description: "Full-body red light bed" },
    { id: 3, name: "PEMF Therapy", colourHex: "#a855f7", defaultDurationMinutes: 30, defaultPriceEur: 65, description: "PEMF chair" },
    { id: 17, name: "Deep tissue massage", colourHex: "#888", defaultDurationMinutes: 60, defaultPriceEur: 80, description: null },
    { id: 18, name: "Deep tissue massage (30 min)", colourHex: "#888", defaultDurationMinutes: 30, defaultPriceEur: 50, description: null },
  ],
  packages: [
    { id: "t-1", kind: "therapy", name: "HBOT 5-Pack", therapyId: 1, therapyName: "HBOT", totalSessions: 5, sessionsUsed: 2, unlimitedSessions: false, expiryDate: "2027-06-01" },
    { id: "t-2", kind: "therapy", name: "Infrared 3-Pack", therapyId: 2, therapyName: "Infrared Therapy", totalSessions: 3, sessionsUsed: 0, unlimitedSessions: false, expiryDate: "2027-08-01" },
    { id: "t-3", kind: "therapy", name: "Used Up Pack", therapyId: 3, therapyName: "PEMF Therapy", totalSessions: 3, sessionsUsed: 3, unlimitedSessions: false, expiryDate: "2027-01-01" },
  ],
  photoFor: (name) => `/img/${name.toLowerCase().replace(/\s+/g, "-")}.jpg`,
  phone: "083 867 2844",
  bookingUrl: null,
});

// Credits summary excludes used-up packs and surfaces unused packs first
assert.equal(res.credits.totalCreditsLeft, 6, "3 HBOT + 3 Infrared = 6 credits left");
assert.equal(res.credits.openCount, 2, "only open packages with remaining sessions");
assert.equal(res.credits.unusedCount, 1, "Infrared 3-Pack is completely unused");
assert.equal(res.credits.packages[0]!.name, "Infrared 3-Pack", "unused package sorts first");
assert.equal(res.credits.packages[0]!.isUnused, true);
assert.equal(res.credits.packages[1]!.name, "HBOT 5-Pack");
assert.equal(res.credits.packages[1]!.isUnused, false);

// Therapies collapse 30/60 min deep tissue into one card and attach matching credits
assert.equal(res.therapies.length, 4, "5 rows collapse into 4 cards");
const hbot = res.therapies.find((t) => t.name === "HBOT")!;
assert.equal(hbot.creditsLeft, 3);
assert.equal(hbot.hasUnusedCreditPack, false);
assert.equal(hbot.ctaLabel, "Book with credit");
assert.equal(hbot.description?.includes("—"), false, "em dashes cleaned from descriptions");

const infrared = res.therapies.find((t) => t.name === "Infrared Therapy")!;
assert.equal(infrared.creditsLeft, 3);
assert.equal(infrared.hasUnusedCreditPack, true);

const dt = res.therapies.find((t) => t.name === "Deep tissue massage")!;
assert.equal(dt.durationLabel, "30 / 60 min");
assert.equal(dt.priceLabel, "From €50");
assert.equal(dt.ctaKind, "call", "massage cards use direct phone call when clinic phone is set");
assert.equal(dt.ctaHref, "tel:0838672844");

console.log("clinicHomeModel: ok");
