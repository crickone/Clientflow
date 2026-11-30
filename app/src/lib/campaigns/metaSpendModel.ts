/**
 * Pure rules for a campaign's ad spend on Meta (lib/campaigns/metaSpend.ts
 * does the reading). An ad counts toward a campaign when its link goes to
 * that campaign's landing page, /c/<slug> (or /site/<site>/c/<slug>). This
 * works for ads built in AdonisAgent and for ones made in Meta Ads Manager,
 * and when one Meta campaign runs ads for two of our campaigns, each gets
 * only its own ads' spend. Lead-form ads have no such link: they count
 * through the ad campaign's link to a marketing campaign instead.
 */

/** The campaign slug a landing page link points at, or null. */
export function landingSlugOf(url: unknown): string | null {
  if (typeof url !== "string" || !url.trim()) return null;
  let path: string;
  try {
    path = new URL(url.trim()).pathname;
  } catch {
    return null;
  }
  const m = /\/c\/([a-z0-9][a-z0-9-]*)\/?$/i.exec(path);
  return m ? m[1].toLowerCase() : null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Every website link a Meta ad creative carries (single image, carousel, video, text options). */
export function creativeLinks(creative: unknown): string[] {
  const c = obj(creative);
  if (!c) return [];
  const out: unknown[] = [c.link_url];
  const story = obj(c.object_story_spec);
  const link = obj(story?.link_data);
  if (link) {
    out.push(link.link, obj(obj(link.call_to_action)?.value)?.link);
    for (const card of arr(link.child_attachments)) out.push(obj(card)?.link);
  }
  const video = obj(story?.video_data);
  if (video) out.push(obj(obj(video.call_to_action)?.value)?.link);
  for (const l of arr(obj(c.asset_feed_spec)?.link_urls)) out.push(obj(l)?.website_url);
  return [...new Set(out.filter((v): v is string => typeof v === "string" && v.trim() !== ""))];
}

export type MetaAd = { id: string; campaign_id?: string; creative?: unknown };
export type MetaAdSpend = { ad_id?: string; spend?: string | number };

/**
 * Lifetime spend per campaign slug, in cents, with how many ads made it up.
 * An ad's landing link decides first. An ad with no campaign page link at all
 * (a lead-form ad) counts toward the campaign its Meta campaign is linked to
 * (`slugByMetaCampaign`, Meta campaign id -> slug, from ad_campaigns.campaign_id).
 * Each ad lands on one slug at most, so nothing is counted twice.
 */
export function spendBySlug(
  ads: MetaAd[],
  spend: MetaAdSpend[],
  slugByMetaCampaign: ReadonlyMap<string, string> = new Map(),
): Map<string, { cents: number; ads: number }> {
  const slugOfAd = new Map<string, string>();
  for (const ad of ads) {
    const slugs = new Set(creativeLinks(ad.creative).map(landingSlugOf).filter((s): s is string => s !== null));
    // An ad pointing at two different campaign pages can't be split fairly; leave it out.
    if (slugs.size === 1) slugOfAd.set(String(ad.id), [...slugs][0]);
    else if (slugs.size === 0) {
      const linked = ad.campaign_id ? slugByMetaCampaign.get(String(ad.campaign_id)) : undefined;
      if (linked) slugOfAd.set(String(ad.id), linked.toLowerCase());
    }
  }
  const out = new Map<string, { cents: number; ads: number }>();
  for (const row of spend) {
    const slug = slugOfAd.get(String(row.ad_id ?? ""));
    if (!slug) continue;
    const cents = Math.round((Number(row.spend ?? 0) || 0) * 100);
    const cur = out.get(slug) ?? { cents: 0, ads: 0 };
    out.set(slug, { cents: cur.cents + cents, ads: cur.ads + 1 });
  }
  return out;
}
