import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { readKey } from "@/lib/settings";
import { conversationReads } from "@/lib/db/schema";
import { chatBucket, inboxChannel } from "./chatFlags";
import { inUnreadView } from "./emailDisplay";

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
 * SQL for every lead / client message row with the conversation it belongs
 * to: a lead linked to a client counts as the client's conversation
 * (lib/messaging/conversationOwner), so one person is one conversation.
 * Columns: kind ('lead' | 'client'), owner_id, src ('lead' | 'client'), id,
 * direction, channel, created_at, at (sent_at, else created_at), ai_category.
 */
export const PERSON_MESSAGES_SQL = sql.raw(`
  SELECT 'client' AS kind, m.client_id AS owner_id, 'client' AS src, m.id, m.direction, m.channel,
         m.created_at, coalesce(m.sent_at, m.created_at) AS at, m.ai_category
  FROM client_messages m
  UNION ALL
  SELECT CASE WHEN c.id IS NULL THEN 'lead' ELSE 'client' END, coalesce(c.id, m.lead_id), 'lead', m.id, m.direction, m.channel,
         m.created_at, coalesce(m.sent_at, m.created_at), m.ai_category
  FROM lead_messages m
  LEFT JOIN leads l ON l.id = m.lead_id
  LEFT JOIN clients c ON c.id = l.client_id
`);

/** Read markers keyed the same way: a read under a linked lead counts for its client. */
const PERSON_READS_SQL = sql.raw(`
  SELECT CASE WHEN r.owner_type = 'lead' AND c.id IS NOT NULL THEN 'client' ELSE r.owner_type END AS kind,
         CASE WHEN r.owner_type = 'lead' AND c.id IS NOT NULL THEN c.id ELSE r.owner_id END AS owner_id,
         r.read_at
  FROM conversation_reads r
  LEFT JOIN leads l ON r.owner_type = 'lead' AND l.id = r.owner_id
  LEFT JOIN clients c ON c.id = l.client_id
`);

/**
 * Chats the inbox's Unread view lists: the latest inbound message is newer
 * than the read marker (the same rule as chatFlags().unread), and the chat is
 * in the people pile (chatBucket, from the latest inbound message's AI
 * category, so spam is left out). One person is one chat (a linked lead's
 * messages and reads count for its client). The unread test runs in SQL, so
 * only unread chats leave the database and the nav badge never loads the
 * message list.
 */
export function countUnreadChats(): number {
  const since = readTrackingStartedAt();
  const rows = db.all<{ cat: string | null }>(sql`
    WITH pm AS (${PERSON_MESSAGES_SQL}),
    inbound AS (
      SELECT kind, owner_id, ai_category, created_at, src,
             row_number() OVER (PARTITION BY kind, owner_id ORDER BY created_at DESC, src = 'client' DESC, id DESC) AS rn
      FROM pm WHERE direction = 'inbound'
    ),
    reads AS (
      SELECT kind, owner_id, max(read_at) AS read_at FROM (${PERSON_READS_SQL}) GROUP BY kind, owner_id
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
