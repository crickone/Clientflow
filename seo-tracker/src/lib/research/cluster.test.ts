import assert from "node:assert/strict";
import { clusterKeywords, extractTopicStem } from "./cluster";

// Pass 1 stem normalization groups lexical variants
assert.equal(
  extractTopicStem("best cafe clonmel", "Clonmel, Ireland"),
  extractTopicStem("cafes in clonmel open now", "Clonmel, Ireland"),
);
assert.notEqual(
  extractTopicStem("cafe clonmel", "Clonmel, Ireland"),
  extractTopicStem("deli catering clonmel", "Clonmel, Ireland"),
);

// Pass 2 SERP URL overlap merges "cafe clonmel" and "coffee shop clonmel" when Google returns 3+ identical URLs
const sharedUrls = [
  "https://www.junctioncafeclonmel.ie/",
  "https://www.bodegacafe.ie/",
  "https://www.coffeeblablabla.ie/",
  "https://www.discoverireland.ie/tipperary/bodega",
];

const serpUrlsByTerm = new Map<string, string[]>([
  ["cafe clonmel", sharedUrls],
  ["coffee shop clonmel", [...sharedUrls.slice(0, 3), "https://fetchcoffee.ie/"]],
  ["deli catering clonmel", ["https://townhousedeli.com/catering", "https://niamhs.ie/catering"]],
]);

const clusters = clusterKeywords(
  [
    { term: "cafe clonmel", normalizedTerm: "cafe clonmel", intent: "local_commercial", demandScore: 85, monthlyVolume: null },
    { term: "best cafe clonmel", normalizedTerm: "best cafe clonmel", intent: "local_commercial", demandScore: 72, monthlyVolume: null },
    { term: "coffee shop clonmel", normalizedTerm: "coffee shop clonmel", intent: "local_commercial", demandScore: 78, monthlyVolume: null },
    { term: "deli catering clonmel", normalizedTerm: "deli catering clonmel", intent: "transactional", demandScore: 68, monthlyVolume: null },
    { term: "bodega cafe clonmel", normalizedTerm: "bodega cafe clonmel", intent: "branded_rival", demandScore: 80, monthlyVolume: null },
  ],
  { location: "Clonmel, Ireland", serpUrlsByTerm },
);

assert.equal(clusters.length, 2, "cafe + coffee shop merge via SERP overlap; branded rival excluded; catering stays separate");
assert.equal(clusters[0].primaryKeyword, "cafe clonmel");
assert.equal(clusters[0].keywords.length, 3);
assert.equal(clusters[1].primaryKeyword, "deli catering clonmel");

console.log("cluster.test.ts passed");
