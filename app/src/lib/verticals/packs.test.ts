// Run: npm test -- src/lib/verticals/packs.test.ts
import assert from "node:assert/strict";

import { findClientAppPreset } from "@/lib/theme";
import { getVerticalPack, VERTICAL_PACKS, vocabForVerticalPack } from "./packs";

assert.equal(VERTICAL_PACKS.length, 8);

for (const pack of VERTICAL_PACKS) {
  assert.ok(pack.starterServices.length >= 2, `${pack.id} must include starter services`);
  assert.ok(
    findClientAppPreset(pack.recommendedClientPresetId),
    `${pack.id} recommended preset "${pack.recommendedClientPresetId}" must exist in CLIENT_APP_PRESETS`,
  );
}

const physio = vocabForVerticalPack("physio_chiro");
assert.equal(physio.member, "Patient");
assert.equal(physio.services, "Treatments");
assert.equal(physio.bookCta, "Book appointment");

const pilates = vocabForVerticalPack("pilates_reformer");
assert.equal(pilates.member, "Member");
assert.equal(pilates.programmes, "Movement");
assert.equal(pilates.bookCta, "Book class");

assert.equal(getVerticalPack("unknown_id").id, "recovery_longevity");

console.log("packs.test.ts: all checks passed.");
