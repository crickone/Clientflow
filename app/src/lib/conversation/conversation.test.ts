// Run: npm test -- src/lib/conversation/conversation.test.ts
//
// Conversation state through the module's interface, on one scratch business.
// Both paths read the same fixture: the TS path (listConversations,
// conversationState, conversationDetail) and the SQL path (countUnreadChats,
// awaitingReply) must agree on every Conversation, after every change.
// The owner-approved rules (2026-12-02):
//   - needs reply after a note, a system row or an unsent draft (none is a reply);
//   - Urgent only while a reply is owed (gone after our reply, also in the sort);
//   - one "suggestion waiting": the AI's reply on the owed message, or an unsent
//     draft after it, only while a reply is owed;
//   - one person, each message once (a linked lead's copy of a message).
import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant } from "@/lib/leadFlows/testing/harness";

const SLUG = "conversation-state-test";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

(async () => {
  const conv = await import("@/lib/conversation");
  const { listInboxItems } = await import("@/lib/inbox/unified");
  const { getTodayCounts } = await import("@/lib/adonis/today");
  const { setKey } = await import("@/lib/settings");

  let n = 0;
  const ok = (c: boolean, m: string) => {
    assert.ok(c, m);
    n++;
  };
  const H = 3_600_000;
  const now = Date.now();
  const at = (hoursAgo: number) => new Date(now - hoursAgo * H);
  const wa = (direction: "inbound" | "outbound", hoursAgo: number, content: string, over: Record<string, unknown> = {}) => ({
    direction,
    channel: "whatsapp" as const,
    content,
    sentAt: direction === "outbound" ? at(hoursAgo) : null,
    createdAt: at(hoursAgo),
    ...over,
  });

  /** The TS and SQL paths give the same answers for every Conversation. */
  const agree = (label: string) => {
    const list = conv.listConversations();
    for (const c of list) {
      const s = conv.conversationState({ type: c.kind, id: c.contactId });
      ok(s.owner.type === c.kind && s.owner.id === c.contactId, `${label}: ${c.name} is its own owner`);
      ok(
        s.needsReply === c.needsReply && s.unread === c.unread && s.priority === c.aiPriority && s.awaitingStaffReview === c.aiDraftWaiting,
        `${label}: ${c.name}: the state and the list agree`,
      );
    }
    const owed = new Set(list.filter((c) => c.needsReply).map((c) => `${c.kind}:${c.contactId}`));
    const waiting = conv.awaitingReply(1000);
    ok(waiting.length === owed.size && waiting.every((w) => owed.has(`${w.kind}:${w.contactId}`)), `${label}: Awaiting reply (SQL) is the list's needs-reply set`);
    const unreadPeople = list.filter((c) => c.unread && conv.chatBucket(c.aiCategory) === "people").length;
    ok(conv.countUnreadChats() === unreadPeople, `${label}: the unread count (SQL) is the list's unread people chats`);
    const inboxNeeds = listInboxItems("sent-log").filter((i) => i.type === "conversation" && i.needsReply).length;
    ok(inboxNeeds === waiting.length, `${label}: the inbox's Needs reply view and Awaiting reply agree`);
    return list;
  };

  try {
    await runWithTenant(scratch.tid, async () => {
      setKey(conv.READ_TRACKING_KEY, now - 30 * 24 * H);
      const lead = (firstName: string, over: Record<string, unknown> = {}) =>
        db.insert(schema.leads).values({ source: "facebook", firstName, ...over }).returning().get();
      const client = (firstName: string, phone: string) => db.insert(schema.clients).values({ firstName, lastName: "Example", phone }).returning().get();

      // A note after their message.
      const noted = lead("Noted", { phone: "087 000 0101" });
      db.insert(schema.leadMessages).values([
        wa("inbound", 5, "Can I come in Friday?", { aiPriority: "high", aiSuggestedReply: "Friday at 10 is free.", autoReplyStatus: "drafted", aiTriagedAt: at(5) }),
        { direction: "note" as const, channel: "manual" as const, content: "Ana: called, no answer", createdAt: at(4) },
      ].map((m) => ({ leadId: noted.id, ...m }))).run();

      // Answered after an Urgent message with a suggestion.
      const answered = lead("Answered", { phone: "087 000 0102" });
      db.insert(schema.leadMessages).values([
        wa("inbound", 5, "I need to move today's session", { aiPriority: "high", aiSuggestedReply: "No problem.", autoReplyStatus: "drafted", aiTriagedAt: at(5) }),
        wa("outbound", 4, "Moved you to 3pm"),
      ].map((m) => ({ leadId: answered.id, ...m }))).run();

      // An unsent AI draft after their message.
      const drafted = lead("Drafted", { phone: "087 000 0103", email: "drafted@example.com" });
      db.insert(schema.leadMessages).values([
        wa("inbound", 6, "How much is a session?", { aiPriority: "normal", aiTriagedAt: at(6) }),
        { direction: "outbound" as const, channel: "email" as const, content: "Thanks for asking about prices.", aiGenerated: true, sentAt: null, createdAt: at(3) },
      ].map((m) => ({ leadId: drafted.id, ...m }))).run();

      // A system row after their message.
      const member = client("Member", "+353870000104");
      db.insert(schema.clientMessages).values([
        wa("inbound", 7, "Is the sauna on?"),
        { direction: "inbound" as const, channel: "system" as const, content: "Cancellation notice withdrawn in the app.", createdAt: at(2) },
      ].map((m) => ({ clientId: member.id, ...m }))).run();

      // One person on two records: the same message stored on the client and its linked lead.
      const person = client("Shared", "+353870000105");
      const linked = lead("Shared", { phone: "087 000 0105", clientId: person.id });
      db.insert(schema.clientMessages).values({ clientId: person.id, ...wa("inbound", 3, "See you at 6", { providerMessageId: "shared-1" }) }).run();
      db.insert(schema.leadMessages).values({
        leadId: linked.id,
        ...wa("inbound", 3, "See you at 6", { providerMessageId: "shared-1", aiPriority: "high", aiCategory: "booking", aiSuggestedReply: "See you then.", autoReplyStatus: "drafted", aiTriagedAt: at(3) }),
      }).run();
      // The linked lead's own email stays on its lead page.
      db.insert(schema.leadMessages).values({ leadId: linked.id, direction: "outbound", channel: "email", content: "Welcome pack", sentAt: at(8), createdAt: at(8) }).run();

      // A sensitive message the AI held for staff.
      const held = lead("Held", { phone: "087 000 0108" });
      db.insert(schema.leadMessages).values({
        leadId: held.id,
        ...wa("inbound", 2, "I want a refund", { aiSensitive: true, aiSuggestedReply: "Sorry to hear that.", autoReplyStatus: "held", aiTriagedAt: at(2) }),
      }).run();

      // Spam: unread, but not in the people pile.
      const spam = lead("Spam", { phone: "087 000 0106" });
      db.insert(schema.leadMessages).values({ leadId: spam.id, ...wa("inbound", 1, "Cheap followers", { aiCategory: "spam" }) }).run();

      // Opened since their message: owed, not unread.
      const opened = client("Opened", "+353870000107");
      db.insert(schema.clientMessages).values({ clientId: opened.id, ...wa("inbound", 6, "Thanks!") }).run();
      conv.markConversationRead("client", opened.id, "whatsapp", now - 5 * H);

      // ── the two paths agree ──
      let list = agree("start");
      const row = (kind: "lead" | "client", id: number) => list.find((c) => c.kind === kind && c.contactId === id)!;

      // ── needs reply: the last real message ──
      ok(row("lead", noted.id).needsReply, "needs a reply after a staff note");
      ok(row("lead", noted.id).lastMessage === "Can I come in Friday?" && row("lead", noted.id).lastDirection === "inbound", "the inbox row shows their message, not the note");
      ok(row("lead", drafted.id).needsReply, "a draft is not a reply");
      ok(row("lead", drafted.id).lastMessage === "How much is a session?", "the inbox row never shows an unsent draft as ours");
      ok(row("client", member.id).needsReply, "a system row is not a reply");
      ok(!row("lead", answered.id).needsReply, "answered: nothing owed");
      ok(row("client", opened.id).needsReply && !row("client", opened.id).unread, "opened: owed, not unread");

      // ── Urgent only while owed ──
      ok(row("lead", noted.id).aiPriority === "high", "Urgent while owed");
      ok(row("lead", answered.id).aiPriority === null, "Urgent after our reply: gone");
      ok(conv.conversationDetail({ type: "lead", id: answered.id })!.aiPriority === null, "and gone from the reading pane");
      const highs = list.filter((c) => c.aiPriority === "high").map((c) => c.name);
      ok(list.slice(0, highs.length).every((c) => c.aiPriority === "high") && !list.slice(0, highs.length).some((c) => c.contactId === answered.id && c.kind === "lead"), "the sort uses the current priority");

      // ── one suggestion waiting ──
      const notedDetail = conv.conversationDetail({ type: "lead", id: noted.id })!;
      ok(notedDetail.draft?.text === "Friday at 10 is free." && row("lead", noted.id).aiDraftWaiting, "the AI's reply waits while owed");
      ok(conv.conversationDetail({ type: "lead", id: answered.id })!.draft === null && !row("lead", answered.id).aiDraftWaiting, "answered: no suggestion");
      const draftDetail = conv.conversationDetail({ type: "lead", id: drafted.id })!;
      ok(draftDetail.draft?.status === "draft" && draftDetail.draft.text === "Thanks for asking about prices." && row("lead", drafted.id).aiDraftWaiting, "an unsent draft after their message waits");
      const heldDetail = conv.conversationDetail({ type: "lead", id: held.id })!;
      ok(heldDetail.draft === null && heldDetail.sensitive, "held (sensitive): the pane offers no suggestion to approve and send");
      ok(conv.conversationState({ type: "lead", id: held.id }).suggestion === null && row("lead", held.id).aiDraftWaiting, "held: no suggestion, but the list still counts it as waiting for staff");
      const today = getTodayCounts({ tenantId: scratch.tid, withSales: false });
      ok(today.draftsToApprove === list.filter((c) => c.aiDraftWaiting).length && today.draftsToApprove === 4, "Adonis's drafts to approve: the list's count, held included");
      ok(today.leadsWaiting === 4, "Adonis's leads waiting: lead conversations that owe a reply");

      // ── one person, each message once ──
      ok(!list.some((c) => c.kind === "lead" && c.contactId === linked.id), "no separate conversation for the linked lead");
      const shared = row("client", person.id);
      ok(shared.needsReply && shared.aiPriority === "high" && shared.aiCategory === "booking" && shared.aiDraftWaiting, "the client's conversation carries the lead copy's AI read");
      ok(conv.awaitingReply(1000).filter((w) => w.contactId === person.id).length === 1, "awaiting reply lists the person once");
      const thread = conv.conversationThread({ type: "lead", id: linked.id });
      ok(thread.filter((m) => m.content === "See you at 6").length === 1 && !thread.some((m) => m.content === "Welcome pack"), "the thread: each message once, no lead email");
      ok(new Set(thread.map((m) => m.pageId)).size === thread.length, "page ids do not collide");
      const leadPage = conv.conversationThread({ type: "lead", id: linked.id }, { view: "leadPage" });
      ok(leadPage.some((m) => m.content === "Welcome pack") && leadPage.filter((m) => m.content === "See you at 6").length === 1, "the lead page: its email and the shared chat once");
      ok(conv.replyTarget({ type: "lead", id: linked.id }).channel === "whatsapp" && !!conv.replyTarget({ type: "client", id: person.id }).phone, "a reply goes by WhatsApp to a number");

      // ── messages in a range ──
      const range = conv.messagesInRange(now - 24 * H, now + H);
      ok(range.filter((m) => m.content === "See you at 6").length === 1, "a doubled message once");
      ok(range.find((m) => m.content === "See you at 6")!.person.type === "client", "under the person's conversation");
      ok(range.some((m) => m.content === "Welcome pack" && !m.inConversation && m.person.type === "lead"), "the linked lead's email: on the lead, in no conversation");
      const real = conv.messagesInRange(now - 24 * H, now + H, { realOnly: true });
      ok(!real.some((m) => m.direction === "note" || m.channel === "system" || m.content === "Thanks for asking about prices." || m.content === "Welcome pack"), "real only: no notes, system rows, drafts or a linked lead's email");

      // ── each page's last message ──
      const times = conv.lastMessageTimes();
      ok(times.lead.get(linked.id)?.at === at(3).getTime() && times.client.get(person.id)?.inboundAt === at(3).getTime(), "a linked lead and its client share the chat's times");
      ok(times.lead.get(drafted.id)?.at === at(3).getTime(), "a lead's own rows count, its draft too");

      // ── after changes the paths still agree ──
      // Staff reply to the person: owed no more, Urgent and the suggestion go.
      db.insert(schema.clientMessages).values({ clientId: person.id, ...wa("outbound", 0.5, "See you then") }).run();
      conv.markConversationRead("client", person.id, "whatsapp", now - 0.4 * H);
      list = agree("after a reply");
      ok(!row("client", person.id).needsReply && row("client", person.id).aiPriority === null && !row("client", person.id).aiDraftWaiting, "the reply clears owed, Urgent and the suggestion");
      // A read under the linked lead counts for the client.
      db.insert(schema.leadMessages).values({ leadId: linked.id, ...wa("inbound", 0.25, "Running late") }).run();
      list = agree("a new message on the lead");
      ok(row("client", person.id).needsReply && row("client", person.id).unread, "their new message on the linked lead: owed and unread on the client");
      conv.markConversationRead("lead", linked.id, "whatsapp", now);
      list = agree("read under the lead");
      ok(!row("client", person.id).unread, "a read under the lead counts for the client");
      // An older mark never moves the read time back; the latest across channels counts.
      conv.markConversationRead("client", opened.id, "whatsapp", now - 10 * H);
      conv.markConversationRead("client", member.id, "messenger", now);
      list = agree("marks");
      ok(!row("client", opened.id).unread && !row("client", member.id).unread, "older marks are ignored; any channel's mark counts");
      // Read tracking starting later: nothing before it is unread.
      setKey(conv.READ_TRACKING_KEY, now + H);
      list = agree("tracking starts later");
      ok(list.every((c) => !c.unread) && conv.countUnreadChats() === 0, "chats from before tracking began are not unread");
    });
    console.log(`conversation state: ${n} checks passed.`);
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
