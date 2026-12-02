/**
 * Conversation state as pure rules (no DB, no server-only). The module's
 * readers (lib/conversation/*) gather one person's rows, each message once,
 * and hand them here; the SQL path in sql.ts writes the same rules as SQL and
 * is tested against the same fixture (conversation.test.ts).
 *
 * - A real message is one the person or the business actually said: not a
 *   staff note, not a manual or system row, not an unsent AI draft.
 * - A reply is owed when the last real message is theirs (inbound).
 * - Unread: the latest inbound row is newer than the last time staff opened
 *   or answered the chat, and newer than the moment read tracking began.
 * - Priority (the AI read on the message being answered) and the suggested
 *   reply only exist while a reply is owed.
 * - One order for rows on the same moment, on every path (compareThreadOrder
 *   here, `created_at DESC, src = 'client' DESC, id DESC` in sql.ts).
 */

import { isUnsentDraft } from "@/lib/messaging/conversationOwnerModel";
import type { InboxBucket } from "@/lib/inbox/emailDisplay";

type At = Date | number | null | undefined;

const ms = (v: At): number | null => (v == null ? null : typeof v === "number" ? v : v.getTime());

/** The channels a reply can go out on. */
export type ReplyChannel = "whatsapp" | "messenger" | "instagram";

/** The inbox's three chat channels. */
export type ChatChannel = ReplyChannel;

/** What the state rules read from a row. */
export type StateRow = {
  direction: string;
  channel: string | null;
  aiGenerated?: boolean | null;
  sentAt?: At;
  createdAt: At;
  content?: string;
  aiPriority?: string | null;
  aiSuggestedReply?: string | null;
  autoReplyStatus?: string | null;
};

/**
 * The thread order every path uses: oldest first; on the same moment
 * (created_at is whole seconds in production) a lead row before a client
 * row, so the client copy counts as the later one, then the lower id first.
 * sql.ts orders the same way, newest first: `created_at DESC, src = 'client' DESC, id DESC`.
 */
export function compareThreadOrder(a: { createdAt: At; id: number; from: { type: "lead" | "client" } }, b: { createdAt: At; id: number; from: { type: "lead" | "client" } }): number {
  const src = (r: { from: { type: string } }) => (r.from.type === "client" ? 1 : 0);
  return (ms(a.createdAt) ?? 0) - (ms(b.createdAt) ?? 0) || src(a) - src(b) || a.id - b.id;
}

/** Not a staff note, a manual or system row, or an unsent AI draft. lib/conversation/sql.ts REAL_SQL is the same test. */
export function isRealMessage(m: { direction: string; channel: string | null; aiGenerated?: boolean | null; sentAt?: unknown }): boolean {
  return m.direction !== "note" && m.channel !== "manual" && m.channel !== "system" && !isUnsentDraft(m);
}

export type Priority = "high" | "normal" | "low";

/**
 * A suggested reply staff can approve and send: the AI's reply on the message
 * being answered (status "drafted", with words). A message the AI held
 * (flagged sensitive) never has one: staff handle it personally. An unsent
 * lead-page draft (an email or SMS follow-up) is never one.
 */
export type Suggestion = { text: string; status: "drafted" };

export interface StateOf<T> {
  /** The latest row of any kind. */
  last: T | null;
  /** The latest real message. */
  lastReal: T | null;
  /** The latest inbound row: it carries the AI read and decides unread. */
  lastInbound: T | null;
  /** The last real message is theirs. */
  needsReply: boolean;
  unread: boolean;
  /** The AI's priority on the message being answered, only while a reply is owed. */
  priority: Priority | null;
  /** Only while a reply is owed, never on a held message. */
  suggestion: Suggestion | null;
  /**
   * "Suggestion waiting", the one definition: a reply is owed and the AI left
   * the owed message to staff (drafted or held). What the inbox list, Adonis's
   * "drafts to approve" and the price-change redraft count.
   */
  awaitingStaffReview: boolean;
}

const PRIORITIES = new Set(["high", "normal", "low"]);

/**
 * The state of one conversation from its rows (oldest first, each message
 * once), the latest read marker across its records and when read tracking
 * began (0 or null: no floor).
 */
export function conversationStateOf<T extends StateRow>(rows: readonly T[], readAt: At, since: At): StateOf<T> {
  let lastReal: T | null = null;
  let lastInbound: T | null = null;
  for (const r of rows) {
    if (r.direction === "inbound") lastInbound = r;
    if (isRealMessage(r)) lastReal = r;
  }
  const needsReply = lastReal?.direction === "inbound";
  const inboundAt = ms(lastInbound?.createdAt);
  const floor = Math.max(ms(readAt) ?? -Infinity, ms(since) ?? -Infinity);
  const status = needsReply ? lastReal?.autoReplyStatus : null;
  const suggestion: Suggestion | null = status === "drafted" && lastReal?.aiSuggestedReply ? { text: lastReal.aiSuggestedReply, status } : null;
  const p = lastReal?.aiPriority;
  return {
    last: rows.at(-1) ?? null,
    lastReal,
    lastInbound,
    needsReply,
    unread: inboundAt != null && inboundAt > floor,
    priority: needsReply && p && PRIORITIES.has(p) ? (p as Priority) : null,
    suggestion,
    awaitingStaffReview: status === "drafted" || status === "held",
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
