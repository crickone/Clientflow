import { redirect } from "next/navigation";

import { PageHeader } from "@/components/layout/PageHeader";
import { AdCampaignBuilder } from "@/components/ads/AdCampaignBuilder";
import { requireAdminPage } from "@/lib/auth";
import { builderData, offerPagesForAds } from "@/lib/ads/pageData";
import { campaignSpecFromCreative, parseVariants } from "@/lib/ads/fromCreative";
import { getBusinessProfile } from "@/lib/businessProfile";

export const dynamic = "force-dynamic";

export default async function NewAdCampaignPage(props: {
  searchParams?: Promise<{ fromAd?: string; versions?: string; campaignId?: string }>;
}) {
  const searchParams = await props.searchParams;
  await requireAdminPage();
  const { adAccounts, designs, photos, brand, videoAds, libraryVideos, marketingCampaigns, metaUncounted } = builderData();
  const offerPages = await offerPagesForAds();
  if (adAccounts.length === 0) redirect("/marketing/ads");
  const initialSpec = searchParams?.fromAd ? campaignSpecFromCreative(Number(searchParams.fromAd), getBusinessProfile().website, parseVariants(searchParams.versions)) : null;
  const initialMarketingCampaignId =
    searchParams?.campaignId && Number.isInteger(Number(searchParams.campaignId))
      ? Number(searchParams.campaignId)
      : null;
  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/marketing/ads", label: "Ads" }}
        eyebrow="Marketing · Ads"
        title="New ad campaign"
        subtitle="Saved as a draft until you launch it."
      />
      {/* initialSpec null: the builder makes the blank spec itself. Calling
          blankSpec here crashed the page -- it is exported from a "use client"
          module, so on the server it is a client reference, not a function. */}
      <AdCampaignBuilder
        campaignId={null}
        initialSpec={initialSpec}
        initialAdAccountId={adAccounts[0].adAccountId}
        adAccounts={adAccounts}
        designs={designs}
        photos={photos}
        brand={brand}
        videoAds={videoAds}
        libraryVideos={libraryVideos}
        offerPages={offerPages}
        marketingCampaigns={marketingCampaigns}
        initialMarketingCampaignId={initialMarketingCampaignId}
        metaUncounted={metaUncounted}
      />
    </div>
  );
}
