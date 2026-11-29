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
 * Chats the inbox's Unread view lists: the latest inbound message is newer
 * than the read marker (the same rule as chatFlags().unread), and the chat is
 * in the people pile (chatBucket, from the latest inbound message's AI
 * category, so spam is left out). The unread test runs in SQL, so only unread
 * chats leave the database and the nav badge never loads the message list.
 */
export function countUnreadChats(): number {
  const since = readTrackingStartedAt();
  const count = (table: "lead_messages" | "client_messages", ownerCol: "lead_id" | "client_id", owners: "leads" | "clients", kind: Kind) => {
    const t = sql.raw(table);
    const col = sql.raw(ownerCol);
    const rows = db.all<{ cat: string | null }>(sql`
      SELECT (
        SELECT l.ai_category FROM ${t} l
        WHERE l.${col} = i.owner_id AND l.direction = 'inbound'
        ORDER BY l.created_at DESC LIMIT 1
      ) AS cat
      FROM (
        SELECT m.${col} AS owner_id, max(m.created_at) AS last_in
        FROM ${t} m
        WHERE m.direction = 'inbound'
        GROUP BY m.${col}
      ) i
      JOIN ${sql.raw(owners)} o ON o.id = i.owner_id
      LEFT JOIN (
        SELECT owner_id, max(read_at) AS read_at FROM conversation_reads
        WHERE owner_type = ${kind} GROUP BY owner_id
      ) r ON r.owner_id = i.owner_id
      WHERE i.last_in > max(coalesce(r.read_at, 0), ${since})
    `);
    return rows.filter((r) => inUnreadView({ unread: true, bucket: chatBucket(r.cat) })).length;
  };
  return count("lead_messages", "lead_id", "leads", "lead") + count("client_messages", "client_id", "clients", "client");
}
