import { landingSlugOf } from "../campaigns/metaSpendModel";
import { parseArrival, type Arrival } from "../arrival";
import type { CampaignSpec } from "./spec";

/**
 * Pure rules for linking an ad campaign to a marketing campaign
 * (ad_campaigns.campaign_id; lib/ads/campaignLink.ts does the reading and
 * writing). Lead-form ads have no landing page link, so the link is how
 * their leads and spend reach the marketing campaign.
 */

/** The link Meta is given for one ad, the same way buildCreativeParams picks it. */
function adLink(spec: CampaignSpec, linkUrl: string | undefined): string {
  if (spec.objective === "messages") return "";
  if (spec.objective === "leads") return linkUrl || spec.leadForm?.thankYouUrl || "";
  return linkUrl ?? "";
}

/** The campaign slug when every ad in the plan links to that one /c/<slug> page, else null. */
export function specLandingSlug(spec: CampaignSpec): string | null {
  const ads = spec.adSets.flatMap((s) => s.ads);
  if (ads.length === 0) return null;
  let slug: string | null = null;
  for (const ad of ads) {
    const s = landingSlugOf(adLink(spec, ad.creative?.linkUrl));
    if (!s || (slug && s !== slug)) return null;
    slug = s;
  }
  return slug;
}

/**
 * How a lead-form lead arrived, from the ids Meta sends with it: the Meta
 * campaign id as `campaign` and the ad id as `content`, the same places the
 * ad link tags (AD_URL_TAGS) put them for a website lead. Null without a
 * campaign id.
 */
export function leadFormArrival(raw: { campaign_id?: unknown; adset_id?: unknown; ad_id?: unknown } | null | undefined, now: number): Arrival | null {
  const campaign = typeof raw?.campaign_id === "string" ? raw.campaign_id.trim() : "";
  if (!campaign) return null;
  return parseArrival({
    source: "facebook",
    medium: "paid",
    campaign,
    term: typeof raw?.adset_id === "string" ? raw.adset_id : undefined,
    content: typeof raw?.ad_id === "string" ? raw.ad_id : undefined,
    at: now,
  });
}
