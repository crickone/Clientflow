import type Database from "better-sqlite3";
import { escapeCsvCell } from "@/lib/reports/csv";
import type { ProviderId } from "@/lib/serp/types";
import { addKeywordsBulk, getBusiness, type BusinessRecord } from "@/lib/tracker/store";
import type { PageBlueprint } from "./blueprint";
import type { ResearchIntent } from "./classifier";
import type { GapStatus, TopCompetitorSnap } from "./scoring";

export type BuildStatus = "planned" | "in_progress" | "published";

export interface ResearchSessionSummary {
  id: number;
  businessId: number | null;
  businessName: string | null;
  title: string;
  seeds: string[];
  location: string;
  countryCode: string;
  languageCode: string;
  provider: ProviderId;
  volumeSource: "dataforseo" | "autocomplete_signal";
  estimatedCostUsd: number;
  status: "running" | "completed" | "failed";
  errorMessage: string | null;
  clusterCount: number;
  builtCount: number;
  keywordCount: number;
  rivalKeywordCount: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface ResearchClusterRecord {
  id: number;
  sessionId: number;
  title: string;
  primaryKeyword: string;
  slug: string;
  intent: ResearchIntent;
  keywordCount: number;
  demandScore: number;
  totalMonthlyVolume: number | null;
  difficultyScore: number;
  opportunityScore: number;
  weakSerpSignals: string[];
  topCompetitors: TopCompetitorSnap[];
  paaQuestions: string[];
  businessCurrentRank: number | null;
  businessRankingUrl: string | null;
  gapStatus: GapStatus;
  blueprint: PageBlueprint;
  buildStatus: BuildStatus;
  publishedUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchKeywordRecord {
  id: number;
  sessionId: number;
  clusterId: number | null;
  term: string;
  normalizedTerm: string;
  source: "seed" | "autocomplete" | "related" | "paa";
  intent: ResearchIntent;
  isBrandedRival: boolean;
  autocompleteHits: number;
  bestAutocompletePos: number | null;
  demandScore: number;
  monthlyVolume: number | null;
  cpcUsd: number | null;
  competition: number | null;
  opportunityScore: number;
  trackedKeywordId: number | null;
  createdAt: string;
}

export interface ResearchSessionDetail {
  session: ResearchSessionSummary;
  business: BusinessRecord | null;
  clusters: ResearchClusterRecord[];
  keywords: ResearchKeywordRecord[];
  rivalKeywords: ResearchKeywordRecord[];
}

function safeJson<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? "")) as T;
  } catch {
    return fallback;
  }
}

function mapSessionRow(row: Record<string, unknown>): ResearchSessionSummary {
  return {
    id: Number(row.id),
    businessId:
      row.business_id !== null && row.business_id !== undefined
        ? Number(row.business_id)
        : null,
    businessName: row.business_name ? String(row.business_name) : null,
    title: String(row.title),
    seeds: safeJson<string[]>(row.seeds_json, []),
    location: String(row.location),
    countryCode: String(row.country_code),
    languageCode: String(row.language_code),
    provider: row.provider as ProviderId,
    volumeSource: row.volume_source as "dataforseo" | "autocomplete_signal",
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    status: row.status as ResearchSessionSummary["status"],
    errorMessage: row.error_message ? String(row.error_message) : null,
    clusterCount: Number(row.cluster_count ?? 0),
    builtCount: Number(row.built_count ?? 0),
    keywordCount: Number(row.keyword_count ?? 0),
    rivalKeywordCount: Number(row.rival_keyword_count ?? 0),
    createdAt: String(row.created_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
}

function mapClusterRow(row: Record<string, unknown>): ResearchClusterRecord {
  return {
    id: Number(row.id),
    sessionId: Number(row.session_id),
    title: String(row.title),
    primaryKeyword: String(row.primary_keyword),
    slug: String(row.slug),
    intent: row.intent as ResearchIntent,
    keywordCount: Number(row.keyword_count),
    demandScore: Number(row.demand_score),
    totalMonthlyVolume:
      row.total_monthly_volume !== null && row.total_monthly_volume !== undefined
        ? Number(row.total_monthly_volume)
        : null,
    difficultyScore: Number(row.difficulty_score),
    opportunityScore: Number(row.opportunity_score),
    weakSerpSignals: safeJson<string[]>(row.weak_serp_signals_json, []),
    topCompetitors: safeJson<TopCompetitorSnap[]>(row.top_competitors_json, []),
    paaQuestions: safeJson<string[]>(row.paa_questions_json, []),
    businessCurrentRank:
      row.business_current_rank !== null && row.business_current_rank !== undefined
        ? Number(row.business_current_rank)
        : null,
    businessRankingUrl: row.business_ranking_url
      ? String(row.business_ranking_url)
      : null,
    gapStatus: row.gap_status as GapStatus,
    blueprint: safeJson<PageBlueprint>(row.blueprint_json, {
      slug: String(row.slug),
      seoTitle: String(row.title),
      seoTitleLength: String(row.title).length,
      metaDescription: "",
      metaDescriptionLength: 0,
      h1: String(row.title),
      h2Sections: [],
      primaryKeyword: String(row.primary_keyword),
      secondaryKeywords: [],
      faqs: [],
      schemaType: "LocalBusiness",
      wordCountTarget: "600 - 950 words",
      internalLinkNotes: "",
      checklist: [],
    }),
    buildStatus: row.build_status as BuildStatus,
    publishedUrl: row.published_url ? String(row.published_url) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapKeywordRow(row: Record<string, unknown>): ResearchKeywordRecord {
  return {
    id: Number(row.id),
    sessionId: Number(row.session_id),
    clusterId:
      row.cluster_id !== null && row.cluster_id !== undefined
        ? Number(row.cluster_id)
        : null,
    term: String(row.term),
    normalizedTerm: String(row.normalized_term),
    source: row.source as ResearchKeywordRecord["source"],
    intent: row.intent as ResearchIntent,
    isBrandedRival: Number(row.is_branded_rival) === 1,
    autocompleteHits: Number(row.autocomplete_hits),
    bestAutocompletePos:
      row.best_autocomplete_pos !== null && row.best_autocomplete_pos !== undefined
        ? Number(row.best_autocomplete_pos)
        : null,
    demandScore: Number(row.demand_score),
    monthlyVolume:
      row.monthly_volume !== null && row.monthly_volume !== undefined
        ? Number(row.monthly_volume)
        : null,
    cpcUsd:
      row.cpc_usd !== null && row.cpc_usd !== undefined
        ? Number(row.cpc_usd)
        : null,
    competition:
      row.competition !== null && row.competition !== undefined
        ? Number(row.competition)
        : null,
    opportunityScore: Number(row.opportunity_score),
    trackedKeywordId:
      row.tracked_keyword_id !== null && row.tracked_keyword_id !== undefined
        ? Number(row.tracked_keyword_id)
        : null,
    createdAt: String(row.created_at),
  };
}

export function listResearchSessions(
  db: Database.Database,
): ResearchSessionSummary[] {
  const rows = db
    .prepare(
      `SELECT
         s.*,
         b.name AS business_name,
         (SELECT COUNT(*) FROM research_clusters c WHERE c.session_id = s.id) AS cluster_count,
         (SELECT COUNT(*) FROM research_clusters c WHERE c.session_id = s.id AND c.build_status = 'published') AS built_count,
         (SELECT COUNT(*) FROM research_keywords k WHERE k.session_id = s.id AND k.is_branded_rival = 0) AS keyword_count,
         (SELECT COUNT(*) FROM research_keywords k WHERE k.session_id = s.id AND k.is_branded_rival = 1) AS rival_keyword_count
       FROM research_sessions s
       LEFT JOIN businesses b ON b.id = s.business_id
       ORDER BY s.created_at DESC, s.id DESC`,
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map(mapSessionRow);
}

export function getResearchSessionDetail(
  db: Database.Database,
  sessionId: number,
): ResearchSessionDetail | null {
  const sessionRow = db
    .prepare(
      `SELECT
         s.*,
         b.name AS business_name,
         (SELECT COUNT(*) FROM research_clusters c WHERE c.session_id = s.id) AS cluster_count,
         (SELECT COUNT(*) FROM research_clusters c WHERE c.session_id = s.id AND c.build_status = 'published') AS built_count,
         (SELECT COUNT(*) FROM research_keywords k WHERE k.session_id = s.id AND k.is_branded_rival = 0) AS keyword_count,
         (SELECT COUNT(*) FROM research_keywords k WHERE k.session_id = s.id AND k.is_branded_rival = 1) AS rival_keyword_count
       FROM research_sessions s
       LEFT JOIN businesses b ON b.id = s.business_id
       WHERE s.id = ?`,
    )
    .get(sessionId) as Record<string, unknown> | undefined;

  if (!sessionRow) return null;

  const session = mapSessionRow(sessionRow);
  const business = session.businessId ? getBusiness(db, session.businessId) : null;

  const clusterRows = db
    .prepare(
      `SELECT * FROM research_clusters
       WHERE session_id = ?
       ORDER BY opportunity_score DESC, demand_score DESC, id ASC`,
    )
    .all(sessionId) as Array<Record<string, unknown>>;

  const kwRows = db
    .prepare(
      `SELECT * FROM research_keywords
       WHERE session_id = ?
       ORDER BY opportunity_score DESC, demand_score DESC, id ASC`,
    )
    .all(sessionId) as Array<Record<string, unknown>>;

  const allKws = kwRows.map(mapKeywordRow);
  return {
    session,
    business,
    clusters: clusterRows.map(mapClusterRow),
    keywords: allKws.filter((k) => !k.isBrandedRival),
    rivalKeywords: allKws.filter((k) => k.isBrandedRival),
  };
}

export function deleteResearchSession(
  db: Database.Database,
  sessionId: number,
): boolean {
  const res = db
    .prepare("DELETE FROM research_sessions WHERE id = ?")
    .run(sessionId);
  return res.changes > 0;
}

export function updateClusterBuildStatus(
  db: Database.Database,
  sessionId: number,
  clusterId: number,
  patch: { buildStatus?: BuildStatus; publishedUrl?: string | null },
): ResearchClusterRecord | null {
  const existing = db
    .prepare("SELECT * FROM research_clusters WHERE id = ? AND session_id = ?")
    .get(clusterId, sessionId) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE research_clusters SET
       build_status = ?,
       published_url = ?,
       updated_at = ?
     WHERE id = ? AND session_id = ?`,
  ).run(
    patch.buildStatus ?? String(existing.build_status),
    patch.publishedUrl !== undefined
      ? patch.publishedUrl?.trim() || null
      : existing.published_url ?? null,
    now,
    clusterId,
    sessionId,
  );

  const updated = db
    .prepare("SELECT * FROM research_clusters WHERE id = ?")
    .get(clusterId) as Record<string, unknown>;
  return mapClusterRow(updated);
}

export function sendResearchKeywordsToTracker(
  db: Database.Database,
  sessionId: number,
  input: {
    businessId: number;
    clusterId?: number;
    keywordIds?: number[];
  },
): { addedCount: number; skippedCount: number } {
  const detail = getResearchSessionDetail(db, sessionId);
  if (!detail) throw new Error("Research session not found.");
  const business = getBusiness(db, input.businessId);
  if (!business) throw new Error("Target business not found.");

  let chosen: ResearchKeywordRecord[];
  if (input.clusterId) {
    chosen = detail.keywords.filter((k) => k.clusterId === input.clusterId);
  } else if (input.keywordIds && input.keywordIds.length > 0) {
    const idSet = new Set(input.keywordIds);
    chosen = detail.keywords.filter((k) => idSet.has(k.id));
  } else {
    chosen = detail.clusters.map((c) => {
      const match = detail.keywords.find(
        (k) => k.term.toLowerCase() === c.primaryKeyword.toLowerCase(),
      );
      return match;
    }).filter((k): k is ResearchKeywordRecord => Boolean(k));
  }

  if (chosen.length === 0) {
    return { addedCount: 0, skippedCount: 0 };
  }

  const bulk = addKeywordsBulk(db, business.id, {
    terms: chosen.map((k) => k.term),
    location: detail.session.location,
    countryCode: detail.session.countryCode,
    languageCode: detail.session.languageCode,
    tags: ["keyword-research"],
  });

  // Link research_keywords rows back to matching tracked keyword IDs
  const trackedRows = db
    .prepare("SELECT id, LOWER(term) as lterm FROM keywords WHERE business_id = ?")
    .all(business.id) as Array<{ id: number; lterm: string }>;
  const trackedByTerm = new Map(trackedRows.map((r) => [r.lterm, r.id]));

  const linkStmt = db.prepare(
    "UPDATE research_keywords SET tracked_keyword_id = ? WHERE id = ?",
  );
  const tx = db.transaction(() => {
    for (const rk of chosen) {
      const kwId = trackedByTerm.get(rk.term.toLowerCase());
      if (kwId) {
        linkStmt.run(kwId, rk.id);
      }
    }
    // Also attach session to this business if it wasn't linked yet
    if (!detail.session.businessId) {
      db.prepare("UPDATE research_sessions SET business_id = ? WHERE id = ?").run(
        business.id,
        sessionId,
      );
    }
  });
  tx();

  return {
    addedCount: bulk.added.length,
    skippedCount: bulk.skipped,
  };
}

export function buildResearchCsv(detail: ResearchSessionDetail): string {
  const clusterById = new Map(detail.clusters.map((c) => [c.id, c]));
  const headers = [
    "Keyword",
    "Recommended Page",
    "Target Slug",
    "Intent",
    "Source",
    "Demand Score",
    "Monthly Volume",
    "CPC (USD)",
    "Difficulty",
    "Opportunity Score",
    "Content Gap",
    "Build Status",
  ];

  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const kw of detail.keywords) {
    const cluster = kw.clusterId ? clusterById.get(kw.clusterId) : undefined;
    lines.push(
      [
        kw.term,
        cluster?.title ?? "",
        cluster?.slug ?? "",
        kw.intent,
        kw.source,
        kw.demandScore,
        kw.monthlyVolume ?? "",
        kw.cpcUsd ?? "",
        cluster?.difficultyScore ?? "",
        kw.opportunityScore,
        cluster?.gapStatus ?? "",
        cluster?.buildStatus ?? "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
