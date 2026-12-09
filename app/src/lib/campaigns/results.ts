import "server-only";

import { and, eq, gte, lte, or, sql, type SQL } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { Campaign, CampaignAsset, Site } from "@/lib/db/schema";
import { listSites } from "@/lib/cms/sites";
import { getCampaignBuildModel } from "./buildModel";
import { estimateCampaignTotalCents } from "./costEstimate";
import {
  campaignFollowUpEmailsSent,
  getCampaignEmailMetrics,
  getCampaignEmailQueueStatus,
  type CampaignEmailMetrics,
  type CampaignEmailQueueStatus,
} from "./emailMetrics";
import { buildCampaignLandingUrl, buildVoucherStoreUrl } from "./landingUrl";
import { campaignAdSpend, type CampaignAdSpend } from "./metaSpend";
import { findApprovedLandingAsset, type CampaignStatus } from "./plan";
import {
  campaignPageViews,
  computeCampaignPerformance,
  computeCampaignScoreboard,
  computePanelMetrics,
  type CampaignMetrics,
  type CampaignPerformance,
  type CampaignPerformanceInput,
  type PanelMetricsDerived,
  type PanelMetricsInput,
  type Scoreboard,
  type ScoreboardInput,
} from "./scoreboard";
import {
  activeVoucherCampaign,
  campaignLeadScope,
  campaignUsesVoucherStore,
  gatherCampaignRevenue,
  type CampaignRef,
  type CampaignRevenue,
} from "./scoreboardData";
import { listAssets } from "./store";
import { voucherAttributionWindow } from "./voucherAttribution";

/**
 * Canonical campaign performance module.
 *
 * One call (`getCampaignResults` or `getCampaignResultsBatch`) returns the full
 * performance snapshot for a campaign: revenue and scoreboard totals, Meta +
 * manual ad spend breakdown (fetched ONCE per campaign via an injectable seam),
 * tracked + legacy landing-page views, unified derived ratios (`roas` and
 * `cfaRatioPct = roas * 100` from one calculation), asset progress, AI build
 * estimate, email metrics, follow-up count, and public landing URL.
 *
 * Used by the campaigns hub list, the campaign detail page, the Adonis
 * `get_campaign_results` tool, and the marketing dashboard widgets so every
 * surface reports identical figures from one implementation.
 */

export {
  activeVoucherCampaign,
  campaignLeadScope,
  campaignPageViews,
  campaignUsesVoucherStore,
  computeCampaignPerformance,
  computeCampaignScoreboard,
  computePanelMetrics,
  gatherCampaignRevenue,
  type CampaignAdSpend,
  type CampaignEmailMetrics,
  type CampaignEmailQueueStatus,
  type CampaignMetrics,
  type CampaignPerformance,
  type CampaignPerformanceInput,
  type CampaignRef,
  type CampaignRevenue,
  type PanelMetricsDerived,
  type PanelMetricsInput,
  type Scoreboard,
  type ScoreboardInput,
};

// ── Landing-page view queries ────────────────────────────────────────────

const utcDayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const utcDayRange = (fromMs: number, toMs: number) => ({
  from: utcDayOf(fromMs),
  to: utcDayOf(Math.max(fromMs, toMs - 1)),
});

/** Tracker rows for a campaign slug's landing page (production host path or dev mount path). */
const landingPath = (slug: string) =>
  or(
    eq(schema.sitePageViewsDaily.path, `/c/${slug}`),
    sql`${schema.sitePageViewsDaily.path} LIKE ${`/site/%/c/${slug}`}`,
  );

const voucherStorePath = () =>
  or(
    eq(schema.sitePageViewsDaily.path, "/vouchers"),
    sql`${schema.sitePageViewsDaily.path} LIKE '/site/%/vouchers'`,
  );

const sumViews = (where: SQL | undefined): number =>
  Number(
    db
      .select({ n: sql<number>`coalesce(sum(${schema.sitePageViewsDaily.views}), 0)` })
      .from(schema.sitePageViewsDaily)
      .where(where)
      .get()?.n ?? 0,
  );

/** Landing-page views in range for a campaign slug (bot-filtered site tracker). */
export function landingViewsIn(slug: string, fromMs: number, toMs: number): number {
  const { from, to } = utcDayRange(fromMs, toMs);
  return sumViews(
    and(
      gte(schema.sitePageViewsDaily.day, from),
      lte(schema.sitePageViewsDaily.day, to),
      landingPath(slug),
    ),
  );
}

/** Every landing-page view the bot-filtered site tracker has counted for a campaign slug. */
export function landingViewsAllTime(slug: string): number {
  return sumViews(landingPath(slug));
}

/**
 * Tracked page views for a campaign in [fromMs, toMs): its `/c/<slug>` landing
 * page, plus `/vouchers` store views inside the intersection of [fromMs, toMs)
 * and the campaign's flight window whenever its linked Meta ads target `/vouchers`.
 */
export function campaignLandingViewsIn(
  campaign: CampaignRef & { slug: string },
  fromMs: number,
  toMs: number,
): number {
  let views = landingViewsIn(campaign.slug, fromMs, toMs);
  if (campaignUsesVoucherStore(campaign.id)) {
    const { from, to } = utcDayRange(fromMs, toMs);
    const { startIso, endIso } = voucherAttributionWindow(campaign, toMs);
    const winFrom = from > startIso ? from : startIso;
    const winTo = to < endIso ? to : endIso;
    if (winFrom <= winTo) {
      views += sumViews(
        and(
          gte(schema.sitePageViewsDaily.day, winFrom),
          lte(schema.sitePageViewsDaily.day, winTo),
          voucherStorePath(),
        ),
      );
    }
  }
  return views;
}

/**
 * All tracked page views for a campaign: its `/c/<slug>` landing page, plus
 * `/vouchers` store views during its flight window whenever its linked Meta
 * ads send traffic straight to `/vouchers`.
 */
export function campaignLandingViewsAllTime(
  campaign: CampaignRef & { slug: string },
  nowMs = Date.now(),
  usesVoucherStore?: boolean,
): number {
  let views = landingViewsAllTime(campaign.slug);
  if (usesVoucherStore ?? campaignUsesVoucherStore(campaign.id)) {
    const { startIso, endIso } = voucherAttributionWindow(campaign, nowMs);
    views += sumViews(
      and(
        gte(schema.sitePageViewsDaily.day, startIso),
        lte(schema.sitePageViewsDaily.day, endIso),
        voucherStorePath(),
      ),
    );
  }
  return views;
}

// ── Campaign results snapshot ────────────────────────────────────────────

/** Adapter seam for reading a campaign's Meta + manual ad spend. */
export type AdSpendFetcher = (
  campaign: Pick<Campaign, "slug" | "adSpendCents">,
) => Promise<CampaignAdSpend>;

/** Minimal campaign row fields required to compute a complete results snapshot. */
export type CampaignResultTarget = Pick<
  Campaign,
  "id" | "name" | "slug" | "adSpendCents" | "landingViews" | "startsOn" | "endsOn" | "createdAt"
> & {
  status?: string;
};

export interface CampaignResultsOptions {
  /** Override clock for deterministic attribution windows (defaults to Date.now()). */
  nowMs?: number;
  /** Override ad-spend reader for deterministic tests (defaults to `campaignAdSpend`). */
  adSpendFetcher?: AdSpendFetcher;
  /** Pre-fetched campaign assets (avoids re-reading `campaign_assets` if already loaded). */
  assets?: CampaignAsset[];
  /** Explicit AI build cost in cents (avoids estimating when caller already has it or needs 0). */
  aiBuildCents?: number;
  /** Pre-fetched tenant build model id (avoids re-reading settings per row). */
  buildModel?: string;
}

export interface CampaignResults extends CampaignPerformance {
  /** Meta + manual ad spend breakdown, fetched ONCE per campaign. */
  spend: CampaignAdSpend;
  /** True when any linked Meta ad campaign sends traffic directly to `/vouchers`. */
  usesVoucherStore: boolean;
  /** Approved vs total asset count for this campaign kit. */
  assets: { approved: number; total: number };
  /** Aggregated email broadcast metrics across materialised email assets, or null before first send. */
  email: CampaignEmailMetrics | null;
  /** Counts of materialised campaign emails still scheduled or in draft. */
  emailQueue: CampaignEmailQueueStatus;
  /** Sign-up follow-up emails sent to this campaign's leads. */
  followUpEmailsSent: number;
  /** Best-effort public landing-page (or voucher store) URL, or null pre-launch / no CMS site. */
  landingUrl: string | null;
}

interface SharedBatchLoaders {
  nowMs: number;
  adSpendFetcher: AdSpendFetcher;
  getBuildModel: () => Promise<string>;
  getSites: () => Promise<Site[]>;
}

async function loadOneCampaignResults(
  campaign: CampaignResultTarget,
  opts: CampaignResultsOptions | undefined,
  shared: SharedBatchLoaders,
): Promise<CampaignResults> {
  const usesVoucherStore = campaignUsesVoucherStore(campaign.id);
  const assets = opts?.assets ?? listAssets(campaign.id);
  const approved = assets.filter((a) => a.status === "approved").length;
  const landingAsset =
    campaign.status === "ready" || campaign.status === "active"
      ? findApprovedLandingAsset(campaign.status as CampaignStatus, assets)
      : null;

  const needsBuildModel =
    opts?.aiBuildCents === undefined && opts?.buildModel === undefined && assets.length > 0;
  const needsSites = usesVoucherStore || landingAsset != null;

  // Single ad-spend fetch per campaign alongside revenue gather and optional shared lookups.
  const [rev, spend, resolvedBuildModel, sites] = await Promise.all([
    gatherCampaignRevenue(campaign, shared.nowMs, usesVoucherStore),
    shared.adSpendFetcher(campaign),
    needsBuildModel ? shared.getBuildModel() : Promise.resolve(opts?.buildModel ?? ""),
    needsSites ? shared.getSites() : Promise.resolve<Site[] | null>(null),
  ]);

  const trackedViews = campaignLandingViewsAllTime(campaign, shared.nowMs, usesVoucherStore);
  const landingViews = campaignPageViews({ tracked: trackedViews, legacy: campaign.landingViews });
  const aiBuildCents =
    opts?.aiBuildCents !== undefined
      ? opts.aiBuildCents
      : assets.length > 0
        ? estimateCampaignTotalCents(assets, resolvedBuildModel)
        : 0;

  const perf = computeCampaignPerformance({
    leads: rev.leads,
    sales: rev.sales,
    converts: rev.converts,
    adSpendCents: spend.totalCents,
    aiBuildCents,
    upfrontCashCents: rev.upfrontCashCents,
    mrrCents: rev.mrrCents,
    landingViews,
  });

  const landingUrl =
    sites === null
      ? null
      : usesVoucherStore
        ? buildVoucherStoreUrl(sites)
        : buildCampaignLandingUrl(sites, campaign.slug);

  return {
    ...perf,
    spend,
    usesVoucherStore,
    assets: { approved, total: assets.length },
    email: getCampaignEmailMetrics(assets),
    emailQueue: getCampaignEmailQueueStatus(assets),
    followUpEmailsSent: campaignFollowUpEmailsSent(campaign),
    landingUrl,
  };
}

/**
 * Fetch the complete performance snapshot for one campaign in a single call.
 * Calls `adSpendFetcher` (default `campaignAdSpend`) exactly ONCE.
 */
export async function getCampaignResults(
  campaign: CampaignResultTarget,
  opts?: CampaignResultsOptions,
): Promise<CampaignResults> {
  const shared: SharedBatchLoaders = {
    nowMs: opts?.nowMs ?? Date.now(),
    adSpendFetcher: opts?.adSpendFetcher ?? campaignAdSpend,
    getBuildModel: () => getCampaignBuildModel(),
    getSites: () => listSites(),
  };
  return loadOneCampaignResults(campaign, opts, shared);
}

/**
 * Fetch complete performance snapshots for a batch of campaigns concurrently.
 * Shares one clock, at most one `getCampaignBuildModel()` read, and at most one
 * `listSites()` read across the batch, while calling `adSpendFetcher` ONCE per
 * campaign. Preserves the input campaign order.
 */
export async function getCampaignResultsBatch<T extends CampaignResultTarget>(
  campaigns: T[],
  opts?: Omit<CampaignResultsOptions, "assets">,
): Promise<Array<{ campaign: T; results: CampaignResults }>> {
  let buildModelPromise: Promise<string> | null = null;
  let sitesPromise: Promise<Site[]> | null = null;
  const shared: SharedBatchLoaders = {
    nowMs: opts?.nowMs ?? Date.now(),
    adSpendFetcher: opts?.adSpendFetcher ?? campaignAdSpend,
    getBuildModel: () => (buildModelPromise ??= getCampaignBuildModel()),
    getSites: () => (sitesPromise ??= listSites()),
  };
  return Promise.all(
    campaigns.map(async (campaign) => ({
      campaign,
      results: await loadOneCampaignResults(campaign, opts, shared),
    })),
  );
}

/**
 * Project a `Campaign` row and its `CampaignResults` into the plain, JSON-safe
 * `CampaignMetrics` prop rendered by the client `<CampaignRows>` table.
 */
export function toCampaignMetrics(campaign: Campaign, results: CampaignResults): CampaignMetrics {
  return {
    id: campaign.id,
    name: campaign.name,
    season: campaign.season,
    status: campaign.status,
    createdAt: campaign.createdAt.getTime(),
    offer: campaign.offer,
    startsOn: campaign.startsOn,
    endsOn: campaign.endsOn,
    landingViews: results.landingViews,
    leads: results.leads,
    sales: results.sales,
    converts: results.converts,
    conversionRatePct: results.conversionRatePct,
    adSpendCents: results.adSpendCents,
    upfrontCashCents: results.upfrontCashCents,
    mrrCents: results.mrrCents,
    cacCents: results.cacCents,
    cfaCovered: results.cfaCovered,
    roas: results.roas,
    costPerLeadCents: results.costPerLeadCents,
    revenuePerSaleCents: results.revenuePerSaleCents,
    viewToLeadPct: results.viewToLeadPct,
    cfaRatioPct: results.cfaRatioPct,
    totalUpfrontCents: results.totalUpfrontCents,
    assets: results.assets,
    aiBuildCents: results.aiBuildCents,
    email: results.email,
    emailQueue: results.emailQueue,
    followUpEmailsSent: results.followUpEmailsSent,
    landingUrl: results.landingUrl,
  };
}
