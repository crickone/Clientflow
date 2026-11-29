// Run: npm test -- src/lib/dashboard/metrics/communicationQueries.test.ts
//
// Smoke test: every communicationQueries loader once against a scratch tenant
// with a little seeded data.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../../db/control") as typeof import("../../db/control");
  const { runWithTenant } = requireLocal("../../db/tenant") as typeof import("../../db/tenant");
  const { db, schema } = requireLocal("../../db") as typeof import("../../db");
  const q = requireLocal("./communicationQueries") as typeof import("./communicationQueries");

  const slug = "dashboard-comm-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Dashboard Comm Test", `tenants/${slug}/${slug}.db`) as { id: number };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  const H = 3_600_000;
  const DAY = 24 * H;
  const now = Date.now();
  const from = now - 7 * DAY;
  const to = now + DAY;
  const at = (ms: number) => new Date(ms);

  try {
    await runWithTenant(t.id, async () => {
      const lead = db.insert(schema.leads).values({ firstName: "Lead", lastName: "One" }).returning().get();
      const client = db.insert(schema.clients).values({ firstName: "Client", lastName: "One", phone: "0" }).returning().get();

      db.insert(schema.leadMessages).values([
        { leadId: lead.id, direction: "inbound", channel: "whatsapp", content: "hi", createdAt: at(now - 3 * DAY), aiCategory: "new_lead", aiPriority: "high", aiTriagedAt: at(now - 3 * DAY), autoReplyStatus: "auto_sent" },
        { leadId: lead.id, direction: "outbound", channel: "whatsapp", content: "hello", createdAt: at(now - 3 * DAY + H), sentAt: at(now - 3 * DAY + H) },
        { leadId: lead.id, direction: "note", channel: null, content: "internal", createdAt: at(now - 3 * DAY) },
        { leadId: lead.id, direction: "outbound", channel: "system", content: "sys", createdAt: at(now - 3 * DAY) },
        { leadId: lead.id, direction: "inbound", channel: null, content: "later", createdAt: at(now - H), aiCategory: "faq", aiPriority: "normal", aiTriagedAt: at(now - H), autoReplyStatus: "drafted" },
      ]).run();
      db.insert(schema.clientMessages).values([
        { clientId: client.id, direction: "inbound", channel: "sms", content: "q", createdAt: at(now - 2 * DAY) },
      ]).run();
      db.insert(schema.emailMessages).values([
        { gmailMessageId: "g1", gmailThreadId: "th1", direction: "in", isRead: false, internalDate: at(now - 2 * DAY) },
        { gmailMessageId: "g2", gmailThreadId: "th1", direction: "out", isRead: true, internalDate: at(now - 2 * DAY + 2 * H) },
        { gmailMessageId: "g3", gmailThreadId: "th2", direction: "in", isRead: true, internalDate: null },
      ]).run();
      const tag = db.insert(schema.tags).values({ label: "Pricing", slug: "pricing" }).returning().get();
      db.insert(schema.conversationTags).values([
        { ownerType: "lead", ownerId: lead.id, tagId: tag.id },
        { ownerType: "client", ownerId: client.id, tagId: tag.id },
      ]).run();
      db.insert(schema.automationQueue).values([
        { triggerKey: "k", channel: "email", body: "b", dueAt: at(now - DAY), status: "sent", sentAt: at(now - DAY) },
        { triggerKey: "k", channel: "email", body: "b", dueAt: at(now - DAY), status: "failed" },
        { triggerKey: "k", channel: "email", body: "b", dueAt: at(now + H), status: "queued" },
        { triggerKey: "k", channel: "email", body: "b", dueAt: at(now - 60 * DAY), status: "sent", sentAt: at(now - 60 * DAY) },
      ]).run();

      assert.equal(q.unreadEmails(), 1, "only in + unread");

      const rows = q.loadMessages(from, to);
      // lead: 2 inbound + 1 outbound; client: 1; gmail: 2 (null internalDate skipped); notes and system excluded
      assert.equal(rows.length, 6);
      assert.ok(rows.some((r) => r.convo === "thread:th1" && r.direction === "outbound" && r.channel === "email"));
      assert.ok(rows.some((r) => r.convo === `lead:${lead.id}` && r.channel === null));
      assert.ok(rows.every((r) => typeof r.atMs === "number"));

      const answered = db.insert(schema.leads).values({ firstName: "Answered" }).returning().get();
      db.insert(schema.leadMessages).values([
        { leadId: answered.id, direction: "inbound", channel: "sms", content: "q", createdAt: at(now - 2 * H) },
        { leadId: answered.id, direction: "outbound", channel: "sms", content: "a", createdAt: at(now - H), sentAt: at(now - H) },
      ]).run();
      const waiting = q.awaitingReply(10);
      assert.deepEqual(waiting.map((w) => [w.kind, w.name, w.href]), [
        ["client", "Client One", `/clients/${client.id}`],
        ["lead", "Lead One", `/leads/${lead.id}`],
      ], "oldest wait first; answered and note/system-only excluded");
      assert.equal(q.awaitingReply(1).length, 1);

      // Unread chats (D6): latest inbound newer than the read marker; AI status plays no part.
      const reads = requireLocal("../../inbox/conversationReads") as typeof import("../../inbox/conversationReads");
      const { listConversations } = requireLocal("../../conversations") as typeof import("../../conversations");
      const { setKey } = requireLocal("../../settings") as typeof import("../../settings");
      const setTrackingStart = (ms: number) => setKey(reads.READ_TRACKING_KEY, ms);
      const flagsOf = (kind: "lead" | "client", id: number) => {
        const c = listConversations().find((x) => x.kind === kind && x.contactId === id);
        return c ? { unread: c.unread, needsReply: c.needsReply } : null;
      };
      // The scratch tenant's tracking start is its creation time, after the seeded messages.
      // Backlog rule first: chats from before tracking began are not unread but still need a reply.
      assert.ok(reads.readTrackingStartedAt() > 0, "the boot migration recorded when tracking started");
      assert.equal(reads.countUnreadChats(), 0, "chats from before tracking began are not unread");
      assert.deepEqual(flagsOf("client", client.id), { unread: false, needsReply: true }, "before tracking: not unread, still needs a reply");
      setTrackingStart(now - 30 * DAY);
      assert.equal(reads.countUnreadChats(), 3, "never opened: every conversation with an inbound message");
      assert.deepEqual(q.countUnreadInbox({ twoWayEmail: true }), { emails: 1, chats: 3, total: 4 });
      assert.deepEqual(q.countUnreadInbox({ twoWayEmail: false }), { emails: 0, chats: 3, total: 3 }, "the sent log has no unread email");
      assert.deepEqual(flagsOf("client", client.id), { unread: true, needsReply: true }, "untriaged inbound still shows");
      assert.deepEqual(flagsOf("lead", answered.id), { unread: true, needsReply: false });

      reads.markConversationRead("lead", lead.id, "whatsapp", now);
      reads.markConversationRead("client", client.id, null, now - 3 * DAY);
      reads.markConversationRead("lead", answered.id, "messenger", now);
      assert.equal(reads.countUnreadChats(), 1, "opened before the inbound message stays unread");
      assert.deepEqual(flagsOf("lead", lead.id), { unread: false, needsReply: true }, "opened, still waiting on a reply");
      assert.deepEqual(flagsOf("client", client.id), { unread: true, needsReply: true });
      assert.equal(listConversations().filter((c) => c.unread).length, 1, "the list agrees with the count");

      reads.markConversationRead("lead", lead.id, "whatsapp", now - 10 * DAY);
      assert.equal(reads.countUnreadChats(), 1, "an older mark never moves the read time back");
      reads.markConversationRead("client", client.id, "sms", now);
      assert.equal(reads.countUnreadChats(), 0, "read time is the latest across channels");
      db.insert(schema.leadMessages).values({ leadId: lead.id, direction: "inbound", channel: "whatsapp", content: "again", createdAt: at(now + H) }).run();
      assert.equal(reads.countUnreadChats(), 1, "a new message after the open is unread again");

      // A chat that arrives after tracking started is unread; one from before is not.
      setTrackingStart(now + 2 * H);
      assert.equal(reads.countUnreadChats(), 0, "all inbound messages are before the new start");
      db.insert(schema.leadMessages).values({ leadId: answered.id, direction: "inbound", channel: "whatsapp", content: "after start", createdAt: at(now + 3 * H) }).run();
      assert.equal(reads.countUnreadChats(), 1, "inbound after tracking started is unread");
      assert.deepEqual(flagsOf("lead", answered.id), { unread: true, needsReply: true });
      assert.equal(listConversations().filter((c) => c.unread).length, 1, "the list agrees with the count");
      assert.deepEqual(flagsOf("client", client.id), { unread: false, needsReply: true });

      // The count is what the Inbox's Unread view lists: people only. Automated
      // mail, promotions and spam chats are left out; a thread counts once.
      const { listInboxItems } = requireLocal("../../inbox/unified") as typeof import("../../inbox/unified");
      const { inUnreadView } = requireLocal("../../inbox/emailDisplay") as typeof import("../../inbox/emailDisplay");
      const spam = db.insert(schema.leads).values({ firstName: "Spam" }).returning().get();
      db.insert(schema.leadMessages).values({ leadId: spam.id, direction: "inbound", channel: "whatsapp", content: "offer", createdAt: at(now + 4 * H), aiCategory: "spam" }).run();
      db.insert(schema.emailMessages).values([
        { gmailMessageId: "n1", gmailThreadId: "th3", direction: "in", isRead: false, fromEmail: "noreply@example.com", fromName: "Example", internalDate: at(now - H) },
        { gmailMessageId: "p1", gmailThreadId: "th4", direction: "in", isRead: false, fromEmail: "news@example.com", fromName: "News", bodyText: "Click to unsubscribe", internalDate: at(now - H) },
        { gmailMessageId: "x1", gmailThreadId: "th5", direction: "in", isRead: false, fromEmail: "person@example.com", fromName: "A Person", internalDate: at(now - 3 * H) },
        { gmailMessageId: "x2", gmailThreadId: "th5", direction: "in", isRead: false, fromEmail: "person@example.com", fromName: "A Person", internalDate: at(now - 2 * H) },
        { gmailMessageId: "x3", gmailThreadId: "th5", direction: "out", isRead: true, internalDate: at(now - H) },
      ]).run();
      const unreadView = listInboxItems("two-way").filter(inUnreadView);
      const counted = q.countUnreadInbox({ twoWayEmail: true });
      assert.deepEqual(counted, { emails: 2, chats: 1, total: 3 }, "th1 and th5; the answered lead; not the notification, promotion or spam chat");
      assert.equal(unreadView.filter((i) => i.type === "email").length, counted.emails, "emails agree with the Unread view");
      assert.equal(unreadView.filter((i) => i.type === "conversation").length, counted.chats, "chats agree with the Unread view");
      assert.equal(unreadView.length, counted.total, "the badge is the Unread view's length");

      assert.deepEqual(q.triageReplyCounts(from, to), { triaged: 2, autoSent: 1, forReview: 1 });
      assert.deepEqual(q.topTags(from, to, 8), [{ label: "Pricing", value: 2 }]);
      assert.deepEqual(q.automationCounts(from, to), { sent: 1, failed: 1, queued: 1 });
    });
    console.log("communicationQueries.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
