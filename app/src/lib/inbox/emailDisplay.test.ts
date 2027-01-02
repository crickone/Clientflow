/**
 * Inbox display helpers: sender names, entity decoding, and the
 * people / notifications / promotions split.
 * Run: npx tsx src/lib/inbox/emailDisplay.test.ts
 */
import assert from "node:assert/strict";

import { brandFromDomain, classifyEmail, cleanSnippet, decodeEntities, displaySender, inboundEmailBucket, inUnreadView, isAutomatedOutboundSubject, splitAddress } from "./emailDisplay";

// Entities
assert.equal(decodeEntities("there&#39;s still time"), "there's still time");
assert.equal(decodeEntities("tomorrow&#x27;s &amp; today&rsquo;s"), "tomorrow's & today’s");
assert.equal(decodeEntities("&bogus; stays"), "&bogus; stays");

// The header that broke the old parser.
assert.deepEqual(splitAddress('"noreply - legitfit < >" <noreply@purchased-services.legitfit.com>'), {
  name: "noreply - legitfit < >",
  email: "noreply@purchased-services.legitfit.com",
});
assert.deepEqual(splitAddress("plain@example.com"), { name: "", email: "plain@example.com" });

// A row stored before the fix: the whole header sits in the address field.
assert.deepEqual(
  displaySender(null, '"noreply - legitfit < >" <noreply@transactions.legitfit.com>'),
  { name: "Legitfit", email: "noreply@transactions.legitfit.com" },
);
// Name present but noisy.
assert.equal(displaySender("noreply - legitfit < >", "noreply@reminders.legitfit.com").name, "Legitfit");
// A real person is left alone.
assert.equal(displaySender("Bill O'Flynn", "bill@bofsports.ie").name, "Bill O'Flynn");
assert.equal(displaySender("Stephanie Williford, CEO, EB Medicine", "news@ebmedicine.net").name, "Stephanie Williford, CEO, EB Medicine");
// No name at all: the brand in the domain.
assert.equal(displaySender("", "hello@acme.co.uk").name, "Acme");
assert.equal(brandFromDomain("x@mg.inspirehealthandfitness.ie"), "Inspirehealthandfitness");

// A personal address says nothing about the brand: show the address.
assert.equal(displaySender("", "keegancormac16@gmail.com").name, "keegancormac16@gmail.com");
assert.equal(cleanSnippet("Hi\u034f \u200c\u00a0 there&#39;s   more"), "Hi there's more");

// Buckets
assert.equal(classifyEmail({ direction: "in", fromEmail: "noreply@legitfit.com", fromName: null, hasUnsubscribe: true }), "notifications");
assert.equal(classifyEmail({ direction: "in", fromEmail: "no-reply@x.com", fromName: null, hasUnsubscribe: false }), "notifications");
assert.equal(classifyEmail({ direction: "in", fromEmail: "news@ebmedicine.net", fromName: "Stephanie", hasUnsubscribe: true }), "promotions");
assert.equal(classifyEmail({ direction: "in", fromEmail: "dan@bofsports.ie", fromName: "Dan", hasUnsubscribe: false }), "people");
assert.equal(classifyEmail({ direction: "out", fromEmail: "noreply@x.com", fromName: null, hasUnsubscribe: true }), "people");

assert.equal(classifyEmail({ direction: "in", fromEmail: "failed-payments+acct_1s2c@stripe.com", fromName: "Post It Local", hasUnsubscribe: false }), "notifications");
assert.equal(classifyEmail({ direction: "in", fromEmail: "sarah.payne@gmail.com", fromName: "Sarah", hasUnsubscribe: false }), "people");

// A thread's pile from its latest inbound message (SQL gives 0/1 for the unsubscribe check).
assert.equal(inboundEmailBucket({ fromName: "Sarah", fromEmail: "sarah@example.com", hasUnsubscribe: 0 }), "people");
assert.equal(inboundEmailBucket({ fromName: "Shop", fromEmail: "news@example.com", hasUnsubscribe: 1 }), "promotions");
assert.equal(inboundEmailBucket({ fromName: null, fromEmail: "noreply@example.com", hasUnsubscribe: false }), "notifications");

// The Unread view: unread and in the people pile.
assert.equal(inUnreadView({ unread: true, bucket: "people" }), true);
assert.equal(inUnreadView({ unread: false, bucket: "people" }), false);
assert.equal(inUnreadView({ unread: true, bucket: "receipts" }), false);
assert.equal(inUnreadView({ unread: true, bucket: "promotions" }), false);
assert.equal(inUnreadView({ unread: true, bucket: "notifications" }), false);

// First-class receipts bucket: payment receipts, invoices, and payouts go to "receipts",
// never inflating "people" or unread badges, while failed payments stay "notifications"
// and a real client replying "Re: Your receipt" stays in "people".
assert.equal(
  inboundEmailBucket({
    fromName: "Stripe",
    fromEmail: "receipts@stripe.com",
    hasUnsubscribe: 0,
    subject: "Your receipt from Stripe (#1234) €120.00",
    snippet: "Receipt for your payment of €120.00",
  }),
  "receipts",
);
assert.equal(
  inboundEmailBucket({
    fromName: "Ballygowan Accounts",
    fromEmail: "accounts@supplier.ie",
    hasUnsubscribe: 0,
    subject: "Tax Invoice #4491",
    snippet: "Amount paid €84.00",
  }),
  "receipts",
);
assert.equal(
  inboundEmailBucket({
    fromName: "LegitFit",
    fromEmail: "noreply@legitfit.com",
    hasUnsubscribe: 0,
    subject: "Payment Failed for Juliana",
    snippet: "A recent payment from one of your clients has failed.",
  }),
  "notifications",
);
assert.equal(
  inboundEmailBucket({
    fromName: "Jane Doe",
    fromEmail: "jane@gmail.com",
    hasUnsubscribe: 0,
    subject: "Re: Your receipt R-000119 from Optimal Health",
    snippet: "Thanks so much, see you Friday!",
    isReply: true,
  }),
  "people",
);

// Human replies to our nurture drips often quote our own Unsubscribe footer:
// keep them in "people" instead of burying them in promotions.
assert.equal(
  inboundEmailBucket({
    fromName: "Pat Power",
    fromEmail: "papower86@yahoo.ie",
    hasUnsubscribe: 1,
    subject: "Re: A few sessions free next week",
  }),
  "people",
);
assert.equal(
  inboundEmailBucket({
    fromName: "Geraldine",
    fromEmail: "geraldinebyrne@yahoo.co.uk",
    hasUnsubscribe: 1,
    subject: "A few sessions free next week",
    isReply: true,
  }),
  "people",
);
// Automated senders stay in notifications even if subject starts with Re:
assert.equal(
  inboundEmailBucket({
    fromName: null,
    fromEmail: "noreply@simplybook.me",
    hasUnsubscribe: 1,
    subject: "Re: Booking alert",
    isReply: true,
  }),
  "notifications",
);

// Automated outbound subject detection
assert.equal(isAutomatedOutboundSubject("Your receipt R-000119 from Optimal Health"), true);
assert.equal(isAutomatedOutboundSubject("Your Optimal Health gift voucher"), true);
assert.equal(isAutomatedOutboundSubject("Thanks for getting in touch with Optimal Health"), true);
assert.equal(isAutomatedOutboundSubject("Quick question about Friday"), false);

console.log("emailDisplay: all checks passed.");
