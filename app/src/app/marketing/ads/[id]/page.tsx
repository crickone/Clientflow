import Link from "next/link";
import { notFound } from "next/navigation";
import { Rocket } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { AdCampaignBuilder } from "@/components/ads/AdCampaignBuilder";
import { AdCampaignDetail } from "@/components/ads/AdCampaignDetail";
import { requireAdminPage } from "@/lib/auth";
import { getAdCampaign } from "@/lib/ads/service";
import { builderData, offerPagesForAds } from "@/lib/ads/pageData";
import { platformsOf, usesCampaignBudget } from "@/lib/ads/spec";

export const dynamic = "force-dynamic";

/** A draft opens in the builder; a launched campaign shows its results and controls. */
export default async function AdCampaignPage(
  props: { params: Promise<{ id: string }>; searchParams?: Promise<{ launched?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  await requireAdminPage();
  const campaign = getAdCampaign(Number(params.id));
  if (!campaign) notFound();
  const { adAccounts, designs, photos, brand, videoAds, libraryVideos, marketingCampaigns, metaUncounted } = builderData();
  const offerPages = await offerPagesForAds();
  const editable = campaign.status === "draft" || campaign.status === "error";
  const currency = adAccounts.find((a) => a.adAccountId === campaign.adAccountId)?.currency ?? "EUR";

  const linkedKit = campaign.marketingCampaignId
    ? marketingCampaigns.find((m) => m.id === campaign.marketingCampaignId) ?? null
    : null;

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/marketing/ads", label: "Ads" }}
        eyebrow="Marketing · Ads"
        title={campaign.name}
        subtitle={editable ? "Draft: nothing is live until you launch it." : undefined}
        actions={
          linkedKit ? (
            <Link
              href={`/marketing/campaigns/${linkedKit.id}`}
              style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}
            >
              Open campaign kit: {linkedKit.name}
            </Link>
          ) : undefined
        }
      />
      {campaign.status === "error" && campaign.error && (
        <div style={{ marginBottom: 16, padding: 14, border: "1px solid var(--danger)", borderRadius: "var(--radius)", fontSize: 13.5, color: "var(--text-secondary)" }}>
          <strong style={{ color: "var(--text-primary)" }}>The last launch did not go through.</strong> Meta said: {campaign.error} Nothing was left running. Fix the plan below and launch again.
          {/* Every Page accepts Meta's lead ads terms once before its first lead
              ad; Meta's message names the problem but not where to fix it. */}
          {/Lead Generation Terms/i.test(campaign.error) && campaign.pageId && (
            <div style={{ marginTop: 10 }}>
              <a
                href={`https://www.facebook.com/ads/leadgen/tos?page_id=${encodeURIComponent(campaign.pageId)}`}
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent)", fontWeight: 600 }}
              >
                Accept the lead ads terms for your Page
              </a>{" "}
              (one time, as a Page admin), then press Launch again.
            </div>
          )}
        </div>
      )}
      {/* Straight after a launch: say what happens next, once. */}
      {!editable && searchParams?.launched && (
        <div className="adb-launched" style={{ marginBottom: 20 }}>
          <span className="adb-launched-mark">
            <Rocket size={24} />
          </span>
          <h2>Your campaign is on its way</h2>
          <p>
            Meta checks every new ad before it runs, usually within a few hours. Once approved it starts spending up to the daily budget, and results
            appear here. You can pause it at any time.
          </p>
        </div>
      )}
      {editable ? (
        <AdCampaignBuilder campaignId={campaign.id} initialSpec={campaign.spec} initialAdAccountId={campaign.adAccountId} adAccounts={adAccounts} designs={designs} photos={photos} brand={brand} videoAds={videoAds} libraryVideos={libraryVideos} offerPages={offerPages} marketingCampaigns={marketingCampaigns} initialMarketingCampaignId={campaign.marketingCampaignId} metaUncounted={metaUncounted} />
      ) : (
        <AdCampaignDetail
          id={campaign.id}
          status={campaign.status}
          objective={campaign.objective}
          currency={currency}
          campaignBudget={usesCampaignBudget(campaign.spec) ? Number(campaign.spec.campaignBudget) : null}
          adSets={campaign.spec.adSets.map((s, i) => ({ name: s.name, dailyBudget: s.dailyBudget, ads: s.ads.length, adSetId: campaign.metaIds.adSets?.[i]?.adSetId ?? null }))}
          insights={campaign.insights}
          insightsAt={campaign.insightsAt ? campaign.insightsAt.toISOString() : null}
          launchedAt={campaign.launchedAt ? campaign.launchedAt.toISOString() : null}
          adAccountId={campaign.adAccountId}
          metaCampaignId={campaign.metaIds.campaignId ?? null}
          platforms={platformsOf(campaign.spec)}
          marketingCampaigns={marketingCampaigns}
          marketingCampaignId={campaign.marketingCampaignId}
        />
      )}
    </div>
  );
}
