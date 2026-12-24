import assert from "node:assert/strict";
import { openDatabase } from "@/lib/db/client";
import { SerpProviderError, type SerpProvider, type SerpQuery } from "@/lib/serp/types";
import {
  addCompetitor,
  addKeywordsBulk,
  createBusiness,
  updateSettings,
} from "./store";
import {
  SpendCapExceededError,
  runBusinessCheck,
  runQuickLookup,
  saveQuickLookupAsBusiness,
} from "./runner";
import { getCompetitorMatrix, getKeywordTable } from "./analytics";

async function run() {
  const db = openDatabase(":memory:");

  const biz = createBusiness(db, {
    name: "Optimal Health at Inspire",
    domain: "optimalhealthatinspire.ie",
    defaultLocation: "Clonmel, Ireland",
    countryCode: "IE",
  });

  addKeywordsBulk(db, biz.id, {
    terms: ["hbot clonmel", "infrared clonmel"],
  });

  let organicCalls = 0;
  let mapsCalls = 0;
  let failOnceOnRateLimit = true;

  const stubProvider: SerpProvider = {
    id: "dataforseo",
    label: "Stub DataForSEO",
    isConfigured: () => true,
    async fetchOrganic(query: SerpQuery) {
      organicCalls++;
      if (query.term === "infrared clonmel" && failOnceOnRateLimit) {
        failOnceOnRateLimit = false;
        throw new SerpProviderError("Rate limited", {
          code: "RATE_LIMITED",
          retryable: true,
        });
      }
      return {
        provider: "dataforseo",
        costUsd: 0.002,
        organicEntries: [
          {
            rank: 1,
            title: "Rival Clinic",
            url: "https://rivalclinic.ie/hbot",
            domain: "rivalclinic.ie",
          },
          {
            rank: 3,
            title: "Optimal Health",
            url: "https://optimalhealthatinspire.ie/hbot",
            domain: "optimalhealthatinspire.ie",
          },
        ],
        localPackEntries: [
          {
            rank: 1,
            title: "Optimal Health at Inspire",
            domain: "optimalhealthatinspire.ie",
            rating: 4.9,
            reviewCount: 70,
          },
          {
            rank: 2,
            title: "Rival Clinic",
            domain: "rivalclinic.ie",
            rating: 4.5,
            reviewCount: 22,
          },
        ],
      };
    },
    async fetchMaps() {
      mapsCalls++;
      return {
        provider: "dataforseo",
        costUsd: 0.001,
        mapsEntries: [
          {
            rank: 1,
            title: "Optimal Health at Inspire",
            domain: "optimalhealthatinspire.ie",
            rating: 4.9,
            reviewCount: 70,
          },
          {
            rank: 4,
            title: "Rival Clinic",
            domain: "rivalclinic.ie",
            rating: 4.5,
            reviewCount: 22,
          },
        ],
      };
    },
    async testConnection() {
      return { ok: true, message: "ok" };
    },
  };

  // Run 1: retries transient 429 and persists both keywords
  const res1 = await runBusinessCheck(db, biz.id, {
    providerOverride: stubProvider,
    delayFn: async () => {},
    now: new Date("2026-12-20T08:00:00.000Z"),
  });

  assert.equal(res1.run.status, "completed");
  assert.equal(res1.run.completedKeywords, 2);
  assert.equal(res1.run.failedKeywords, 0);
  assert.equal(res1.run.estimatedCostUsd, 0.006);
  assert.equal(organicCalls, 3, "2 keywords + 1 retry on 429");
  assert.equal(mapsCalls, 2);

  // Retroactive competitor backfill without making ANY extra provider calls
  const callsBeforeBackfill = organicCalls + mapsCalls;
  const { competitor, backfilledSnapshots } = addCompetitor(db, biz.id, {
    name: "Rival Clinic",
    domain: "rivalclinic.ie",
  });
  assert.equal(organicCalls + mapsCalls, callsBeforeBackfill, "backfill makes 0 API calls");
  assert.equal(backfilledSnapshots, 2);

  const matrix = getCompetitorMatrix(db, biz.id);
  assert.equal(matrix.competitors.length, 1);
  assert.equal(matrix.rows[0].byCompetitor[competitor.id].organicRank, 1);
  assert.equal(matrix.rows[0].byCompetitor[competitor.id].mapsRank, 4);
  assert.equal(matrix.rows[0].byCompetitor[competitor.id].localPackRank, 2);

  // Partial failure: organic fails on one keyword, maps succeeds -> still persists maps and does NOT wipe prior organic rank
  const partialProvider: SerpProvider = {
    ...stubProvider,
    async fetchOrganic(query) {
      if (query.term === "infrared clonmel") {
        throw new SerpProviderError("Bad location", {
          code: "INVALID_LOCATION",
          retryable: false,
        });
      }
      return stubProvider.fetchOrganic(query);
    },
  };

  const res2 = await runBusinessCheck(db, biz.id, {
    providerOverride: partialProvider,
    delayFn: async () => {},
    now: new Date("2026-12-21T08:00:00.000Z"),
  });
  assert.equal(res2.run.status, "partial");
  assert.equal(res2.errors.length, 1);
  assert.equal(res2.errors[0].term, "infrared clonmel");

  // Previous valid organic rank (#3) must remain visible even though the latest organic check failed
  const kwTable = getKeywordTable(db, biz.id);
  const infraredRow = kwTable.find((k) => k.term === "infrared clonmel")!;
  assert.equal(infraredRow.organicRank, 3, "transient error must not erase last valid organic rank");

  // Retry failed re-runs only the errored keyword
  const retryCallsBefore = organicCalls;
  const resRetry = await runBusinessCheck(db, biz.id, {
    retryRunId: res2.run.id,
    providerOverride: stubProvider,
    delayFn: async () => {},
    now: new Date("2026-12-21T09:00:00.000Z"),
  });
  assert.equal(resRetry.run.totalKeywords, 1);
  assert.equal(resRetry.run.status, "completed");
  assert.equal(organicCalls, retryCallsBefore + 1);

  // Spend cap enforcement blocks non-demo runs
  updateSettings(db, { monthly_spend_cap_usd: "0.005" });
  await assert.rejects(
    () =>
      runBusinessCheck(db, biz.id, {
        providerOverride: stubProvider,
        delayFn: async () => {},
        now: new Date("2026-12-22T08:00:00.000Z"),
      }),
    (err: unknown) => err instanceof SpendCapExceededError,
  );

  // Reset cap for Quick Lookup + Save test
  updateSettings(db, { monthly_spend_cap_usd: "25" });
  const lookup = await runQuickLookup(
    db,
    {
      businessName: "Prospect Gym",
      domain: "prospectgym.ie",
      location: "Cork, Ireland",
      terms: ["gym cork"],
    },
    { providerOverride: stubProvider, delayFn: async () => {} },
  );
  assert.equal(lookup.results.length, 1);
  assert.ok(lookup.discoveredRivals.length >= 1);

  const callsBeforeSave = organicCalls + mapsCalls;
  const saved = saveQuickLookupAsBusiness(db, lookup);
  assert.equal(saved.keywordsAdded, 1);
  assert.equal(
    organicCalls + mapsCalls,
    callsBeforeSave,
    "saving quick lookup reuses fetched snapshots with zero extra API calls",
  );
  const savedTable = getKeywordTable(db, saved.business.id);
  assert.equal(savedTable.length, 1);
  assert.equal(savedTable[0].organicChecked, true);

  db.close();
  console.log("runner.test.ts passed");
}

run();
