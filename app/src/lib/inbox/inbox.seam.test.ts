// Run: npm test -- src/lib/inbox/inbox.seam.test.ts
//
// Seam tests for Inbox classification:
//   - "receipts" is a first-class InboxBucket excluded from People, Unread, and Needs reply;
//   - countUnreadEmailThreads() computes thread-level hasOut and passes snippet + isReply
//     into inboundEmailBucket(), guaranteeing 100% parity with listInboxItems("two-way")
//     even when a person replies to an outbound nurture drip (quoted unsubscribe, no "Re:").
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { inUnreadView } = requireLocal("./emailDisplay") as typeof import("./emailDisplay");
  const { countUnreadEmailThreads, listInboxItems } = requireLocal("./unified") as typeof import("./unified");

  const slug = "inbox-classification-seam-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Inbox Seam Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  let passed = 0;
  const check = (name: string, cond: boolean) => {
    assert.ok(cond, name);
    passed++;
  };

  try {
    const tdb = getTenantDbById(tid);
    const now = Date.UTC(2027, 0, 2, 12, 0, 0);

    // 1. Thread with outbound nurture drip + unread human reply quoting our unsubscribe footer (NO "Re:" prefix!)
    tdb
      .insert(schema.emailMessages)
      .values({
        gmailMessageId: "msg-drip-out",
        gmailThreadId: "thread-drip-reply",
        direction: "out",
        fromEmail: "info@clinic.ie",
        fromName: "Clinic",
        toEmail: "geraldine@yahoo.co.uk",
        subject: "A few sessions free next week",
        snippet: "Hi Geraldine, we have spots free... Unsubscribe",
        bodyText: "Hi Geraldine... Unsubscribe",
        hasUnsubscribe: 1,
        isRead: true,
        internalDate: new Date(now - 3600_000),
      })
      .run();
    tdb
      .insert(schema.emailMessages)
      .values({
        gmailMessageId: "msg-drip-in",
        gmailThreadId: "thread-drip-reply",
        direction: "in",
        fromEmail: "geraldine@yahoo.co.uk",
        fromName: "Geraldine Byrne",
        toEmail: "info@clinic.ie",
        subject: "A few sessions free next week",
        snippet: "Yes please, Tuesday at 11 works for me!",
        bodyText: "Yes please, Tuesday at 11 works for me! > Unsubscribe",
        hasUnsubscribe: 1,
        isRead: false,
        internalDate: new Date(now - 1800_000),
      })
      .run();

    // 2. Unread receipt email from a non-noreply human-looking supplier address -> must be bucket "receipts" and NOT counted as unread!
    tdb
      .insert(schema.emailMessages)
      .values({
        gmailMessageId: "msg-supplier-receipt",
        gmailThreadId: "thread-supplier-receipt",
        direction: "in",
        fromEmail: "mary@ballygowansupplies.ie",
        fromName: "Mary",
        toEmail: "info@clinic.ie",
        subject: "January delivery",
        snippet: "Thank you for your payment. Receipt for your payment of €85.00 attached.",
        bodyText: "Receipt for your payment of €85.00",
        hasUnsubscribe: 0,
        isRead: false,
        internalDate: new Date(now - 1200_000),
      })
      .run();

    // 3. Unread promotional newsletter -> must be bucket "promotions" and NOT counted as unread
    tdb
      .insert(schema.emailMessages)
      .values({
        gmailMessageId: "msg-promo",
        gmailThreadId: "thread-promo",
        direction: "in",
        fromEmail: "news@brand.ie",
        fromName: "Brand Deals",
        toEmail: "info@clinic.ie",
        subject: "FLASH SALE 20% off",
        snippet: "Shop now before midnight",
        bodyText: "Shop now. Click to unsubscribe.",
        hasUnsubscribe: 1,
        isRead: false,
        internalDate: new Date(now - 900_000),
      })
      .run();

    // 4. Unread normal human enquiry -> bucket "people" and counted as unread
    tdb
      .insert(schema.emailMessages)
      .values({
        gmailMessageId: "msg-human",
        gmailThreadId: "thread-human",
        direction: "in",
        fromEmail: "david@gmail.com",
        fromName: "David Kelly",
        toEmail: "info@clinic.ie",
        subject: "Question about hyperbaric",
        snippet: "Hi, do you have openings this Saturday?",
        bodyText: "Hi, do you have openings this Saturday?",
        hasUnsubscribe: 0,
        isRead: false,
        internalDate: new Date(now - 600_000),
      })
      .run();

    // 5. Unread failed payment alert -> bucket "notifications" (NOT "receipts", NOT "people")
    tdb
      .insert(schema.emailMessages)
      .values({
        gmailMessageId: "msg-failed",
        gmailThreadId: "thread-failed",
        direction: "in",
        fromEmail: "noreply@stripe.com",
        fromName: "Stripe",
        toEmail: "info@clinic.ie",
        subject: "Payment failed for invoice #99",
        snippet: "Card was declined. Action required.",
        bodyText: "Card was declined.",
        hasUnsubscribe: 0,
        isRead: false,
        internalDate: new Date(now - 300_000),
      })
      .run();

    runWithTenant(tid, () => {
      const items = listInboxItems("two-way", tid).filter((i) => i.channel === "email");
      const byKey = new Map(items.map((i) => [i.key, i]));

      const dripReply = byKey.get("email:thread-drip-reply");
      check("nurture drip human reply is rescued to people bucket via hasOut", dripReply?.bucket === "people" && dripReply.unread === true && dripReply.needsReply === true);

      const receipt = byKey.get("email:thread-supplier-receipt");
      check("supplier receipt via snippet is classified into first-class receipts bucket", receipt?.bucket === "receipts");
      check("receipt never sets needsReply or appears in Unread view", receipt?.needsReply === false && !inUnreadView(receipt!));

      const failed = byKey.get("email:thread-failed");
      check("failed payment alert stays in notifications, not receipts", failed?.bucket === "notifications");

      const promo = byKey.get("email:thread-promo");
      check("promo newsletter stays in promotions", promo?.bucket === "promotions");

      const listUnreadCount = items.filter(inUnreadView).length;
      const badgeUnreadCount = countUnreadEmailThreads();
      check("listInboxItems Unread count equals 2 (drip reply + David Kelly)", listUnreadCount === 2);
      check("countUnreadEmailThreads agrees 100% with listInboxItems Unread view (hasOut parity + receipts excluded)", badgeUnreadCount === listUnreadCount);
    });

    console.log(`inbox.seam.test.ts: ${passed} checks passed.`);
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
