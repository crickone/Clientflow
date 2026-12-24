import type Database from "better-sqlite3";
import { resolveActiveProvider } from "@/lib/serp/registry";
import {
  SerpProviderError,
  type DeviceType,
  type MapsEntry,
  type MapsSerpResult,
  type OrganicEntry,
  type OrganicSerpResult,
  type ProviderId,
  type SerpProvider,
  type SerpQuery,
} from "@/lib/serp/types";
import { buildQueryKey, matchMaps, matchOrganic, normalizeDomain } from "./matcher";
import {
  addKeywordsBulk,
  createBusiness,
  getAllSettings,
  getBusiness,
  getMonthToDateSpendUsd,
  listCompetitors,
  listKeywords,
  type BusinessRecord,
  type CheckRunErrorRecord,
  type CheckRunRecord,
  type CompetitorRecord,
  type KeywordRecord,
} from "./store";

export class SpendCapExceededError extends Error {
  readonly currentSpendUsd: number;
  readonly capUsd: number;

  constructor(currentSpendUsd: number, capUsd: number) {
    super(
      `Monthly SERP API spend cap reached ($${currentSpendUsd.toFixed(2)} / $${capUsd.toFixed(2)}). Increase the cap in Settings or switch to Demo Mode.`,
    );
    this.name = "SpendCapExceededError";
    this.currentSpendUsd = currentSpendUsd;
    this.capUsd = capUsd;
  }
}

async function withRetries<T>(
  fn: () => Promise<T>,
  delayFn: (ms: number) => Promise<void>,
  maxRetries = 2,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      const retryable = err instanceof SerpProviderError && err.retryable;
      if (!retryable || attempt >= maxRetries) {
        throw err;
      }
      const backoff = attempt === 0 ? 500 : 1500;
      attempt++;
      await delayFn(backoff);
    }
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (true) {
      const current = nextIdx++;
      if (current >= items.length) return;
      results[current] = await worker(items[current]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, Math.max(1, items.length)) },
    () => runWorker(),
  );
  await Promise.all(workers);
  return results;
}

export interface RunBusinessCheckOptions {
  trigger?: "manual" | "scheduled";
  keywordIds?: number[];
  retryRunId?: number;
  providerOverride?: SerpProvider;
  now?: Date;
  delayFn?: (ms: number) => Promise<void>;
  concurrency?: number;
}

export interface RunBusinessCheckResult {
  run: CheckRunRecord;
  errors: CheckRunErrorRecord[];
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runBusinessCheck(
  db: Database.Database,
  businessId: number,
  opts: RunBusinessCheckOptions = {},
): Promise<RunBusinessCheckResult> {
  const business = getBusiness(db, businessId);
  if (!business) {
    throw new Error("Business not found.");
  }

  const settings = getAllSettings(db);
  const provider =
    opts.providerOverride ?? resolveActiveProvider(settings).provider;

  if (!provider.isConfigured()) {
    throw new SerpProviderError(
      `${provider.label} credentials are not configured in environment variables.`,
      { code: "UNCONFIGURED", retryable: false },
    );
  }

  const now = opts.now ?? new Date();
  const capUsd = Number(settings.monthly_spend_cap_usd || "25");
  if (provider.id !== "demo" && Number.isFinite(capUsd) && capUsd > 0) {
    const mtd = getMonthToDateSpendUsd(db, now);
    if (mtd >= capUsd) {
      throw new SpendCapExceededError(mtd, capUsd);
    }
  }

  let keywords = listKeywords(db, businessId, { activeOnly: true });
  if (opts.retryRunId) {
    const failedRows = db
      .prepare(
        `SELECT DISTINCT keyword_id FROM check_run_errors
         WHERE check_run_id = ? AND keyword_id IS NOT NULL`,
      )
      .all(opts.retryRunId) as Array<{ keyword_id: number }>;
    const failedIds = new Set(failedRows.map((r) => r.keyword_id));
    keywords = keywords.filter((k) => failedIds.has(k.id));
  } else if (opts.keywordIds && opts.keywordIds.length > 0) {
    const targetSet = new Set(opts.keywordIds);
    keywords = keywords.filter((k) => targetSet.has(k.id));
  }

  const competitors = listCompetitors(db, businessId);
  const startedAt = now.toISOString();

  const runId = Number(
    db
      .prepare(
        `INSERT INTO check_runs (
           business_id, trigger, provider, status,
           total_keywords, completed_keywords, failed_keywords,
           estimated_cost_usd, started_at
         ) VALUES (?, ?, ?, 'running', ?, 0, 0, 0, ?)`,
      )
      .run(
        businessId,
        opts.trigger ?? "manual",
        provider.id,
        keywords.length,
        startedAt,
      ).lastInsertRowid,
  );

  if (keywords.length === 0) {
    const finishedAt = (opts.now ?? new Date()).toISOString();
    db.prepare(
      `UPDATE check_runs SET status = 'completed', finished_at = ? WHERE id = ?`,
    ).run(finishedAt, runId);
    const runRow = db
      .prepare("SELECT * FROM check_runs WHERE id = ?")
      .get(runId) as Record<string, unknown>;
    return {
      run: {
        id: Number(runRow.id),
        businessId: businessId,
        trigger: opts.trigger ?? "manual",
        provider: provider.id,
        status: "completed",
        totalKeywords: 0,
        completedKeywords: 0,
        failedKeywords: 0,
        estimatedCostUsd: 0,
        errorSummary: null,
        startedAt,
        finishedAt,
      },
      errors: [],
    };
  }

  const organicDepth =
    provider.id === "serper"
      ? Number(settings.serper_organic_depth || "30")
      : 100;

  const demoHints = {
    domains: [
      business.normalizedDomain,
      ...competitors.map((c) => c.normalizedDomain || "").filter(Boolean),
    ],
    names: [
      business.gbpName || business.name,
      ...competitors.map((c) => c.gbpName || c.name),
    ],
  };

  // Deduplicate identical queries within a single check run
  const queryGroups = new Map<string, KeywordRecord[]>();
  for (const kw of keywords) {
    const key = buildQueryKey({
      term: kw.term,
      location: kw.location,
      countryCode: kw.countryCode,
      languageCode: kw.languageCode,
      device: kw.device,
    });
    const list = queryGroups.get(key) ?? [];
    list.push(kw);
    queryGroups.set(key, list);
  }

  const delayFn = opts.delayFn ?? defaultDelay;
  const concurrency = opts.concurrency ?? 3;

  const insertSnapshot = db.prepare(
    `INSERT INTO serp_snapshots (
       check_run_id, keyword_id, query_key, term, location,
       country_code, language_code, device, search_type, provider,
       entries_json, local_pack_json, cost_usd, fetched_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const insertRank = db.prepare(
    `INSERT INTO rank_history (
       business_id, subject_type, competitor_id, keyword_id, check_run_id,
       organic_snapshot_id, maps_snapshot_id,
       organic_rank, organic_url, local_pack_rank,
       maps_rank, maps_rating, maps_review_count, checked_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(business_id, subject_type, COALESCE(competitor_id, 0), keyword_id, check_run_id)
     DO UPDATE SET
       organic_snapshot_id = excluded.organic_snapshot_id,
       maps_snapshot_id = excluded.maps_snapshot_id,
       organic_rank = excluded.organic_rank,
       organic_url = excluded.organic_url,
       local_pack_rank = excluded.local_pack_rank,
       maps_rank = excluded.maps_rank,
       maps_rating = excluded.maps_rating,
       maps_review_count = excluded.maps_review_count,
       checked_at = excluded.checked_at`,
  );

  const insertError = db.prepare(
    `INSERT INTO check_run_errors (
       check_run_id, keyword_id, term, search_type, error_message, created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  );

  let totalCostUsd = 0;
  let completedKeywords = 0;
  let failedKeywords = 0;
  const recordedErrors: CheckRunErrorRecord[] = [];

  const groups = Array.from(queryGroups.entries());

  await runWithConcurrency(groups, concurrency, async ([queryKey, groupKws]) => {
    const primary = groupKws[0];
    const query: SerpQuery = {
      term: primary.term,
      location: primary.location,
      countryCode: primary.countryCode,
      languageCode: primary.languageCode,
      device: primary.device,
      organicDepth,
      demoHints,
    };

    const [orgSettled, mapsSettled] = await Promise.allSettled([
      withRetries(() => provider.fetchOrganic(query), delayFn),
      withRetries(() => provider.fetchMaps(query), delayFn),
    ]);

    const fetchedAt = (opts.now ?? new Date()).toISOString();
    const orgResult: OrganicSerpResult | null =
      orgSettled.status === "fulfilled" ? orgSettled.value : null;
    const mapsResult: MapsSerpResult | null =
      mapsSettled.status === "fulfilled" ? mapsSettled.value : null;

    if (orgResult) totalCostUsd += orgResult.costUsd;
    if (mapsResult) totalCostUsd += mapsResult.costUsd;

    const persistTx = db.transaction(() => {
      for (let i = 0; i < groupKws.length; i++) {
        const kw = groupKws[i];
        const shareCost = i === 0;

        let orgSnapId: number | null = null;
        let mapsSnapId: number | null = null;

        if (orgResult) {
          orgSnapId = Number(
            insertSnapshot.run(
              runId,
              kw.id,
              queryKey,
              kw.term,
              kw.location,
              kw.countryCode,
              kw.languageCode,
              kw.device,
              "organic",
              provider.id,
              JSON.stringify(orgResult.organicEntries),
              JSON.stringify(orgResult.localPackEntries),
              shareCost ? orgResult.costUsd : 0,
              fetchedAt,
            ).lastInsertRowid,
          );
        } else if (orgSettled.status === "rejected") {
          const msg =
            orgSettled.reason instanceof Error
              ? orgSettled.reason.message
              : String(orgSettled.reason);
          const errId = Number(
            insertError.run(runId, kw.id, kw.term, "organic", msg, fetchedAt)
              .lastInsertRowid,
          );
          recordedErrors.push({
            id: errId,
            checkRunId: runId,
            keywordId: kw.id,
            term: kw.term,
            searchType: "organic",
            errorMessage: msg,
            createdAt: fetchedAt,
          });
        }

        if (mapsResult) {
          mapsSnapId = Number(
            insertSnapshot.run(
              runId,
              kw.id,
              queryKey,
              kw.term,
              kw.location,
              kw.countryCode,
              kw.languageCode,
              kw.device,
              "maps",
              provider.id,
              JSON.stringify(mapsResult.mapsEntries),
              "[]",
              shareCost ? mapsResult.costUsd : 0,
              fetchedAt,
            ).lastInsertRowid,
          );
        } else if (mapsSettled.status === "rejected") {
          const msg =
            mapsSettled.reason instanceof Error
              ? mapsSettled.reason.message
              : String(mapsSettled.reason);
          const errId = Number(
            insertError.run(runId, kw.id, kw.term, "maps", msg, fetchedAt)
              .lastInsertRowid,
          );
          recordedErrors.push({
            id: errId,
            checkRunId: runId,
            keywordId: kw.id,
            term: kw.term,
            searchType: "maps",
            errorMessage: msg,
            createdAt: fetchedAt,
          });
        }

        if (!orgResult && !mapsResult) {
          failedKeywords++;
          continue;
        }

        // Persist self rank row
        persistSubjectMatch(insertRank, {
          businessId,
          subjectType: "self",
          competitorId: null,
          target: {
            name: business.name,
            domain: business.domain,
            normalizedDomain: business.normalizedDomain,
            gbpName: business.gbpName,
            placeId: business.placeId,
          },
          keywordId: kw.id,
          runId,
          orgSnapId,
          mapsSnapId,
          orgResult,
          mapsResult,
          checkedAt: fetchedAt,
        });

        // Persist all competitor rank rows from the same snapshot (zero extra API cost)
        for (const comp of competitors) {
          persistSubjectMatch(insertRank, {
            businessId,
            subjectType: "competitor",
            competitorId: comp.id,
            target: {
              name: comp.name,
              domain: comp.domain,
              normalizedDomain: comp.normalizedDomain,
              gbpName: comp.gbpName,
              placeId: comp.placeId,
            },
            keywordId: kw.id,
            runId,
            orgSnapId,
            mapsSnapId,
            orgResult,
            mapsResult,
            checkedAt: fetchedAt,
          });
        }

        if (orgResult && mapsResult) {
          completedKeywords++;
        } else {
          // One side succeeded, one side failed -> partial keyword
          completedKeywords++;
          failedKeywords++;
        }
      }
    });

    persistTx();
  });

  let status: CheckRunRecord["status"];
  if (recordedErrors.length === 0) {
    status = "completed";
  } else if (completedKeywords > 0) {
    status = "partial";
  } else {
    status = "failed";
  }

  const errorSummary =
    recordedErrors.length > 0
      ? `${recordedErrors.length} error(s): ${recordedErrors[0].errorMessage}`
      : null;

  const finishedAt = (opts.now ?? new Date()).toISOString();
  db.prepare(
    `UPDATE check_runs SET
       status = ?,
       completed_keywords = ?,
       failed_keywords = ?,
       estimated_cost_usd = ?,
       error_summary = ?,
       finished_at = ?
     WHERE id = ?`,
  ).run(
    status,
    completedKeywords,
    failedKeywords,
    Number(totalCostUsd.toFixed(6)),
    errorSummary,
    finishedAt,
    runId,
  );

  return {
    run: {
      id: runId,
      businessId,
      trigger: opts.trigger ?? "manual",
      provider: provider.id,
      status,
      totalKeywords: keywords.length,
      completedKeywords,
      failedKeywords,
      estimatedCostUsd: Number(totalCostUsd.toFixed(6)),
      errorSummary,
      startedAt,
      finishedAt,
    },
    errors: recordedErrors,
  };
}

function persistSubjectMatch(
  stmt: Database.Statement,
  params: {
    businessId: number;
    subjectType: "self" | "competitor";
    competitorId: number | null;
    target: {
      name: string;
      domain: string | null;
      normalizedDomain: string | null;
      gbpName: string | null;
      placeId: string | null;
    };
    keywordId: number;
    runId: number;
    orgSnapId: number | null;
    mapsSnapId: number | null;
    orgResult: OrganicSerpResult | null;
    mapsResult: MapsSerpResult | null;
    checkedAt: string;
  },
) {
  const orgMatch =
    params.orgResult && params.target.normalizedDomain
      ? matchOrganic(params.orgResult.organicEntries, params.target.normalizedDomain)
      : null;
  const localPackMatch = params.orgResult
    ? matchMaps(params.orgResult.localPackEntries, params.target)
    : null;
  const mapsMatch = params.mapsResult
    ? matchMaps(params.mapsResult.mapsEntries, params.target)
    : null;

  stmt.run(
    params.businessId,
    params.subjectType,
    params.competitorId,
    params.keywordId,
    params.runId,
    params.orgSnapId,
    params.mapsSnapId,
    orgMatch?.rank ?? null,
    orgMatch?.url ?? null,
    localPackMatch?.rank ?? null,
    mapsMatch?.rank ?? null,
    mapsMatch?.rating ?? localPackMatch?.rating ?? null,
    mapsMatch?.reviewCount ?? localPackMatch?.reviewCount ?? null,
    params.checkedAt,
  );
}

export interface QuickLookupInput {
  businessName: string;
  domain: string;
  gbpName?: string;
  location: string;
  countryCode?: string;
  languageCode?: string;
  device?: DeviceType;
  terms: string[];
}

export interface QuickLookupKeywordResult {
  term: string;
  organicRank: number | null;
  organicUrl: string | null;
  localPackRank: number | null;
  mapsRank: number | null;
  mapsRating: number | null;
  mapsReviewCount: number | null;
  organicEntries: OrganicEntry[];
  localPackEntries: MapsEntry[];
  mapsEntries: MapsEntry[];
  organicError?: string;
  mapsError?: string;
  costUsd: number;
}

export interface DiscoveredRival {
  name: string;
  domain: string | null;
  placeId: string | null;
  appearances: number;
  bestOrganicRank: number | null;
  bestMapsRank: number | null;
  rating: number | null;
  reviewCount: number | null;
}

export interface QuickLookupResult {
  provider: ProviderId;
  checkedAt: string;
  totalCostUsd: number;
  businessName: string;
  domain: string;
  normalizedDomain: string;
  gbpName: string | null;
  location: string;
  countryCode: string;
  languageCode: string;
  device: DeviceType;
  results: QuickLookupKeywordResult[];
  discoveredRivals: DiscoveredRival[];
}

export async function runQuickLookup(
  db: Database.Database,
  input: QuickLookupInput,
  opts: { providerOverride?: SerpProvider; now?: Date; delayFn?: (ms: number) => Promise<void> } = {},
): Promise<QuickLookupResult> {
  const normalizedDomain = normalizeDomain(input.domain);
  if (!normalizedDomain) {
    throw new Error("Please enter a valid website domain (e.g. example.ie).");
  }

  const cleanTerms = Array.from(
    new Set(
      input.terms
        .map((t) => t.trim().replace(/\s+/g, " "))
        .filter(Boolean),
    ),
  ).slice(0, 10);

  if (cleanTerms.length === 0) {
    throw new Error("Enter at least one keyword to check.");
  }

  const settings = getAllSettings(db);
  const provider =
    opts.providerOverride ?? resolveActiveProvider(settings).provider;

  if (!provider.isConfigured()) {
    throw new SerpProviderError(
      `${provider.label} credentials are not configured in environment variables.`,
      { code: "UNCONFIGURED", retryable: false },
    );
  }

  const now = opts.now ?? new Date();
  const capUsd = Number(settings.monthly_spend_cap_usd || "25");
  if (provider.id !== "demo" && Number.isFinite(capUsd) && capUsd > 0) {
    const mtd = getMonthToDateSpendUsd(db, now);
    if (mtd >= capUsd) {
      throw new SpendCapExceededError(mtd, capUsd);
    }
  }

  const countryCode = (input.countryCode || "IE").trim().toUpperCase();
  const languageCode = (input.languageCode || "en").trim().toLowerCase();
  const device: DeviceType = input.device || "desktop";
  const organicDepth =
    provider.id === "serper"
      ? Number(settings.serper_organic_depth || "30")
      : 100;
  const delayFn = opts.delayFn ?? defaultDelay;

  const target = {
    name: input.businessName.trim(),
    domain: input.domain.trim(),
    normalizedDomain,
    gbpName: input.gbpName?.trim() || null,
    placeId: null,
  };

  const results = await runWithConcurrency(cleanTerms, 3, async (term) => {
    const query: SerpQuery = {
      term,
      location: input.location.trim(),
      countryCode,
      languageCode,
      device,
      organicDepth,
      demoHints: {
        domains: [normalizedDomain],
        names: [target.gbpName || target.name],
      },
    };

    const [orgSettled, mapsSettled] = await Promise.allSettled([
      withRetries(() => provider.fetchOrganic(query), delayFn),
      withRetries(() => provider.fetchMaps(query), delayFn),
    ]);

    const orgRes = orgSettled.status === "fulfilled" ? orgSettled.value : null;
    const mapsRes = mapsSettled.status === "fulfilled" ? mapsSettled.value : null;

    const orgMatch = orgRes ? matchOrganic(orgRes.organicEntries, normalizedDomain) : null;
    const lpMatch = orgRes ? matchMaps(orgRes.localPackEntries, target) : null;
    const mapsMatch = mapsRes ? matchMaps(mapsRes.mapsEntries, target) : null;

    return {
      term,
      organicRank: orgMatch?.rank ?? null,
      organicUrl: orgMatch?.url ?? null,
      localPackRank: lpMatch?.rank ?? null,
      mapsRank: mapsMatch?.rank ?? null,
      mapsRating: mapsMatch?.rating ?? lpMatch?.rating ?? null,
      mapsReviewCount: mapsMatch?.reviewCount ?? lpMatch?.reviewCount ?? null,
      organicEntries: orgRes?.organicEntries ?? [],
      localPackEntries: orgRes?.localPackEntries ?? [],
      mapsEntries: mapsRes?.mapsEntries ?? [],
      organicError:
        orgSettled.status === "rejected"
          ? orgSettled.reason instanceof Error
            ? orgSettled.reason.message
            : String(orgSettled.reason)
          : undefined,
      mapsError:
        mapsSettled.status === "rejected"
          ? mapsSettled.reason instanceof Error
            ? mapsSettled.reason.message
            : String(mapsSettled.reason)
          : undefined,
      costUsd: Number(((orgRes?.costUsd ?? 0) + (mapsRes?.costUsd ?? 0)).toFixed(6)),
    };
  });

  const totalCostUsd = Number(
    results.reduce((acc, r) => acc + r.costUsd, 0).toFixed(6),
  );

  // Record quick lookup spend in check_runs so monthly budget accounting stays exact
  if (totalCostUsd > 0) {
    const ts = now.toISOString();
    db.prepare(
      `INSERT INTO check_runs (
         business_id, trigger, provider, status,
         total_keywords, completed_keywords, failed_keywords,
         estimated_cost_usd, started_at, finished_at
       ) VALUES (NULL, 'quick_lookup', ?, 'completed', ?, ?, 0, ?, ?, ?)`,
    ).run(provider.id, cleanTerms.length, cleanTerms.length, totalCostUsd, ts, ts);
  }

  // Aggregate top rivals spotted across Maps and top-10 Organic
  const rivalMap = new Map<string, DiscoveredRival>();
  for (const res of results) {
    for (const m of res.mapsEntries.slice(0, 10)) {
      if (m.isSponsored) continue;
      const dom = m.domain ? normalizeDomain(m.domain) : null;
      if (dom && dom === normalizedDomain) continue;
      if (m.title.toLowerCase() === target.name.toLowerCase()) continue;
      const key = dom || m.placeId || m.title.toLowerCase();
      const existing = rivalMap.get(key) ?? {
        name: m.title,
        domain: dom,
        placeId: m.placeId || m.cid || null,
        appearances: 0,
        bestOrganicRank: null,
        bestMapsRank: null,
        rating: m.rating ?? null,
        reviewCount: m.reviewCount ?? null,
      };
      existing.appearances++;
      if (existing.bestMapsRank === null || m.rank < existing.bestMapsRank) {
        existing.bestMapsRank = m.rank;
      }
      if (!existing.domain && dom) existing.domain = dom;
      if (!existing.placeId && (m.placeId || m.cid)) {
        existing.placeId = m.placeId || m.cid || null;
      }
      rivalMap.set(key, existing);
    }

    for (const o of res.organicEntries.slice(0, 10)) {
      if (o.isSponsored) continue;
      const dom = normalizeDomain(o.domain || o.url);
      if (!dom || dom === normalizedDomain) continue;
      const existing = rivalMap.get(dom);
      if (existing) {
        if (existing.bestOrganicRank === null || o.rank < existing.bestOrganicRank) {
          existing.bestOrganicRank = o.rank;
        }
      }
    }
  }

  const discoveredRivals = Array.from(rivalMap.values())
    .sort((a, b) => {
      if (b.appearances !== a.appearances) return b.appearances - a.appearances;
      return (a.bestMapsRank ?? 99) - (b.bestMapsRank ?? 99);
    })
    .slice(0, 8);

  return {
    provider: provider.id,
    checkedAt: now.toISOString(),
    totalCostUsd,
    businessName: target.name,
    domain: target.domain,
    normalizedDomain,
    gbpName: target.gbpName,
    location: input.location.trim(),
    countryCode,
    languageCode,
    device,
    results,
    discoveredRivals,
  };
}

export function saveQuickLookupAsBusiness(
  db: Database.Database,
  payload: QuickLookupResult,
): { business: BusinessRecord; keywordsAdded: number } {
  const tx = db.transaction(() => {
    const business = createBusiness(db, {
      name: payload.businessName,
      domain: payload.domain,
      gbpName: payload.gbpName,
      defaultLocation: payload.location,
      countryCode: payload.countryCode,
      languageCode: payload.languageCode,
    });

    const { added } = addKeywordsBulk(db, business.id, {
      terms: payload.results.map((r) => r.term),
      location: payload.location,
      countryCode: payload.countryCode,
      languageCode: payload.languageCode,
      device: payload.device,
    });

    const kwByTerm = new Map(added.map((k) => [k.term.toLowerCase(), k]));

    const runId = Number(
      db
        .prepare(
          `INSERT INTO check_runs (
             business_id, trigger, provider, status,
             total_keywords, completed_keywords, failed_keywords,
             estimated_cost_usd, started_at, finished_at
           ) VALUES (?, 'quick_lookup', ?, 'completed', ?, ?, 0, 0, ?, ?)`,
        )
        .run(
          business.id,
          payload.provider,
          added.length,
          added.length,
          payload.checkedAt,
          payload.checkedAt,
        ).lastInsertRowid,
    );

    const insertSnapshot = db.prepare(
      `INSERT INTO serp_snapshots (
         check_run_id, keyword_id, query_key, term, location,
         country_code, language_code, device, search_type, provider,
         entries_json, local_pack_json, cost_usd, fetched_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    );

    const insertRank = db.prepare(
      `INSERT INTO rank_history (
         business_id, subject_type, competitor_id, keyword_id, check_run_id,
         organic_snapshot_id, maps_snapshot_id,
         organic_rank, organic_url, local_pack_rank,
         maps_rank, maps_rating, maps_review_count, checked_at
       ) VALUES (?, 'self', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const r of payload.results) {
      const kw = kwByTerm.get(r.term.toLowerCase());
      if (!kw) continue;
      const qKey = buildQueryKey({
        term: kw.term,
        location: kw.location,
        countryCode: kw.countryCode,
        languageCode: kw.languageCode,
        device: kw.device,
      });

      const orgSnapId = !r.organicError
        ? Number(
            insertSnapshot.run(
              runId,
              kw.id,
              qKey,
              kw.term,
              kw.location,
              kw.countryCode,
              kw.languageCode,
              kw.device,
              "organic",
              payload.provider,
              JSON.stringify(r.organicEntries),
              JSON.stringify(r.localPackEntries),
              payload.checkedAt,
            ).lastInsertRowid,
          )
        : null;

      const mapsSnapId = !r.mapsError
        ? Number(
            insertSnapshot.run(
              runId,
              kw.id,
              qKey,
              kw.term,
              kw.location,
              kw.countryCode,
              kw.languageCode,
              kw.device,
              "maps",
              payload.provider,
              JSON.stringify(r.mapsEntries),
              "[]",
              payload.checkedAt,
            ).lastInsertRowid,
          )
        : null;

      insertRank.run(
        business.id,
        kw.id,
        runId,
        orgSnapId,
        mapsSnapId,
        r.organicRank,
        r.organicUrl,
        r.localPackRank,
        r.mapsRank,
        r.mapsRating,
        r.mapsReviewCount,
        payload.checkedAt,
      );
    }

    return { business, keywordsAdded: added.length };
  });

  return tx();
}
