// Run: npm test -- src/lib/messaging/conversationOwner.test.ts
//
// One person who is both a lead (linked to the client) and a client, with
// their WhatsApp chat stored on both records, on a scratch business:
//   - the inbox shows one conversation (the client's), each message once,
//     with the lead's tags and read marker counting for it;
//   - unread, needs-reply, the badge count, "awaiting reply" and the
//     dashboard message rows all count the person once;
//   - a reply sent from the lead page, a phone send and the history fill all
//     land on the client; the lead page shows the client's chat;
//   - a lead with no client keeps its own conversation, as before.
// The WhatsApp bridge is a stand-in; no provider is reached.
import Module from "node:module";
import type { ChatMessage } from "@/lib/whatsapp/historyModel";

let history: ChatMessage[] = [];
const sent: Array<{ to: string; text: string }> = [];
let seq = 0;
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "@/lib/whatsapp")
    return {
      isWhatsAppConfigured: () => true,
      getWhatsAppBridge: () => ({
        listChat: async () => history,
        sendText: async (to: string, text: string) => {
          sent.push({ to, text });
          return { providerMessageId: `sent-${++seq}` };
        },
      }),
    };
  return realLoad.call(this, request, ...rest);
};

import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant } from "@/lib/leadFlows/testing/harness";

const SLUG = "conv-owner-test";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

(async () => {
  const owner = await import("./conversationOwner");
  const { listConversations, getConversationThread } = await import("@/lib/conversations");
  const { listInboxItems } = await import("@/lib/inbox/unified");
  const reads = await import("@/lib/inbox/conversationReads");
  const q = await import("@/lib/dashboard/metrics/communicationQueries");
  const { setKey } = await import("@/lib/settings");
  const { sendWhatsApp } = await import("@/lib/whatsapp/send");
  const { lastInboundChannel } = await import("./reply");
  const { syncLeadWhatsApp, recordPhoneSent } = await import("@/lib/whatsapp/history");
  const { clearConversationDraft } = await import("@/lib/inbox/triagePipeline");

  let n = 0;
  const ok = (c: boolean, m: string) => {
    assert.ok(c, m);
    n++;
  };
  const H = 3_600_000;
  const now = Date.now();
  const at = (ms: number) => new Date(ms);

  try {
    await runWithTenant(scratch.tid, async () => {
      setKey(reads.READ_TRACKING_KEY, now - 30 * 24 * H);

      const client = db.insert(schema.clients).values({ firstName: "Client", lastName: "Example", phone: "+353870000002" }).returning().get();
      // Imported from the old tool, linked to the client, under another number.
      const linked = db.insert(schema.leads).values({ source: "ghl", firstName: "Client", phone: "087 000 0001", clientId: client.id }).returning().get();
      const solo = db.insert(schema.leads).values({ source: "whatsapp", firstName: "Solo", phone: "087 000 0003" }).returning().get();

      // The same chat on both records, plus what each page sent on its own.
      const chat = (i: number, dir: "inbound" | "outbound", id: string | null, text: string) => ({
        direction: dir,
        channel: "whatsapp" as const,
        content: text,
        providerMessageId: id,
        sentAt: at(now - (10 - i) * H),
        createdAt: at(now - (10 - i) * H),
      });
      const both = [chat(1, "inbound", "in-1", "Hi there"), chat(2, "outbound", "out-1", "Hello, how can we help?"), chat(3, "inbound", null, "Thanks"), chat(6, "inbound", "in-2", "See you Friday")];
      db.insert(schema.clientMessages).values(both.map((m) => ({ clientId: client.id, ...m }))).run();
      db.insert(schema.leadMessages).values(both.map((m) => ({ leadId: linked.id, ...m }))).run();
      db.insert(schema.leadMessages).values({ leadId: linked.id, ...chat(4, "outbound", "lead-page-1", "Sent from the lead page") }).run();
      db.insert(schema.clientMessages).values({ clientId: client.id, ...chat(5, "outbound", "client-page-1", "Sent from the client page") }).run();
      // An email on the lead stays the lead's.
      db.insert(schema.leadMessages).values({ leadId: linked.id, direction: "outbound", channel: "email", content: "Our prices", sentAt: at(now - 9.5 * H), createdAt: at(now - 9.5 * H) }).run();
      db.insert(schema.leadMessages).values({ leadId: solo.id, ...chat(7, "inbound", "solo-1", "Are you open Sunday?") }).run();

      const tag = db.insert(schema.tags).values({ label: "Booking", slug: "booking" }).returning().get();
      db.insert(schema.conversationTags).values({ ownerType: "lead", ownerId: linked.id, tagId: tag.id }).run();

      // ── the rule ──
      ok(owner.conversationOwner({ type: "lead", id: linked.id }).type === "client", "a linked lead's conversation belongs to its client");
      ok(owner.conversationOwner({ type: "lead", id: linked.id }).id === client.id, "to that client");
      ok(owner.conversationOwner({ type: "lead", id: solo.id }).type === "lead", "a lead with no client owns its own");
      const route = owner.routeChatByPhone("353870000001");
      ok(route?.owner === "client" && route.client.id === client.id && route.viaLead?.id === linked.id, "the linked lead's number routes to the client");
      ok(owner.routeChatByPhone("353870000003")?.owner === "lead", "the unlinked lead's number routes to the lead");

      // ── the inbox: one conversation for the person ──
      const convs = listConversations();
      ok(!convs.some((c) => c.kind === "lead" && c.contactId === linked.id), "no separate lead conversation");
      const mine = convs.filter((c) => c.kind === "client" && c.contactId === client.id);
      ok(mine.length === 1, "one client conversation");
      ok(convs.some((c) => c.kind === "lead" && c.contactId === solo.id), "the unlinked lead keeps its conversation");
      ok(mine[0].lastMessage === "See you Friday" && mine[0].needsReply, "latest message is theirs: needs a reply");
      ok(mine[0].tags.some((t) => t.label === "Booking"), "the lead's tag shows on the client's conversation");
      const items = listInboxItems("sent-log").filter((i) => i.type === "conversation");
      ok(items.length === 2, "two conversation rows in the inbox: the person and the unlinked lead");

      const thread = getConversationThread("client", client.id)!;
      const ids = thread.messages.map((m) => m.content);
      ok(new Set(ids).size === ids.length, "each message once in the thread");
      ok(ids.includes("Sent from the lead page") && ids.includes("Sent from the client page") && ids.includes("Thanks"), "both pages' replies and the id-less message show");
      ok(thread.messages.filter((m) => m.channel === "whatsapp").length === 6, "6 WhatsApp messages: 4 on both records (one without an id), 1 from each page");
      ok(new Set(thread.messages.map((m) => m.id)).size === thread.messages.length, "message ids do not collide");
      const viaLead = getConversationThread("lead", linked.id)!;
      ok(viaLead.kind === "client" && viaLead.contactId === client.id, "opening the lead opens the client's conversation");

      // ── unread and the badge ──
      ok(reads.countUnreadChats() === 2, "badge: the person once, plus the unlinked lead");
      ok(mine[0].unread, "never opened: unread");
      reads.markConversationRead("lead", linked.id, "whatsapp", now);
      ok(reads.countUnreadChats() === 1, "a read under the lead counts for the client");
      ok(listConversations().find((c) => c.kind === "client" && c.contactId === client.id)!.unread === false, "the list agrees");
      ok(q.countUnreadInbox({ twoWayEmail: false }).chats === 1, "the nav badge agrees");

      // ── awaiting reply and the dashboard rows ──
      const waiting = q.awaitingReply(10);
      ok(waiting.filter((w) => w.contactId === client.id && w.kind === "client").length === 1, "awaiting reply lists the person once, as the client");
      ok(!waiting.some((w) => w.kind === "lead" && w.contactId === linked.id), "never as the lead");
      const rows = q.loadMessages(now - 24 * H, now + H);
      ok(rows.filter((r) => r.convo === `client:${client.id}`).length === 7, "dashboard rows: 6 WhatsApp + the email, each once, on the client");
      ok(!rows.some((r) => r.convo === `lead:${linked.id}`), "none on the lead");

      // ── the lead page reads through ──
      const page = owner.leadPageMessages(linked.id);
      ok(page.filter((m) => m.channel === "whatsapp").length === 6 && page.some((m) => m.channel === "email"), "the lead page shows the client's chat once and its own email");

      // ── a Messenger contact kept under the lead serves the client ──
      const { getDmTarget } = await import("@/lib/social/dm");
      db.insert(schema.socialContacts).values({ channel: "messenger", externalId: "psid-1", pageId: "page-1", ownerType: "lead", ownerId: linked.id, lastInboundAt: at(now) }).run();
      ok(getDmTarget("client", client.id)?.externalId === "psid-1", "a reply to the client finds the DM contact still kept under its lead");
      ok(getDmTarget("lead", solo.id) === null, "an unlinked lead does not borrow it");
      db.delete(schema.socialContacts).run();

      // ── writes land on the client ──
      const clientCount = () => db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, client.id)).all().length;
      const leadCount = () => db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, linked.id)).all().length;
      const c0 = clientCount();
      const l0 = leadCount();
      const res = await sendWhatsApp({ subjectType: "lead", subjectId: linked.id, text: "Booked you in" });
      ok(res.storedOn.type === "client" && res.storedOn.id === client.id, "a reply from the lead page is stored on the client");
      ok(clientCount() === c0 + 1 && leadCount() === l0, "and not on the lead");
      ok(sent[sent.length - 1].to === "087 000 0001", "sent to the number on the lead");
      ok(lastInboundChannel("lead", linked.id) === "whatsapp", "the reply channel reads the whole conversation");

      ok(recordPhoneSent([{ id: "phone-1", fromMe: true, at: now, text: "Typed on the phone", source: "mobile", toPhoneDigits: "353870000001" }]) === 1, "a phone send to the lead's number is recorded");
      ok(clientCount() === c0 + 2 && leadCount() === l0, "on the client");

      history = [
        { id: "in-1", fromMe: false, at: now - 9 * H, text: "Hi there", source: "mobile" },
        { id: "lead-page-1", fromMe: true, at: now - 6 * H, text: "Sent from the lead page", source: "api" },
        { id: "hist-1", fromMe: false, at: now - 30 * 60_000, text: "Running late", source: "mobile" },
      ];
      const filled = await syncLeadWhatsApp(linked.id, { force: true });
      ok("added" in filled && filled.added === 1, "the history fill adds only what neither record has");
      ok(clientCount() === c0 + 3 && leadCount() === l0, "on the client");

      // A draft resolved from the client clears the lead's copy too.
      db.update(schema.leadMessages).set({ autoReplyStatus: "drafted" }).where(eq(schema.leadMessages.providerMessageId, "in-2")).run();
      clearConversationDraft("client", client.id);
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.autoReplyStatus, "drafted")).all().length === 0, "drafts cleared on every record");

      // ── the unlinked lead is unchanged ──
      const soloRes = await sendWhatsApp({ subjectType: "lead", subjectId: solo.id, text: "Yes, 10 to 2" });
      ok(soloRes.storedOn.type === "lead" && soloRes.storedOn.id === solo.id, "an unlinked lead's reply stays on the lead");
      const soloThread = getConversationThread("lead", solo.id)!;
      ok(soloThread.kind === "lead" && soloThread.messages.length === 2, "its thread is its own");
    });
    console.log(`conversation owner: ${n} checks passed.`);
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
