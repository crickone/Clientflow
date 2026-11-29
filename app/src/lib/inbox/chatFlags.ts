/**
 * The two inbox flags on a WhatsApp / Messenger / Instagram conversation (D6),
 * as pure rules. lib/conversations.ts and lib/inbox/conversationReads.ts read
 * the rows.
 *
 * - needsReply: the last message in the conversation came in.
 * - unread: the latest inbound message is newer than the last time staff
 *   opened the conversation (or replied to it), and newer than `since`, the
 *   moment read tracking began. Chats older than that were never trackable, so
 *   they are not unread (they still need a reply if we have not answered).
 *
 * AI triage (auto-reply status, drafts, categories) decides neither, so a chat
 * that arrives while the AI allowance is used up still shows.
 */

import type { InboxBucket } from "./emailDisplay";

export type ChatChannel = "whatsapp" | "messenger" | "instagram";

type At = number | Date | null | undefined;

const ms = (v: At): number | null => (v == null ? null : typeof v === "number" ? v : v.getTime());

export function chatFlags(
  last: { lastDirection: "inbound" | "outbound" | "note" | string; lastInboundAt: At },
  readAt: At,
  /** When read tracking started for this tenant. Null = no floor. */
  since: At = null,
): { needsReply: boolean; unread: boolean } {
  const inboundAt = ms(last.lastInboundAt);
  const floor = Math.max(ms(readAt) ?? -Infinity, ms(since) ?? -Infinity);
  return {
    needsReply: last.lastDirection === "inbound",
    unread: inboundAt != null && inboundAt > floor,
  };
}

/** The inbox's channel for a conversation, from its latest message's channel. */
export function inboxChannel(channel: string | null | undefined): ChatChannel {
  return channel === "messenger" || channel === "instagram" ? channel : "whatsapp";
}

/** The pile a chat goes in: spam (AI category) sits with promotions, the rest with people. */
export function chatBucket(aiCategory: string | null | undefined): InboxBucket {
  return aiCategory === "spam" ? "promotions" : "people";
}
