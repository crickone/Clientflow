import type { OrganicEntry } from "@/lib/serp/types";
import { matchOrganic, normalizeDomain } from "@/lib/tracker/matcher";
import { normalizeKeywordTerm, type ResearchIntent } from "./classifier";

export type GapStatus =
  | "content_gap"
  | "page_2_plus"
  | "top_10"
  | "top_3"
  | "unlinked";

export interface TopCompetitorSnap {
  rank: number;
  domain: string;
  title: string;
  url: string;
  isWeak: boolean;
  weakReason?: string;
}

export interface SerpAuditSummary {
  difficultyScore: number;
  weakSignals: string[];
  topCompetitors: TopCompetitorSnap[];
  businessCurrentRank: number | null;
  businessRankingUrl: string | null;
  gapStatus: GapStatus;
}

const SOCIAL_DOMAINS = new Set([
  "facebook.com",
  "m.facebook.com",
  "instagram.com",
  "tiktok.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "youtube.com",
  "pinterest.com",
]);

const FORUM_DOMAINS = new Set([
  "reddit.com",
  "boards.ie",
  "quora.com",
]);

const DIRECTORY_DOMAINS = new Set([
  "tripadvisor.ie",
  "tripadvisor.com",
  "tripadvisor.co.uk",
  "yelp.ie",
  "yelp.com",
  "goldenpages.ie",
  "restaurantguru.com",
  "menupix.com",
  "discoverireland.ie",
  "whatclinic.com",
  "trustpilot.com",
  "foursquare.com",
  "wanderlog.com",
  "sluurpy.com",
  "just-eat.ie",
  "deliveroo.ie",
  "treatwell.ie",
  "fresha.com",
  "mindbodyonline.com",
  "oplace.me",
  "cybo.com",
  "cylex.ie",
  "yell.com",
]);

function classifyWeakDomain(domain: string): string | null {
  const d = normalizeDomain(domain);
  if (!d) return null;
  for (const s of SOCIAL_DOMAINS) {
    if (d === s || d.endsWith(`.${s}`)) return `Social profile (${s})`;
  }
  for (const f of FORUM_DOMAINS) {
    if (d === f || d.endsWith(`.${f}`)) return `Forum thread (${f})`;
  }
  for (const dir of DIRECTORY_DOMAINS) {
    if (d === dir || d.endsWith(`.${dir}`)) return `Directory (${dir})`;
  }
  return null;
}

export function computeDemandScore(input: {
  monthlyVolume?: number | null;
  autocompleteHits: number;
  bestAutocompletePos: number | null;
  inRelatedSearches: boolean;
  isSeed: boolean;
  intent: ResearchIntent;
}): number {
  // When DataForSEO exact monthly search volume is available, use log-calibrated local scale
  if (
    typeof input.monthlyVolume === "number" &&
    Number.isFinite(input.monthlyVolume) &&
    input.monthlyVolume > 0
  ) {
    // Local town scale: 10/mo ~ 32, 50/mo ~ 52, 200/mo ~ 70, 1000/mo ~ 88, 5000+/mo ~ 100
    const logScore = Math.round(18 + Math.log10(input.monthlyVolume) * 23);
    const acBonus = Math.min(8, input.autocompleteHits * 3);
    return Math.max(15, Math.min(100, logScore + acBonus));
  }

  // Transparent Google Demand Signal (Serper autocomplete + related searches prominence)
  let score = 20;
  if (input.isSeed) score += 18;
  score += Math.min(28, input.autocompleteHits * 10);

  if (input.bestAutocompletePos !== null) {
    if (input.bestAutocompletePos === 1) score += 24;
    else if (input.bestAutocompletePos <= 3) score += 19;
    else if (input.bestAutocompletePos <= 6) score += 13;
    else score += 7;
  }

  if (input.inRelatedSearches) score += 12;
  if (input.intent === "transactional" || input.intent === "local_commercial") {
    score += 5;
  }

  return Math.max(10, Math.min(100, Math.round(score)));
}

export function auditSerpOpportunity(
  entries: OrganicEntry[],
  opts: {
    keyword: string;
    location: string;
    businessDomain?: string | null;
  },
): SerpAuditSummary {
  const nonSponsored = entries
    .filter((e) => !e.isSponsored)
    .sort((a, b) => a.rank - b.rank);
  const top10 = nonSponsored.slice(0, 10);

  const kwTokens = normalizeKeywordTerm(opts.keyword)
    .split(" ")
    .filter((t) => t.length >= 3);

  let weakPoints = 0;
  let strongDedicatedCount = 0;
  const weakSignals: string[] = [];

  const topCompetitors: TopCompetitorSnap[] = top10.slice(0, 6).map((entry) => {
    const weakReason = classifyWeakDomain(entry.domain || entry.url);
    if (weakReason) {
      weakPoints += entry.rank <= 3 ? 11 : entry.rank <= 5 ? 8 : 5;
      if (weakSignals.length < 4) {
        weakSignals.push(`${weakReason} at #${entry.rank}`);
      }
      return {
        rank: entry.rank,
        domain: normalizeDomain(entry.domain || entry.url),
        title: entry.title,
        url: entry.url,
        isWeak: true,
        weakReason,
      };
    }

    const titleNorm = normalizeKeywordTerm(entry.title);
    const matchesKeyword =
      kwTokens.length > 0 &&
      kwTokens.filter((t) => titleNorm.includes(t)).length >=
        Math.ceil(kwTokens.length * 0.6);
    if (matchesKeyword) {
      strongDedicatedCount++;
    } else if (entry.rank <= 5 && weakSignals.length < 4) {
      weakSignals.push(`Weak title relevance at #${entry.rank} (${normalizeDomain(entry.domain || entry.url)})`);
      weakPoints += 4;
    }

    return {
      rank: entry.rank,
      domain: normalizeDomain(entry.domain || entry.url),
      title: entry.title,
      url: entry.url,
      isWeak: false,
    };
  });

  // Also scan ranks 7..10 for weak social/directory presence
  for (const entry of top10.slice(6)) {
    const weakReason = classifyWeakDomain(entry.domain || entry.url);
    if (weakReason) weakPoints += 4;
  }

  let difficultyScore = 58 + strongDedicatedCount * 6 - weakPoints;
  if (top10.length === 0) difficultyScore = 45;
  difficultyScore = Math.max(15, Math.min(92, Math.round(difficultyScore)));

  let businessCurrentRank: number | null = null;
  let businessRankingUrl: string | null = null;
  let gapStatus: GapStatus = "unlinked";

  if (opts.businessDomain && normalizeDomain(opts.businessDomain)) {
    const hit = matchOrganic(nonSponsored, opts.businessDomain);
    if (hit) {
      businessCurrentRank = hit.rank;
      businessRankingUrl = hit.url;
      if (hit.rank <= 3) gapStatus = "top_3";
      else if (hit.rank <= 10) gapStatus = "top_10";
      else gapStatus = "page_2_plus";
    } else {
      gapStatus = "content_gap";
    }
  }

  return {
    difficultyScore,
    weakSignals,
    topCompetitors,
    businessCurrentRank,
    businessRankingUrl,
    gapStatus,
  };
}

export function computeOpportunityScore(input: {
  demandScore: number;
  difficultyScore: number;
  gapStatus: GapStatus;
  keywordCount: number;
}): number {
  const ease = 100 - input.difficultyScore;
  const clusterBreadthBonus = Math.min(10, Math.max(0, (input.keywordCount - 1) * 2));
  const gapAdjustment =
    input.gapStatus === "content_gap"
      ? 10
      : input.gapStatus === "page_2_plus"
        ? 8
        : input.gapStatus === "top_10"
          ? 2
          : input.gapStatus === "top_3"
            ? -12
            : 4;

  const raw = input.demandScore * 0.52 + ease * 0.38 + clusterBreadthBonus + gapAdjustment;
  return Math.max(5, Math.min(100, Math.round(raw)));
}
