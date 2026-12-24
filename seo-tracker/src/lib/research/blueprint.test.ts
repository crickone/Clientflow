import assert from "node:assert/strict";
import { buildPageBlueprint, renderBlueprintMarkdown } from "./blueprint";

const bp = buildPageBlueprint({
  primaryKeyword: "deli catering clonmel",
  secondaryKeywords: ["deli clonmel", "sandwich platters clonmel", "lunch catering clonmel"],
  location: "Clonmel, County Tipperary, Ireland",
  businessName: "Niamhs Restaurant & Delicatessen",
  businessDomain: "niamhs.ie",
  intent: "transactional",
  paaQuestions: ["Where can I order lunch platters in Clonmel?"],
  weakSignals: ["Facebook page at #3"],
});

assert.equal(bp.slug, "/deli-catering-clonmel");
assert.ok(bp.seoTitle.includes("Clonmel"), "title must include town");
assert.ok(bp.seoTitleLength >= 40 && bp.seoTitleLength <= 60, `title length ${bp.seoTitleLength} should be <= 60`);
assert.ok(bp.metaDescription.includes("Clonmel"), "meta description must include town");
assert.ok(
  bp.metaDescriptionLength >= 120 && bp.metaDescriptionLength <= 160,
  `meta description length ${bp.metaDescriptionLength} should be <= 160`,
);
assert.equal(bp.schemaType, "Restaurant");
assert.ok(bp.faqs.includes("Where can I order lunch platters in Clonmel?"));
assert.equal(bp.secondaryKeywords.length, 3);

const md = renderBlueprintMarkdown("Deli Catering Clonmel", bp, {
  demandScore: 76,
  difficultyScore: 34,
  opportunityScore: 82,
  weakSignals: ["Facebook page at #3"],
});
assert.ok(md.includes("# SEO Page Blueprint: Deli Catering Clonmel"));
assert.ok(md.includes("`/deli-catering-clonmel`"));
assert.ok(md.includes("Facebook page at #3"));

console.log("blueprint.test.ts passed");
