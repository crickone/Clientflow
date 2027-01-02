import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { inboundEmailBucket } from "@/lib/inbox/emailDisplay";
import type { InboxItem } from "@/lib/inbox/unified";
import {
  extractReceiptAmount,
  filterInboxItems,
  isInboxItem,
  isOtherItem,
  isPriorityItem,
  isReceiptItem,
  isSentItem,
  macroTimeGroup,
  scorePriorityItem,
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

  it("respects explicit non-Dublin tenant time zones across UTC midnight boundaries", () => {
    // 2027-01-01 02:00 UTC is 2027-01-01 02:00 in Europe/Dublin,
    // but still 2026-12-31 21:00 in America/New_York!
    const utcMorningJan1 = Date.UTC(2027, 0, 1, 2, 0);
    const utcLateDec31 = Date.UTC(2026, 11, 31, 23, 0);
    assert.equal(macroTimeGroup(utcLateDec31, utcMorningJan1, "Europe/Dublin"), "Yesterday");
    assert.equal(macroTimeGroup(utcLateDec31, utcMorningJan1, "America/New_York"), "Today");
  });
});

describe("Priority, People, Receipts, and Other classification", () => {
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

  const classifiedEmail = (
    overrides: Partial<InboxItem> & { address: string; subject: string; snippet: string; hasUnsubscribe?: boolean },
  ) =>
    makeItem({
      ...overrides,
      bucket: inboundEmailBucket({
        fromName: overrides.name ?? null,
        fromEmail: overrides.address,
        hasUnsubscribe: Boolean(overrides.hasUnsubscribe),
        subject: overrides.subject,
        snippet: overrides.snippet,
      }),
    });

  const stripeReceipt = classifiedEmail({
    key: "email:stripe",
    name: "Stripe",
    address: "receipts@stripe.com",
    subject: "Your receipt from Stripe (#1234) €120.00",
    snippet: "Receipt for your payment of €120.00 to Optimal Health",
  });

  const gocardlessPayout = classifiedEmail({
    key: "email:gc",
    name: "GoCardless",
    address: "help@gocardless.com",
    subject: "Payout confirmation",
    snippet: "Your payout of €1,450.00 is on its way to your bank account.",
  });

  const promoBlast = classifiedEmail({
    key: "email:promo",
    name: "Intersport Elverys",
    address: "offers@elverys.ie",
    subject: "FLASH SALE | EXTRA 15% OFF Across the Site",
    snippet: "Shop now for New Years deals",
    hasUnsubscribe: true,
  });

  const githubAlert = classifiedEmail({
    key: "email:gh",
    name: "GitHub",
    address: "notifications@github.com",
    subject: "CI workflow run failed",
    snippet: "All jobs have failed",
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

  const failedPaymentAlert = classifiedEmail({
    key: "email:failed-pay",
    name: "LegitFit",
    address: "noreply@legitfit.com",
    subject: "Payment Failed for Juliana Anyoko ❌",
    snippet: "A recent payment from one of your clients has failed.",
  });

  const legitfitReceipt = classifiedEmail({
    key: "email:legitfit-rcpt",
    name: "LegitFit",
    address: "receipts@legitfit.com",
    subject: "Your receipt from LegitFit #2164-1958",
    snippet: "Your receipt from LegitFit #2164-1958",
  });

  const supplierInvoice = classifiedEmail({
    key: "email:oneposting",
    name: "Oneposting",
    address: "noreply@oneposting.com",
    subject: "BALLYGOWAN WATER COOLER DIV Invoice(s) for DJ O DWYER INSPIRE",
    snippet: "e-invoice Ballygowan Water Cooler Div Your Invoice is now available Online!",
  });

  const ddSetup = classifiedEmail({
    key: "email:dd-setup",
    name: "Inspire Health & Fitness",
    address: "billing@gocardless.com",
    subject: "Inspire Health & Fitness: set up Direct Debit for automatic membership renewals",
    snippet: "Set up Direct Debit for your membership",
  });

  it("identifies incoming payment receipts and keeps failed payments and promos out", () => {
    assert.equal(isReceiptItem(stripeReceipt), true);
    assert.equal(isReceiptItem(gocardlessPayout), true);
    assert.equal(isReceiptItem(legitfitReceipt), true);
    assert.equal(isReceiptItem(supplierInvoice), true);
    assert.equal(isReceiptItem(failedPaymentAlert), false);
    assert.equal(isReceiptItem(ddSetup), false);
    assert.equal(isReceiptItem(promoBlast), false);
    assert.equal(isReceiptItem(githubAlert), false);
    assert.equal(isReceiptItem(dripOutboundEmail), false);
    assert.equal(extractReceiptAmount(stripeReceipt), "€120.00");
    assert.equal(extractReceiptAmount(gocardlessPayout), "€1,450.00");

    assert.equal(isOtherItem(stripeReceipt), false);
    assert.equal(isOtherItem(gocardlessPayout), false);
    assert.equal(isOtherItem(failedPaymentAlert), true);
    assert.equal(isOtherItem(promoBlast), true);
    assert.equal(isOtherItem(githubAlert), true);
  });

  it("scores Priority items accurately with status labels and 5-bar tiers", () => {
    assert.equal(isPriorityItem(urgentLead, NOW), true);
    assert.equal(isPriorityItem(inboundClientEmail, NOW), true);
    assert.equal(isPriorityItem(recentFollowUp, NOW), true);
    assert.equal(isPriorityItem(promoBlast, NOW), false);
    assert.equal(isPriorityItem(dripOutboundEmail, NOW), false);
    assert.equal(isPriorityItem(oneWayWhatsAppReminder, NOW), false);

    const urgentScore = scorePriorityItem(urgentLead, NOW);
    const clientScore = scorePriorityItem(inboundClientEmail, NOW);
    const followScore = scorePriorityItem(recentFollowUp, NOW);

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

  it("filters Priority, People, Receipts, Other, and Sent cleanly", () => {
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
      filterInboxItems(all, { viewKey: "inbox", subFilter: "priority", prioritySort: "score", now: NOW }).map((i) => i.key),
      ["conv:lead-1", "email:in", "email:followup"],
    );
    assert.deepEqual(
      filterInboxItems(all, { viewKey: "inbox", subFilter: "people", now: NOW }).map((i) => i.key),
      ["email:followup", "email:in", "conv:lead-1"],
    );
    assert.deepEqual(
      filterInboxItems(all, { viewKey: "inbox", subFilter: "receipts", now: NOW }).map((i) => i.key),
      ["email:stripe", "email:gc"],
    );
    assert.deepEqual(
      filterInboxItems(all, { viewKey: "inbox", subFilter: "other", now: NOW }).map((i) => i.key),
      ["email:promo", "email:gh"],
    );
    assert.equal(isInboxItem(oneWayWhatsAppReminder), false);
    assert.equal(isSentItem(oneWayWhatsAppReminder), true);
  });

  it("splits Email, All messages, and Sent into Regular vs Bulk & auto cleanly", () => {
    const manualSent = makeItem({
      key: "email:manual-out",
      outbound: true,
      hasInbound: false,
      isBulkAuto: false,
      subject: "Following up on your massage",
    });
    const bulkDrip = makeItem({
      key: "email:bulk-drip",
      outbound: true,
      hasInbound: false,
      isBulkAuto: true,
      subject: "Still thinking about it?",
    });
    const items = [inboundClientEmail, manualSent, bulkDrip, stripeReceipt, promoBlast, urgentLead];

    assert.deepEqual(
      filterInboxItems(items, { viewKey: "email", emailFilter: "regular" }).map((i) => i.key),
      ["email:in", "email:manual-out"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "email", emailFilter: "bulk" }).map((i) => i.key),
      ["email:bulk-drip"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "email", emailFilter: "receipts" }).map((i) => i.key),
      ["email:stripe"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "email", emailFilter: "other" }).map((i) => i.key),
      ["email:promo"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "email", emailFilter: "all" }).map((i) => i.key),
      ["email:in", "email:manual-out", "email:bulk-drip", "email:stripe", "email:promo"],
    );

    assert.deepEqual(
      filterInboxItems(items, { viewKey: "all", streamFilter: "regular" }).map((i) => i.key),
      ["email:in", "email:manual-out", "email:stripe", "email:promo", "conv:lead-1"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "all", streamFilter: "bulk" }).map((i) => i.key),
      ["email:bulk-drip"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "sent", streamFilter: "regular" }).map((i) => i.key),
      ["email:manual-out"],
    );
    assert.deepEqual(
      filterInboxItems(items, { viewKey: "sent", streamFilter: "bulk" }).map((i) => i.key),
      ["email:bulk-drip"],
    );
  });
});
