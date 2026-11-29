import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { readKey, setKey } from "@/lib/settings";
import { conversationReads } from "@/lib/db/schema";
import { inboxChannel } from "./chatFlags";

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
export function tryMarkConversationRead(kind: Kind, contactId: number, channel: string | null): void {
  try {
    markConversationRead(kind, contactId, channel);
  } catch (err) {
    console.error("[inbox] could not mark the conversation read", err);
  }
}

const TRACKING_KEY = "chat_read_tracking_started_at";

/**
 * When read tracking began for this tenant (ms): set by the boot migration the
 * first time conversation_reads is created. Chats whose latest inbound message
 * is older are not unread. 0 when unset, which means no floor.
 */
export function readTrackingStartedAt(): number {
  const v = Number(readKey<number | null>(TRACKING_KEY, null));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Tests only: move the start instant. */
export function setReadTrackingStartedAt(at: number): void {
  setKey(TRACKING_KEY, at);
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
 * Conversations whose latest inbound message is newer than their read marker:
 * the same rule as chatFlags().unread, in one SQL count per source so the nav
 * badge and the dashboard never load the message list.
 */
export function countUnreadChats(): number {
  const since = readTrackingStartedAt();
  const count = (table: "lead_messages" | "client_messages", ownerCol: "lead_id" | "client_id", owners: "leads" | "clients", kind: Kind) => {
    const row = db.get<{ n: number }>(
      sql.raw(`
        SELECT count(*) AS n FROM (
          SELECT m.${ownerCol} AS owner_id, max(m.created_at) AS last_in
          FROM ${table} m
          JOIN ${owners} o ON o.id = m.${ownerCol}
          WHERE m.direction = 'inbound'
          GROUP BY m.${ownerCol}
        ) i
        LEFT JOIN (
          SELECT owner_id, max(read_at) AS read_at FROM conversation_reads
          WHERE owner_type = '${kind}' GROUP BY owner_id
        ) r ON r.owner_id = i.owner_id
        WHERE i.last_in > max(coalesce(r.read_at, 0), ${since})
      `),
    );
    return Number(row?.n ?? 0);
  };
  return count("lead_messages", "lead_id", "leads", "lead") + count("client_messages", "client_id", "clients", "client");
}
