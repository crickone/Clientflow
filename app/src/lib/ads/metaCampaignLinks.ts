import "server-only";

import { eq, isNotNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { adCampaigns, campaigns, metaCampaignLinks, type Campaign } from "@/lib/db/schema";

/**
 * Reading the link between a Meta campaign and a marketing campaign (D7;
 * written by ./campaignLink.ts writeMetaCampaignLink). Kept apart from
 * campaignLink.ts so Enquiry intake (lib/leads/intake.ts) can put a lead ad
 * on its campaign's board without loading the campaign store, the CMS and
 * lib/auth with it: the lead-ad webhook, direct messages and the WhatsApp
 * webhook all reach the intake.
 *
 * Where a link is kept:
 *   - meta_campaign_links, by Meta campaign id: any campaign on the ad
 *     account, launched here or made in Meta Ads Manager;
 *   - ad_campaigns.campaign_id: a draft built here, which has no Meta id yet.
 *     A launched draft keeps it, so the link holds without a copy.
 * linkedMetaCampaigns() is the one lookup over both (the table wins).
 */

/** The Meta campaign id an ad_campaigns.meta_ids value names, or null. */
export function metaCampaignIdOf(metaIds: string | null): string | null {
  if (!metaIds) return null;
  try {
    const id = (JSON.parse(metaIds) as { campaignId?: unknown }).campaignId;
    return typeof id === "string" && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}

/** Every linked Meta campaign: Meta campaign id -> marketing campaign id. */
export function linkedMetaCampaigns(): Map<string, number> {
  const rows = db
    .select({ metaIds: adCampaigns.metaIds, campaignId: adCampaigns.campaignId })
    .from(adCampaigns)
    .where(isNotNull(adCampaigns.campaignId))
    .all();
  const out = new Map<string, number>();
  for (const r of rows) {
    const metaId = metaCampaignIdOf(r.metaIds);
    if (metaId && r.campaignId != null) out.set(metaId, r.campaignId);
  }
  for (const l of db.select().from(metaCampaignLinks).all()) out.set(l.metaCampaignId, l.campaignId);
  return out;
}

/** The marketing campaign a Meta campaign's ads are part of, or null (none linked, or a link to a deleted campaign). */
export function marketingCampaignForMetaCampaign(metaCampaignId: string | null | undefined): Campaign | null {
  const id = typeof metaCampaignId === "string" ? metaCampaignId.trim() : "";
  if (!id) return null;
  const campaignId = linkedMetaCampaigns().get(id);
  return campaignId != null ? db.select().from(campaigns).where(eq(campaigns.id, campaignId)).get() ?? null : null;
}
