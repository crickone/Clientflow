import assert from "node:assert/strict";
import { buildRankingsCsv, escapeCsvCell } from "./csv";

assert.equal(escapeCsvCell("plain"), "plain");
assert.equal(escapeCsvCell('Clonmel, "County" Tipperary'), '"Clonmel, ""County"" Tipperary"');
assert.equal(escapeCsvCell("line1\nline2"), '"line1\nline2"');
assert.equal(escapeCsvCell(null), "");

const csv = buildRankingsCsv([
  {
    businessName: 'Optimal Health, "Inspire"',
    keyword: "infrared therapy clonmel",
    location: "Clonmel, Ireland",
    countryCode: "IE",
    device: "desktop",
    organicRank: 2,
    organicDelta: 3,
    organicUrl: "https://optimalhealthatinspire.ie/infrared",
    localPackRank: 1,
    mapsRank: 1,
    mapsDelta: 0,
    mapsRating: 4.9,
    mapsReviewCount: 64,
    checkedAt: "2026-12-23T07:00:00.000Z",
  },
  {
    businessName: "Optimal Health",
    keyword: "cryotherapy tipperary",
    location: "Clonmel, Ireland",
    countryCode: "IE",
    device: "mobile",
    organicRank: null,
    organicDelta: null,
    organicUrl: null,
    localPackRank: null,
    mapsRank: null,
    mapsDelta: null,
    mapsRating: null,
    mapsReviewCount: null,
    checkedAt: null,
  },
]);

const lines = csv.trimEnd().split("\r\n");
assert.equal(lines.length, 3);
assert.ok(lines[0].startsWith("Business,Keyword,Location,Country,Device,Organic Rank"));
assert.ok(lines[1].includes('"Optimal Health, ""Inspire"""'));
assert.ok(lines[1].includes(",2,+3,https://optimalhealthatinspire.ie/infrared,1,1,0,4.9,64,"));
assert.ok(lines[2].includes(",Not ranked,,,Not in pack,Not ranked,"));

console.log("csv.test.ts passed");
