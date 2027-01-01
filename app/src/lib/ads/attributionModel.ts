import { isMetaClickArrival, type Arrival } from "@/lib/arrival";
import { metaCampaignOf } from "./accountInsightsModel";

/**
 * Pure multi-signal Meta campaign attribution + UTM tracking health audit.
 *
 * Works regardless of how an ad was created:
 *  1. Ads built in AdonisAgent carry AD_URL_TAGS (utm_campaign={{campaign.id}},
 *     utm_term={{adset.id}}, utm_content={{ad.id}}).
 *  2. Ads built directly in Meta Ads Manager are matched by:
 *     - exact Meta campaign id in utm_campaign,
 *     - Meta ad id in utm_content (also covers Click-to-DM / Click-to-WhatsApp),
 *     - Meta ad set id in utm_term,
 *     - unambiguous normalized Meta campaign name in utm_campaign
 *       (covers {{campaign.name}} or typed slugs),
 *     - unambiguous destination landing path + confirmed Meta click (fbclid / paid Meta source).
 *  3. Any remaining confirmed Meta-click sale that cannot be pinned to a single
 *     campaign (e.g. multiple untagged Ads Manager campaigns pointing to the
 *     same page) is flagged as `isUnassignedMeta: true` so real Meta revenue is
 *     still surfaced instead of silently dropped to €0.
 */

export interface MetaCampaignMeta {
  id: string;
  name?: string | null;
  objective?: string | null;
}

export interface MetaAdSetMeta {
  id?: string | null;
  campaign_id?: string | null;
}

export interface MetaAdCreativeMeta {
  url_tags?: string | null;
  link_url?: string | null;
  object_story_spec?: unknown;
  asset_feed_spec?: unknown;
}

export interface MetaAdMeta {
  id?: string | null;
  campaign_id?: string | null;
  adset_id?: string | null;
  effective_status?: string | null;
  creative?: MetaAdCreativeMeta | null;
}

export type CampaignTrackingStatus = "tracked" | "untagged" | "native";

export interface MetaCampaignIndex {
  campaignIds: Set<string>;
  byAdId: Map<string, string>;
  byAdSetId: Map<string, string>;
  byNormalizedName: Map<string, string>;
  byUniqueLandingPath: Map<string, string>;
  trackingStatusByCampaign: Map<string, CampaignTrackingStatus>;
}

const IGNORED_LINK_HOSTS = new Set([
  "fb.com",
  "www.fb.com",
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "instagram.com",
  "www.instagram.com",
  "wa.me",
  "api.whatsapp.com",
  "m.me",
]);

const GENERIC_LANDING_PATHS = new Set(["", "/", "/index.html"]);

const REMOVED_AD_STATUSES = new Set(["DELETED", "ARCHIVED"]);

export function normalizeCampaignName(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Pull every external website link URL referenced inside a Meta ad creative. */
export function extractCreativeWebsiteUrls(creative: MetaAdCreativeMeta | null | undefined): string[] {
  if (!creative) return [];
  const rawUrls: string[] = [];
  if (typeof creative.link_url === "string" && creative.link_url.trim()) {
    rawUrls.push(creative.link_url.trim());
  }
  const oss = asObj(creative.object_story_spec);
  if (oss) {
    const linkData = asObj(oss.link_data);
    if (linkData) {
      if (typeof linkData.link === "string") rawUrls.push(linkData.link.trim());
      const ctaVal = asObj(asObj(linkData.call_to_action)?.value);
      if (ctaVal && typeof ctaVal.link === "string") rawUrls.push(ctaVal.link.trim());
      if (Array.isArray(linkData.child_attachments)) {
        for (const child of linkData.child_attachments) {
          const c = asObj(child);
          if (c && typeof c.link === "string") rawUrls.push(c.link.trim());
        }
      }
    }
    const videoData = asObj(oss.video_data);
    if (videoData) {
      const ctaVal = asObj(asObj(videoData.call_to_action)?.value);
      if (ctaVal && typeof ctaVal.link === "string") rawUrls.push(ctaVal.link.trim());
    }
  }
  const afs = asObj(creative.asset_feed_spec);
  if (afs && Array.isArray(afs.link_urls)) {
    for (const item of afs.link_urls) {
      const obj = asObj(item);
      if (obj && typeof obj.website_url === "string") rawUrls.push(obj.website_url.trim());
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const u of rawUrls) {
    if (!u || seen.has(u)) continue;
    try {
      const parsed = new URL(u);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      if (IGNORED_LINK_HOSTS.has(parsed.hostname.toLowerCase())) continue;
      seen.add(u);
      out.push(u);
    } catch {
      // ignore invalid URLs
    }
  }
  return out;
}

export function normalizeLandingPath(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  let pathname = pathOrUrl.trim();
  if (/^https?:\/\//i.test(pathname)) {
    try {
      pathname = new URL(pathname).pathname;
    } catch {
      return null;
    }
  }
  const q = pathname.indexOf("?");
  if (q >= 0) pathname = pathname.slice(0, q);
  const h = pathname.indexOf("#");
  if (h >= 0) pathname = pathname.slice(0, h);
  pathname = pathname.replace(/\/+$/, "").toLowerCase();
  if (GENERIC_LANDING_PATHS.has(pathname)) return null;
  return pathname.startsWith("/") ? pathname : `/${pathname}`;
}

/** Whether a Meta ad's url_tags or link URLs carry campaign-level UTM tracking. */
export function adHasCampaignUtm(creative: MetaAdCreativeMeta | null | undefined, campaignId: string): boolean {
  if (!creative) return false;
  const checkStr = (s: string) => {
    const lower = s.toLowerCase();
    return (
      lower.includes("utm_campaign={{campaign.id}}") ||
      lower.includes("utm_campaign=%7b%7bcampaign.id%7d%7d") ||
      lower.includes(`utm_campaign=${campaignId.toLowerCase()}`) ||
      lower.includes("utm_content={{ad.id}}") ||
      lower.includes("utm_term={{adset.id}}")
    );
  };
  if (typeof creative.url_tags === "string" && checkStr(creative.url_tags)) return true;
  for (const url of extractCreativeWebsiteUrls(creative)) {
    if (checkStr(url)) return true;
  }
  return false;
}

/** Build the lookup index and UTM tracking audit from an account's Meta objects. */
export function buildMetaCampaignIndex(
  campaigns: ReadonlyArray<MetaCampaignMeta>,
  adSets: ReadonlyArray<MetaAdSetMeta>,
  ads: ReadonlyArray<MetaAdMeta>,
): MetaCampaignIndex {
  const campaignIds = new Set<string>();
  const nameBuckets = new Map<string, Set<string>>();
  for (const c of campaigns) {
    if (!c.id) continue;
    campaignIds.add(c.id);
    const norm = normalizeCampaignName(c.name);
    if (norm.length >= 3) {
      const set = nameBuckets.get(norm) ?? new Set<string>();
      set.add(c.id);
      nameBuckets.set(norm, set);
    }
  }

  const byNormalizedName = new Map<string, string>();
  for (const [norm, ids] of nameBuckets) {
    if (ids.size === 1) byNormalizedName.set(norm, [...ids][0]!);
  }

  const byAdSetId = new Map<string, string>();
  for (const set of adSets) {
    if (set.id && set.campaign_id) byAdSetId.set(set.id, set.campaign_id);
  }

  const byAdId = new Map<string, string>();
  const pathBuckets = new Map<string, Set<string>>();
  const adsByCampaign = new Map<string, MetaAdMeta[]>();

  for (const ad of ads) {
    if (!ad.campaign_id) continue;
    if (ad.id) byAdId.set(ad.id, ad.campaign_id);
    const list = adsByCampaign.get(ad.campaign_id) ?? [];
    list.push(ad);
    adsByCampaign.set(ad.campaign_id, list);

    const status = (ad.effective_status ?? "").toUpperCase();
    if (REMOVED_AD_STATUSES.has(status)) continue;
    for (const url of extractCreativeWebsiteUrls(ad.creative)) {
      const p = normalizeLandingPath(url);
      if (!p) continue;
      const set = pathBuckets.get(p) ?? new Set<string>();
      set.add(ad.campaign_id);
      pathBuckets.set(p, set);
    }
  }

  const byUniqueLandingPath = new Map<string, string>();
  for (const [p, ids] of pathBuckets) {
    if (ids.size === 1) byUniqueLandingPath.set(p, [...ids][0]!);
  }

  const trackingStatusByCampaign = new Map<string, CampaignTrackingStatus>();
  for (const c of campaigns) {
    if (!c.id) continue;
    const campAds = (adsByCampaign.get(c.id) ?? []).filter(
      (a) => !REMOVED_AD_STATUSES.has((a.effective_status ?? "").toUpperCase()),
    );
    const websiteAds = campAds.filter((a) => extractCreativeWebsiteUrls(a.creative).length > 0);
    if (websiteAds.length === 0) {
      trackingStatusByCampaign.set(c.id, "native");
    } else if (websiteAds.every((a) => adHasCampaignUtm(a.creative, c.id))) {
      trackingStatusByCampaign.set(c.id, "tracked");
    } else {
      trackingStatusByCampaign.set(c.id, "untagged");
    }
  }

  return {
    campaignIds,
    byAdId,
    byAdSetId,
    byNormalizedName,
    byUniqueLandingPath,
    trackingStatusByCampaign,
  };
}

const NON_META_SOURCES = new Set(["google", "bing", "newsletter", "email", "linkedin", "tiktok", "sms", "whatsapp_broadcast"]);

export interface ArrivalAttributionMatch {
  campaignId: string | null;
  /** True when the visitor clearly came from a Meta ad click, but no single campaign could be identified. */
  isUnassignedMeta: boolean;
}

/**
 * Resolve an `Arrival` to a Meta campaign id using all available signals:
 *  1. Exact Meta campaign id in `utm_campaign` (`{{campaign.id}}`)
 *  2. Exact Meta ad id in `utm_content` (`{{ad.id}}` or Click-to-DM/WhatsApp ad_id)
 *  3. Exact Meta ad set id in `utm_term` (`{{adset.id}}`)
 *  4. Unambiguous Meta campaign name match in `utm_campaign` (`{{campaign.name}}` or slug)
 *  5. Unique destination landing path for a confirmed Meta click (`fbclid` / paid Meta source)
 *  6. Otherwise, if it's a confirmed Meta click, mark `isUnassignedMeta: true`.
 */
export function resolveMetaCampaignForArrival(
  arrival: Arrival | null,
  index?: MetaCampaignIndex | null,
): ArrivalAttributionMatch {
  if (!arrival) return { campaignId: null, isUnassignedMeta: false };

  // 1. Numeric Meta campaign id
  const direct = metaCampaignOf(arrival);
  if (direct) return { campaignId: direct, isUnassignedMeta: false };

  // Explicitly non-Meta click (e.g. Google Ads gclid) should never match Meta campaigns.
  if (arrival.click === "google") return { campaignId: null, isUnassignedMeta: false };

  if (index) {
    // 2. Meta ad id in content (utm_content={{ad.id}} or Click-to-DM / Click-to-WhatsApp)
    const adId = arrival.content?.trim();
    if (adId) {
      const fromAd = index.byAdId.get(adId);
      if (fromAd) return { campaignId: fromAd, isUnassignedMeta: false };
    }

    // 3. Meta ad set id in term (utm_term={{adset.id}})
    const adSetId = arrival.term?.trim();
    if (adSetId) {
      const fromSet = index.byAdSetId.get(adSetId);
      if (fromSet) return { campaignId: fromSet, isUnassignedMeta: false };
    }

    // 4. Unambiguous Meta campaign name match in utm_campaign (e.g. Ads Manager {{campaign.name}})
    const src = (arrival.source ?? "").toLowerCase();
    if (arrival.campaign && !NON_META_SOURCES.has(src)) {
      const norm = normalizeCampaignName(arrival.campaign);
      if (norm) {
        const fromName = index.byNormalizedName.get(norm);
        if (fromName) return { campaignId: fromName, isUnassignedMeta: false };
      }
    }

    // 5. Unique landing path + confirmed Meta click (covers Ads Manager ads with ZERO UTMs)
    if (isMetaClickArrival(arrival)) {
      const landingPath = normalizeLandingPath(arrival.landing);
      if (landingPath) {
        const fromPath = index.byUniqueLandingPath.get(landingPath);
        if (fromPath) return { campaignId: fromPath, isUnassignedMeta: false };
      }
    }
  }

  // 6. Confirmed Meta click that couldn't be pinned to a single campaign
  if (isMetaClickArrival(arrival)) {
    return { campaignId: null, isUnassignedMeta: true };
  }

  return { campaignId: null, isUnassignedMeta: false };
}
