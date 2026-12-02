/**
 * The Conversation state rules, pure (lib/conversation/model.ts). Replaces
 * lib/inbox/chatFlags.test.ts: unread follows the latest inbound row and the
 * read marker; a reply is owed when the last REAL message is theirs (a staff
 * note, a manual or system row or an unsent AI draft is not one); priority and
 * the suggested reply only exist while a reply is owed.
 * Run: npm test -- src/lib/conversation/model.test.ts
 */
import assert from "node:assert/strict";

import { chatBucket, compareThreadOrder, conversationStateOf, inboxChannel, isRealMessage, type StateRow } from "./model";

const T = 1_700_000_000_000;
const row = (direction: string, at: number, over: Partial<StateRow> = {}): StateRow => ({
  direction,
  channel: "whatsapp",
  aiGenerated: false,
  sentAt: direction === "outbound" ? at : null,
  createdAt: at,
  content: `${direction} at ${at}`,
  ...over,
});
const state = (rows: StateRow[], readAt: number | null = null, since: number | null = null) => conversationStateOf(rows, readAt, since);
const flags = (rows: StateRow[], readAt: number | null = null, since: number | null = null) => {
  const s = state(rows, readAt, since);
  return { needsReply: s.needsReply, unread: s.unread };
};

// ── unread and needs reply (the D6 flags) ──
assert.deepEqual(flags([row("inbound", T)]), { needsReply: true, unread: true }, "never opened: needs a reply and unread");
assert.deepEqual(flags([row("inbound", T)], T + 1), { needsReply: true, unread: false }, "opened after it came in");
assert.deepEqual(flags([row("inbound", T)], T), { needsReply: true, unread: false }, "opened at the same moment counts as read");
assert.deepEqual(flags([row("inbound", T + 5)], T), { needsReply: true, unread: true }, "a new message after the open is unread again");
assert.deepEqual(flags([row("inbound", T), row("outbound", T + 1)]), { needsReply: false, unread: true }, "we wrote last: unread still follows the last inbound");
assert.deepEqual(flags([row("inbound", T), row("outbound", T + 1)], T + 2), { needsReply: false, unread: false });
assert.deepEqual(flags([row("outbound", T)]), { needsReply: false, unread: false }, "only our own messages");
assert.deepEqual(flags([]), { needsReply: false, unread: false }, "no messages");
assert.deepEqual(flags([row("inbound", T)], null, T + 10), { needsReply: true, unread: false }, "read tracking began after it: not unread, still owed");
assert.deepEqual(flags([row("inbound", T)], null, T), { needsReply: true, unread: false }, "inbound at the start instant counts as before it");
assert.deepEqual(flags([row("inbound", T + 11)], null, T + 10), { needsReply: true, unread: true });
assert.deepEqual(flags([row("inbound", T + 20)], T + 30, T + 10), { needsReply: true, unread: false }, "the later of the read time and the start decides");
assert.deepEqual(flags([row("inbound", T + 20)], T + 5, T + 10), { needsReply: true, unread: true });
assert.deepEqual(
  conversationStateOf([row("inbound", T + 20, { createdAt: new Date(T + 20) })], new Date(T + 15), new Date(T + 10)).unread,
  true,
  "dates work as well as numbers",
);

// ── the last real message (owner-approved 2026-12-02) ──
assert.equal(isRealMessage({ direction: "inbound", channel: null }), true, "a legacy row with no channel is real");
assert.equal(isRealMessage({ direction: "note", channel: "manual" }), false);
assert.equal(isRealMessage({ direction: "outbound", channel: "system" }), false);
assert.equal(isRealMessage({ direction: "inbound", channel: "manual" }), false);
assert.equal(isRealMessage({ direction: "outbound", channel: "email", aiGenerated: true, sentAt: null }), false, "an unsent AI draft");
assert.equal(isRealMessage({ direction: "outbound", channel: "email", aiGenerated: true, sentAt: T }), true, "a sent AI message");
assert.equal(isRealMessage({ direction: "outbound", channel: "call", aiGenerated: false, sentAt: null }), true, "a logged outbound touch counts");

assert.deepEqual(flags([row("inbound", T), row("note", T + 1, { channel: "manual" })]), { needsReply: true, unread: true }, "needs a reply after a staff note");
assert.deepEqual(flags([row("inbound", T), row("outbound", T + 1, { channel: "system" })]).needsReply, true, "a system row is not a reply");
assert.deepEqual(flags([row("inbound", T), row("outbound", T + 1, { aiGenerated: true, sentAt: null })]).needsReply, true, "a draft is not a reply");
const afterNote = state([row("inbound", T), row("note", T + 1, { channel: "manual" })]);
assert.equal(afterNote.lastReal?.direction, "inbound", "the last real message skips the note");
assert.equal(afterNote.last?.direction, "note", "the latest row is still the note");

// ── priority only while a reply is owed ──
assert.equal(state([row("inbound", T, { aiPriority: "high" })]).priority, "high", "Urgent while owed");
assert.equal(state([row("inbound", T, { aiPriority: "high" }), row("outbound", T + 1)]).priority, null, "Urgent after our reply: gone");
assert.equal(state([row("inbound", T, { aiPriority: "high" }), row("note", T + 1, { channel: "manual" })]).priority, "high", "a note does not answer it");
assert.equal(state([row("inbound", T, { aiPriority: "bogus" })]).priority, null, "an unknown priority is none");

// ── the suggested reply only while a reply is owed ──
const drafted = row("inbound", T, { aiSuggestedReply: "Yes, 10am is free.", autoReplyStatus: "drafted" });
assert.deepEqual(state([drafted]).suggestion, { text: "Yes, 10am is free.", status: "drafted" }, "the AI's reply on the owed message");
assert.equal(state([{ ...drafted, autoReplyStatus: "held" }]).suggestion, null, "held for a human: no suggestion to approve");
assert.equal(state([{ ...drafted, autoReplyStatus: "held" }]).awaitingStaffReview, true, "but it still waits for staff");
assert.equal(state([{ ...drafted, autoReplyStatus: "held" }, row("outbound", T + 1)]).awaitingStaffReview, false, "held, then answered: nothing waits");
assert.equal(state([drafted]).awaitingStaffReview, true);
assert.equal(state([{ ...drafted, aiSuggestedReply: "" }]).awaitingStaffReview, true, "drafted with no words still counts, as before");
assert.equal(state([row("inbound", T)]).awaitingStaffReview, false, "no AI reply: nothing for review");
assert.equal(state([drafted, row("outbound", T + 1)]).suggestion, null, "answered: no suggestion");
assert.equal(state([{ ...drafted, autoReplyStatus: "approved" }]).suggestion, null, "a resolved suggestion");
assert.equal(state([{ ...drafted, autoReplyStatus: "auto_sent" }, row("outbound", T + 1, { aiGenerated: true })]).suggestion, null, "auto-sent: answered");
assert.equal(state([{ ...drafted, aiSuggestedReply: "" }]).suggestion, null, "no words, no suggestion");
// An unsent lead-page draft (an email or SMS follow-up) is never a suggestion, and never a reply.
const draftRow = row("outbound", T + 2, { channel: "email", aiGenerated: true, sentAt: null, content: "Following up on your enquiry." });
const withDraft = state([row("inbound", T), draftRow]);
assert.ok(withDraft.needsReply && withDraft.suggestion === null && !withDraft.awaitingStaffReview, "an unsent draft: still owed, nothing offered or counted");
assert.deepEqual(state([drafted, draftRow]).suggestion, { text: "Yes, 10am is free.", status: "drafted" }, "the AI's reply on the owed message still shows past a draft");

// ── one order on the same moment (created_at is whole seconds in production) ──
const r = (id: number, type: "lead" | "client", createdAt: number) => ({ id, from: { type }, createdAt });
const ordered = [r(9, "client", T), r(3, "lead", T), r(1, "client", T), r(2, "lead", T + 1000), r(8, "lead", T)].sort(compareThreadOrder);
assert.deepEqual(
  ordered.map((x) => `${x.from.type[0]}${x.id}`),
  ["l3", "l8", "c1", "c9", "l2"],
  "oldest first; on the same moment lead rows, then client rows (the client copy is the later), then lower id",
);

// ── the inbox's channel and pile ──
assert.equal(inboxChannel("messenger"), "messenger");
assert.equal(inboxChannel("instagram"), "instagram");
assert.equal(inboxChannel("whatsapp"), "whatsapp");
assert.equal(inboxChannel("sms"), "whatsapp");
assert.equal(inboxChannel(null), "whatsapp");
assert.equal(chatBucket("spam"), "promotions");
assert.equal(chatBucket("new_lead"), "people");
assert.equal(chatBucket(null), "people");

console.log("conversation model: ok");
