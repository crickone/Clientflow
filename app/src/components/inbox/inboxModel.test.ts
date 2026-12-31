import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { InboxItem } from "@/lib/inbox/unified";
import {
  filterInboxItems,
  isInboxItem,
  isSentItem,
  macroTimeGroup,
} from "./inboxModel";

function makeItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    key: "email:t1",
    type: "email",
    channel: "email",
    name: "Jane Doe",
    address: "jane@example.com",
    subject: "Quick question",
    snippet: "Hi there, can I book Friday?",
    at: Date.UTC(2026, 11, 31, 14, 0),
    unread: false,
    needsReply: false,
    bucket: "people",
    outbound: false,
    messageCount: 1,
    threadId: "t1",
    contact: null,
    conv: null,
    ...overrides,
  };
}

describe("macroTimeGroup", () => {
  const now = Date.UTC(2026, 11, 31, 17, 0); // 31 Dec 2026 17:00 UTC/Dublin

  it("buckets timestamps into Today, Yesterday, Last 7 days, Earlier this month, Last month, Earlier", () => {
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 31, 9, 0), now), "Today");
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 30, 18, 0), now), "Yesterday");
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 27, 12, 0), now), "Last 7 days");
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 10, 12, 0), now), "Earlier this month");
    assert.equal(macroTimeGroup(Date.UTC(2026, 10, 20, 12, 0), now), "Last month");
    assert.equal(macroTimeGroup(Date.UTC(2026, 8, 5, 12, 0), now), "Earlier");
  });
});

describe("Inbox vs Sent separation", () => {
  const inboundEmail = makeItem({
    key: "email:in",
    unread: true,
    needsReply: true,
    outbound: false,
    hasInbound: true,
    messageCount: 1,
  });
  const dripOutboundEmail = makeItem({
    key: "email:drip",
    subject: "Still thinking about it?",
    snippet: "You: Hi Catherine, This is the last email in this series...",
    outbound: true,
    hasInbound: false,
    unread: false,
    needsReply: false,
    messageCount: 1,
  });
  const twoWayRepliedEmail = makeItem({
    key: "email:twoway",
    outbound: true,
    hasInbound: true,
    messageCount: 3,
    unread: false,
    needsReply: false,
  });
  const oneWayWhatsAppReminder = makeItem({
    key: "conv:client-9",
    type: "conversation",
    channel: "whatsapp",
    snippet: "You: Hi Aine, see you soon for your Infrared Therapy...",
    outbound: true,
    hasInbound: false,
    messageCount: 0,
  });
  const twoWayWhatsApp = makeItem({
    key: "conv:lead-1",
    type: "conversation",
    channel: "whatsapp",
    outbound: true,
    hasInbound: true,
    messageCount: 0,
  });

  it("keeps one-way outbound drips and reminders in Sent while combining all real channels in Inbox", () => {
    assert.equal(isInboxItem(inboundEmail), true);
    assert.equal(isInboxItem(dripOutboundEmail), false);
    assert.equal(isSentItem(dripOutboundEmail), true);
    assert.equal(isInboxItem(oneWayWhatsAppReminder), false);
    assert.equal(isSentItem(oneWayWhatsAppReminder), true);
    // Two-way conversations across email and WhatsApp stay visible in both Inbox and Sent
    assert.equal(isInboxItem(twoWayRepliedEmail), true);
    assert.equal(isSentItem(twoWayRepliedEmail), true);
    assert.equal(isInboxItem(twoWayWhatsApp), true);
    assert.equal(isSentItem(twoWayWhatsApp), true);
  });

  it("applies inline Inbox sub-filters cleanly (All, Needs reply, Unread)", () => {
    const items = [
      inboundEmail,
      dripOutboundEmail,
      twoWayRepliedEmail,
      oneWayWhatsAppReminder,
      twoWayWhatsApp,
    ];
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "inbox", subFilter: "all" }).map((i) => i.key),
      ["email:in", "email:twoway", "conv:lead-1"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "inbox", subFilter: "needs" }).map((i) => i.key),
      ["email:in"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "inbox", subFilter: "unread" }).map((i) => i.key),
      ["email:in"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "sent" }).map((i) => i.key),
      ["email:drip", "email:twoway", "conv:client-9", "conv:lead-1"],
    );
  });
});
