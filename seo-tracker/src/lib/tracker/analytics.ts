import type Database from "better-sqlite3";
import type { DeviceType } from "@/lib/serp/types";
import {
  getActiveShareLinkByToken,
  getAllSettings,
  getBusiness,
  getMonthToDateSpendUsd,
  listBusinesses,
  listCompetitors,
  listKeywords,
  type BusinessRecord,
  type CompetitorRecord,
  type ScheduleCadence,
} from "./store";

export interface RankHistorySample {
  checkedAt: string;
  rank: number | null;
}

export interface KeywordCheckLogEntry {
  id: number;
  checkedAt: string;
  organicRank: number | null;
  organicUrl: string | null;
  localPackRank: number | null;
  mapsRank: number | null;
  mapsRating: number | null;
  mapsReviewCount: number | null;
  organicSnapshotId: number | null;
  mapsSnapshotId: number | null;
}

export interface KeywordRankingView {
  keywordId: number;
  term: string;
  location: string;
  countryCode: string;
  device: DeviceType;
  tags: string[];
  isActive: boolean;
  checkCount: number;
  organicRank: number | null;
  previousOrganicRank: number | null;
  firstOrganicRank: number | null;
  bestOrganicRank: number | null;
  organicDelta: number | null;
  organicUrl: string | null;
  organicSnapshotId: number | null;
  organicChecked: boolean;
  hasPreviousOrganicCheck: boolean;
  organicHistory: RankHistorySample[];
  localPackRank: number | null;
  mapsRank: number | null;
  previousMapsRank: number | null;
  firstMapsRank: number | null;
  bestMapsRank: number | null;
  mapsDelta: number | null;
  mapsRating: number | null;
  mapsReviewCount: number | null;
  mapsSnapshotId: number | null;
  mapsChecked: boolean;
  hasPreviousMapsCheck: boolean;
  mapsHistory: RankHistorySample[];
  lastCheckedAt: string | null;
}

export interface PortfolioBusinessRow {
  id: number;
  name: string;
  domain: string;
  defaultLocation: string;
  countryCode: string;
  scheduleCadence: ScheduleCadence;
  keywordCount: number;
  organicAvgRank: number | null;
  mapsAvgRank: number | null;
  organicTop3Count: number;
  organicTop10Count: number;
  localPackTop3Count: number;
  netOrganicDelta: number;
  netMapsDelta: number;
  lastCheckedAt: string | null;
  lastRunStatus: string | null;
}

export interface PortfolioSummary {
  kpis: {
    totalBusinesses: number;
    activeKeywords: number;
    localPackTop3: number;
    organicTop10: number;
    mtdSpendUsd: number;
    monthlySpendCapUsd: number;
  };
  businesses: PortfolioBusinessRow[];
}

export interface TrendPoint {
  date: string;
  avgOrganicRank: number | null;
  avgMapsRank: number | null;
  organicTop3: number;
  organicTop10: number;
  localPackTop3: number;
  organicRank?: number | null;
  mapsRank?: number | null;
  localPackRank?: number | null;
}

export interface CompetitorRankCell {
  organicRank: number | null;
  organicDelta: number | null;
  localPackRank: number | null;
  mapsRank: number | null;
  mapsDelta: number | null;
}

export interface CompetitorMatrixRow {
  keywordId: number;
  term: string;
  location: string;
  device: DeviceType;
  self: CompetitorRankCell;
  byCompetitor: Record<number, CompetitorRankCell>;
}

export interface CompetitorMatrix {
  competitors: CompetitorRecord[];
  rows: CompetitorMatrixRow[];
}

interface RawHistoryRow {
  keyword_id: number;
  subject_type: "self" | "competitor";
  competitor_id: number | null;
  organic_snapshot_id: number | null;
  maps_snapshot_id: number | null;
  organic_rank: number | null;
  organic_url: string | null;
  local_pack_rank: number | null;
  maps_rank: number | null;
  maps_rating: number | null;
  maps_review_count: number | null;
  checked_at: string;
}

function computeDelta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  // Positive delta = improved (e.g. moved from #8 to #3 => +5)
  return previous - current;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Extracts latest valid organic observation (organic_snapshot_id IS NOT NULL)
 * and latest valid maps observation (maps_snapshot_id IS NOT NULL) separately
 * so a transient error on one search type never looks like a rank drop.
 */
function extractLatestAndPrevious(rowsDesc: RawHistoryRow[]) {
  const validOrg = rowsDesc.filter((r) => r.organic_snapshot_id !== null);
  const validMaps = rowsDesc.filter((r) => r.maps_snapshot_id !== null);

  const curOrg = validOrg[0] ?? null;
  const prevOrg = validOrg[1] ?? null;
  const firstOrg = validOrg[validOrg.length - 1] ?? null;
  const curMaps = validMaps[0] ?? null;
  const prevMaps = validMaps[1] ?? null;
  const firstMaps = validMaps[validMaps.length - 1] ?? null;

  const orgNumeric = validOrg
    .map((r) => r.organic_rank)
    .filter((v): v is number => v !== null);
  const mapsNumeric = validMaps
    .map((r) => r.maps_rank)
    .filter((v): v is number => v !== null);

  const latestCheckedAt = rowsDesc[0]?.checked_at ?? null;

  return {
    checkCount: rowsDesc.length,
    organicRank: curOrg?.organic_rank ?? null,
    previousOrganicRank: prevOrg?.organic_rank ?? null,
    firstOrganicRank: firstOrg?.organic_rank ?? null,
    bestOrganicRank: orgNumeric.length > 0 ? Math.min(...orgNumeric) : null,
    organicDelta: computeDelta(curOrg?.organic_rank ?? null, prevOrg?.organic_rank ?? null),
    organicUrl: curOrg?.organic_url ?? null,
    organicSnapshotId: curOrg?.organic_snapshot_id ?? null,
    organicChecked: curOrg !== null,
    hasPreviousOrganicCheck: prevOrg !== null,
    organicHistory: [...validOrg]
      .reverse()
      .slice(-14)
      .map((r) => ({ checkedAt: r.checked_at, rank: r.organic_rank })),
    localPackRank: curOrg?.local_pack_rank ?? null,
    mapsRank: curMaps?.maps_rank ?? null,
    previousMapsRank: prevMaps?.maps_rank ?? null,
    firstMapsRank: firstMaps?.maps_rank ?? null,
    bestMapsRank: mapsNumeric.length > 0 ? Math.min(...mapsNumeric) : null,
    mapsDelta: computeDelta(curMaps?.maps_rank ?? null, prevMaps?.maps_rank ?? null),
    mapsRating: curMaps?.maps_rating ?? curOrg?.maps_rating ?? null,
    mapsReviewCount: curMaps?.maps_review_count ?? curOrg?.maps_review_count ?? null,
    mapsSnapshotId: curMaps?.maps_snapshot_id ?? null,
    mapsChecked: curMaps !== null,
    hasPreviousMapsCheck: prevMaps !== null,
    mapsHistory: [...validMaps]
      .reverse()
      .slice(-14)
      .map((r) => ({ checkedAt: r.checked_at, rank: r.maps_rank })),
    lastCheckedAt: latestCheckedAt,
  };
}

export function getKeywordTable(
  db: Database.Database,
  businessId: number,
): KeywordRankingView[] {
  const keywords = listKeywords(db, businessId);
  if (keywords.length === 0) return [];

  const rows = db
    .prepare(
      `SELECT keyword_id, subject_type, competitor_id,
              organic_snapshot_id, maps_snapshot_id,
              organic_rank, organic_url, local_pack_rank,
              maps_rank, maps_rating, maps_review_count, checked_at
       FROM rank_history
       WHERE business_id = ? AND subject_type = 'self'
       ORDER BY checked_at DESC, id DESC`,
    )
    .all(businessId) as RawHistoryRow[];

  const byKeyword = new Map<number, RawHistoryRow[]>();
  for (const row of rows) {
    const arr = byKeyword.get(row.keyword_id) ?? [];
    arr.push(row);
    byKeyword.set(row.keyword_id, arr);
  }

  return keywords.map((kw) => {
    const stats = extractLatestAndPrevious(byKeyword.get(kw.id) ?? []);
    return {
      keywordId: kw.id,
      term: kw.term,
      location: kw.location,
      countryCode: kw.countryCode,
      device: kw.device,
      tags: kw.tags,
      isActive: kw.isActive,
      ...stats,
    };
  });
}

export function getPortfolioSummary(
  db: Database.Database,
  now: Date = new Date(),
): PortfolioSummary {
  const businesses = listBusinesses(db);
  const settings = getAllSettings(db);
  const monthlySpendCapUsd = Number(settings.monthly_spend_cap_usd || "25");
  const mtdSpendUsd = getMonthToDateSpendUsd(db, now);

  let totalActiveKeywords = 0;
  let totalLocalPackTop3 = 0;
  let totalOrganicTop10 = 0;

  const latestRunStmt = db.prepare(
    `SELECT status, started_at FROM check_runs
     WHERE business_id = ?
     ORDER BY started_at DESC, id DESC
     LIMIT 1`,
  );

  const businessRows: PortfolioBusinessRow[] = businesses.map((biz) => {
    const kwTable = getKeywordTable(db, biz.id).filter((k) => k.isActive);
    const organicRanks = kwTable
      .map((k) => k.organicRank)
      .filter((r): r is number => r !== null);
    const mapsRanks = kwTable
      .map((k) => k.mapsRank)
      .filter((r): r is number => r !== null);

    const organicTop3Count = organicRanks.filter((r) => r <= 3).length;
    const organicTop10Count = organicRanks.filter((r) => r <= 10).length;
    const localPackTop3Count = kwTable.filter(
      (k) => k.localPackRank !== null && k.localPackRank <= 3,
    ).length;

    const netOrganicDelta = kwTable.reduce(
      (sum, k) => sum + (k.organicDelta ?? 0),
      0,
    );
    const netMapsDelta = kwTable.reduce(
      (sum, k) => sum + (k.mapsDelta ?? 0),
      0,
    );

    const lastRun = latestRunStmt.get(biz.id) as
      | { status: string; started_at: string }
      | undefined;

    totalActiveKeywords += kwTable.length;
    totalLocalPackTop3 += localPackTop3Count;
    totalOrganicTop10 += organicTop10Count;

    return {
      id: biz.id,
      name: biz.name,
      domain: biz.domain,
      defaultLocation: biz.defaultLocation,
      countryCode: biz.countryCode,
      scheduleCadence: biz.scheduleCadence,
      keywordCount: kwTable.length,
      organicAvgRank:
        organicRanks.length > 0
          ? round1(organicRanks.reduce((a, b) => a + b, 0) / organicRanks.length)
          : null,
      mapsAvgRank:
        mapsRanks.length > 0
          ? round1(mapsRanks.reduce((a, b) => a + b, 0) / mapsRanks.length)
          : null,
      organicTop3Count,
      organicTop10Count,
      localPackTop3Count,
      netOrganicDelta,
      netMapsDelta,
      lastCheckedAt:
        kwTable
          .map((k) => k.lastCheckedAt)
          .filter((d): d is string => Boolean(d))
          .sort()
          .pop() ??
        lastRun?.started_at ??
        null,
      lastRunStatus: lastRun?.status ?? null,
    };
  });

  return {
    kpis: {
      totalBusinesses: businesses.length,
      activeKeywords: totalActiveKeywords,
      localPackTop3: totalLocalPackTop3,
      organicTop10: totalOrganicTop10,
      mtdSpendUsd,
      monthlySpendCapUsd,
    },
    businesses: businessRows,
  };
}

export function getBusinessTrendSeries(
  db: Database.Database,
  businessId: number,
  keywordId?: number,
): TrendPoint[] {
  const rows = keywordId
    ? (db
        .prepare(
          `SELECT check_run_id, keyword_id, organic_snapshot_id, maps_snapshot_id,
                  organic_rank, local_pack_rank, maps_rank, checked_at
           FROM rank_history
           WHERE business_id = ? AND subject_type = 'self' AND keyword_id = ?
           ORDER BY checked_at ASC, id ASC`,
        )
        .all(businessId, keywordId) as Array<{
        check_run_id: number;
        keyword_id: number;
        organic_snapshot_id: number | null;
        maps_snapshot_id: number | null;
        organic_rank: number | null;
        local_pack_rank: number | null;
        maps_rank: number | null;
        checked_at: string;
      }>)
    : (db
        .prepare(
          `SELECT check_run_id, keyword_id, organic_snapshot_id, maps_snapshot_id,
                  organic_rank, local_pack_rank, maps_rank, checked_at
           FROM rank_history
           WHERE business_id = ? AND subject_type = 'self'
           ORDER BY checked_at ASC, id ASC`,
        )
        .all(businessId) as Array<{
        check_run_id: number;
        keyword_id: number;
        organic_snapshot_id: number | null;
        maps_snapshot_id: number | null;
        organic_rank: number | null;
        local_pack_rank: number | null;
        maps_rank: number | null;
        checked_at: string;
      }>);

  const distinctDays = new Set(rows.map((r) => r.checked_at.slice(0, 10)));
  const distinctRuns = new Set(rows.map((r) => r.check_run_id));
  const useRunBuckets = distinctDays.size === 1 && distinctRuns.size > 1;

  // Group by UTC date (YYYY-MM-DD) across multi-day spans, or by check_run_id
  // (labeled YYYY-MM-DD HH:MM) when multiple runs happened on the same day so
  // Day-1 users immediately see movement between checks instead of one dot.
  const byBucket = new Map<
    string,
    {
      label: string;
      sortKey: string;
      kwMap: Map<
        number,
        {
          organicRank: number | null;
          mapsRank: number | null;
          localPackRank: number | null;
          organicChecked: boolean;
          mapsChecked: boolean;
        }
      >;
    }
  >();

  for (const r of rows) {
    const bucketKey = useRunBuckets
      ? `run:${r.check_run_id}`
      : r.checked_at.slice(0, 10);
    let bucket = byBucket.get(bucketKey);
    if (!bucket) {
      bucket = {
        label: useRunBuckets
          ? `${r.checked_at.slice(0, 10)} ${r.checked_at.slice(11, 16)}`
          : r.checked_at.slice(0, 10),
        sortKey: r.checked_at,
        kwMap: new Map(),
      };
      byBucket.set(bucketKey, bucket);
    }
    const prev = bucket.kwMap.get(r.keyword_id);
    bucket.kwMap.set(r.keyword_id, {
      organicRank:
        r.organic_snapshot_id !== null
          ? r.organic_rank
          : prev?.organicRank ?? null,
      mapsRank:
        r.maps_snapshot_id !== null ? r.maps_rank : prev?.mapsRank ?? null,
      localPackRank:
        r.organic_snapshot_id !== null
          ? r.local_pack_rank
          : prev?.localPackRank ?? null,
      organicChecked:
        r.organic_snapshot_id !== null || Boolean(prev?.organicChecked),
      mapsChecked: r.maps_snapshot_id !== null || Boolean(prev?.mapsChecked),
    });
  }

  return Array.from(byBucket.values())
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .map(({ label: date, kwMap }) => {
      const items = Array.from(kwMap.values());
      const orgRanks = items
        .map((i) => i.organicRank)
        .filter((v): v is number => v !== null);
      const mapRanks = items
        .map((i) => i.mapsRank)
        .filter((v): v is number => v !== null);

      const point: TrendPoint = {
        date,
        avgOrganicRank:
          orgRanks.length > 0
            ? round1(orgRanks.reduce((a, b) => a + b, 0) / orgRanks.length)
            : null,
        avgMapsRank:
          mapRanks.length > 0
            ? round1(mapRanks.reduce((a, b) => a + b, 0) / mapRanks.length)
            : null,
        organicTop3: orgRanks.filter((v) => v <= 3).length,
        organicTop10: orgRanks.filter((v) => v <= 10).length,
        localPackTop3: items.filter(
          (i) => i.localPackRank !== null && i.localPackRank <= 3,
        ).length,
      };

      if (keywordId) {
        const single = kwMap.get(keywordId);
        point.organicRank = single?.organicRank ?? null;
        point.mapsRank = single?.mapsRank ?? null;
        point.localPackRank = single?.localPackRank ?? null;
      }

      return point;
    });
}

export function getKeywordCheckLog(
  db: Database.Database,
  businessId: number,
  keywordId: number,
  limit: number = 50,
): KeywordCheckLogEntry[] {
  const rows = db
    .prepare(
      `SELECT id, checked_at, organic_rank, organic_url, local_pack_rank,
              maps_rank, maps_rating, maps_review_count,
              organic_snapshot_id, maps_snapshot_id
       FROM rank_history
       WHERE business_id = ? AND subject_type = 'self' AND keyword_id = ?
       ORDER BY checked_at DESC, id DESC
       LIMIT ?`,
    )
    .all(businessId, keywordId, limit) as Array<{
    id: number;
    checked_at: string;
    organic_rank: number | null;
    organic_url: string | null;
    local_pack_rank: number | null;
    maps_rank: number | null;
    maps_rating: number | null;
    maps_review_count: number | null;
    organic_snapshot_id: number | null;
    maps_snapshot_id: number | null;
  }>;

  return rows.map((r) => ({
    id: r.id,
    checkedAt: r.checked_at,
    organicRank: r.organic_rank,
    organicUrl: r.organic_url,
    localPackRank: r.local_pack_rank,
    mapsRank: r.maps_rank,
    mapsRating: r.maps_rating,
    mapsReviewCount: r.maps_review_count,
    organicSnapshotId: r.organic_snapshot_id,
    mapsSnapshotId: r.maps_snapshot_id,
  }));
}

export function getCompetitorMatrix(
  db: Database.Database,
  businessId: number,
): CompetitorMatrix {
  const competitors = listCompetitors(db, businessId);
  const keywords = listKeywords(db, businessId, { activeOnly: true });

  const allHistory = db
    .prepare(
      `SELECT keyword_id, subject_type, competitor_id,
              organic_snapshot_id, maps_snapshot_id,
              organic_rank, organic_url, local_pack_rank,
              maps_rank, maps_rating, maps_review_count, checked_at
       FROM rank_history
       WHERE business_id = ?
       ORDER BY checked_at DESC, id DESC`,
    )
    .all(businessId) as RawHistoryRow[];

  const buckets = new Map<string, RawHistoryRow[]>();
  for (const row of allHistory) {
    const subjectKey =
      row.subject_type === "self" ? "self" : `comp:${row.competitor_id}`;
    const key = `${row.keyword_id}:${subjectKey}`;
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }

  const rows: CompetitorMatrixRow[] = keywords.map((kw) => {
    const selfStats = extractLatestAndPrevious(
      buckets.get(`${kw.id}:self`) ?? [],
    );
    const byCompetitor: Record<number, CompetitorRankCell> = {};
    for (const comp of competitors) {
      const compStats = extractLatestAndPrevious(
        buckets.get(`${kw.id}:comp:${comp.id}`) ?? [],
      );
      byCompetitor[comp.id] = {
        organicRank: compStats.organicRank,
        organicDelta: compStats.organicDelta,
        localPackRank: compStats.localPackRank,
        mapsRank: compStats.mapsRank,
        mapsDelta: compStats.mapsDelta,
      };
    }

    return {
      keywordId: kw.id,
      term: kw.term,
      location: kw.location,
      device: kw.device,
      self: {
        organicRank: selfStats.organicRank,
        organicDelta: selfStats.organicDelta,
        localPackRank: selfStats.localPackRank,
        mapsRank: selfStats.mapsRank,
        mapsDelta: selfStats.mapsDelta,
      },
      byCompetitor,
    };
  });

  return { competitors, rows };
}

export interface PublicReportPayload {
  label: string;
  generatedAt: string;
  includeCompetitors: boolean;
  business: Pick<
    BusinessRecord,
    "id" | "name" | "domain" | "defaultLocation" | "countryCode"
  >;
  kpis: {
    keywordCount: number;
    organicAvgRank: number | null;
    mapsAvgRank: number | null;
    organicTop3Count: number;
    organicTop10Count: number;
    localPackTop3Count: number;
    lastCheckedAt: string | null;
  };
  keywords: KeywordRankingView[];
  trend: TrendPoint[];
  competitorMatrix: CompetitorMatrix | null;
}

export function getPublicReportPayload(
  db: Database.Database,
  token: string,
  now: Date = new Date(),
): PublicReportPayload | null {
  const link = getActiveShareLinkByToken(db, token, now);
  if (!link) return null;

  const business = getBusiness(db, link.businessId);
  if (!business) return null;

  const keywords = getKeywordTable(db, business.id).filter((k) => k.isActive);
  const organicRanks = keywords
    .map((k) => k.organicRank)
    .filter((r): r is number => r !== null);
  const mapsRanks = keywords
    .map((k) => k.mapsRank)
    .filter((r): r is number => r !== null);

  return {
    label: link.label,
    generatedAt: now.toISOString(),
    includeCompetitors: link.includeCompetitors,
    business: {
      id: business.id,
      name: business.name,
      domain: business.domain,
      defaultLocation: business.defaultLocation,
      countryCode: business.countryCode,
    },
    kpis: {
      keywordCount: keywords.length,
      organicAvgRank:
        organicRanks.length > 0
          ? round1(organicRanks.reduce((a, b) => a + b, 0) / organicRanks.length)
          : null,
      mapsAvgRank:
        mapsRanks.length > 0
          ? round1(mapsRanks.reduce((a, b) => a + b, 0) / mapsRanks.length)
          : null,
      organicTop3Count: organicRanks.filter((r) => r <= 3).length,
      organicTop10Count: organicRanks.filter((r) => r <= 10).length,
      localPackTop3Count: keywords.filter(
        (k) => k.localPackRank !== null && k.localPackRank <= 3,
      ).length,
      lastCheckedAt:
        keywords
          .map((k) => k.lastCheckedAt)
          .filter((d): d is string => Boolean(d))
          .sort()
          .pop() ?? null,
    },
    keywords,
    trend: getBusinessTrendSeries(db, business.id),
    competitorMatrix: link.includeCompetitors
      ? getCompetitorMatrix(db, business.id)
      : null,
  };
}
