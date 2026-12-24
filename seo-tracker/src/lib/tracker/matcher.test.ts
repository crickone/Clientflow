import assert from "node:assert/strict";
import {
  buildQueryKey,
  matchMaps,
  matchOrganic,
  normalizeBusinessName,
  normalizeDomain,
} from "./matcher";
import type { MapsEntry, OrganicEntry } from "@/lib/serp/types";

// Domain normalization
assert.equal(normalizeDomain("https://www.OptimalHealthAtInspire.ie/hbot?x=1"), "optimalhealthatinspire.ie");
assert.equal(normalizeDomain("http://blog.example.co.uk/post"), "blog.example.co.uk");
assert.equal(normalizeDomain("www.clinic.ie"), "clinic.ie");
assert.equal(normalizeDomain("not-a-domain"), "");
assert.equal(normalizeDomain(""), "");

// Business name normalization
assert.equal(normalizeBusinessName("Optimal Health & Wellness Ltd."), "optimal health and wellness");
assert.equal(normalizeBusinessName("Inspire Fitness, Inc."), "inspire fitness");
assert.equal(normalizeBusinessName("Café Santé Limited"), "cafe sante");
assert.equal(
  normalizeBusinessName("Niamh's Restaurant & Delicatessen"),
  normalizeBusinessName("Niamhs Restaurant & Delicatessen"),
);

// Organic matching: skips ads, matches root and subdomain, picks highest rank
const organicEntries: OrganicEntry[] = [
  { rank: 1, title: "Ad", url: "https://optimalhealthatinspire.ie/ad", domain: "optimalhealthatinspire.ie", isSponsored: true },
  { rank: 2, title: "Rival", url: "https://rivalclinic.ie/", domain: "rivalclinic.ie" },
  { rank: 4, title: "Booking Subdomain", url: "https://book.optimalhealthatinspire.ie/hbot", domain: "book.optimalhealthatinspire.ie" },
  { rank: 7, title: "Homepage", url: "https://www.optimalhealthatinspire.ie/", domain: "www.optimalhealthatinspire.ie" },
];

const orgMatch = matchOrganic(organicEntries, "https://www.optimalhealthatinspire.ie");
assert.deepEqual(orgMatch, {
  rank: 4,
  url: "https://book.optimalhealthatinspire.ie/hbot",
});

assert.equal(matchOrganic(organicEntries, "otherclinic.ie"), null);

// Maps matching: Place ID takes precedence over fuzzy name match
const mapsEntries: MapsEntry[] = [
  { rank: 1, title: "Optimal Health at Inspire - Sponsored", isSponsored: true, placeId: "ChIJ_AD" },
  { rank: 2, title: "Optimal Health at Inspire Clonmel", placeId: "ChIJ_OTHER", domain: "unrelated.ie" },
  { rank: 5, title: "Inspire Wellness Studio", placeId: "ChIJ_EXACT", rating: 4.9, reviewCount: 84 },
];

const placeIdMatch = matchMaps(mapsEntries, {
  name: "Optimal Health at Inspire",
  placeId: "ChIJ_EXACT",
});
assert.equal(placeIdMatch?.rank, 5);
assert.equal(placeIdMatch?.rating, 4.9);
assert.equal(placeIdMatch?.reviewCount, 84);

// Maps matching: domain fallback when no Place ID
const mapsByDomain: MapsEntry[] = [
  { rank: 1, title: "Some Other Name", url: "https://www.optimalhealthatinspire.ie/contact" },
  { rank: 3, title: "Optimal Health at Inspire", url: "https://different.ie" },
];
assert.equal(
  matchMaps(mapsByDomain, { name: "Optimal Health at Inspire", domain: "optimalhealthatinspire.ie" })?.rank,
  1,
);

// Maps matching: whole-word phrase containment allows location suffix
const mapsByPhrase: MapsEntry[] = [
  { rank: 2, title: "Optimal Health at Inspire - Clonmel" },
];
assert.equal(
  matchMaps(mapsByPhrase, { name: "Optimal Health at Inspire Ltd" })?.rank,
  2,
);

// Maps matching: guards against short generic single-word false positives
const mapsGeneric: MapsEntry[] = [
  { rank: 1, title: "Tipperary Health Centre" },
];
assert.equal(
  matchMaps(mapsGeneric, { name: "Health" }),
  null,
);

// Query key normalization
assert.equal(
  buildQueryKey({
    term: "  HBOT   Clonmel ",
    location: "Clonmel, Ireland",
    countryCode: "ie",
    languageCode: "EN",
    device: "desktop",
  }),
  "hbot clonmel|clonmel, ireland|IE|en|desktop",
);

console.log("matcher.test.ts passed");
