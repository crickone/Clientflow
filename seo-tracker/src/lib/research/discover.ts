import type Database from "better-sqlite3";
import { fetchDataForSeoSearchVolumes } from "@/lib/serp/dataforseo";
import { resolveActiveProvider } from "@/lib/serp/registry";
import {
  SerpProviderError,
  type KeywordVolumeBatchResult,
  type OrganicSerpResult,
  type SerpProvider,
} from "@/lib/serp/types";
import { SpendCapExceededError } from "@/lib/tracker/runner";
import {
  getAllSettings,
  getBusiness,
  getMonthToDateSpendUsd,
  listCompetitors,
} from "@/lib/tracker/store";
import { buildPageBlueprint } from "./blueprint";
import { classifyKeyword, normalizeKeywordTerm } from "./classifier";
import { clusterKeywords } from "./cluster";
import {
  auditSerpOpportunity,
  computeDemandScore,
  computeOpportunityScore,
  type SerpAuditSummary,
} from "./scoring";
import {
  getResearchSessionDetail,
  type ResearchSessionDetail,
} from "./store";

export interface RunResearchInput {
  seeds: string[];
  location: string;
  countryCode?: string;
  languageCode?: string;
  businessId?: number | null;
  title?: string;
}

export interface RunResearchOptions {
  providerOverride?: SerpProvider;
  volumeFetcherOverride?: (
    keywords: string[],
    opts: { countryCode: string; languageCode: string },
  ) => Promise<KeywordVolumeBatchResult>;
  now?: Date;
}

interface CandidateAcc {
  term: string;
  normalizedTerm: string;
  source: "seed" | "autocomplete" | "related" | "paa";
  isSeed: boolean;
  autocompleteHits: number;
  bestAutocompletePos: number | null;
  inRelatedSearches: boolean;
  monthlyVolume: number | null;
  cpcUsd: number | null;
  competition: number | null;
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () =>
      worker(),
    ),
  );
  return out;
}

function titleCaseCluster(term: string): string {
  return term
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ""))
    .join(" ");
}

function buildExpansionQueries(seeds: string[], town: string): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (q: string) => {
    const clean = q.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) return;
    seen.add(key);
    queries.push(clean);
  };

  for (const seed of seeds) {
    const hasTown = seed.toLowerCase().includes(town.toLowerCase());
    const localized = hasTown ? seed : `${seed} ${town}`;
    add(localized);
    add(`best ${localized}`);
  }

  // Add high-intent modifier probes for the first 2 seeds (capped at 12 total autocomplete calls)
  for (const seed of seeds.slice(0, 2)) {
    const hasTown = seed.toLowerCase().includes(town.toLowerCase());
    const localized = hasTown ? seed : `${seed} ${town}`;
    add(`${localized} near`);
    add(`${localized} menu`);
    add(`${localized} open`);
  }

  return queries.slice(0, 12);
}

export async function runKeywordResearch(
  db: Database.Database,
  input: RunResearchInput,
  opts: RunResearchOptions = {},
): Promise<ResearchSessionDetail> {
  const cleanSeeds = Array.from(
    new Set(
      input.seeds
        .map((s) => s.trim().replace(/\s+/g, " "))
        .filter(Boolean),
    ),
  ).slice(0, 5);

  if (cleanSeeds.length === 0) {
    throw new Error("Enter at least one seed service or topic.");
  }

  const business = input.businessId ? getBusiness(db, input.businessId) : null;
  const location = (
    input.location?.trim() ||
    business?.defaultLocation ||
    "Dublin, Ireland"
  ).trim();
  const town = location.split(",")[0]?.trim() || location;
  const countryCode = (
    input.countryCode ||
    business?.countryCode ||
    "IE"
  )
    .trim()
    .toUpperCase();
  const languageCode = (
    input.languageCode ||
    business?.languageCode ||
    "en"
  )
    .trim()
    .toLowerCase();

  const settings = getAllSettings(db);
  const resolved = resolveActiveProvider(settings);
  const provider = opts.providerOverride ?? resolved.provider;

  if (!provider.isConfigured()) {
    throw new SerpProviderError(
      `${provider.label} credentials are not configured.`,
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

  const sessionTitle =
    input.title?.trim() ||
    `${cleanSeeds.slice(0, 3).map(titleCaseCluster).join(", ")} — ${town}`;

  const startedAt = now.toISOString();
  const sessionId = Number(
    db
      .prepare(
        `INSERT INTO research_sessions (
           business_id, title, seeds_json, location, country_code, language_code,
           provider, volume_source, estimated_cost_usd, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'autocomplete_signal', 0, 'running', ?)`,
      )
      .run(
        business?.id ?? null,
        sessionTitle,
        JSON.stringify(cleanSeeds),
        location,
        countryCode,
        languageCode,
        provider.id,
        startedAt,
      ).lastInsertRowid,
  );

  let totalCostUsd = 0;

  try {
    const candidates = new Map<string, CandidateAcc>();
    const upsertCandidate = (
      rawTerm: string,
      source: CandidateAcc["source"],
      meta: { isSeed?: boolean; acPos?: number; inRelated?: boolean } = {},
    ) => {
      const cleaned = rawTerm.trim().replace(/\s+/g, " ");
      const norm = normalizeKeywordTerm(cleaned);
      if (!norm || norm.length < 3) return;

      const existing = candidates.get(norm);
      if (!existing) {
        candidates.set(norm, {
          term: cleaned,
          normalizedTerm: norm,
          source,
          isSeed: Boolean(meta.isSeed),
          autocompleteHits: meta.acPos ? 1 : 0,
          bestAutocompletePos: meta.acPos ?? null,
          inRelatedSearches: Boolean(meta.inRelated),
          monthlyVolume: null,
          cpcUsd: null,
          competition: null,
        });
      } else {
        if (meta.isSeed) existing.isSeed = true;
        if (meta.inRelated) existing.inRelatedSearches = true;
        if (meta.acPos) {
          existing.autocompleteHits++;
          if (
            existing.bestAutocompletePos === null ||
            meta.acPos < existing.bestAutocompletePos
          ) {
            existing.bestAutocompletePos = meta.acPos;
          }
        }
      }
    };

    // Localized seed terms always included
    const localizedSeeds = cleanSeeds.map((seed) =>
      seed.toLowerCase().includes(town.toLowerCase()) ? seed : `${seed} ${town}`,
    );
    for (const ls of localizedSeeds) {
      upsertCandidate(ls, "seed", { isSeed: true });
    }

    // Step 1: Google Autocomplete expansion (bounded <= 12 calls)
    if (provider.fetchAutocomplete) {
      const prefixes = buildExpansionQueries(cleanSeeds, town);
      const acResults = await runPool(prefixes, 3, async (prefix) => {
        try {
          return await provider.fetchAutocomplete!({
            term: prefix,
            countryCode,
            languageCode,
          });
        } catch {
          return null;
        }
      });

      for (const res of acResults) {
        if (!res) continue;
        totalCostUsd += res.costUsd;
        res.suggestions.forEach((suggestion, idx) => {
          upsertCandidate(suggestion, "autocomplete", { acPos: idx + 1 });
        });
      }
    }

    // Step 2: Live SERP audit on localized seeds (max 5 calls, depth 10)
    // Harvests relatedSearches, peopleAlsoAsk, top-10 URLs, and local rival names!
    const serpByNormTerm = new Map<string, OrganicSerpResult>();
    const paaPool = new Set<string>();
    const discoveredRivalNames = new Set<string>();

    if (business) {
      for (const comp of listCompetitors(db, business.id)) {
        discoveredRivalNames.add(comp.name);
        if (comp.gbpName) discoveredRivalNames.add(comp.gbpName);
      }
    }

    const demoHints = business
      ? {
          domains: [business.normalizedDomain],
          names: [business.gbpName || business.name],
        }
      : undefined;

    await runPool(localizedSeeds, 3, async (seedTerm) => {
      try {
        const res = await provider.fetchOrganic({
          term: seedTerm,
          location,
          countryCode,
          languageCode,
          device: "desktop",
          organicDepth: 10,
          demoHints,
        });
        totalCostUsd += res.costUsd;
        serpByNormTerm.set(normalizeKeywordTerm(seedTerm), res);

        for (const rel of res.relatedSearches ?? []) {
          upsertCandidate(rel, "related", { inRelated: true });
        }
        for (const q of res.peopleAlsoAsk ?? []) {
          paaPool.add(q);
        }
        for (const lp of res.localPackEntries) {
          if (lp.title) discoveredRivalNames.add(lp.title);
        }
        for (const org of res.organicEntries.slice(0, 10)) {
          // Extract clean brand segment before separators like " | " or " - "
          const firstSeg = org.title.split(/\s+[|—–-]\s+/)[0]?.trim();
          if (firstSeg && firstSeg.length >= 3 && firstSeg.length <= 42) {
            discoveredRivalNames.add(firstSeg);
          }
        }
      } catch {
        // Keep moving if one seed SERP fails
      }
    });

    // Step 3: Optional DataForSEO exact monthly search volume enrichment (single batch call)
    let volumeSource: "dataforseo" | "autocomplete_signal" = "autocomplete_signal";
    const canFetchVolumes =
      Boolean(opts.volumeFetcherOverride) ||
      Boolean(
        process.env.DATAFORSEO_LOGIN?.trim() &&
          process.env.DATAFORSEO_PASSWORD?.trim(),
      );

    if (canFetchVolumes && candidates.size > 0) {
      try {
        const allTerms = Array.from(candidates.values()).map((c) => c.term);
        const volRes = opts.volumeFetcherOverride
          ? await opts.volumeFetcherOverride(allTerms, {
              countryCode,
              languageCode,
            })
          : await fetchDataForSeoSearchVolumes(allTerms, {
              countryCode,
              languageCode,
            });
        totalCostUsd += volRes.costUsd;
        if (volRes.entries.length > 0) {
          volumeSource = "dataforseo";
          for (const entry of volRes.entries) {
            const c = candidates.get(normalizeKeywordTerm(entry.term));
            if (c) {
              c.monthlyVolume = entry.monthlyVolume;
              c.cpcUsd = entry.cpcUsd;
              c.competition = entry.competition;
            }
          }
        }
      } catch {
        // Fail-soft: keep Google Demand Signal if volume enrichment fails
      }
    }

    // Step 4: Classify every candidate (filtering out wrong-town autocomplete drift + separating rival brands)
    const classifyCtx = {
      location,
      seeds: cleanSeeds,
      ownBusinessNames: business
        ? [business.name, business.gbpName || ""].filter(Boolean)
        : [],
      rivalNames: Array.from(discoveredRivalNames),
    };

    const classified = Array.from(candidates.values())
      .map((cand) => {
        const cls = classifyKeyword(cand.term, classifyCtx);
        if (cls.isWrongLocationDrift) return null;
        const demandScore = computeDemandScore({
          monthlyVolume: cand.monthlyVolume,
          autocompleteHits: cand.autocompleteHits,
          bestAutocompletePos: cand.bestAutocompletePos,
          inRelatedSearches: cand.inRelatedSearches,
          isSeed: cand.isSeed,
          intent: cls.intent,
        });
        return { ...cand, ...cls, demandScore };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    // Step 5: Initial Pass-1 clustering to identify top non-seed clusters needing SERP audit
    const nonRivals = classified.filter((c) => !c.isBrandedRival);
    const initialClusters = clusterKeywords(nonRivals, { location });

    const extraSerpTerms = initialClusters
      .map((c) => c.primaryKeyword)
      .filter((term) => !serpByNormTerm.has(normalizeKeywordTerm(term)))
      .slice(0, 4);

    if (extraSerpTerms.length > 0) {
      await runPool(extraSerpTerms, 3, async (term) => {
        try {
          const res = await provider.fetchOrganic({
            term,
            location,
            countryCode,
            languageCode,
            device: "desktop",
            organicDepth: 10,
            demoHints,
          });
          totalCostUsd += res.costUsd;
          serpByNormTerm.set(normalizeKeywordTerm(term), res);
          for (const q of res.peopleAlsoAsk ?? []) {
            paaPool.add(q);
          }
        } catch {
          // ignore individual SERP errors
        }
      });
    }

    // Step 6: Pass-2 clustering with live SERP URL overlap merge
    const serpUrlsByTerm = new Map<string, string[]>();
    for (const [normTerm, serp] of serpByNormTerm.entries()) {
      serpUrlsByTerm.set(
        normTerm,
        serp.organicEntries.slice(0, 10).map((e) => e.url),
      );
    }

    const finalClusters = clusterKeywords(nonRivals, {
      location,
      serpUrlsByTerm,
    });

    // Step 7: Score clusters, build copy-ready SEO page blueprints, and persist atomically
    const finishedAt = (opts.now ?? new Date()).toISOString();

    const insertCluster = db.prepare(
      `INSERT INTO research_clusters (
         session_id, title, primary_keyword, slug, intent, keyword_count,
         demand_score, total_monthly_volume, difficulty_score, opportunity_score,
         weak_serp_signals_json, top_competitors_json, paa_questions_json,
         business_current_rank, business_ranking_url, gap_status,
         blueprint_json, build_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?)`,
    );

    const insertKeyword = db.prepare(
      `INSERT OR IGNORE INTO research_keywords (
         session_id, cluster_id, term, normalized_term, source, intent,
         is_branded_rival, autocomplete_hits, best_autocomplete_pos,
         demand_score, monthly_volume, cpc_usd, competition,
         opportunity_score, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const allPaa = Array.from(paaPool);

    const persistTx = db.transaction(() => {
      const clusterMetaByTerm = new Map<
        string,
        { clusterId: number; opportunityScore: number }
      >();

      for (const cl of finalClusters) {
        const primaryNorm = normalizeKeywordTerm(cl.primaryKeyword);
        const serp =
          serpByNormTerm.get(primaryNorm) ??
          cl.keywords
            .map((k) => serpByNormTerm.get(k.normalizedTerm))
            .find(Boolean) ??
          null;

        const audit: SerpAuditSummary = serp
          ? auditSerpOpportunity(serp.organicEntries, {
              keyword: cl.primaryKeyword,
              location,
              businessDomain: business?.normalizedDomain ?? null,
            })
          : {
              difficultyScore: 50,
              weakSignals: [],
              topCompetitors: [],
              businessCurrentRank: null,
              businessRankingUrl: null,
              gapStatus: business ? "content_gap" : "unlinked",
            };

        const topDemand = cl.keywords[0]?.demandScore ?? 40;
        const volumes = cl.keywords
          .map((k) => k.monthlyVolume)
          .filter((v): v is number => typeof v === "number" && v >= 0);
        const totalMonthlyVolume =
          volumes.length > 0 ? volumes.reduce((a, b) => a + b, 0) : null;

        const opportunityScore = computeOpportunityScore({
          demandScore: topDemand,
          difficultyScore: audit.difficultyScore,
          gapStatus: audit.gapStatus,
          keywordCount: cl.keywords.length,
        });

        const clusterPaa = [
          ...(serp?.peopleAlsoAsk ?? []),
          ...allPaa.filter((q) =>
            cl.stem
              .split(" ")
              .some((tok) => tok.length >= 3 && q.toLowerCase().includes(tok)),
          ),
        ];

        const blueprint = buildPageBlueprint({
          primaryKeyword: cl.primaryKeyword,
          secondaryKeywords: cl.keywords.map((k) => k.term),
          location,
          businessName: business?.name ?? null,
          businessDomain: business?.domain ?? null,
          intent: cl.intent,
          paaQuestions: Array.from(new Set(clusterPaa)).slice(0, 5),
          weakSignals: audit.weakSignals,
        });

        const clusterTitle = blueprint.h1;
        const clusterId = Number(
          insertCluster.run(
            sessionId,
            clusterTitle,
            cl.primaryKeyword,
            blueprint.slug,
            cl.intent,
            cl.keywords.length,
            topDemand,
            totalMonthlyVolume,
            audit.difficultyScore,
            opportunityScore,
            JSON.stringify(audit.weakSignals),
            JSON.stringify(audit.topCompetitors),
            JSON.stringify(blueprint.faqs),
            audit.businessCurrentRank,
            audit.businessRankingUrl,
            audit.gapStatus,
            JSON.stringify(blueprint),
            finishedAt,
            finishedAt,
          ).lastInsertRowid,
        );

        for (const kw of cl.keywords) {
          clusterMetaByTerm.set(kw.normalizedTerm, {
            clusterId,
            opportunityScore,
          });
        }
      }

      for (const item of classified) {
        const meta = clusterMetaByTerm.get(item.normalizedTerm);
        insertKeyword.run(
          sessionId,
          item.isBrandedRival ? null : meta?.clusterId ?? null,
          item.term,
          item.normalizedTerm,
          item.source,
          item.intent,
          item.isBrandedRival ? 1 : 0,
          item.autocompleteHits,
          item.bestAutocompletePos,
          item.demandScore,
          item.monthlyVolume,
          item.cpcUsd,
          item.competition,
          item.isBrandedRival ? 0 : meta?.opportunityScore ?? item.demandScore,
          finishedAt,
        );
      }

      db.prepare(
        `UPDATE research_sessions SET
           volume_source = ?,
           estimated_cost_usd = ?,
           status = 'completed',
           finished_at = ?
         WHERE id = ?`,
      ).run(
        volumeSource,
        Number(totalCostUsd.toFixed(6)),
        finishedAt,
        sessionId,
      );
    });

    persistTx();

    return getResearchSessionDetail(db, sessionId)!;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(
      `UPDATE research_sessions SET
         status = 'failed',
         error_message = ?,
         estimated_cost_usd = ?,
         finished_at = ?
       WHERE id = ?`,
    ).run(msg, Number(totalCostUsd.toFixed(6)), new Date().toISOString(), sessionId);
    throw err;
  }
}
