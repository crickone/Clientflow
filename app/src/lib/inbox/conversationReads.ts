import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { readKey } from "@/lib/settings";
import { conversationReads } from "@/lib/db/schema";
import { chatBucket, inboxChannel } from "./chatFlags";
import { inUnreadView } from "./emailDisplay";
import { personMessagesSql, personReadsSql } from "@/lib/messaging/conversationOwner";

/**
 * Read markers for WhatsApp / Messenger / Instagram conversations (D6). Staff
 * opening a conversation in the inbox, or replying to it, writes `read_at`;
 * lib/inbox/chatFlags decides unread from it. Keyed like conversation_tags
 * (lead or client, id) plus the channel; a conversation's read time is the
 * latest across its channels, since the inbox shows one row per person.
 */

type Kind = "lead" | "client";

export function markConversationRead(kind: Kind, contactId: number, channel: string | null, at: number = Date.now()): void {
  const readAt = new Date(at);
  db.insert(conversationReads)
    .values({ ownerType: kind, ownerId: contactId, channel: inboxChannel(channel), readAt })
    .onConflictDoUpdate({
      target: [conversationReads.ownerType, conversationReads.ownerId, conversationReads.channel],
      set: { readAt: sql`max(${conversationReads.readAt}, excluded.read_at)` },
    })
    .run();
}

/**
 * Staff replied to (or opened) this conversation. Never throws: the send or the
 * open it rides on has already happened.
 */
export function tryMarkConversationRead(kind: Kind, contactId: number, channel: string | null, at?: number): void {
  try {
    markConversationRead(kind, contactId, channel, at);
  } catch (err) {
    console.error("[inbox] could not mark the conversation read", err);
  }
}

/** The tenant settings key the boot migration (lib/db/tenant) writes once. */
export const READ_TRACKING_KEY = "chat_read_tracking_started_at";

/**
 * When read tracking began for this tenant (ms): set by the boot migration on
 * the first boot with read tracking. Chats whose latest inbound message is
 * older are not unread. 0 when unset, which means no floor.
 */
export function readTrackingStartedAt(): number {
  const v = Number(readKey<number | null>(READ_TRACKING_KEY, null));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** "lead:<id>" / "client:<id>" to the latest read time (ms) across channels. */
export function readMarkers(): Map<string, number> {
  const rows = db
    .select({
      ownerType: conversationReads.ownerType,
      ownerId: conversationReads.ownerId,
      at: sql<number>`max(${conversationReads.readAt})`,
    })
    .from(conversationReads)
    .groupBy(conversationReads.ownerType, conversationReads.ownerId)
    .all();
  return new Map(rows.map((r) => [`${r.ownerType}:${r.ownerId}`, Number(r.at)]));
}

/**
 * Chats the inbox's Unread view lists: the latest inbound message is newer
 * than the read marker (the same rule as chatFlags().unread), and the chat is
 * in the people pile (chatBucket, from the latest inbound message's AI
 * category, so spam is left out). One person is one chat (a lead whose chat
 * its client owns counts for the client, lib/messaging/conversationOwner). The unread test runs in SQL, so
 * only unread chats leave the database and the nav badge never loads the
 * message list.
 */
export function countUnreadChats(): number {
  const since = readTrackingStartedAt();
  const rows = db.all<{ cat: string | null }>(sql`
    WITH pm AS (${personMessagesSql()}),
    inbound AS (
      SELECT kind, owner_id, ai_category, created_at, src,
             row_number() OVER (PARTITION BY kind, owner_id ORDER BY created_at DESC, src = 'client' DESC, id DESC) AS rn
      FROM pm WHERE direction = 'inbound'
    ),
    reads AS (
      SELECT kind, owner_id, max(read_at) AS read_at FROM (${personReadsSql()}) GROUP BY kind, owner_id
    )
    SELECT i.ai_category AS cat
    FROM inbound i
    LEFT JOIN reads r ON r.kind = i.kind AND r.owner_id = i.owner_id
    WHERE i.rn = 1
      AND ((i.kind = 'lead' AND EXISTS (SELECT 1 FROM leads o WHERE o.id = i.owner_id))
        OR (i.kind = 'client' AND EXISTS (SELECT 1 FROM clients o WHERE o.id = i.owner_id)))
      AND i.created_at > max(coalesce(r.read_at, 0), ${since})
  `);
  return rows.filter((r) => inUnreadView({ unread: true, bucket: chatBucket(r.cat) })).length;
}
