import "server-only";

import { isNotNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { adCampaigns, campaigns, type Campaign } from "@/lib/db/schema";
import { getCampaign, getCampaignBySlug } from "@/lib/campaigns/store";
import { pipelineForCampaign } from "@/lib/pipeline/pipelineRepo";
import type { NormalizedLeadInput } from "@/lib/leads";
import type { CampaignSpec } from "./spec";
import { leadFormArrival, specLandingSlug } from "./campaignLinkModel";

/**
 * An ad campaign built here can be part of a marketing campaign
 * (ad_campaigns.campaign_id, decision D7). Lead-form ads have no landing page
 * link, so this link is how their leads reach the campaign's board and their
 * spend reaches its scoreboard (lib/campaigns/metaSpend.ts). Rules are pure
 * in ./campaignLinkModel.ts.
 */

function metaCampaignIdOf(metaIds: string | null): string | null {
  if (!metaIds) return null;
  try {
    const id = (JSON.parse(metaIds) as { campaignId?: unknown }).campaignId;
    return typeof id === "string" && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}

/** Every linked ad campaign that is on Meta: Meta campaign id -> marketing campaign id. */
function linkedMetaCampaigns(): Map<string, number> {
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
  return out;
}

/** Meta campaign id -> marketing campaign slug, for spendBySlug. A link to a deleted campaign is skipped. */
export function metaCampaignSlugs(): Map<string, string> {
  const linked = linkedMetaCampaigns();
  if (linked.size === 0) return new Map();
  const slugById = new Map(db.select({ id: campaigns.id, slug: campaigns.slug }).from(campaigns).all().map((c) => [c.id, c.slug.toLowerCase()]));
  const out = new Map<string, string>();
  for (const [metaId, campaignId] of linked) {
    const slug = slugById.get(campaignId);
    if (slug) out.set(metaId, slug);
  }
  return out;
}

/** The marketing campaign a Meta campaign's ads are part of, or null. */
export function marketingCampaignForMetaCampaign(metaCampaignId: string | null | undefined): Campaign | null {
  const id = typeof metaCampaignId === "string" ? metaCampaignId.trim() : "";
  if (!id) return null;
  const campaignId = linkedMetaCampaigns().get(id);
  return campaignId != null ? getCampaign(campaignId) : null;
}

/**
 * A lead-form lead whose Meta campaign is linked to a marketing campaign
 * takes that campaign's name and board (its entry column, set by upsertLead),
 * and an arrival naming the Meta campaign id. Anything else is returned as it is.
 */
export function withMarketingCampaign(input: NormalizedLeadInput, now = Date.now()): NormalizedLeadInput {
  const raw = (input.rawPayload && typeof input.rawPayload === "object" ? input.rawPayload : null) as { campaign_id?: unknown; ad_id?: unknown } | null;
  const campaign = marketingCampaignForMetaCampaign(typeof raw?.campaign_id === "string" ? raw.campaign_id : null);
  if (!campaign) return input;
  return {
    ...input,
    campaign: campaign.name,
    pipelineId: pipelineForCampaign(campaign.id)?.id ?? input.pipelineId ?? null,
    arrival: input.arrival ?? leadFormArrival(raw, now),
  };
}

/** The marketing campaign whose page every ad in the plan links to, or undefined. */
export function campaignIdForSpec(spec: CampaignSpec): number | undefined {
  const slug = specLandingSlug(spec);
  return slug ? getCampaignBySlug(slug)?.id ?? undefined : undefined;
}
