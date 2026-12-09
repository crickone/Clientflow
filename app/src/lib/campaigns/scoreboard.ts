import type { CampaignStatus } from "./plan";
import type { CampaignEmailMetrics, CampaignEmailQueueStatus } from "./emailMetrics";

/**
 * Pure campaign performance math — single source of truth for scoreboard and
 * panel derived metrics. Zero runtime imports (the two `import type` lines
 * above are erased at compile time), no DB, no server-only, safe to unit test
 * directly with plain static imports and safe for client type imports.
 *
 * `upfrontCashCents` is cash collected (campaignMoney.ts): paid orders net of
 * refunds plus offline converts' money received in the campaign window.
 * `roas` = upfront cash / ad spend; `cfaRatioPct` = `roas * 100` (derived from
 * the same single `roas` calculation). MRR is shown beside cash and never added.
 *
 * Every ratio is guarded independently against its own zero-denominator:
 * e.g. `viewToLeadPct` is null only when `landingViews` is 0, even if `leads`
 * is 0 (0 leads out of 200 views is a real 0%, not null).
 */

export interface ScoreboardInput {
  leads: number;
  sales: number;
  converts: number;
  adSpendCents: number;
  aiBuildCents: number;
  upfrontCashCents: number;
  mrrCents: number;
}

export interface Scoreboard {
  leads: number;
  sales: number;
  converts: number;
  conversionRatePct: number | null;
  adSpendCents: number;
  aiBuildCents: number;
  cacCents: number | null;
  upfrontCashCents: number;
  mrrCents: number;
  cfaCovered: boolean;
  roas: number | null;
}

export interface PanelMetricsInput {
  leads: number;
  sales: number;
  adSpendCents: number;
  upfrontCashCents: number;
  landingViews: number;
}

export interface PanelMetricsDerived {
  /** Ad spend / leads, in cents. Null unless there are BOTH leads and recorded spend. */
  costPerLeadCents: number | null;
  /** Cash collected / sales, in cents. Null unless there's at least one sale. */
  revenuePerSaleCents: number | null;
  /** leads / landingViews * 100. Null only when there are 0 landing views (nothing to rate against). */
  viewToLeadPct: number | null;
  /** How much of ad spend the upfront cash covers, as a % (`roas * 100`). Null only when there's 0 ad spend. */
  cfaRatioPct: number | null;
  /** Upfront cash, cents — a pass-through of the scoreboard's own figure, labeled "cash collected" in the panel. */
  totalUpfrontCents: number;
}

export interface CampaignPerformanceInput extends ScoreboardInput {
  landingViews: number;
}

export interface CampaignPerformance extends Scoreboard, PanelMetricsDerived {
  landingViews: number;
}

/**
 * Compute all campaign performance figures and derived ratios in one pass.
 * `roas` and `cfaRatioPct` (`roas * 100`) come from the same calculation.
 */
export function computeCampaignPerformance(input: CampaignPerformanceInput): CampaignPerformance {
  const hasSpend = input.adSpendCents > 0;
  const roas = hasSpend ? input.upfrontCashCents / input.adSpendCents : null;
  return {
    leads: input.leads,
    sales: input.sales,
    converts: input.converts,
    landingViews: input.landingViews,
    conversionRatePct: input.leads > 0 ? (input.converts / input.leads) * 100 : null,
    adSpendCents: input.adSpendCents,
    aiBuildCents: input.aiBuildCents,
    cacCents: hasSpend && input.converts > 0 ? Math.round(input.adSpendCents / input.converts) : null,
    upfrontCashCents: input.upfrontCashCents,
    mrrCents: input.mrrCents,
    cfaCovered: hasSpend && input.upfrontCashCents >= input.adSpendCents,
    roas,
    costPerLeadCents: input.leads > 0 && hasSpend ? Math.round(input.adSpendCents / input.leads) : null,
    revenuePerSaleCents: input.sales > 0 ? Math.round(input.upfrontCashCents / input.sales) : null,
    viewToLeadPct: input.landingViews > 0 ? (input.leads / input.landingViews) * 100 : null,
    cfaRatioPct: roas !== null ? roas * 100 : null,
    totalUpfrontCents: input.upfrontCashCents,
  };
}

export function computeCampaignScoreboard(i: ScoreboardInput): Scoreboard {
  const perf = computeCampaignPerformance({ ...i, landingViews: 0 });
  return {
    leads: perf.leads,
    sales: perf.sales,
    converts: perf.converts,
    conversionRatePct: perf.conversionRatePct,
    adSpendCents: perf.adSpendCents,
    aiBuildCents: perf.aiBuildCents,
    cacCents: perf.cacCents,
    upfrontCashCents: perf.upfrontCashCents,
    mrrCents: perf.mrrCents,
    cfaCovered: perf.cfaCovered,
    roas: perf.roas,
  };
}

export function computePanelMetrics(input: PanelMetricsInput): PanelMetricsDerived {
  const perf = computeCampaignPerformance({
    leads: input.leads,
    sales: input.sales,
    converts: 0,
    adSpendCents: input.adSpendCents,
    aiBuildCents: 0,
    upfrontCashCents: input.upfrontCashCents,
    mrrCents: 0,
    landingViews: input.landingViews,
  });
  return {
    costPerLeadCents: perf.costPerLeadCents,
    revenuePerSaleCents: perf.revenuePerSaleCents,
    viewToLeadPct: perf.viewToLeadPct,
    cfaRatioPct: perf.cfaRatioPct,
    totalUpfrontCents: perf.totalUpfrontCents,
  };
}

/**
 * A campaign's landing-page views. `tracked` is the bot-filtered site tracker
 * (site_page_views_daily); `legacy` is the old campaigns.landing_views counter,
 * bumped on every server render. The tracker wins whenever it has counted
 * anything; the old counter is shown only for a campaign from before the
 * tracker (tracker 0, counter above 0).
 */
export function campaignPageViews(input: { tracked: number; legacy: number }): number {
  return input.tracked === 0 && input.legacy > 0 ? input.legacy : input.tracked;
}

/**
 * The full per-campaign payload the expandable metrics panel renders — one
 * plain, JSON-safe object per campaign computed server-side via
 * `getCampaignResultsBatch` + `toCampaignMetrics` (`./results`) and passed
 * down as props to the "use client" `<CampaignRows>`. `createdAt` is epoch ms.
 */
export interface CampaignMetrics extends CampaignPerformance {
  id: number;
  name: string;

  // campaign row
  season: string | null;
  status: CampaignStatus;
  createdAt: number; // epoch ms
  offer: string;
  startsOn: string | null;
  endsOn: string | null;

  // Build progress ("approved/total" column).
  assets: { approved: number; total: number };

  /** Null when no campaign email has been sent yet for this campaign. */
  email: CampaignEmailMetrics | null;
  /** Counts of materialised emails still scheduled or in draft (shown before first send). */
  emailQueue?: CampaignEmailQueueStatus;
  /** Sign-up follow-up emails sent to this campaign's leads (campaignFollowUpEmailsSent). */
  followUpEmailsSent: number;

  /** Best-effort public landing-page URL — null pre-launch or with no CMS site yet. */
  landingUrl: string | null;
}
