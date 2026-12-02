// Run: npm test -- src/lib/campaigns/assetPreviewModel.test.ts
import assert from "node:assert/strict";
import { displayHost, normalizeAdCtaLabel, parseAdCopy, parseVideoScript } from "./assetPreviewModel";

const ad = parseAdCopy(
  `Headline: Five sessions in January, pay for four\n\nPrimary text: Recovery works by repetition.\n\nCall 083 867 2844 to choose.\n\nCTA: Click the link to sign up.`,
);
assert.equal(ad.headline, "Five sessions in January, pay for four");
assert.equal(ad.primaryText, "Recovery works by repetition.\n\nCall 083 867 2844 to choose.");
assert.equal(ad.ctaLabel, "Sign Up");
assert.equal(ad.rawCta, "Click the link to sign up.");

assert.equal(normalizeAdCtaLabel("Book Now"), "Book Now");
assert.equal(normalizeAdCtaLabel("Tap here to book your consultation."), "Book Now");
assert.equal(normalizeAdCtaLabel("Claim this offer before Friday"), "Get Offer");
assert.equal(normalizeAdCtaLabel(""), "Learn More");

const looseAd = parseAdCopy("Plain unlabelled copy.", "Fallback title");
assert.equal(looseAd.headline, "Fallback title");
assert.equal(looseAd.primaryText, "Plain unlabelled copy.");

const scenes = parseVideoScript(
  `1. [Close-up of December calendar. On-screen: "January starts in December."] Most January plans get made too late.\n\n2. [Therapist greeting client.] Decide before Christmas and start calm.`,
);
assert.equal(scenes.length, 2);
assert.equal(scenes[0]!.index, 1);
assert.equal(scenes[0]!.direction, 'Close-up of December calendar. On-screen: "January starts in December."');
assert.equal(scenes[0]!.spoken, "Most January plans get made too late.");
assert.equal(scenes[1]!.index, 2);
assert.equal(scenes[1]!.direction, "Therapist greeting client.");

assert.equal(displayHost("https://www.optimalhealthatinspire.ie/c/before-christmas"), "optimalhealthatinspire.ie");
assert.equal(displayHost(null), null);

console.log("assetPreviewModel.test.ts: ok");
