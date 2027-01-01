// Run: npm test -- src/lib/marketing/emailDesignModel.test.ts
import assert from "node:assert/strict";

import { OPTIMAL_HEALTH_DESIGN_SYSTEM } from "@/lib/design/presets";
import {
  contrastRatio,
  findEmailPlaceholderIssues,
  normalizeEmailDesign,
  renderDesignedEmail,
  renderDesignedEmailText,
  resolveEmailPalette,
  type EmailDesign,
} from "./emailDesignModel";

// 1. Optimal Health Sage Field palette resolves brand tokens with AA/AAA contrast.
const ohPalette = resolveEmailPalette(OPTIMAL_HEALTH_DESIGN_SYSTEM);
assert.equal(ohPalette.cardBg, "#f2f3ed", "plaster is primary editorial ground");
assert.equal(ohPalette.bandBg, "#c7d2bb", "sage is secondary band ground");
assert.equal(ohPalette.darkBg, "#24231f", "ink is anchor dark ground");
assert.equal(ohPalette.accent, "#b0844f", "timber is accent hairline");
assert.equal(ohPalette.eyebrow, "#5e6b4e", "deep-green is eyebrow (never timber)");
assert.ok(contrastRatio(ohPalette.ink, ohPalette.cardBg) >= 7, "body ink clears AAA on plaster");
assert.ok(contrastRatio(ohPalette.eyebrow, ohPalette.cardBg) >= 4.5, "eyebrow clears AA on plaster");
assert.ok(contrastRatio(ohPalette.ctaText, ohPalette.ctaBg) >= 4.5, "CTA text clears AA on CTA bg");
assert.ok(contrastRatio(ohPalette.onDark, ohPalette.darkBg) >= 7, "light ink clears AAA on dark ground");

// 2. Fallback neutral palette works cleanly with no DesignSystem.
const neutral = resolveEmailPalette(null, "#c9a24c");
assert.equal(neutral.cardBg, "#ffffff");
assert.ok(contrastRatio(neutral.ctaText, neutral.ctaBg) >= 4.5, "fallback CTA stays legible even for light accent");
assert.ok(contrastRatio(neutral.eyebrow, neutral.cardBg) >= 4.5, "fallback eyebrow clears AA");

// 3. Normalization strips javascript: URLs and sanitises inputs.
const normalized = normalizeEmailDesign({
  layout: "gift_guide",
  eyebrow: "Christmas 2026",
  headline: "The Guided Gift",
  heroAssetId: 12,
  body: "Give recovery they will actually use.\n\nValid for five years.",
  ctaLabel: "Buy a voucher",
  ctaUrl: "javascript:alert(1)",
  features: [
    { title: "Hyperbaric Oxygen", description: "60 minutes in our chamber.", imageAssetId: 14, linkLabel: "Explore", linkUrl: "https://www.optimalhealthatinspire.ie/hbot" },
  ],
});
assert.ok(normalized);
assert.equal(normalized!.layout, "gift_guide");
assert.equal(normalized!.ctaUrl, null, "javascript: URL is stripped");
assert.equal(normalized!.features?.length, 1);

// 4. All 5 layouts render valid, HTML-escaped, table-based emails + plain-text companions.
const baseDesign: EmailDesign = {
  version: 1,
  layout: "editorial_hero",
  eyebrow: "Christmas 2026",
  headline: "Give recovery & calm this Christmas",
  subheadline: "Instant digital delivery or schedule for Christmas morning.",
  heroAssetId: 7,
  body: "Skip another jumper.\n\nChoose an amount or a specific treatment.",
  highlight: {
    eyebrow: "Gift vouchers",
    title: "Valid for 5 years",
    lines: ["Delivered by email or WhatsApp", "Buy online in two minutes"],
  },
  features: [
    {
      title: "Hyperbaric Oxygen",
      description: "Quiet, restorative 60-minute chamber sessions.",
      imageAssetId: 9,
      linkLabel: "Learn more",
      linkUrl: "https://www.optimalhealthatinspire.ie/hbot",
    },
  ],
  ctaLabel: "Buy a gift voucher",
  ctaUrl: "https://www.optimalhealthatinspire.ie/vouchers",
  footnote: "Questions? Call us on 083 867 2844.",
};

const ctx = {
  businessName: "Optimal Health & Recovery",
  preheader: "Instant digital vouchers",
  palette: ohPalette,
  logoUrl: "https://app.adonisagent.ie/api/branding/logo/email?t=optimal-health",
  contactLine: "Optimal Health · Clonmel · 083 867 2844",
  unsubscribeUrl: "https://app.adonisagent.ie/u/test-tok",
  resolveAssetUrl: (id: number, w: 1200 | 640) => `https://app.adonisagent.ie/api/email-media/tok-${id}-${w}`,
};

for (const layout of ["editorial_hero", "offer_spotlight", "gift_guide", "split_feature", "personal_letter"] as const) {
  const html = renderDesignedEmail({ ...baseDesign, layout }, ctx);
  assert.ok(html.includes("<!doctype html>"), `${layout} includes doctype`);
  assert.ok(html.includes("Give recovery &amp; calm this Christmas"), `${layout} escapes headline`);
  assert.ok(html.includes("https://www.optimalhealthatinspire.ie/vouchers"), `${layout} includes CTA link`);
  assert.ok(html.includes("https://app.adonisagent.ie/u/test-tok"), `${layout} includes unsubscribe link`);
  if (layout !== "personal_letter") {
    assert.ok(html.includes("tok-7-1200"), `${layout} includes graded 1200px hero image`);
  }
  if (layout === "gift_guide") {
    assert.ok(html.includes("tok-9-640"), "gift_guide includes 640px feature card thumbnail");
  }
}

const text = renderDesignedEmailText(baseDesign, ctx);
assert.ok(text.includes("CHRISTMAS 2026"));
assert.ok(text.includes("Buy a gift voucher: https://www.optimalhealthatinspire.ie/vouchers"));
assert.ok(text.includes("Unsubscribe: https://app.adonisagent.ie/u/test-tok"));

// 5. Placeholder detector catches template starter copy and passes clean real copy.
assert.deepEqual(
  findEmailPlaceholderIssues({ subject: "Still looking for a gift?", plainBody: "Real body copy.", design: baseDesign }),
  [],
  "clean design has zero placeholder issues",
);
const badHighlight = findEmailPlaceholderIssues({
  subject: "Still looking for a gift?",
  plainBody: "Real body copy.",
  design: {
    ...baseDesign,
    highlight: {
      eyebrow: "Details",
      title: "What is included",
      lines: ["Add key dates, pricing, or booking notes here."],
    },
  },
});
assert.equal(badHighlight.length, 1, "catches leftover highlight starter text");
const badFeatures = findEmailPlaceholderIssues({
  subject: "Gift guide",
  plainBody: "Body",
  design: {
    ...baseDesign,
    features: [{ title: "Option one", description: "Short description of this therapy or gift." }],
  },
});
assert.ok(badFeatures.length >= 1, "catches leftover feature card starter text");
const badBracket = findEmailPlaceholderIssues({
  subject: "January offer",
  plainBody: "Book before [insert date] to save.",
  design: null,
});
assert.equal(badBracket.length, 1, "catches bracketed placeholder text in plain body");

console.log("emailDesignModel.test.ts: all checks passed.");
