// Run: npm test -- src/lib/ai/matchLibraryBrollModel.test.ts
//
// Verifies automatic transcript-to-library B-roll matching using Optimal
// Health's real voucher script (including Whisper phonetic typos like "Hyphen"
// for HIFEM/PEMF and "Clamel" for Clonmel) against nested library folders.
import assert from "node:assert/strict";

import {
  deterministicCategoryPicks,
  filterCutawayCandidates,
  groupClipsByCategory,
  parseAiFolderPicks,
  selectClipsFromPicks,
} from "@/lib/ai/matchLibraryBrollModel";
import type { LibraryClip } from "@/lib/video/brollLibrary";

function makeClip(category: string | null, idx: number, durationSeconds = 4.5): LibraryClip {
  const leaf = category ? category.split("/").pop()!.trim() : "Promo";
  return {
    filename: `vid-${leaf.toLowerCase().replace(/\s+/g, "-")}-${idx}.mp4`,
    label: `${leaf} - ${String(idx).padStart(2, "0")}`,
    category,
    sizeBytes: 1_500_000,
    durationSeconds,
    width: 1080,
    height: 1920,
    source: "media_library",
    previewUrl: "/api/content-studio/image-library/file/test.mp4",
  };
}

const library: LibraryClip[] = [
  // 2 long promo ads that should be excluded when cutaways exist
  makeClip(null, 1, 38),
  makeClip(null, 2, 42),
  // 9 therapy/clinic folders
  ...[1, 2, 3, 4].map((i) => makeClip("B-roll / HBOT", i, 5)),
  ...[1, 2, 3, 4].map((i) => makeClip("B-roll / Infrared", i, 4)),
  ...[1, 2, 3, 4].map((i) => makeClip("B-roll / PEMF", i, 4.5)),
  ...[1, 2, 3, 4].map((i) => makeClip("B-roll / Massage", i, 5.5)),
  ...[1, 2, 3].map((i) => makeClip("B-roll / Reflexology", i, 3.6)),
  ...[1, 2, 3].map((i) => makeClip("B-roll / Lymphatic Boots", i, 4.2)),
  ...[1, 2, 3, 4].map((i) => makeClip("B-roll / Clinic B-roll", i, 4.0)),
  ...[1, 2, 3].map((i) => makeClip("B-roll / Max Fitzgerald", i, 6.0)),
  ...[1, 2, 3].map((i) => makeClip("B-roll / Jason Healy", i, 6.5)),
];

const cutaways = filterCutawayCandidates(library);
assert.equal(cutaways.length, library.length - 2, "Excludes 38s/42s finished ads when short cutaways exist");

const groups = groupClipsByCategory(cutaways);
const voucherTranscript =
  "Don't give another pair of socks this Christmas, instead give the gifts they'll remember. " +
  "A voucher for Optimal Health and Recovery in Clamel covers every therapy we do here. " +
  "This includes Advanced Infrared, Hyperbaric Oxygen and Advanced Hyphen, and also every massage we do, " +
  "so Deep Tissue, Swedish Massage, Reflexology, Lymph Drainage and much more.";

const picks = deterministicCategoryPicks(voucherTranscript, null, groups, 10);
const pickedCats = new Set(picks.map((p) => p.category));

for (const expected of [
  "B-roll / Infrared",
  "B-roll / HBOT",
  "B-roll / PEMF",
  "B-roll / Massage",
  "B-roll / Reflexology",
  "B-roll / Lymphatic Boots",
  "B-roll / Clinic B-roll",
]) {
  assert.ok(pickedCats.has(expected), `Expected matched folder: ${expected}`);
}
assert.ok(!pickedCats.has("B-roll / Max Fitzgerald"), "Should not pick unrelated athlete shoot");
assert.ok(!pickedCats.has("B-roll / Jason Healy"), "Should not pick unrelated athlete shoot");

const clips = selectClipsFromPicks(picks, groups, { maxClips: 10 });
assert.equal(clips.length, 10, "Selects up to maxClips clips across matched folders");
assert.equal(new Set(clips.map((c) => c.filename)).size, 10, "Never selects duplicate clips");

// AI response parser accepts leaf names or full folder paths and strips fences.
const aiParsed = parseAiFolderPicks(
  '```json\n{"picks":[{"category":"HBOT","count":2},{"category":"B-roll / Infrared","count":2},{"category":"Unknown","count":3}]}\n```',
  groups,
  10,
);
assert.deepEqual(aiParsed, [
  { category: "B-roll / HBOT", count: 2 },
  { category: "B-roll / Infrared", count: 2 },
]);

console.log("matchLibraryBrollModel.test.ts: all checks passed.");
