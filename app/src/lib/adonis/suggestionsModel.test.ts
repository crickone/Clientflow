// Run: npm test -- src/lib/adonis/suggestionsModel.test.ts
import assert from "node:assert/strict";

import { buildAdonisSuggestions } from "./suggestionsModel";

// 1. Clinic (appointments) with video folders & Meta Ads
const clinic = buildAdonisSuggestions({
  businessName: "Optimal Health",
  city: "Clonmel",
  venueType: "clinic",
  schedulingMode: "appointments",
  services: ["HBOT", "Infrared Therapy", "Sports Massage"],
  videoFolders: ["B-roll", "HBOT", "Infrared", "Adonis Exports"],
  hasMetaAds: true,
  hasGoogleBusiness: true,
  hasPackages: true,
});

assert.equal(clinic.quick.length, 4);
assert.equal(clinic.quick[0], "Make a video for HBOT", "prioritises first real video folder");
assert.ok(clinic.quick.includes("How are my ads doing this week?"));
assert.ok(clinic.quick.includes("Who hasn't booked in 30 days?"));
assert.equal(clinic.groups.length, 5);
assert.equal(clinic.groups[1].label, "Clients & bookings");
assert.ok(
  clinic.groups[0].items.some((i) => i.label.includes("Infrared")),
  "includes secondary video folder prompt",
);
assert.ok(
  !clinic.groups[0].items.some((i) => i.label.toLowerCase().includes("adonis exports")),
  "skips export folders",
);
assert.ok(
  clinic.groups[2].items.some((i) => i.label.includes("Clonmel")),
  "localises corporate outreach to clinic city",
);

// 2. Gym (timetable) without Meta Ads
const gym = buildAdonisSuggestions({
  businessName: "Inspire Health & Fitness",
  city: "Clonmel",
  venueType: "gym",
  schedulingMode: "timetable",
  services: ["Strength & Conditioning", "Hyrox"],
  videoFolders: [],
  hasMetaAds: false,
  hasGoogleBusiness: false,
  hasPackages: false,
});

assert.equal(gym.quick.length, 4);
assert.ok(gym.quick.includes("Which classes have open spots tomorrow?"));
assert.equal(gym.groups[1].label, "Members & classes");
assert.ok(
  gym.groups[1].items.some((i) => i.label.includes("14 days")),
  "gym ops prompts focus on class attendance",
);
assert.ok(
  !gym.groups[3].items.some((i) => i.label.includes("Meta ads")),
  "hides Meta ads prompts when ad account is not connected",
);

console.log("suggestionsModel: all checks passed");
