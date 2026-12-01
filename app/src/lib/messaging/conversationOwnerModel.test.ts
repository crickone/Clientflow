// Run: npm test -- src/lib/messaging/conversationOwnerModel.test.ts
//
// One person's chat stored on two records shows each message once: the same
// provider id is one message; with no provider id, the same channel,
// direction, second and words are one message; two different provider ids
// are never one message. The first copy (the owner's) is the one kept.
import assert from "node:assert/strict";

import { byTime, dedupeMessages, fallbackKey, isChatChannel, MessageSet, readThroughId } from "./conversationOwnerModel";

const msg = (over: Partial<{ providerMessageId: string | null; channel: string | null; direction: string; content: string; at: number; from: string }>) => ({
  providerMessageId: over.providerMessageId ?? null,
  channel: over.channel === undefined ? "whatsapp" : over.channel,
  direction: over.direction ?? "inbound",
  content: over.content ?? "Hello",
  sentAt: over.at ?? 1_000_000,
  createdAt: over.at ?? 1_000_000,
  from: over.from ?? "client",
});

let n = 0;
const ok = (c: boolean, m: string) => {
  assert.ok(c, m);
  n++;
};

// Same provider id: one message, the first copy kept.
const a = msg({ providerMessageId: "p1", from: "client" });
const b = msg({ providerMessageId: "p1", from: "lead", content: "Hello " });
let out = dedupeMessages([a, b]);
ok(out.length === 1 && out[0].from === "client", "the same provider id is one message; the owner's copy is kept");

// No provider id: the fallback key decides.
out = dedupeMessages([msg({ at: 5_000_100 }), msg({ at: 5_000_900, from: "lead" })]);
ok(out.length === 1, "no id, same channel, direction, second and words: one message");
out = dedupeMessages([msg({ at: 5_000_100 }), msg({ at: 6_000_100, from: "lead" })]);
ok(out.length === 2, "a different second is a different message");
out = dedupeMessages([msg({}), msg({ direction: "outbound", from: "lead" })]);
ok(out.length === 2, "a different direction is a different message");
out = dedupeMessages([msg({}), msg({ channel: "messenger", from: "lead" })]);
ok(out.length === 2, "a different channel is a different message");

// One side has an id, the other not: still one message by the fallback key.
out = dedupeMessages([msg({}), msg({ providerMessageId: "p2", from: "lead" })]);
ok(out.length === 1, "an id-less copy and an id copy with the same key are one message");
out = dedupeMessages([msg({ providerMessageId: "p3" }), msg({ from: "lead" })]);
ok(out.length === 1, "and the other way round");

// Two different provider ids are two messages, even with the same words and second.
out = dedupeMessages([msg({ providerMessageId: "p4", content: "ok" }), msg({ providerMessageId: "p5", content: "ok", from: "lead" })]);
ok(out.length === 2, "two provider ids are never one message");

const set = new MessageSet();
set.add(msg({ providerMessageId: "x" }));
ok(set.has(msg({ providerMessageId: "x", content: "other words", at: 9 })), "the id alone matches");
ok(fallbackKey(msg({ content: "  Hi  " })) === fallbackKey(msg({ content: "Hi" })), "surrounding spaces do not matter");

ok(isChatChannel("whatsapp") && isChatChannel("messenger") && isChatChannel("instagram"), "chat channels");
ok(!isChatChannel("email") && !isChatChannel(null) && !isChatChannel("manual"), "everything else is not chat");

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
