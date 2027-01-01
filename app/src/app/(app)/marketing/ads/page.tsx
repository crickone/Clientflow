import { AdsHubClient } from "@/components/ads/AdsHubClient";
import { AdsNotConnected } from "@/components/ads/AdsNotConnected";
import { getAdsOverview } from "@/lib/ads/accountInsights";
import { cardFigures } from "@/lib/ads/listFigures";
import { listAdCampaigns } from "@/lib/ads/service";
import { totalDailyBudget } from "@/lib/ads/spec";
import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getGrantInfo, listAdAccounts } from "@/lib/facebook/grants";
import { metaUncountedEvents } from "@/lib/facebook/capi";
import { isMetaConnected } from "@/lib/social/publisher";

export const dynamic = "force-dynamic";

/**
 * The ads manager: Facebook and Instagram ad campaigns run on the business's
 * own ad account (Meta bills the business directly). Admin-only: launching
 * and budgets spend real money.
 */
export default async function AdsPage(props: { searchParams?: Promise<{ range?: string; fresh?: string }> }) {
  const searchParams = await props.searchParams;
  await requireAdminPage();
  const tenantId = getCurrentMembership()!.tenant.id;
  const adAccounts = listAdAccounts(tenantId);
  const ready = Boolean(getGrantInfo(tenantId)) && adAccounts.length > 0 && isMetaConnected(tenantId);
  const currency = Object.fromEntries(adAccounts.map((a) => [a.adAccountId, a.currency ?? ""]));

  if (!ready) {
    return <AdsNotConnected hasPage={isMetaConnected(tenantId)} hasAdAccount={adAccounts.length > 0} />;
  }

  // Meta's numbers for every campaign on the ad account, Ads Manager ones too.
  const overview = await getAdsOverview(tenantId, searchParams?.range, { fresh: searchParams?.fresh === "1" });
  // Match Adonis-built campaigns with their live Meta row when present.
  const live = new Map<string, { spend: number; results: number; resultLabel: string; state: string }>();
  for (const a of overview?.accounts ?? []) {
    for (const r of a.campaigns) {
      live.set(r.id, { spend: r.numbers.spend, results: r.results, resultLabel: r.resultLabel, state: r.state });
    }
  }

  const campaigns = listAdCampaigns().map((c) => {
    const liveRow = c.metaIds.campaignId ? live.get(c.metaIds.campaignId) : null;
    const figures = cardFigures(c.insights, c.insightsAt, liveRow);
    const liveStatus =
      liveRow && (c.status === "active" || c.status === "paused")
        ? liveRow.state === "ended"
          ? "ended"
          : liveRow.state === "paused"
            ? "paused"
            : liveRow.state === "active" || liveRow.state === "in_review" || liveRow.state === "rejected"
              ? "active"
              : c.status
        : c.status;
    const liveReviewState =
      liveRow?.state === "in_review" || liveRow?.state === "rejected"
        ? liveRow.state
        : liveRow
          ? null
          : c.insights?.reviewState ?? null;
    return {
      id: c.id,
      name: c.name,
      objective: c.objective,
      status: liveStatus,
      dailyBudget: totalDailyBudget(c.spec),
      currency: currency[c.adAccountId] ?? "",
      spend: figures.spend,
      results: figures.results,
      resultLabel: figures.resultLabel,
      asOf: figures.asOf ? figures.asOf.toISOString() : null,
      error: c.error,
      reviewState: liveReviewState,
    };
  });

  const metaNotCounting = metaUncountedEvents(tenantId);

  return <AdsHubClient overview={overview} campaigns={campaigns} metaNotCounting={metaNotCounting} />;
}
