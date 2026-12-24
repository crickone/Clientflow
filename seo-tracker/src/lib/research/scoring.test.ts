import assert from "node:assert/strict";
import type { OrganicEntry } from "@/lib/serp/types";
import {
  auditSerpOpportunity,
  computeDemandScore,
  computeOpportunityScore,
} from "./scoring";

// Demand score: exact monthly volume vs Google Demand Signal
const volHigh = computeDemandScore({
  monthlyVolume: 1200,
  autocompleteHits: 2,
  bestAutocompletePos: 1,
  inRelatedSearches: true,
  isSeed: true,
  intent: "local_commercial",
});
const volLow = computeDemandScore({
  monthlyVolume: 20,
  autocompleteHits: 1,
  bestAutocompletePos: 5,
  inRelatedSearches: false,
  isSeed: false,
  intent: "local_commercial",
});
assert.ok(volHigh > volLow, "higher monthly volume produces higher demand score");

const acStrong = computeDemandScore({
  monthlyVolume: null,
  autocompleteHits: 3,
  bestAutocompletePos: 1,
  inRelatedSearches: true,
  isSeed: true,
  intent: "transactional",
});
const acWeak = computeDemandScore({
  monthlyVolume: null,
  autocompleteHits: 1,
  bestAutocompletePos: 9,
  inRelatedSearches: false,
  isSeed: false,
  intent: "informational",
});
assert.ok(acStrong > acWeak, "stronger autocomplete prominence scores higher");

// SERP opportunity audit flags social/directory weak results and detects content gaps
const weakSerp: OrganicEntry[] = [
  { rank: 1, title: "Bodega on Discover Ireland", url: "https://www.discoverireland.ie/bodega", domain: "discoverireland.ie" },
  { rank: 2, title: "Junction Cafe", url: "https://junctioncafeclonmel.ie/", domain: "junctioncafeclonmel.ie" },
  { rank: 3, title: "Bodega Cafe Instagram", url: "https://www.instagram.com/bodega_clonmel/", domain: "instagram.com" },
  { rank: 4, title: "Clonmel Cafe Facebook", url: "https://www.facebook.com/cafe/", domain: "facebook.com" },
  { rank: 5, title: "Top Cafes Tripadvisor", url: "https://www.tripadvisor.ie/clonmel", domain: "tripadvisor.ie" },
];

const auditGap = auditSerpOpportunity(weakSerp, {
  keyword: "cafe clonmel",
  location: "Clonmel, Ireland",
  businessDomain: "niamhs.ie",
});
assert.equal(auditGap.gapStatus, "content_gap");
assert.equal(auditGap.businessCurrentRank, null);
assert.ok(auditGap.weakSignals.length >= 3, "should detect directory and social weak signals");
assert.ok(auditGap.difficultyScore < 45, `weak SERP should have low difficulty, got ${auditGap.difficultyScore}`);

// When business already ranks #2, gapStatus is top_3
const auditRanked = auditSerpOpportunity(weakSerp, {
  keyword: "cafe clonmel",
  location: "Clonmel, Ireland",
  businessDomain: "junctioncafeclonmel.ie",
});
assert.equal(auditRanked.gapStatus, "top_3");
assert.equal(auditRanked.businessCurrentRank, 2);

// Content gap boosts opportunity score over already-ranking #1-#3
const oppGap = computeOpportunityScore({
  demandScore: 75,
  difficultyScore: 30,
  gapStatus: "content_gap",
  keywordCount: 4,
});
const oppTop3 = computeOpportunityScore({
  demandScore: 75,
  difficultyScore: 30,
  gapStatus: "top_3",
  keywordCount: 4,
});
assert.ok(oppGap > oppTop3, "content gap should outrank already-won top-3 cluster");

console.log("scoring.test.ts passed");
