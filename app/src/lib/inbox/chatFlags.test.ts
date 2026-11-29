/**
 * Chat flags (D6): a WhatsApp / Messenger / Instagram conversation needs a
 * reply when its last message came in, and is unread until staff open it.
 * AI triage plays no part.
 * Run: npm test -- src/lib/inbox/chatFlags.test.ts
 */
import assert from "node:assert/strict";

import { chatBucket, chatFlags, inboxChannel } from "./chatFlags";

const T = 1_700_000_000_000;

// Last message inbound, never opened: needs a reply and unread.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T }, null), { needsReply: true, unread: true });

// Opened after it came in: still needs a reply, no longer unread.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T }, T + 1), { needsReply: true, unread: false });

// Opened at the same moment counts as read.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T }, T), { needsReply: true, unread: false });

// A new message after the last open is unread again.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T + 5 }, T), { needsReply: true, unread: true });

// We wrote last: no reply needed. Unread still follows the last inbound
// message, so an auto-reply does not count as staff having seen it.
assert.deepEqual(chatFlags({ lastDirection: "outbound", lastInboundAt: T }, null), { needsReply: false, unread: true });
assert.deepEqual(chatFlags({ lastDirection: "outbound", lastInboundAt: T }, T + 1), { needsReply: false, unread: false });

// Only our own messages: nothing to read, nothing to answer.
assert.deepEqual(chatFlags({ lastDirection: "outbound", lastInboundAt: null }, null), { needsReply: false, unread: false });

// A note last is not a reply from them.
assert.deepEqual(chatFlags({ lastDirection: "note", lastInboundAt: T }, T + 1), { needsReply: false, unread: false });

// Dates work as well as numbers.
assert.deepEqual(
  chatFlags({ lastDirection: "inbound", lastInboundAt: new Date(T + 5) }, new Date(T)),
  { needsReply: true, unread: true },
);

// Read tracking started after the last inbound message: not unread, still needs a reply.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T }, null, T + 10), { needsReply: true, unread: false });
// Inbound at the start instant counts as before it.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T }, null, T), { needsReply: true, unread: false });
// Inbound after tracking started and never opened: unread.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T + 11 }, null, T + 10), { needsReply: true, unread: true });
// The later of the read time and the start decides.
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T + 20 }, T + 30, T + 10), { needsReply: true, unread: false });
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T + 20 }, T + 5, T + 10), { needsReply: true, unread: true });
assert.deepEqual(chatFlags({ lastDirection: "inbound", lastInboundAt: T + 20 }, T + 15, new Date(T + 10)), { needsReply: true, unread: true });

// The inbox's channel for a conversation: Messenger and Instagram as they are, everything else WhatsApp.
assert.equal(inboxChannel("messenger"), "messenger");
assert.equal(inboxChannel("instagram"), "instagram");
assert.equal(inboxChannel("whatsapp"), "whatsapp");
assert.equal(inboxChannel("sms"), "whatsapp");
assert.equal(inboxChannel(null), "whatsapp");

// The pile a chat sits in: spam with promotions, everything else with people.
assert.equal(chatBucket("spam"), "promotions");
assert.equal(chatBucket("new_lead"), "people");
assert.equal(chatBucket(null), "people");

console.log("chatFlags.test.ts: ok");
