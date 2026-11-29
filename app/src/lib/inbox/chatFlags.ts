/**
 * The two inbox flags on a WhatsApp / Messenger / Instagram conversation (D6),
 * as pure rules. lib/conversations.ts and lib/inbox/conversationReads.ts read
 * the rows.
 *
 * - needsReply: the last message in the conversation came in.
 * - unread: the latest inbound message is newer than the last time staff
 *   opened the conversation (or replied to it).
 *
 * AI triage (auto-reply status, drafts, categories) decides neither, so a chat
 * that arrives while the AI allowance is used up still shows.
 */

export type ChatChannel = "whatsapp" | "messenger" | "instagram";

type At = number | Date | null | undefined;

const ms = (v: At): number | null => (v == null ? null : typeof v === "number" ? v : v.getTime());

export function chatFlags(
  last: { lastDirection: "inbound" | "outbound" | "note" | string; lastInboundAt: At },
  readAt: At,
): { needsReply: boolean; unread: boolean } {
  const inboundAt = ms(last.lastInboundAt);
  const read = ms(readAt);
  return {
    needsReply: last.lastDirection === "inbound",
    unread: inboundAt != null && (read == null || inboundAt > read),
  };
}

/** The inbox's channel for a conversation, from its latest message's channel. */
export function inboxChannel(channel: string | null | undefined): ChatChannel {
  return channel === "messenger" || channel === "instagram" ? channel : "whatsapp";
}
