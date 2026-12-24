import assert from "node:assert/strict";
import { createDemoProvider } from "./demo";
import { matchMaps, matchOrganic } from "@/lib/tracker/matcher";

async function run() {
  const fixedDate = new Date("2026-12-23T09:00:00.000Z");
  const demo = createDemoProvider({ nowFn: () => fixedDate });

  const query = {
    term: "hbot clonmel",
    location: "Clonmel, County Tipperary, Ireland",
    countryCode: "IE",
    languageCode: "en",
    device: "desktop" as const,
    organicDepth: 30,
    demoHints: {
      domains: ["optimalhealthatinspire.ie"],
      names: ["Optimal Health at Inspire"],
    },
  };

  const r1 = await demo.fetchOrganic(query);
  const r2 = await demo.fetchOrganic(query);
  assert.deepEqual(r1, r2, "demo output should be deterministic on the same day");
  assert.equal(r1.costUsd, 0);
  assert.equal(r1.organicEntries.length, 30);
  assert.equal(r1.localPackEntries.length, 3);

  const orgHit = matchOrganic(r1.organicEntries, "optimalhealthatinspire.ie");
  assert.ok(orgHit && orgHit.rank >= 1 && orgHit.rank <= 30, "hinted domain should appear");

  const maps = await demo.fetchMaps(query);
  assert.equal(maps.mapsEntries.length, 20);
  const mapsHit = matchMaps(maps.mapsEntries, {
    name: "Optimal Health at Inspire",
    domain: "optimalhealthatinspire.ie",
  });
  assert.ok(mapsHit && mapsHit.rank >= 1 && mapsHit.rank <= 20, "hinted business should appear in Maps");

  console.log("demo.test.ts passed");
}

run();
