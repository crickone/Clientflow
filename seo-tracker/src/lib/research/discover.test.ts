import assert from "node:assert/strict";
import { openDatabase } from "@/lib/db/client";
import type { SerpProvider } from "@/lib/serp/types";
import { SpendCapExceededError } from "@/lib/tracker/runner";
import {
  createBusiness,
  listKeywords,
  updateSettings,
} from "@/lib/tracker/store";
import { runKeywordResearch } from "./discover";
import {
  buildResearchCsv,
  listResearchSessions,
  sendResearchKeywordsToTracker,
  updateClusterBuildStatus,
} from "./store";

async function run() {
  const db = openDatabase(":memory:");
  const biz = createBusiness(db, {
    name: "Niamhs Restaurant & Delicatessen",
    domain: "niamhs.ie",
    defaultLocation: "Clonmel, Ireland",
    countryCode: "IE",
  });

  const stubProvider: SerpProvider = {
    id: "serper",
    label: "Stub Serper",
    isConfigured: () => true,
    async fetchAutocomplete({ term }) {
      if (term.startsWith("cafe")) {
        return {
          provider: "serper",
          costUsd: 0.001,
          suggestions: [
            "cafe clonmel",
            "cafe clonmellon", // should be filtered as wrong-town drift!
            "best cafe clonmel",
            "cafe clonmel open now",
            "bodega cafe clonmel", // should be separated as branded_rival!
            "breakfast cafe clonmel",
          ],
        };
      }
      return {
        provider: "serper",
        costUsd: 0.001,
        suggestions: ["deli clonmel", "deli catering clonmel", "town house deli clonmel"],
      };
    },
    async fetchOrganic(query) {
      return {
        provider: "serper",
        costUsd: 0.001,
        organicEntries: [
          {
            rank: 1,
            title: "Bodega Cafe on Instagram",
            url: "https://www.instagram.com/bodega_clonmel/",
            domain: "instagram.com",
          },
          {
            rank: 2,
            title: "Town House Deli Clonmel",
            url: "https://townhousedeli.com/",
            domain: "townhousedeli.com",
          },
          {
            rank: 3,
            title: "Top Cafes in Clonmel - Tripadvisor",
            url: "https://www.tripadvisor.ie/clonmel",
            domain: "tripadvisor.ie",
          },
        ],
        localPackEntries: [
          { rank: 1, title: "Bodega cafe", domain: "bodegacafe.ie" },
          { rank: 2, title: "Town House Deli", domain: "townhousedeli.com" },
        ],
        relatedSearches: [`best ${query.term}`, `${query.term} menu`],
        peopleAlsoAsk: [`What is the best ${query.term}?`],
      };
    },
    async fetchMaps() {
      return { provider: "serper", costUsd: 0.001, mapsEntries: [] };
    },
    testConnection: async () => ({ ok: true, message: "ok" }),
  };

  // Run 1: Serper-only with autocomplete signal
  const detail = await runKeywordResearch(
    db,
    {
      seeds: ["cafe", "deli"],
      location: "Clonmel, Ireland",
      countryCode: "IE",
      businessId: biz.id,
    },
    { providerOverride: stubProvider },
  );

  assert.equal(detail.session.status, "completed");
  assert.equal(detail.session.volumeSource, "autocomplete_signal");
  assert.ok(detail.clusters.length >= 2, "should produce page clusters");
  assert.ok(
    !detail.keywords.some((k) => k.term.includes("clonmellon")),
    "wrong-town drift must be filtered out",
  );
  assert.ok(
    detail.rivalKeywords.some((k) => k.term.includes("bodega")),
    "bodega cafe clonmel must be isolated in rivalKeywords",
  );
  assert.ok(
    !detail.keywords.some((k) => k.term.includes("bodega")),
    "bodega cafe clonmel must not pollute page keywords",
  );
  assert.equal(detail.clusters[0].gapStatus, "content_gap");
  assert.ok(detail.clusters[0].weakSerpSignals.length >= 1);
  assert.ok(detail.clusters[0].blueprint.seoTitle.includes("Clonmel"));

  // Build status update persists cleanly
  const updatedCluster = updateClusterBuildStatus(
    db,
    detail.session.id,
    detail.clusters[0].id,
    { buildStatus: "published", publishedUrl: "https://niamhs.ie/cafe-clonmel" },
  );
  assert.equal(updatedCluster?.buildStatus, "published");
  assert.equal(updatedCluster?.publishedUrl, "https://niamhs.ie/cafe-clonmel");

  const sessions = listResearchSessions(db);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].builtCount, 1);

  // Send cluster keywords directly into the business's Rank Tracker
  const sent = sendResearchKeywordsToTracker(db, detail.session.id, {
    businessId: biz.id,
    clusterId: detail.clusters[0].id,
  });
  assert.ok(sent.addedCount >= 1);
  assert.ok(listKeywords(db, biz.id).length >= sent.addedCount);

  // CSV export includes headers and cluster slugs
  const csv = buildResearchCsv(detail);
  assert.ok(csv.startsWith("Keyword,Recommended Page,Target Slug"));
  assert.ok(csv.includes(detail.clusters[0].slug));

  // Run 2: DataForSEO volume enrichment populates monthlyVolume & sets volumeSource = 'dataforseo'
  const enriched = await runKeywordResearch(
    db,
    { seeds: ["cafe"], location: "Clonmel, Ireland", countryCode: "IE" },
    {
      providerOverride: stubProvider,
      volumeFetcherOverride: async (terms) => ({
        costUsd: 0.05,
        entries: terms.map((term) => ({
          term,
          monthlyVolume: 390,
          cpcUsd: 1.45,
          competition: 0.42,
        })),
      }),
    },
  );
  assert.equal(enriched.session.volumeSource, "dataforseo");
  assert.equal(enriched.keywords[0].monthlyVolume, 390);
  assert.equal(enriched.keywords[0].cpcUsd, 1.45);

  // Spend cap guard blocks research runs when budget exceeded
  updateSettings(db, { monthly_spend_cap_usd: "0.01" });
  await assert.rejects(
    () =>
      runKeywordResearch(
        db,
        { seeds: ["bakery"], location: "Clonmel, Ireland" },
        { providerOverride: stubProvider },
      ),
    (err: unknown) => err instanceof SpendCapExceededError,
  );

  db.close();
  console.log("discover.test.ts passed");
}

run();
