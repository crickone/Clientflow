// Run: npm test -- src/lib/dashboard/metrics/email.test.ts
import assert from "node:assert/strict";
import { automatedEmailSub, automatedTriggerLabel, campaignRates, linkGroup, linkLabel, netDeltaPct } from "./email";
import { EMPTY_SEND_STATS, addSendStats, type SendStats } from "../../marketing/sendStatsModel";

// Cumulative stats (lib/marketing/sendStats): each send counts in every stage
// it reached, so an opened email is also delivered.
const stats = (s: Partial<SendStats>): SendStats => ({ ...EMPTY_SEND_STATS, ...s });
const c = stats({ sent: 120, delivered: 100, opened: 30, clicked: 10, unsubscribed: 5, complained: 5, bounced: 20, failed: 3 });
const r = campaignRates(c);
assert.equal(r.reached, 100, "reached = delivered");
assert.equal(r.openRate, 30, "opened / delivered, as the campaign page");
assert.equal(r.clickRate, 10, "clicked / delivered, as the campaign page");
assert.equal(r.deliveredRate, 83.3, "delivered / (delivered + bounced)");
assert.equal(r.bounceRate, 16.7);
assert.equal(r.complaintRate, 4.2);
assert.equal(r.unsubscribeRate, 5);
assert.equal(campaignRates(EMPTY_SEND_STATS).openRate, null, "nothing delivered");
assert.equal(campaignRates(EMPTY_SEND_STATS).bounceRate, null);
assert.equal(campaignRates(stats({ bounced: 2 })).bounceRate, 100);
assert.equal(
  campaignRates(addSendStats(stats({ delivered: 10, opened: 1 }), stats({ delivered: 90, opened: 0 }))).openRate,
  1,
  "recipient-weighted across campaigns",
);

assert.equal(linkGroup("https://example.com/book?utm=1#x"), "https://example.com/book");
assert.equal(linkGroup("not a url?x=1"), "not a url");
assert.equal(linkLabel("https://www.example.com/book/now"), "example.com/book/now");
assert.equal(linkLabel("https://example.com/" + "a".repeat(80)).length, 48);
assert.ok(linkLabel("https://example.com/" + "a".repeat(80)).endsWith("..."));

assert.equal(netDeltaPct(10, 5), 100);
assert.equal(netDeltaPct(-2, -4), 50, "improvement on a negative base is positive");
assert.equal(netDeltaPct(3, 0), null);

assert.equal(automatedTriggerLabel("lead_nurture"), "Long-term nurture");
assert.equal(automatedTriggerLabel("campaign_signup"), "Campaign sign-up");
assert.equal(automatedTriggerLabel("custom_follow_up"), "Custom follow up");
assert.equal(automatedTriggerLabel("   "), "Other");

assert.equal(automatedEmailSub(3936, 0), "3,936 queued ahead");
assert.equal(automatedEmailSub(12, 3), "12 queued ahead, 3 failed");
assert.equal(automatedEmailSub(0, 4), "4 failed");
assert.equal(automatedEmailSub(10, 0, 5), "10 queued ahead, 5 held");
assert.equal(automatedEmailSub(0, 0), "Follow-up and nurture flows");

console.log("email.test.ts: ok");
