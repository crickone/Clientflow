import Link from "next/link";
import { Plus } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { AdCampaignList } from "@/components/ads/AdCampaignList";
import { AdsNotConnected } from "@/components/ads/AdsNotConnected";
import { AdAccountPerformance } from "@/components/ads/AdAccountPerformance";
import { getAdsOverview } from "@/lib/ads/accountInsights";
import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { listAdCampaigns } from "@/lib/ads/service";
import { totalDailyBudget } from "@/lib/ads/spec";
import { cardFigures } from "@/lib/ads/listFigures";
import { getGrantInfo, listAdAccounts } from "@/lib/facebook/grants";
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

  // Meta's numbers for every campaign on the ad account, Ads Manager ones too.
  const overview = ready ? await getAdsOverview(tenantId, searchParams?.range, { fresh: searchParams?.fresh === "1" }) : null;
  // The cards take the live row for the same Meta campaign id; the cached figures only when it is missing.
  const live = new Map<string, { spend: number; results: number; resultLabel: string; state: string }>();
  for (const a of overview?.accounts ?? []) for (const r of a.campaigns) live.set(r.id, { spend: r.numbers.spend, results: r.results, resultLabel: r.resultLabel, state: r.state });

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

  const accountHasCampaigns = Boolean(overview?.accounts.some((a) => a.campaigns.length > 0 || a.quiet > 0 || a.error));

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Marketing"
        title="Ads"
        subtitle="Facebook and Instagram ads on your own ad account. Meta bills your ad account directly; nothing goes live until you launch it."
        actions={
          <>
            <Link href="/content-studio/ads">
              <Button variant="outline">Ad creative library</Button>
            </Link>
            {ready ? (
              <Link href="/marketing/ads/new">
                <Button>
                  <Plus size={15} /> New ad campaign
                </Button>
              </Link>
            ) : null}
          </>
        }
      />
      {!ready ? (
        <AdsNotConnected hasPage={isMetaConnected(tenantId)} hasAdAccount={adAccounts.length > 0} />
      ) : (
        <>
          {overview && <AdAccountPerformance overview={overview} />}
          {campaigns.length > 0 ? (
            <section style={{ display: "grid", gap: 14 }} aria-labelledby="ads-built-here">
              <h2 id="ads-built-here" className="adp-title">
                Built in AdonisAgent
              </h2>
              <AdCampaignList campaigns={campaigns} />
            </section>
          ) : !accountHasCampaigns ? (
            <AdCampaignList campaigns={campaigns} />
          ) : null}
        </>
      )}
    </div>
  );
}
