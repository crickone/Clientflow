// Run: npm test -- src/lib/ai/artDirectPost.parse.test.ts
import assert from "node:assert/strict";

import {
  applyVisionQaPatch,
  extractArtDirectedPayload,
  extractVisionQaReport,
  parseStoredArchetypeSpec,
} from "./artDirectPost.parse";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

const rawPost = `<post>
{
  "caption": "January training starts here — book your spot today.\\n\\nMon–Thu 6am to 8pm.",
  "slides": [
    {
      "archetype": "photo-poster-cover",
      "kicker": "Inspire · Clonmel",
      "heading": "Why January gym memberships",
      "accentLine": "fail by February.",
      "body": "Most gyms hand you a swipe card — and leave you guessing.",
      "photoAssetId": 42,
      "focalX": 0.62,
      "focalY": 0.35,
      "zoom": 1.06
    },
    {
      "archetype": "numbered-list",
      "kicker": "How we do it",
      "heading": "Three things that",
      "accentLine": "keep you going.",
      "items": [
        { "title": "Small groups capped at 8.", "detail": "A coach knows your name and scales every weight." }
      ]
    },
    {
      "archetype": "framed-photo-cta",
      "heading": "Start January",
      "accentLine": "with a real plan.",
      "callout": { "title": "6-Week Program open now.", "body": "DM us or call 086 242 2388." },
      "photoAssetId": 77
    }
  ]
}
</post>`;

const parsed = extractArtDirectedPayload(rawPost);
check("extractArtDirectedPayload parses 3 slides", parsed.slides.length === 3);
check("caption has zero em/en dashes", !parsed.caption.includes("—") && !parsed.caption.includes("–"));
check("slide body has zero em/en dashes", !parsed.slides[0].body!.includes("—"));
check("photoAssetId and focal crop preserved", parsed.slides[0].photoAssetId === 42 && parsed.slides[0].focalX === 0.62 && parsed.slides[0].zoom === 1.06);

const rawQa = `<qa>
{
  "approved": false,
  "patches": [
    {
      "slideIndex": 0,
      "reason": "Tighten orphan word and shift focal point left away from door.",
      "body": "Most gyms hand you a swipe card and leave you guessing with no plan.",
      "focalX": 0.42,
      "zoom": 1.12
    },
    {
      "slideIndex": 99,
      "reason": "Out of range slide should be ignored"
    }
  ]
}
</qa>`;

const qa = extractVisionQaReport(rawQa, 3);
check("vision QA parses valid patches and ignores out-of-range indices", !qa.approved && qa.patches.length === 1);
const patched = applyVisionQaPatch(parsed.slides[0], qa.patches[0]);
check("applyVisionQaPatch updates body and crop without dropping heading or photoAssetId",
  patched.heading === "Why January gym memberships" &&
    patched.photoAssetId === 42 &&
    patched.focalX === 0.42 &&
    patched.zoom === 1.12 &&
    patched.body!.includes("no plan"),
);

const roundTrip = parseStoredArchetypeSpec(JSON.stringify(patched));
check("parseStoredArchetypeSpec round-trips stored JSON", roundTrip !== null && roundTrip.photoAssetId === 42);

console.log(`\nartDirectPost.parse: ${passed} checks passed`);
