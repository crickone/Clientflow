import "server-only";

/**
 * Conversation state: the one module that answers every read question about
 * a person's chat (CONTEXT.md "Conversation").
 *
 * Interface:
 *   One person
 *     conversationThread(person, { view })  the thread, each message once, media and AI read merged
 *     conversationState(person)             last real message, reply owed, unread, current priority, waiting suggestion
 *     replyTarget(person)                   where a reply goes: channel, record, WhatsApp number (and whose), DM conversation
 *     conversationDetail(person)            the inbox's reading pane (thread + state + contact + reply note)
 *   Every Conversation
 *     listConversations()                   the inbox list, each row with its state
 *     countUnreadChats()                    the Unread view's chat count (SQL)
 *     awaitingReply(limit)                  Conversations that owe a reply, longest-waiting first (SQL)
 *     messagesInRange(from, to, opts)       messages in a time range, each once, each person once
 *     lastMessageTimes()                    each record's latest message and latest inbound, as its page shows them
 *   Read markers
 *     markConversationRead / tryMarkConversationRead, READ_TRACKING_KEY
 *
 * Behind it: the owner rule (lib/messaging/conversationOwner and its pure
 * model), dedupe, which rows count (model.isRealMessage), read markers,
 * priority, the waiting suggestion and the reply channel. Two paths read the
 * same rules: TS (rows.ts, list.ts, person.ts, over model.ts) and SQL (sql.ts,
 * for counts that must not load every message). conversation.test.ts holds
 * both to one fixture.
 *
 * `person` is { type: "lead" | "client", id }: any record of the person; the
 * module finds the Conversation's owner. Runs in the ambient tenant.
 */

export { conversationThread, messagesInRange, lastMessageTimes } from "./rows";
export type { ConversationMessage, PersonMessage, RangeMessage, MessageTimes } from "./rows";
export { conversationState, conversationDetail, replyTarget } from "./person";
export type { ConversationState, ConversationDetail, ReplyTarget, DmTarget } from "./person";
export { listConversations } from "./list";
export type { ConversationSummary, ConvTag } from "./list";
export { countUnreadChats, awaitingReply } from "./sql";
export type { AwaitingReply } from "./sql";
export { markConversationRead, tryMarkConversationRead, READ_TRACKING_KEY } from "./reads";
export { chatBucket, inboxChannel, isRealMessage } from "./model";
export type { ReplyChannel, Priority, Suggestion } from "./model";
