// Run: npm test -- src/lib/cms/siteFactory.test.ts
import assert from "node:assert/strict";

import { generateSiteBlueprint } from "./siteFactory";

const bp = generateSiteBlueprint({
  businessName: "Harbour Reformer",
  verticalId: "pilates_reformer",
  city: "Dublin",
  customDomain: "https://www.harbourreformer.ie/",
  bookingUrl: "https://www.harbourreformer.ie/book",
});

assert.ok(bp.title.includes("Harbour Reformer"));
assert.ok(bp.title.includes("Dublin"));
assert.equal(bp.jsonLd["@type"], "SportsActivityLocation");
assert.equal(bp.jsonLd.url, "https://www.harbourreformer.ie");
assert.ok(bp.html.includes("application/ld+json"));
assert.ok(bp.html.includes("Signature Reformer"));
assert.ok(bp.html.includes("Book class"));
assert.deepEqual(bp.dnsInstructions, {
  domain: "www.harbourreformer.ie",
  recordType: "CNAME",
  target: "sites.adonisagent.ie",
});

// XSS-safe escaping of untrusted business input
const xss = generateSiteBlueprint({
  businessName: '<script>alert("x")</script>',
  verticalId: "physio_chiro",
  city: "Cork",
});
assert.equal(xss.html.includes('<script>alert("x")</script>'), false);

console.log("siteFactory.test.ts: all checks passed.");
