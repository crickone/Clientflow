import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { InboxItem } from "@/lib/inbox/unified";
import {
  extractReceiptAmount,
  filterInboxItems,
  isFocusItem,
  isInboxItem,
  isNoiseItem,
  isReceiptItem,
  isSentItem,
  macroTimeGroup,
  scoreFocusItem,
} from "./inboxModel";

const NOW = Date.UTC(2026, 11, 31, 17, 0); // 31 Dec 2026 17:00 UTC/Dublin

function makeItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    key: "email:t1",
    type: "email",
    channel: "email",
    name: "Jane Doe",
    address: "jane@example.com",
    subject: "Quick question",
    snippet: "Hi there, can I book Friday?",
    at: NOW - 3 * 3_600_000,
    unread: false,
    needsReply: false,
    bucket: "people",
    outbound: false,
    hasInbound: true,
    messageCount: 1,
    threadId: "t1",
    contact: null,
    conv: null,
    ...overrides,
  };
}

describe("macroTimeGroup", () => {
  it("buckets timestamps into Today, Yesterday, Last 7 days, Earlier this month, Last month, Earlier", () => {
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 31, 9, 0), NOW), "Today");
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 30, 18, 0), NOW), "Yesterday");
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 27, 12, 0), NOW), "Last 7 days");
    assert.equal(macroTimeGroup(Date.UTC(2026, 11, 10, 12, 0), NOW), "Earlier this month");
    assert.equal(macroTimeGroup(Date.UTC(2026, 10, 20, 12, 0), NOW), "Last month");
    assert.equal(macroTimeGroup(Date.UTC(2026, 8, 5, 12, 0), NOW), "Earlier");
  });
});

describe("Focus, Signal, Receipts, and Noise classification", () => {
  const urgentLead = makeItem({
    key: "conv:lead-1",
    type: "conversation",
    channel: "whatsapp",
    unread: true,
    needsReply: true,
    contact: { type: "lead", id: 1 },
    conv: {
      kind: "lead",
      contactId: 1,
      href: "/leads/1",
      aiCategory: "new_lead",
      aiPriority: "high",
      tags: [],
    },
  });

  const inboundClientEmail = makeItem({
    key: "email:in",
    unread: true,
    needsReply: true,
    contact: { type: "client", id: 4 },
  });

  const recentFollowUp = makeItem({
    key: "email:followup",
    outbound: true,
    hasInbound: true,
    messageCount: 3,
    unread: false,
    needsReply: false,
    contact: { type: "lead", id: 2 },
    at: NOW - 2 * 86_400_000,
  });

  const stripeReceipt = makeItem({
    key: "email:stripe",
    name: "Stripe",
    address: "receipts@stripe.com",
    subject: "Your receipt from Stripe (#1234) €120.00",
    snippet: "Receipt for your payment of €120.00 to Optimal Health",
    bucket: "notifications",
  });

  const gocardlessPayout = makeItem({
    key: "email:gc",
    name: "GoCardless",
    address: "help@gocardless.com",
    subject: "Payout confirmation",
    snippet: "Your payout of €1,450.00 is on its way to your bank account.",
    bucket: "notifications",
  });

  const promoBlast = makeItem({
    key: "email:promo",
    name: "Intersport Elverys",
    address: "offers@elverys.ie",
    subject: "FLASH SALE | EXTRA 15% OFF Across the Site",
    snippet: "Shop now for New Years deals",
    bucket: "promotions",
  });

  const githubAlert = makeItem({
    key: "email:gh",
    name: "GitHub",
    address: "notifications@github.com",
    subject: "CI workflow run failed",
    snippet: "All jobs have failed",
    bucket: "notifications",
  });

  const dripOutboundEmail = makeItem({
    key: "email:drip",
    outbound: true,
    hasInbound: false,
    unread: false,
    needsReply: false,
    messageCount: 1,
  });

  const oneWayWhatsAppReminder = makeItem({
    key: "conv:rem",
    type: "conversation",
    channel: "whatsapp",
    outbound: true,
    hasInbound: false,
    unread: false,
    needsReply: false,
    messageCount: 0,
  });

  it("identifies incoming payment receipts and keeps them out of Noise", () => {
    assert.equal(isReceiptItem(stripeReceipt), true);
    assert.equal(isReceiptItem(gocardlessPayout), true);
    assert.equal(isReceiptItem(promoBlast), false);
    assert.equal(isReceiptItem(githubAlert), false);
    assert.equal(isReceiptItem(dripOutboundEmail), false);
    assert.equal(extractReceiptAmount(stripeReceipt), "€120.00");
    assert.equal(extractReceiptAmount(gocardlessPayout), "€1,450.00");

    assert.equal(isNoiseItem(stripeReceipt), false);
    assert.equal(isNoiseItem(gocardlessPayout), false);
    assert.equal(isNoiseItem(promoBlast), true);
    assert.equal(isNoiseItem(githubAlert), true);
  });

  it("scores Focus items accurately with status labels and 5-bar tiers", () => {
    assert.equal(isFocusItem(urgentLead, NOW), true);
    assert.equal(isFocusItem(inboundClientEmail, NOW), true);
    assert.equal(isFocusItem(recentFollowUp, NOW), true);
    assert.equal(isFocusItem(promoBlast, NOW), false);
    assert.equal(isFocusItem(dripOutboundEmail, NOW), false);
    assert.equal(isFocusItem(oneWayWhatsAppReminder, NOW), false);

    const urgentScore = scoreFocusItem(urgentLead, NOW);
    const clientScore = scoreFocusItem(inboundClientEmail, NOW);
    const followScore = scoreFocusItem(recentFollowUp, NOW);

    assert.equal(urgentScore.kind, "urgent");
    assert.equal(urgentScore.label, "Urgent");
    assert.equal(urgentScore.bars, 5);
    assert.equal(urgentScore.tone, "high");

    assert.equal(clientScore.kind, "reply");
    assert.equal(clientScore.label, "Reply needed");
    assert.ok(urgentScore.score > clientScore.score);
    assert.ok(clientScore.score > followScore.score);

    assert.equal(followScore.kind, "followup");
    assert.equal(followScore.label, "Follow up");
  });

  it("filters Focus, Signal, Receipts, Noise, and Sent cleanly", () => {
    const all = [
      recentFollowUp,
      inboundClientEmail,
      urgentLead,
      stripeReceipt,
      gocardlessPayout,
      promoBlast,
      githubAlert,
      dripOutboundEmail,
      oneWayWhatsAppReminder,
    ];

    assert.deepEqual(
      filterInboxItems(all, { viewKey: "inbox", subFilter: "focus", focusSort: "score", now: NOW }).map((i) => i.key),
      ["conv:lead-1", "email:in", "email:followup"],
    );
    assert.deepEqual(
      filterInboxItems(all, { viewKey: "inbox", subFilter: "signal", now: NOW }).map((i) => i.key),
      ["email:followup", "email:in", "conv:lead-1"],
    );
    assert.deepEqual(
      filterInboxItems(all, { viewKey: "inbox", subFilter: "receipts", now: NOW }).map((i) => i.key),
      ["email:stripe", "email:gc"],
    );
    assert.deepEqual(
      filterInboxItems(all, { viewKey: "inbox", subFilter: "noise", now: NOW }).map((i) => i.key),
      ["email:promo", "email:gh"],
    );
    assert.equal(isInboxItem(oneWayWhatsAppReminder), false);
    assert.equal(isSentItem(oneWayWhatsAppReminder), true);
  });
});
