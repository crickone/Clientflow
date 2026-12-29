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
    { id: 21, name: "Lymphatic drainage", colourHex: "#888", defaultDurationMinutes: 60, defaultPriceEur: 80, description: null },
    { id: 26, name: "Sports massage", colourHex: "#888", defaultDurationMinutes: 60, defaultPriceEur: 80, description: null },
  ],
  packages: [
    { id: "bundle-1", kind: "therapy", name: "HBOT 5-Pack", therapyId: 1, therapyName: "HBOT", totalSessions: 5, sessionsUsed: 2, unlimitedSessions: false, expiryDate: "2027-06-01" },
    { id: "bundle-2", kind: "therapy", name: "Infrared 3-Pack", therapyId: 2, therapyName: "Infrared Therapy", totalSessions: 3, sessionsUsed: 0, unlimitedSessions: false, expiryDate: "2027-08-01" },
    { id: "bundle-3", kind: "therapy", name: "Used Up Pack", therapyId: 3, therapyName: "PEMF Therapy", totalSessions: 3, sessionsUsed: 3, unlimitedSessions: false, expiryDate: "2027-01-01" },
    { id: "bundle-4", kind: "therapy", name: "Sports Massage 3-Pack", therapyId: 26, therapyName: "Sports massage", totalSessions: 3, sessionsUsed: 1, unlimitedSessions: false, expiryDate: "2027-09-01" },
  ],
  photoFor: (name) => `/img/${name.toLowerCase().replace(/\s+/g, "-")}.jpg`,
  phone: "083 867 2844",
  bookingUrl: null,
});

// Credits summary excludes used-up packs and surfaces unused packs first
assert.equal(res.credits.totalCreditsLeft, 8, "3 HBOT + 3 Infrared + 2 Sports Massage = 8 credits left");
assert.equal(res.credits.openCount, 3, "only open packages with remaining sessions");
assert.equal(res.credits.unusedCount, 1, "Infrared 3-Pack is completely unused");
assert.equal(res.credits.packages[0]!.name, "Infrared 3-Pack", "unused package sorts first");
assert.equal(res.credits.packages[0]!.isUnused, true);

// Equipment therapies stay standalone cards (HBOT, Infrared, PEMF)
assert.equal(res.therapies.length, 3, "3 standalone equipment cards");
const hbot = res.therapies.find((t) => t.name === "HBOT")!;
assert.equal(hbot.creditsLeft, 3);
assert.equal(hbot.ctaKind, "self_book");
assert.equal(hbot.ctaLabel, "Book with credit");
assert.equal(hbot.options[0]!.matchingPackageId, 1);
assert.equal(hbot.description?.includes("—"), false, "em dashes cleaned from descriptions");

const infrared = res.therapies.find((t) => t.name === "Infrared Therapy")!;
assert.equal(infrared.creditsLeft, 3);
assert.equal(infrared.hasUnusedCreditPack, true);

// All massage & specialist treatments collapse into ONE Massage & Therapies bundle card with dropdown options
assert.ok(res.massageBundle, "massageBundle created when 2+ hands-on treatments exist");
assert.equal(res.massageBundle.title, "Massage & Therapies");
assert.equal(res.massageBundle.treatmentCount, 3, "3 unique treatment families (Deep tissue, Lymphatic, Sports)");
assert.equal(res.massageBundle.options.length, 4, "all 4 duration options available in dropdown");
assert.equal(res.massageBundle.priceLabel, "From €50");
assert.equal(res.massageBundle.creditsLeft, 2, "rolls up matching massage credits onto the bundle card");
assert.equal(res.massageBundle.options[0]!.baseName, "Sports massage", "option with active credits sorts first in dropdown");
assert.equal(res.massageBundle.options[0]!.ctaKind, "call");
assert.equal(res.massageBundle.options[0]!.ctaHref, "tel:0838672844");

console.log("clinicHomeModel: ok");
