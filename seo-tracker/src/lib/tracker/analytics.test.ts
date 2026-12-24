import assert from "node:assert/strict";
import { openDatabase } from "@/lib/db/client";
import type { SerpProvider } from "@/lib/serp/types";
import {
  addKeywordsBulk,
  createBusiness,
  createShareLink,
  revokeShareLink,
} from "./store";
import { runBusinessCheck } from "./runner";
import {
  getBusinessTrendSeries,
  getKeywordCheckLog,
  getKeywordTable,
  getPortfolioSummary,
  getPublicReportPayload,
} from "./analytics";

async function run() {
  const db = openDatabase(":memory:");
  const biz = createBusiness(db, {
    name: "Inspire Fitness",
    domain: "inspirefitness.ie",
    defaultLocation: "Clonmel, Ireland",
    countryCode: "IE",
  });
  const { added } = addKeywordsBulk(db, biz.id, {
    terms: ["gym clonmel", "personal trainer clonmel"],
  });

  // Day 1 provider: ranks #8 organic, #5 maps
  const day1Provider: SerpProvider = {
    id: "demo",
    label: "Demo",
    isConfigured: () => true,
    async fetchOrganic() {
      return {
        provider: "demo",
        costUsd: 0,
        organicEntries: [
          {
            rank: 8,
            title: "Inspire Fitness",
            url: "https://inspirefitness.ie/",
            domain: "inspirefitness.ie",
          },
        ],
        localPackEntries: [],
      };
    },
    async fetchMaps() {
      return {
        provider: "demo",
        costUsd: 0,
        mapsEntries: [
          {
            rank: 5,
            title: "Inspire Fitness",
            domain: "inspirefitness.ie",
            rating: 4.8,
            reviewCount: 95,
          },
        ],
      };
    },
    testConnection: async () => ({ ok: true, message: "ok" }),
  };

  // Day 2 provider: improved to #3 organic, #2 local pack, #2 maps
  const day2Provider: SerpProvider = {
    ...day1Provider,
    async fetchOrganic() {
      return {
        provider: "demo",
        costUsd: 0,
        organicEntries: [
          {
            rank: 3,
            title: "Inspire Fitness",
            url: "https://inspirefitness.ie/classes",
            domain: "inspirefitness.ie",
          },
        ],
        localPackEntries: [
          {
            rank: 2,
            title: "Inspire Fitness",
            domain: "inspirefitness.ie",
            rating: 4.9,
            reviewCount: 102,
          },
        ],
      };
    },
    async fetchMaps() {
      return {
        provider: "demo",
        costUsd: 0,
        mapsEntries: [
          {
            rank: 2,
            title: "Inspire Fitness",
            domain: "inspirefitness.ie",
            rating: 4.9,
            reviewCount: 102,
          },
        ],
      };
    },
  };

  await runBusinessCheck(db, biz.id, {
    providerOverride: day1Provider,
    delayFn: async () => {},
    now: new Date("2026-12-20T08:00:00.000Z"),
  });
  await runBusinessCheck(db, biz.id, {
    providerOverride: day2Provider,
    delayFn: async () => {},
    now: new Date("2026-12-22T08:00:00.000Z"),
  });

  const table = getKeywordTable(db, biz.id);
  assert.equal(table.length, 2);
  assert.equal(table[0].checkCount, 2);
  assert.equal(table[0].organicRank, 3);
  assert.equal(table[0].firstOrganicRank, 8);
  assert.equal(table[0].bestOrganicRank, 3);
  assert.equal(table[0].organicDelta, 5, "moved from #8 to #3 => +5");
  assert.equal(table[0].organicHistory.length, 2);
  assert.equal(table[0].localPackRank, 2);
  assert.equal(table[0].mapsRank, 2);
  assert.equal(table[0].firstMapsRank, 5);
  assert.equal(table[0].bestMapsRank, 2);
  assert.equal(table[0].mapsDelta, 3, "moved from #5 to #2 => +3");

  const log = getKeywordCheckLog(db, biz.id, added[0].id);
  assert.equal(log.length, 2);
  assert.equal(log[0].organicRank, 3);
  assert.equal(log[1].organicRank, 8);

  const summary = getPortfolioSummary(db, new Date("2026-12-23T08:00:00.000Z"));
  assert.equal(summary.kpis.totalBusinesses, 1);
  assert.equal(summary.kpis.activeKeywords, 2);
  assert.equal(summary.kpis.localPackTop3, 2);
  assert.equal(summary.kpis.organicTop10, 2);
  assert.equal(summary.businesses[0].organicAvgRank, 3);
  assert.equal(summary.businesses[0].netOrganicDelta, 10);

  const trend = getBusinessTrendSeries(db, biz.id);
  assert.equal(trend.length, 2);
  assert.equal(trend[0].date, "2026-12-20");
  assert.equal(trend[0].avgOrganicRank, 8);
  assert.equal(trend[1].date, "2026-12-22");
  assert.equal(trend[1].avgOrganicRank, 3);

  const kwTrend = getBusinessTrendSeries(db, biz.id, added[0].id);
  assert.equal(kwTrend[1].organicRank, 3);
  assert.equal(kwTrend[1].mapsRank, 2);

  // Public share link lifecycle
  const share = createShareLink(db, biz.id, {
    label: "December SEO Update",
    includeCompetitors: true,
    expiresInDays: 7,
  });

  const report = getPublicReportPayload(db, share.token, new Date("2026-12-23T08:00:00.000Z"));
  assert.ok(report);
  assert.equal(report.business.name, "Inspire Fitness");
  assert.equal(report.keywords.length, 2);

  // Revoking invalidates the share link immediately
  revokeShareLink(db, biz.id, share.id);
  assert.equal(getPublicReportPayload(db, share.token), null);

  db.close();
  console.log("analytics.test.ts passed");
}

run();
