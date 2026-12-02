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

/** Not a staff note, a manual or system row, or an unsent AI draft. lib/conversation/sql.ts REAL_SQL is the same test. */
export function isRealMessage(m: { direction: string; channel: string | null; aiGenerated?: boolean | null; sentAt?: unknown }): boolean {
  return m.direction !== "note" && m.channel !== "manual" && m.channel !== "system" && !isUnsentDraft(m);
}

export type Priority = "high" | "normal" | "low";

/**
 * A suggested reply staff can approve and send: the AI's reply on the message
 * being answered (status "drafted"), else an unsent AI draft written after that
 * message (status "draft"). A message the AI held (flagged sensitive) never has
 * one: staff handle it personally.
 */
export type Suggestion = { text: string; status: "drafted" | "draft" };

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
   * A reply is owed and the AI left it to staff: a suggestion is waiting, or
   * the owed message was drafted or held. What the inbox list and Adonis's
   * "drafts to approve" count.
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
  let lastRealAt = -1;
  let lastInbound: T | null = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.direction === "inbound") lastInbound = r;
    if (isRealMessage(r)) {
      lastReal = r;
      lastRealAt = i;
    }
  }
  const needsReply = lastReal?.direction === "inbound";
  const inboundAt = ms(lastInbound?.createdAt);
  const floor = Math.max(ms(readAt) ?? -Infinity, ms(since) ?? -Infinity);
  let suggestion: Suggestion | null = null;
  const status = needsReply ? lastReal?.autoReplyStatus : null;
  if (needsReply && lastReal && status !== "held") {
    if (lastReal.aiSuggestedReply && status === "drafted") {
      suggestion = { text: lastReal.aiSuggestedReply, status };
    } else {
      const draft = rows.slice(lastRealAt + 1).filter((r) => isUnsentDraft(r) && !!r.content).at(-1);
      if (draft) suggestion = { text: draft.content!, status: "draft" };
    }
  }
  const p = lastReal?.aiPriority;
  return {
    last: rows.at(-1) ?? null,
    lastReal,
    lastInbound,
    needsReply,
    unread: inboundAt != null && inboundAt > floor,
    priority: needsReply && p && PRIORITIES.has(p) ? (p as Priority) : null,
    suggestion,
    awaitingStaffReview: suggestion != null || status === "drafted" || status === "held",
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
