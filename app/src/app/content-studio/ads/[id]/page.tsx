import { notFound } from "next/navigation";

import { BackLink } from "@/components/layout/BackLink";
import { AdEditor } from "@/components/content-studio/ads/AdEditor";
import { getAdCreative } from "@/lib/ads/creatives";
import { getCurrentMembership } from "@/lib/auth";
import { findCampaignForExternalAsset } from "@/lib/campaigns/store";

export const dynamic = "force-dynamic";

export default async function AdPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ad = getAdCreative(Number(params.id));
  if (!ad) notFound();
  const linkedKit = findCampaignForExternalAsset("ad_creative", ad.id);
  return (
    <>
      {linkedKit && <BackLink href={`/marketing/campaigns/${linkedKit.id}`} label={linkedKit.name} />}
      <AdEditor initial={ad} isAdmin={getCurrentMembership()?.role === "admin"} />
    </>
  );
}
