import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { readKey } from "@/lib/settings";
import { conversationReads } from "@/lib/db/schema";
import { conversationRecords, type ChatOwner } from "@/lib/messaging/conversationOwner";
import { inboxChannel } from "./model";

/**
 * Read markers for WhatsApp / Messenger / Instagram conversations (D6). Staff
 * opening a conversation in the inbox, or replying to it, writes `read_at`.
 * Keyed like conversation_tags (lead or client, id) plus the channel; a
 * conversation's read time is the latest across its channels and its records
 * (a read under a lead whose chat its client owns counts for the client).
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

/** The latest read time across these records, or null when none was ever opened. */
export function latestRead(records: ChatOwner[], markers: Map<string, number> = readMarkers()): number | null {
  const times = records.map((r) => markers.get(`${r.type}:${r.id}`)).filter((t): t is number => t != null);
  return times.length ? Math.max(...times) : null;
}

/** The latest read time of the conversation this record belongs to. */
export function conversationReadAt(record: ChatOwner): number | null {
  return latestRead(conversationRecords(record));
}
