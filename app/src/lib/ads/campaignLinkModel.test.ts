import { test } from "node:test";
import assert from "node:assert/strict";
import { leadFormArrival, specLandingSlug } from "./campaignLinkModel";
import type { CampaignSpec } from "./spec";

const ad = (linkUrl?: string) => ({ name: "Ad", creative: { designId: 1, format: "single" as const, primaryText: "", headline: "", cta: "LEARN_MORE" as const, linkUrl } });
const spec = (objective: CampaignSpec["objective"], sets: Array<Array<string | undefined>>, thankYouUrl = ""): CampaignSpec =>
  ({
    name: "Test",
    objective,
    adSets: sets.map((links) => ({ name: "Set", dailyBudget: 10, audience: {}, ads: links.map(ad) })),
    leadForm: objective === "leads" ? { name: "Form", headline: "", fields: ["EMAIL"], privacyPolicyUrl: "", thankYouUrl } : null,
  }) as unknown as CampaignSpec;

test("specLandingSlug: every ad goes to one campaign page", () => {
  assert.equal(specLandingSlug(spec("traffic", [["https://a.ie/c/spring", "https://a.ie/c/Spring?x=1"], ["https://a.ie/c/spring"]])), "spring");
  assert.equal(specLandingSlug(spec("traffic", [["https://a.ie/c/spring", "https://a.ie/c/autumn"]])), null);
  assert.equal(specLandingSlug(spec("traffic", [["https://a.ie/c/spring", "https://a.ie/"]])), null);
  assert.equal(specLandingSlug(spec("traffic", [["https://a.ie/c/spring", undefined]])), null);
  assert.equal(specLandingSlug(spec("traffic", [[]])), null);
});

test("specLandingSlug: lead ads use the thank-you link when they have no own link; message ads never link", () => {
  assert.equal(specLandingSlug(spec("leads", [[undefined, undefined]], "https://a.ie/c/spring")), "spring");
  assert.equal(specLandingSlug(spec("leads", [["https://a.ie/c/autumn"]], "https://a.ie/c/spring")), "autumn");
  assert.equal(specLandingSlug(spec("leads", [[undefined]], "https://a.ie/thanks")), null);
  assert.equal(specLandingSlug(spec("messages", [["https://a.ie/c/spring"]])), null);
});

test("leadFormArrival: the Meta campaign id as the arrival campaign", () => {
  assert.deepEqual(leadFormArrival({ campaign_id: "120200000000001", ad_id: "120200000000009" }, 1000), {
    source: "facebook",
    medium: "paid",
    campaign: "120200000000001",
    content: "120200000000009",
    at: 1000,
  });
  assert.deepEqual(leadFormArrival({ campaign_id: "120200000000001" }, 5), { source: "facebook", medium: "paid", campaign: "120200000000001", at: 5 });
  assert.equal(leadFormArrival({}, 5), null);
  assert.equal(leadFormArrival(null, 5), null);
});
