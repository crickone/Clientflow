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

/** Batch per-campaign delivery stats in 2 queries total instead of 2*N. */
export function getSendStatsByCampaign(conn: TenantDb, campaignIds: number[]): Map<number, SendStats> {
  const out = new Map<number, SendStats>();
  if (campaignIds.length === 0) return out;
  const sends = conn
    .select({ id: campaignSends.id, campaignId: campaignSends.campaignId, status: campaignSends.status })
    .from(campaignSends)
    .where(inArray(campaignSends.campaignId, campaignIds))
    .all();
  const sendsByCamp = new Map<number, Array<{ id: number; status: string }>>();
  for (const s of sends) {
    let list = sendsByCamp.get(s.campaignId);
    if (!list) {
      list = [];
      sendsByCamp.set(s.campaignId, list);
    }
    list.push({ id: s.id, status: s.status });
  }
  const eventsByCamp = new Map<number, Array<{ sendId: number | null; event: string }>>();
  if (sends.length > 0) {
    const events = conn
      .selectDistinct({ campaignId: emailEvents.campaignId, sendId: emailEvents.sendId, event: emailEvents.event })
      .from(emailEvents)
      .where(and(inArray(emailEvents.campaignId, campaignIds), isNotNull(emailEvents.sendId)))
      .all();
    for (const e of events) {
      if (e.campaignId == null) continue;
      let list = eventsByCamp.get(e.campaignId);
      if (!list) {
        list = [];
        eventsByCamp.set(e.campaignId, list);
      }
      list.push({ sendId: e.sendId, event: e.event });
    }
  }
  for (const id of campaignIds) {
    const campSends = sendsByCamp.get(id);
    out.set(id, campSends && campSends.length > 0 ? sendStats(campSends, eventsByCamp.get(id) ?? []) : { ...EMPTY_SEND_STATS });
  }
  return out;
}
