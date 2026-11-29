import "server-only";

import { and, inArray, isNotNull } from "drizzle-orm";

import type { TenantDb } from "@/lib/db/tenant";
import { campaignSends, emailEvents } from "@/lib/db/schema";
import { EMPTY_SEND_STATS, sendStats, type SendStats } from "./sendStatsModel";

/**
 * Cumulative delivery stats for one or more email campaigns (bulk email),
 * each send counted in every stage it reached. Rules in ./sendStatsModel.
 * Reads campaign_sends and email_events on the given tenant db.
 */
export function getSendStats(conn: TenantDb, campaignIds: number[]): SendStats {
  if (campaignIds.length === 0) return { ...EMPTY_SEND_STATS };
  const sends = conn
    .select({ id: campaignSends.id, status: campaignSends.status })
    .from(campaignSends)
    .where(inArray(campaignSends.campaignId, campaignIds))
    .all();
  if (sends.length === 0) return { ...EMPTY_SEND_STATS };
  const events = conn
    .selectDistinct({ sendId: emailEvents.sendId, event: emailEvents.event })
    .from(emailEvents)
    .where(and(inArray(emailEvents.campaignId, campaignIds), isNotNull(emailEvents.sendId)))
    .all();
  return sendStats(sends, events);
}
