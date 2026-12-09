// Run: npm test -- src/lib/ai/transcribeModel.test.ts
//
// Verifies tenant keyterm extraction (for ElevenLabs Scribe v2 + Whisper
// prompt boosting) and Scribe v2 word-token normalisation into sentence
// segments with preserved word-level timestamps.
import assert from "node:assert/strict";

import {
  buildTenantKeyterms,
  normalizeScribeResponse,
} from "@/lib/ai/transcribeModel";

const keyterms = buildTenantKeyterms({
  businessName: "Optimal Health",
  location: "Unit 12m, Ard Gaoithe Business Park, Clonmel, Co. Tipperary",
  brief:
    "Optimal Health & Recovery is a recovery clinic inside Inspire at Ard Gaoithe Business Park, Clonmel. " +
    "Four therapies under one roof: hyperbaric oxygen, infrared, the HIFEM chair, and hands-on massage.",
  therapyNames: [
    "HBOT",
    "Infrared Therapy",
    "HIFEM Therapy",
    "Deep tissue massage (30 min)",
    "Reflexology",
    "Lymphatic drainage",
  ],
});

const lower = new Set(keyterms.map((t) => t.toLowerCase()));
for (const expected of [
  "optimal health",
  "ard gaoithe business park",
  "clonmel",
  "tipperary",
  "hbot",
  "hifem therapy",
  "hifem",
  "deep tissue massage",
  "reflexology",
  "lymphatic drainage",
]) {
  assert.ok(lower.has(expected), `Expected keyterm: ${expected}`);
}
assert.ok(keyterms.length <= 95, "Respects ElevenLabs 100-keyterm limit");
assert.ok(keyterms.every((t) => t.length <= 48), "Respects 50-char keyterm limit");

// Scribe v2 token stream normalisation
const normalized = normalizeScribeResponse(
  {
    language_code: "en",
    text: "Happy? Happy there. Don't give another pair of socks.",
    words: [
      { text: "Happy?", start: 5.2, end: 5.44, type: "word" },
      { text: " ", start: 5.44, end: 6.12, type: "spacing" },
      { text: "(laughter)", start: 5.6, end: 5.9, type: "audio_event" },
      { text: "Happy", start: 6.12, end: 6.44, type: "word" },
      { text: " ", start: 6.44, end: 6.68, type: "spacing" },
      { text: "there.", start: 6.68, end: 6.9, type: "word" },
      { text: " ", start: 6.9, end: 8.39, type: "spacing" },
      { text: "Don't", start: 8.39, end: 8.7, type: "word" },
      { text: " ", start: 8.7, end: 8.72, type: "spacing" },
      { text: "give", start: 8.72, end: 8.95, type: "word" },
      { text: " ", start: 8.95, end: 9.0, type: "spacing" },
      { text: "€50.", start: 9.0, end: 9.5, type: "word" },
    ],
  },
  50.4,
);

assert.equal(normalized.durationSeconds, 50.4);
assert.equal(normalized.words.length, 6, "Drops spacing and audio_event tokens");
assert.equal(normalized.segments.length, 3, "Splits sentences cleanly on terminal punctuation & pauses");
assert.equal(normalized.segments[0].text, "Happy?");
assert.equal(normalized.segments[1].text, "Happy there.");
assert.equal(normalized.segments[2].text, "Don't give €50.");
assert.equal(normalized.segments[2].start, 8.39);
assert.equal(normalized.segments[2].end, 9.5);

console.log("transcribeModel.test.ts: all checks passed.");
