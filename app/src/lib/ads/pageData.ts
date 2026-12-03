import "server-only";

import { getCurrentMembership } from "@/lib/auth";
import { getChromeLogoSrc } from "@/lib/branding";
import { getBusinessProfile } from "@/lib/businessProfile";
import { listAdAccounts } from "@/lib/facebook/grants";
import { metaUncountedEvents } from "@/lib/facebook/capi";
import { getPostingPage, listFacebookPages } from "@/lib/facebook/pages";
import { listCarousels } from "@/lib/image/carousels";
import { getLibraryAsset, listLibraryAssets } from "@/lib/image/library";
import { renderFileUrl } from "@/lib/image/renderStore.client";
import { postableRenders } from "@/lib/social/schedule";
import { getPreferredPostingPageId } from "@/lib/social/publisher";
import type { BuilderAdAccount, BuilderBrand, BuilderDesign, BuilderLibraryVideo, BuilderMarketingCampaign, BuilderOfferPage, BuilderPhoto, BuilderVideoAd } from "@/components/ads/AdCampaignBuilder";
import { getCampaignLandingUrl, listAssets, listCampaigns } from "@/lib/campaigns/store";
import { findApprovedLandingAsset } from "@/lib/campaigns/plan";
import { listOffersForCampaign } from "@/lib/offers/store";
import { ACCESS_PARAM, getOfferAccessKey } from "@/lib/offers/access";
import { adVersionImages, listAdCreatives } from "@/lib/ads/creatives";
import { listSites } from "@/lib/cms/sites";
import { canTakePayments, getStripeConnection } from "@/lib/stripe/connection";
import { getStoreSettings, storeFlagOn } from "@/lib/vouchers/store";

/**
 * What the builder needs: the tenant's ad accounts, the Content Studio designs
 * that have rendered images (a template design has none and would fail at
 * launch, so it is not offered) with their image URLs for the live preview,
 * the photos in the library, and the Page identity the preview shows.
 */
/**
 * What the chat's approval card needs to show an ad Adonis proposes: the
 * Page's name, handle and logo, and each named design's images in order.
 * Unknown or unrendered designs come back with no images.
 */
export function adPreviewData(
  designIds: number[],
  adAccountId?: string | null,
  photoIds: number[] = [],
  videoIds: number[] = [],
): { brand: BuilderBrand; designs: Record<number, string[]>; currency: string; socialPosts: number[]; versions: Record<number, { feed: string | null; tall: string | null }>; photos: Record<number, string>; videos: Record<number, string> } {
  const tenantId = getCurrentMembership()!.tenant.id;
  const page = getPostingPage(tenantId, getPreferredPostingPageId(tenantId));
  const designs: Record<number, string[]> = {};
  for (const id of designIds.slice(0, 12)) designs[id] = postableRenders(id).filenames.slice(0, 10).map(renderFileUrl);
  const accounts = listAdAccounts(tenantId);
  const currency = (accounts.find((a) => a.adAccountId === adAccountId) ?? accounts[0])?.currency || "EUR";
  // A Content Studio ad version: its feed (4:5) and Stories/Reels (9:16) images,
  // shown the way a campaign uses them. Anything else was made as a social post.
  const versions: Record<number, { feed: string | null; tall: string | null }> = {};
  const socialPosts: number[] = [];
  for (const id of Object.keys(designs).map(Number)) {
    const v = adVersionImages(id);
    if (v) versions[id] = { feed: v.feed ? renderFileUrl(v.feed) : null, tall: v.tall ? renderFileUrl(v.tall) : null };
    else socialPosts.push(id);
  }
  // The business's own library photos an ad uses as-is (creative.source "library").
  const photos: Record<number, string> = {};
  for (const id of photoIds.slice(0, 40)) {
    const a = getLibraryAsset(id);
    if (a && a.kind !== "video" && a.kind !== "file") photos[id] = `/api/content-studio/image-library/file/${encodeURIComponent(a.filename)}`;
  }
  // Library videos an ad runs as uploaded (creative.source "library_video").
  const videos: Record<number, string> = {};
  for (const id of videoIds.slice(0, 20)) {
    const a = getLibraryAsset(id);
    if (a && a.kind === "video") videos[id] = `/api/content-studio/image-library/file/${encodeURIComponent(a.filename)}`;
  }
  return {
    photos,
    videos,
    versions,
    socialPosts,
    currency,
    brand: {
      pageName: page?.pageName || getBusinessProfile().businessName || "Your Page",
      instagramHandle: listFacebookPages(tenantId).find((p) => p.pageId === page?.pageId)?.igUsername ?? null,
      logoUrl: getChromeLogoSrc(),
    },
    designs,
  };
}

export function builderData(): { adAccounts: BuilderAdAccount[]; designs: BuilderDesign[]; photos: BuilderPhoto[]; brand: BuilderBrand; videoAds: BuilderVideoAd[]; libraryVideos: BuilderLibraryVideo[]; marketingCampaigns: BuilderMarketingCampaign[]; metaUncounted: string[] } {
  const tenantId = getCurrentMembership()!.tenant.id;
  const page = getPostingPage(tenantId, getPreferredPostingPageId(tenantId));
  return {
    adAccounts: listAdAccounts(tenantId).map((a) => ({ adAccountId: a.adAccountId, name: a.name, currency: a.currency })),
    designs: listCarousels({ includeAdVersions: true })
      .filter((c) => c.generationStatus == null && c.slideCount > 0)
      .map((c) => ({ c, files: postableRenders(c.id).filenames }))
      .filter(({ files }) => files.length > 0)
      .map(({ c, files }) => ({ id: c.id, name: c.name, slideCount: c.slideCount, images: files.map(renderFileUrl) })),
    photos: listLibraryAssets()
      .filter((a: { kind?: string | null }) => a.kind !== "video" && a.kind !== "file")
      .map((a: { id: number; filename: string; originalName?: string | null; label?: string | null }) => ({
        id: a.id,
        filename: a.filename,
        name: a.label || a.originalName || `Photo ${a.id}`,
      })),
    videoAds: listAdCreatives()
      .filter((a) => a.kind === "video" && a.status == null && a.videoUrls["9:16"] && a.videoUrls["1:1"])
      .map((a) => ({ id: a.id, name: a.name, videoUrl: a.videoUrls["9:16"]! })),
    // The business's own finished videos, run as uploaded (creative.source "library_video").
    libraryVideos: listLibraryAssets()
      .filter((a: { kind?: string | null }) => a.kind === "video")
      .map((a: { id: number; filename: string; originalName?: string | null; label?: string | null }) => ({
        id: a.id,
        name: a.label || a.originalName || `Video ${a.id}`,
        videoUrl: `/api/content-studio/image-library/file/${encodeURIComponent(a.filename)}`,
      })),
    // For "Part of campaign" (ad_campaigns.campaign_id), newest first.
    marketingCampaigns: listCampaigns().map((c) => ({ id: c.id, name: c.name })),
    // Events Meta is not counting for this business (the daily check): a new
    // Sales plan then defaults to View content.
    metaUncounted: metaUncountedEvents(tenantId),
    brand: {
      pageName: page?.pageName || getBusinessProfile().businessName || "Your Page",
      instagramHandle: listFacebookPages(tenantId).find((p) => p.pageId === page?.pageId)?.igUsername ?? null,
      logoUrl: getChromeLogoSrc(),
    },
  };
}

/**
 * Campaign pages a Sales ad can lead to: a ready or live campaign with an
 * approved landing page and at least one offer not yet over. The link carries
 * the ad-only key when the campaign hides its prices from the plain address,
 * so people from the ad see the Buy button.
 */
export async function offerPagesForAds(): Promise<BuilderOfferPage[]> {
  const out: BuilderOfferPage[] = [];
  for (const c of listCampaigns()) {
    if (!findApprovedLandingAsset(c.status, listAssets(c.id))) continue;
    if (!listOffersForCampaign(c.id).some((o) => o.state !== "ended" && o.state !== "sold_out")) continue;
    const url = await getCampaignLandingUrl(c.slug);
    if (!url) continue;
    const key = getOfferAccessKey(c.id);
    out.push({ campaignId: c.id, name: c.name, url: key ? `${url}${url.includes("?") ? "&" : "?"}${ACCESS_PARAM}=${encodeURIComponent(key)}` : url });
  }
  return out;
}

/**
 * The business's live online gift voucher store (/vouchers on its custom
 * domain) when the store is enabled and connected to Stripe — a first-class
 * destination for Sales ads measured by the Meta Pixel + Conversions API.
 */
export async function voucherStoreUrlForAds(tenantId: number): Promise<string | null> {
  if (!storeFlagOn(tenantId)) return null;
  if (!getStoreSettings().enabled) return null;
  if (!canTakePayments(getStripeConnection(tenantId))) return null;
  const allSites = await listSites();
  const site = allSites.find((s) => s.status === "live" && s.primaryHost) ?? allSites.find((s) => s.primaryHost);
  if (!site?.primaryHost) return null;
  return `https://${site.primaryHost}/vouchers`;
}
