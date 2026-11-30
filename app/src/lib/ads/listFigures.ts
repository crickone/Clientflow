/**
 * Which figures an ad campaign shows. Pure: no DB, no Meta.
 *
 * The cached ad_campaigns.insights is refreshed only when the campaign page
 * is opened (or Adonis reads the results), so the list cards take the live
 * account overview row for the same Meta campaign id when there is one, and
 * otherwise show the cache with the time it was read.
 */

export interface Figures {
  spend: number;
  results: number;
  resultLabel: string;
}

export interface CardFigures {
  spend: number | null;
  results: number | null;
  resultLabel: string | null;
  /** Set when the figures come from the cache: when they were read from Meta. */
  asOf: Date | null;
}

export function cardFigures(cached: Figures | null | undefined, cachedAt: Date | null | undefined, live: Figures | null | undefined): CardFigures {
  if (live) return { spend: live.spend, results: live.results, resultLabel: live.resultLabel, asOf: null };
  if (cached) return { spend: cached.spend, results: cached.results, resultLabel: cached.resultLabel, asOf: cachedAt ?? null };
  return { spend: null, results: null, resultLabel: null, asOf: null };
}

type AdSetRow = { adSetId: string; name: string; spend: number; results: number };

/** An ad set's cached figures, matched on Meta's ad set id (names can repeat or change). */
export function adSetFigures(insights: { adSets: AdSetRow[] } | null | undefined, adSetId: string | null | undefined): AdSetRow | null {
  if (!insights || !adSetId) return null;
  return insights.adSets.find((r) => r.adSetId === adSetId) ?? null;
}
