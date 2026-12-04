import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { Campaign } from "@/lib/db/schema";
import { NURTURE_TRIGGER_KEY } from "@/lib/automations/nurture";
import { getCampaign as getEmailCampaign } from "@/lib/marketing/campaigns";
import { getSendStats } from "@/lib/marketing/sendStats";
import { clickRatePct, openRatePct } from "@/lib/marketing/sendStatsModel";
import type { CampaignAsset } from "@/lib/campaigns/store";
import { campaignLeadScope } from "@/lib/campaigns/scoreboardData";

/**
 * Send/open/click metrics for a Campaign-Engine campaign's EMAIL asset(s),
 * resolved through the marketing side's own `email_campaigns` +
 * `campaign_sends` (Part 2 of this task). A campaign_assets row of
 * kind='email' that's been approved gets materialised into a real marketing
 * email campaign (materialiseAsset -> materialiseEmail,
 * lib/campaigns/materialise.ts:171-190, which stamps `externalKind =
 * "email_campaign"` / `externalId = <email campaign id>` back onto the
 * asset) — this is the read side of that link. Counts are cumulative by
 * send (lib/marketing/sendStatsModel): an email opened and clicked counts in
 * delivered, opened and clicked. Sent leaves out failed sends.
 */
export interface CampaignEmailMetrics {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  /** null when nothing has delivered yet (divide-by-zero guard) — UI shows "—". */
  openRatePct: number | null;
  /** null when nothing has delivered yet (divide-by-zero guard) — UI shows "—". */
  clickRatePct: number | null;
}

/**
 * Resolve a campaign's email send/open/click metrics from its materialised
 * email asset(s), or `null` when there's nothing to show — either no email
 * asset has been materialised yet (not approved / materialise failed), or
 * one has but nothing has actually been SENT yet (still 'draft', so
 * `stats` is still null). Both cases render the same "no campaign email sent
 * yet" line in the panel, so both fold to the same `null` here. Sums across
 * every qualifying asset (DEFAULT_ASSET_PLAN seeds 3 email assets per
 * campaign — Announce/Proof/Last chance — any subset of which may end up
 * approved+materialised+sent independently), so a campaign with more than
 * one sent email still gets one combined total. Never throws.
 */
export function getCampaignEmailMetrics(campaignAssets: CampaignAsset[]): CampaignEmailMetrics | null {
  try {
    const emailAssets = campaignAssets.filter(
      (a): a is CampaignAsset & { externalId: number } =>
        a.kind === "email" && a.externalKind === "email_campaign" && a.externalId != null,
    );
    if (emailAssets.length === 0) return null;

    // Dangling links (deleted email campaign) contribute nothing.
    const ids = emailAssets.map((a) => a.externalId).filter((id) => getEmailCampaign(id) != null);
    const stats = getSendStats(db, ids);

    if (stats.sent === 0) return null; // materialised but never actually sent — same "—" treatment as not-materialised

    return {
      sent: stats.sent,
      delivered: stats.delivered,
      opened: stats.opened,
      clicked: stats.clicked,
      openRatePct: openRatePct(stats),
      clickRatePct: clickRatePct(stats),
    };
  } catch (err) {
    console.error("[emailMetrics] getCampaignEmailMetrics failed:", err);
    return null;
  }
}

export interface CampaignEmailQueueStatus {
  scheduled: number;
  draft: number;
}

/** Counts of materialised campaign emails still queued (scheduled) or in draft. */
export function getCampaignEmailQueueStatus(campaignAssets: CampaignAsset[]): CampaignEmailQueueStatus {
  let scheduled = 0;
  let draft = 0;
  try {
    for (const a of campaignAssets) {
      if (a.kind !== "email" || a.externalKind !== "email_campaign" || a.externalId == null) continue;
      const ec = getEmailCampaign(a.externalId);
      if (!ec) continue;
      if (ec.status === "scheduled") scheduled += 1;
      else if (ec.status === "draft") draft += 1;
    }
  } catch {
    // non-fatal
  }
  return { scheduled, draft };
}

/**
 * Sign-up follow-up emails sent for a campaign: automation_queue email rows
 * of the campaign sign-up sequence marked sent, for leads on the campaign's
 * board (else, made before boards, leads labelled with its name). One queue
 * row is one email. Never throws.
 */
export function campaignFollowUpEmailsSent(campaign: Pick<Campaign, "id" | "name">): number {
  try {
    const leadIds = db.select({ id: schema.leads.id }).from(schema.leads).where(campaignLeadScope(campaign));
    const q = schema.automationQueue;
    return db
      .select({ id: q.id })
      .from(q)
      .where(and(eq(q.triggerKey, NURTURE_TRIGGER_KEY), eq(q.channel, "email"), eq(q.kind, "message"), eq(q.status, "sent"), inArray(q.leadId, leadIds)))
      .all().length;
  } catch (err) {
    console.error("[emailMetrics] campaignFollowUpEmailsSent failed:", err);
    return 0;
  }
}
