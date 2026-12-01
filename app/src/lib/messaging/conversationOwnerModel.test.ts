// Run: npm test -- src/lib/messaging/conversationOwnerModel.test.ts
//
// One person's chat stored on two records shows each message once: the same
// provider id is one message; with no provider id, the same channel,
// direction, second and words are one message, but only between a lead row
// and a client row (two rows of one record are two messages); two different
// provider ids are never one message. The first copy (the owner's) is kept
// and takes the files and AI read only the other copy had. A linked lead's
// chat belongs to its client only on the same number or when the client has
// none.
import assert from "node:assert/strict";

import { byTime, clientOwnsLeadChat, dedupeMessages, fallbackKey, isChatChannel, isOwnedChatRow, mergeCopies, MessageSet, readThroughId, type RowTable } from "./conversationOwnerModel";

type M = {
  providerMessageId: string | null;
  channel: string | null;
  direction: string;
  content: string;
  sentAt: number;
  createdAt: number;
  from: RowTable;
  media?: string | null;
  aiCategory?: string | null;
  autoReplyStatus?: string;
};
const msg = (over: Partial<{ providerMessageId: string | null; channel: string | null; direction: string; content: string; at: number; from: RowTable }> & Partial<Pick<M, "media" | "aiCategory" | "autoReplyStatus">>): M => ({
  providerMessageId: over.providerMessageId ?? null,
  channel: over.channel === undefined ? "whatsapp" : over.channel,
  direction: over.direction ?? "inbound",
  content: over.content ?? "Hello",
  sentAt: over.at ?? 1_000_000,
  createdAt: over.at ?? 1_000_000,
  from: over.from ?? "client",
  media: over.media ?? null,
  aiCategory: over.aiCategory ?? null,
  autoReplyStatus: over.autoReplyStatus ?? "none",
});
const dedupe = (rows: M[]) => dedupeMessages(rows, (m) => m.from);

let n = 0;
const ok = (c: boolean, m: string) => {
  assert.ok(c, m);
  n++;
};

// Same provider id: one message, the first copy kept.
let out = dedupe([msg({ providerMessageId: "p1" }), msg({ providerMessageId: "p1", from: "lead", content: "Hello " })]);
ok(out.length === 1 && out[0].from === "client", "the same provider id is one message; the owner's copy is kept");

// No provider id: the fallback key decides, across tables only.
out = dedupe([msg({ at: 5_000_100 }), msg({ at: 5_000_900, from: "lead" })]);
ok(out.length === 1, "no id, same channel, direction, second and words, lead against client: one message");
out = dedupe([msg({ at: 5_000_100 }), msg({ at: 5_000_900 })]);
ok(out.length === 2, "two such rows of one record are two messages");
out = dedupe([msg({ from: "lead" }), msg({ from: "lead" })]);
ok(out.length === 2, "the same between two lead rows");
out = dedupe([msg({ at: 5_000_100 }), msg({ at: 6_000_100, from: "lead" })]);
ok(out.length === 2, "a different second is a different message");
out = dedupe([msg({}), msg({ direction: "outbound", from: "lead" })]);
ok(out.length === 2, "a different direction is a different message");
out = dedupe([msg({}), msg({ channel: "messenger", from: "lead" })]);
ok(out.length === 2, "a different channel is a different message");

// One side has an id, the other not: still one message by the fallback key.
out = dedupe([msg({}), msg({ providerMessageId: "p2", from: "lead" })]);
ok(out.length === 1, "an id-less copy and an id copy with the same key are one message");
out = dedupe([msg({ providerMessageId: "p3" }), msg({ from: "lead" })]);
ok(out.length === 1, "and the other way round");

// Two different provider ids are two messages, even with the same words and second.
out = dedupe([msg({ providerMessageId: "p4", content: "ok" }), msg({ providerMessageId: "p5", content: "ok", from: "lead" })]);
ok(out.length === 2, "two provider ids are never one message");

// The kept copy takes what only the duplicate has.
out = dedupe([msg({ providerMessageId: "p6" }), msg({ providerMessageId: "p6", from: "lead", media: '[{"kind":"image"}]', aiCategory: "booking", autoReplyStatus: "drafted" })]);
ok(out.length === 1 && out[0].from === "client", "one message, the client's copy");
ok(out[0].media === '[{"kind":"image"}]' && out[0].aiCategory === "booking" && out[0].autoReplyStatus === "drafted", "with the lead copy's photo, AI read and draft status");
out = dedupe([msg({ providerMessageId: "p7", aiCategory: "faq", autoReplyStatus: "auto_sent" }), msg({ providerMessageId: "p7", from: "lead", aiCategory: "booking", autoReplyStatus: "drafted" })]);
ok(out[0].aiCategory === "faq" && out[0].autoReplyStatus === "auto_sent", "the kept copy's own values win");
const merged = mergeCopies({ media: null, aiSensitive: false }, { media: "x", aiSensitive: true });
ok(merged.media === "x" && merged.aiSensitive === false, "false is a value, not a gap");

const set = new MessageSet();
set.add(msg({ providerMessageId: "x" }), "client");
ok(!!set.match(msg({ providerMessageId: "x", content: "other words", at: 9 }), "client"), "the id alone matches");
out = dedupe([msg({}), msg({ from: "lead" }), msg({ from: "lead" })]);
ok(out.length === 2, "one client copy stands for one lead copy: two alike lead rows against one client row leave one");
ok(fallbackKey(msg({ content: "  Hi  " })) === fallbackKey(msg({ content: "Hi" })), "surrounding spaces do not matter");

ok(isChatChannel("whatsapp") && isChatChannel("messenger") && isChatChannel("instagram"), "chat channels");
ok(!isChatChannel("email") && !isChatChannel(null) && !isChatChannel("manual"), "everything else is not chat");
ok(isOwnedChatRow({ channel: "whatsapp", direction: "outbound", aiGenerated: false, sentAt: 1 }), "a sent WhatsApp is chat");
ok(!isOwnedChatRow({ channel: "whatsapp", direction: "outbound", aiGenerated: true, sentAt: null }), "an unsent draft is not");
ok(!isOwnedChatRow({ channel: "email", direction: "outbound", aiGenerated: false, sentAt: 1 }), "nor an email");

ok(clientOwnsLeadChat("353870000001", "353870000001"), "the same number: the client owns the chat");
ok(clientOwnsLeadChat("353870000001", ""), "the client has no number: the client owns the chat");
ok(!clientOwnsLeadChat("353870000001", "353870000002"), "a different number: the lead keeps its chat");
ok(!clientOwnsLeadChat("", "353870000002"), "a lead with no number and a client with one: the lead keeps its chat");

ok(readThroughId(5) < 0 && readThroughId(5) !== readThroughId(6) && readThroughId(1) !== -1, "read-through ids are negative, distinct and clear of -1");
ok(readThroughId(1) > -Date.now(), "and never meet the -Date.now() ids of unsaved rows");

const sorted = byTime([
  { createdAt: 3, k: "c" },
  { createdAt: 1, k: "a" },
  { createdAt: 3, k: "d" },
  { createdAt: 2, k: "b" },
]);
ok(sorted.map((s) => s.k).join("") === "abcd", "oldest first, ties in the order given");

console.log(`conversationOwnerModel: ${n} checks passed.`);
