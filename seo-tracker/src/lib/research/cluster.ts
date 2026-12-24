import {
  extractLocationTokens,
  normalizeKeywordTerm,
  type ResearchIntent,
} from "./classifier";

export interface ClusterableKeyword {
  term: string;
  normalizedTerm: string;
  intent: ResearchIntent;
  demandScore: number;
  monthlyVolume: number | null;
}

export interface PageClusterDraft {
  stem: string;
  primaryKeyword: string;
  intent: ResearchIntent;
  keywords: ClusterableKeyword[];
}

const FILLER_WORDS = new Set([
  "best",
  "top",
  "good",
  "great",
  "nice",
  "lovely",
  "popular",
  "local",
  "near",
  "me",
  "in",
  "at",
  "on",
  "of",
  "for",
  "around",
  "the",
  "a",
  "an",
  "to",
  "open",
  "now",
  "today",
  "late",
  "early",
  "reviews",
  "review",
  "rated",
  "recommended",
  "places",
  "place",
  "where",
  "find",
  "get",
  "town",
  "centre",
  "center",
]);

function singularizeToken(tok: string): string {
  if (tok.length <= 3) return tok;
  if (tok.endsWith("ies") && tok.length > 4) return `${tok.slice(0, -3)}y`;
  if (tok.endsWith("es") && /(ch|sh|x|s|z)es$/.test(tok)) return tok.slice(0, -2);
  if (tok.endsWith("s") && !tok.endsWith("ss") && !tok.endsWith("us")) {
    return tok.slice(0, -1);
  }
  return tok;
}

export function extractTopicStem(term: string, location: string): string {
  const locTokens = new Set(extractLocationTokens(location));
  const rawTokens = normalizeKeywordTerm(term)
    .split(/[\s-]+/)
    .filter(Boolean);

  const kept = rawTokens
    .filter((tok) => !locTokens.has(tok) && !FILLER_WORDS.has(tok))
    .map(singularizeToken);

  if (kept.length === 0) {
    return rawTokens.map(singularizeToken).join(" ") || normalizeKeywordTerm(term);
  }

  // Sort unique tokens so "clonmel coffee shop" and "coffee shop clonmel" share one stem
  return Array.from(new Set(kept)).sort().join(" ");
}

function normalizeUrlForOverlap(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = u.pathname.replace(/\/+$/, "") || "/";
    return `${host}${pathname}`;
  } catch {
    return rawUrl.toLowerCase().trim();
  }
}

function countSharedUrls(urlsA: string[], urlsB: string[]): number {
  const setA = new Set(urlsA.map(normalizeUrlForOverlap));
  let shared = 0;
  for (const url of urlsB) {
    if (setA.has(normalizeUrlForOverlap(url))) shared++;
  }
  return shared;
}

function pickPrimary(keywords: ClusterableKeyword[]): ClusterableKeyword {
  return [...keywords].sort((a, b) => {
    const volA = a.monthlyVolume ?? -1;
    const volB = b.monthlyVolume ?? -1;
    if (volB !== volA) return volB - volA;
    if (b.demandScore !== a.demandScore) return b.demandScore - a.demandScore;
    return a.term.length - b.term.length;
  })[0];
}

export function clusterKeywords(
  keywords: ClusterableKeyword[],
  opts: {
    location: string;
    serpUrlsByTerm?: Map<string, string[]>;
    overlapThreshold?: number;
  },
): PageClusterDraft[] {
  const nonBranded = keywords.filter((k) => k.intent !== "branded_rival");
  if (nonBranded.length === 0) return [];

  // Pass 1: Topic-stem lexical grouping
  const groups = new Map<string, ClusterableKeyword[]>();
  for (const kw of nonBranded) {
    const stem = extractTopicStem(kw.term, opts.location);
    const list = groups.get(stem) ?? [];
    list.push(kw);
    groups.set(stem, list);
  }

  let clusters: PageClusterDraft[] = Array.from(groups.entries()).map(
    ([stem, list]) => {
      const primary = pickPrimary(list);
      return {
        stem,
        primaryKeyword: primary.term,
        intent: primary.intent,
        keywords: [...list].sort((a, b) => b.demandScore - a.demandScore),
      };
    },
  );

  // Sort highest demand clusters first so Pass 2 merges smaller into stronger primary pages
  clusters.sort((a, b) => {
    const topA = a.keywords[0]?.demandScore ?? 0;
    const topB = b.keywords[0]?.demandScore ?? 0;
    return topB - topA;
  });

  // Pass 2: Live SERP URL overlap merge (>= 3 shared top-10 URLs => same Google page intent)
  const threshold = opts.overlapThreshold ?? 3;
  if (opts.serpUrlsByTerm && opts.serpUrlsByTerm.size > 0) {
    const merged: PageClusterDraft[] = [];

    for (const candidate of clusters) {
      const candUrls =
        opts.serpUrlsByTerm.get(normalizeKeywordTerm(candidate.primaryKeyword)) ??
        [];
      let targetCluster: PageClusterDraft | null = null;

      if (candUrls.length > 0) {
        for (const existing of merged) {
          const existUrls =
            opts.serpUrlsByTerm.get(
              normalizeKeywordTerm(existing.primaryKeyword),
            ) ?? [];
          if (
            existUrls.length > 0 &&
            countSharedUrls(candUrls, existUrls) >= threshold
          ) {
            targetCluster = existing;
            break;
          }
        }
      }

      if (targetCluster) {
        targetCluster.keywords.push(...candidate.keywords);
        targetCluster.keywords.sort((a, b) => b.demandScore - a.demandScore);
        const primary = pickPrimary(targetCluster.keywords);
        targetCluster.primaryKeyword = primary.term;
        targetCluster.intent = primary.intent;
      } else {
        merged.push({ ...candidate, keywords: [...candidate.keywords] });
      }
    }

    clusters = merged;
  }

  return clusters;
}
