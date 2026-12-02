// Run: npm test -- src/lib/messaging/conversationOwner.test.ts
//
// The single-owner rule on a scratch business. A lead linked to a client
// hands its chat to the client only on the same number, or when the client
// has none; with a different number the lead keeps its own chat.
//   - Same number, chat stored on both records: the inbox shows one
//     conversation (the client's), each message once, the lead copy's photo
//     and AI read kept, the lead's tags and read marker counting for it, and
//     no lead email or draft in it; unread, the badge, "awaiting reply" and
//     the dashboard rows count the person once; a lead-page reply, a phone
//     send and the history fill land on the client; the lead page shows the
//     client's chat.
//   - Different number: the lead keeps its chat and replies go to the lead's
//     number, the client's to the client's.
//   - Client with no number: a reply to the client goes to its lead's number,
//     and a Messenger message from its linked lead lands on the client and
//     sets that lead replied.
// The WhatsApp bridge is a stand-in; no provider is reached.
import Module from "node:module";
import type { ChatMessage } from "@/lib/whatsapp/historyModel";

let history: ChatMessage[] = [];
const listed: string[] = [];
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
        listChat: async (phone: string) => {
          listed.push(phone);
          return history;
        },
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
  const conv = await import("@/lib/conversation");
  const { listConversations, conversationDetail } = conv;
  const { listInboxItems } = await import("@/lib/inbox/unified");
  const q = await import("@/lib/dashboard/metrics/communicationQueries");
  const { setKey } = await import("@/lib/settings");
  const { sendReply } = await import("@/lib/chat");
  const { syncLeadWhatsApp, recordPhoneSent } = await import("@/lib/whatsapp/history");
  const { clearConversationDraft } = await import("@/lib/inbox/triagePipeline");
  const { recordDmEvent } = await import("@/lib/social/dm");
  const { loadDirectory } = await import("@/lib/contacts/directory");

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
      setKey(conv.READ_TRACKING_KEY, now - 30 * 24 * H);
      const chat = (i: number, dir: "inbound" | "outbound", id: string | null, text: string) => ({
        direction: dir,
        channel: "whatsapp" as const,
        content: text,
        providerMessageId: id,
        sentAt: at(now - (10 - i) * H),
        createdAt: at(now - (10 - i) * H),
      });

      // ── A: same number, the chat stored on both records ──
      const client = db.insert(schema.clients).values({ firstName: "Client", lastName: "Example", phone: "+353870000001" }).returning().get();
      const linked = db.insert(schema.leads).values({ source: "ghl", firstName: "Client", phone: "087 000 0001", clientId: client.id }).returning().get();
      const both = [chat(1, "inbound", "in-1", "Hi there"), chat(2, "outbound", "out-1", "Hello, how can we help?"), chat(3, "inbound", null, "Thanks"), chat(6, "inbound", "in-2", "See you Friday")];
      db.insert(schema.clientMessages).values(both.map((m) => ({ clientId: client.id, ...m }))).run();
      db.insert(schema.leadMessages).values(both.map((m) => ({ leadId: linked.id, ...m, ...(m.providerMessageId === "in-2" ? { media: '[{"kind":"image","file":"0123456789abcdef0123456789abcdef.jpg","mime":"image/jpeg"}]', aiCategory: "booking" as const } : {}) }))).run();
      db.insert(schema.leadMessages).values({ leadId: linked.id, ...chat(4, "outbound", "lead-page-1", "Sent from the lead page") }).run();
      db.insert(schema.clientMessages).values({ clientId: client.id, ...chat(5, "outbound", "client-page-1", "Sent from the client page") }).run();
      // Two id-less messages alike on the client itself stay two.
      db.insert(schema.clientMessages).values([{ clientId: client.id, ...chat(5.5, "inbound", null, "ok") }, { clientId: client.id, ...chat(5.5, "inbound", null, "ok") }]).run();
      // The lead's email and unsent draft stay on the lead.
      db.insert(schema.leadMessages).values([
        { leadId: linked.id, direction: "outbound", channel: "email", content: "Our prices", sentAt: at(now - 9.5 * H), createdAt: at(now - 9.5 * H) },
        { leadId: linked.id, direction: "outbound", channel: "whatsapp", content: "Draft", aiGenerated: true, sentAt: null, createdAt: at(now - 3 * H) },
      ]).run();
      const tag = db.insert(schema.tags).values({ label: "Booking", slug: "booking" }).returning().get();
      db.insert(schema.conversationTags).values({ ownerType: "lead", ownerId: linked.id, tagId: tag.id }).run();

      // ── B: a different number, the lead keeps its chat ──
      const other = db.insert(schema.clients).values({ firstName: "Other", lastName: "Example", phone: "+353870000005" }).returning().get();
      const own = db.insert(schema.leads).values({ source: "facebook", firstName: "Other", phone: "087 000 0006", clientId: other.id }).returning().get();
      db.insert(schema.leadMessages).values({ leadId: own.id, ...chat(7, "inbound", "own-1", "Is Saturday free?") }).run();

      // ── C: a client with no number ──
      const bare = db.insert(schema.clients).values({ firstName: "Bare", lastName: "Example", phone: "" }).returning().get();
      const bareLead = db.insert(schema.leads).values({ source: "ghl", firstName: "Bare", phone: "087 000 0007", clientId: bare.id }).returning().get();
      db.insert(schema.leadMessages).values({ leadId: bareLead.id, ...chat(8, "inbound", "bare-1", "Can I bring a friend?") }).run();

      // ── the rule ──
      ok(owner.conversationOwner({ type: "lead", id: linked.id }).type === "client", "same number: the client owns the chat");
      ok(owner.conversationOwner({ type: "lead", id: own.id }).type === "lead", "a different number: the lead keeps its chat");
      ok(owner.conversationOwner({ type: "lead", id: bareLead.id }).type === "client", "a client with no number owns its lead's chat");
      const route = owner.routeChatByPhone("353870000001");
      ok(route?.owner === "client" && route.client.id === client.id && route.viaLead?.id === linked.id, "the shared number routes to the client, via its lead");
      ok(owner.routeChatByPhone("353870000006")?.owner === "lead", "the lead's own number routes to the lead");
      const bareRoute = owner.routeChatByPhone("353870000007");
      ok(bareRoute?.owner === "client" && bareRoute.client.id === bare.id && bareRoute.viaLead?.id === bareLead.id, "the number of a client with none routes to the client, via its lead");

      // ── the inbox: one conversation for the person ──
      const convs = listConversations();
      ok(!convs.some((c) => c.kind === "lead" && c.contactId === linked.id), "no separate lead conversation");
      const mine = convs.filter((c) => c.kind === "client" && c.contactId === client.id);
      ok(mine.length === 1, "one client conversation");
      ok(convs.some((c) => c.kind === "lead" && c.contactId === own.id), "a lead with its own number keeps its conversation");
      ok(convs.some((c) => c.kind === "client" && c.contactId === bare.id) && !convs.some((c) => c.kind === "lead" && c.contactId === bareLead.id), "the numberless client's conversation holds its lead's chat");
      ok(mine[0].lastMessage === "See you Friday" && mine[0].needsReply, "latest message is theirs: needs a reply, the lead's draft does not count");
      ok(mine[0].aiCategory === "booking", "the AI read from the lead's copy");
      ok(mine[0].tags.some((t) => t.label === "Booking"), "the lead's tag shows on the client's conversation");
      const items = listInboxItems("sent-log").filter((i) => i.type === "conversation");
      ok(items.length === 3, "three conversation rows: the person, the lead with its own number, the numberless client");

      const thread = conversationDetail({ type: "client", id: client.id })!;
      const texts = thread.messages.map((m) => m.content);
      ok(texts.filter((t) => t !== "ok").length === new Set(texts.filter((t) => t !== "ok")).size, "each message once in the thread");
      ok(texts.filter((t) => t === "ok").length === 2, "two alike id-less messages of the client stay two");
      ok(texts.includes("Sent from the lead page") && texts.includes("Sent from the client page") && texts.includes("Thanks"), "both pages' replies and the id-less message show");
      ok(!texts.includes("Our prices") && !texts.includes("Draft"), "no lead email or draft in the client's thread");
      const friday = thread.messages.find((m) => m.content === "See you Friday")!;
      ok(!!friday.media?.length && thread.aiCategory === "booking", "the lead copy's photo and AI read are kept");
      ok(new Set(thread.messages.map((m) => m.id)).size === thread.messages.length, "message ids do not collide");
      const viaLead = conversationDetail({ type: "lead", id: linked.id })!;
      ok(viaLead.kind === "client" && viaLead.contactId === client.id, "opening the lead opens the client's conversation");
      const bareThread = conversationDetail({ type: "client", id: bare.id })!;
      ok(bareThread.canReply && bareThread.hasPhone, "a client with no number can be answered on its lead's number");

      // ── unread and the badge ──
      ok(conv.countUnreadChats() === 3, "badge: the person once, plus the other two");
      ok(mine[0].unread, "never opened: unread");
      conv.markConversationRead("lead", linked.id, "whatsapp", now);
      ok(conv.countUnreadChats() === 2, "a read under the lead counts for the client");
      ok(listConversations().find((c) => c.kind === "client" && c.contactId === client.id)!.unread === false, "the list agrees");
      ok(q.countUnreadInbox({ twoWayEmail: false }).chats === 2, "the nav badge agrees");

      // ── awaiting reply, the dashboard rows, the contacts list ──
      const waiting = conv.awaitingReply(10);
      ok(waiting.filter((w) => w.contactId === client.id && w.kind === "client").length === 1, "awaiting reply lists the person once, as the client");
      ok(!waiting.some((w) => w.kind === "lead" && w.contactId === linked.id), "never as the lead");
      ok(waiting.some((w) => w.kind === "lead" && w.contactId === own.id), "the lead with its own number is its own");
      const rows = q.loadMessages(now - 24 * H, now + H);
      ok(rows.filter((r) => r.convo === `client:${client.id}`).length === 8, "dashboard rows: the person's 8 WhatsApp messages once each, on the client");
      ok(rows.filter((r) => r.convo === `lead:${linked.id}`).length === 0, "the lead's email and draft are in no conversation, as in the inbox");
      const bareRow = loadDirectory().find((p) => p.clientId === bare.id);
      ok(!!bareRow && bareRow.lastAt === now - 2 * H, "contacts: the numberless client's last activity is its lead's chat");

      // ── the lead page reads through ──
      const page = conv.conversationThread({ type: "lead", id: linked.id }, { view: "leadPage" });
      ok(page.filter((m) => m.channel === "whatsapp" && !(m.aiGenerated && !m.sentAt)).length === 8 && page.some((m) => m.channel === "email") && page.some((m) => m.content === "Draft"), "the lead page shows the client's chat once, its own email and draft");
      ok(conv.conversationThread({ type: "lead", id: own.id }, { view: "leadPage" }).length === 1, "a lead with its own number shows its own chat");

      // ── writes land on the owner ──
      const clientCount = () => db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, client.id)).all().length;
      const leadCount = () => db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, linked.id)).all().length;
      const c0 = clientCount();
      const l0 = leadCount();
      const res = await sendReply({ by: "staff", to: { type: "lead", id: linked.id }, on: "whatsapp", text: "Booked you in" });
      ok(res.storedOn.type === "client" && res.storedOn.id === client.id, "a reply from the lead page is stored on the client");
      ok(clientCount() === c0 + 1 && leadCount() === l0, "and not on the lead");
      ok(sent.at(-1)!.to === "087 000 0001", "sent to the lead's number");

      ok(recordPhoneSent([{ id: "phone-1", fromMe: true, at: now, text: "Typed on the phone", source: "mobile", toPhoneDigits: "353870000001" }]) === 1, "a phone send to the shared number is recorded");
      ok(clientCount() === c0 + 2 && leadCount() === l0, "on the client");

      history = [
        { id: "in-1", fromMe: false, at: now - 9 * H, text: "Hi there", source: "mobile" },
        { id: "lead-page-1", fromMe: true, at: now - 6 * H, text: "Sent from the lead page", source: "api" },
        { id: "hist-1", fromMe: false, at: now - 30 * 60_000, text: "Running late", source: "mobile" },
      ];
      const filled = await syncLeadWhatsApp(linked.id, { force: true });
      ok("added" in filled && filled.added === 1, "the history fill adds only what neither record has");
      ok(clientCount() === c0 + 3 && leadCount() === l0, "on the client");
      ok(listed.at(-1) === "353870000001", "read from the lead's own number");

      // A draft resolved from the client clears the lead's copy too.
      db.update(schema.leadMessages).set({ autoReplyStatus: "drafted" }).where(eq(schema.leadMessages.providerMessageId, "in-2")).run();
      clearConversationDraft("client", client.id);
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.autoReplyStatus, "drafted")).all().length === 0, "drafts cleared on every record");

      // ── Adonis's lead tools read what the lead page shows ──
      const sales = await import("@/lib/agents/tools.sales");
      const health = JSON.parse(sales.getLeadHealthTool({ tenantId: scratch.tid }, { leadId: own.id }).text.replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
      ok(health.lastInboundSnippet === "Is Saturday free?", "lead health of a lead with its own chat: its own message");
      const healthLinked = JSON.parse(sales.getLeadHealthTool({ tenantId: scratch.tid }, { leadId: linked.id }).text.replace(/^[^{]*/, "").replace(/[^}]*$/, ""));
      ok(healthLinked.lastInboundSnippet === "Running late", "lead health of a linked lead: its client's latest message");
      const leadList = JSON.parse(sales.listLeadsTool({ tenantId: scratch.tid }, {}).text) as { leads: Array<{ leadId: number; lastTouchAt: string | null }> };
      const touch = leadList.leads.find((l) => l.leadId === linked.id)!.lastTouchAt;
      ok(touch != null && Date.parse(touch) >= now - 31 * 60_000, "list_leads: the last touch includes the client's chat");

      // ── B: replies go to the number that wrote ──
      ok(conv.replyTarget({ type: "lead", id: own.id }).record?.type === "lead", "the lead's latest message is on the lead");
      const ownReply = await sendReply({ by: "staff", to: { type: "lead", id: own.id }, text: "Yes, 10 to 2" });
      ok(ownReply.channel === "whatsapp" && sent.at(-1)!.to === "087 000 0006", "a reply to the lead goes to the lead's number");
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, own.id)).all().length === 2, "and stays on the lead");
      await sendReply({ by: "staff", to: { type: "client", id: other.id }, on: "whatsapp", text: "Your booking is confirmed" });
      ok(sent.at(-1)!.to === "+353870000005", "the client's page sends to the client's number");
      history = [{ id: "own-hist", fromMe: false, at: now - H, text: "Thanks", source: "mobile" }];
      await syncLeadWhatsApp(own.id, { force: true });
      ok(listed.at(-1) === "353870000006", "the lead's history is read from the lead's number");
      ok(db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, other.id)).all().length === 1, "and the lead's chat never lands on its client");

      // ── C: a client with no number ──
      const bareReply = await sendReply({ by: "staff", to: { type: "client", id: bare.id }, text: "Of course" });
      ok(bareReply.channel === "whatsapp" && sent.at(-1)!.to === "087 000 0007", "an inbox reply to the numberless client goes to its lead's number");
      ok(db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, bare.id)).all().length === 1, "stored on the client");

      // A second lead of the numberless client, under another number, writes last: replies go to it.
      const bareLead2 = db.insert(schema.leads).values({ source: "facebook", firstName: "Bare", phone: "087 000 0010", clientId: bare.id }).returning().get();
      ok(owner.conversationOwner({ type: "lead", id: bareLead2.id }).id === bare.id, "the numberless client owns both leads' chats");
      history = [{ id: "bare2-1", fromMe: false, at: now - 30 * 60_000, text: "Is 6pm free?", source: "mobile" }];
      const bare2Fill = await syncLeadWhatsApp(bareLead2.id, { force: true });
      ok("added" in bare2Fill && bare2Fill.added === 1 && listed.at(-1) === "353870000010", "the second lead's chat is read from its own number (not throttled by the first)");
      const bare2Row = db.select().from(schema.clientMessages).where(eq(schema.clientMessages.providerMessageId, "bare2-1")).get();
      ok(bare2Row?.clientId === bare.id && bare2Row.viaLeadId === bareLead2.id, "stored on the client, noting the lead whose number wrote");
      await sendReply({ by: "staff", to: { type: "client", id: bare.id }, text: "Yes, 6pm works" });
      ok(sent.at(-1)!.to === "087 000 0010", "an inbox reply goes to the number that wrote last");
      await sendReply({ by: "staff", to: { type: "client", id: bare.id }, on: "whatsapp", text: "See you then" });
      ok(sent.at(-1)!.to === "087 000 0010", "and so does a send from the client page");
      await sendReply({ by: "staff", to: { type: "lead", id: bareLead.id }, on: "whatsapp", text: "Hello" });
      ok(sent.at(-1)!.to === "087 000 0007", "a send from the first lead's page goes to that lead's number");

      // A Messenger message from a linked lead of the numberless client.
      const dmLead = db.insert(schema.leads).values({ source: "messenger", firstName: "Bare", clientId: bare.id, status: "contacted" }).returning().get();
      db.insert(schema.socialContacts).values({ channel: "messenger", externalId: "psid-1", pageId: "page-1", ownerType: "lead", ownerId: dmLead.id, name: "Bare Example" }).run();
      ok(conv.replyTarget({ type: "client", id: bare.id }).dm?.externalId === "psid-1", "a reply to the client finds the DM contact kept under its lead");
      const dm = await recordDmEvent(
        { channel: "messenger", accountId: "page-1", customerId: "psid-1", isEcho: false, messageId: "mid-1", text: "Running 5 minutes late", timestamp: now, attachments: [] },
        { pageId: "page-1", pageAccessToken: "test-token" },
      );
      ok(dm?.ownerType === "client" && dm.ownerId === bare.id && dm.viaLeadId === dmLead.id, "the Messenger message lands on the client, via its lead");
      ok(db.select().from(schema.leads).where(eq(schema.leads.id, dmLead.id)).get()?.status === "replied", "and that lead reads as replied");
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, dmLead.id)).all().length === 0, "nothing on the lead");

      // A DM contact on a client with one open lead: that lead's card hears about it.
      const member = db.insert(schema.clients).values({ firstName: "Member", lastName: "Example", phone: "+353870000030" }).returning().get();
      const memberLead = db.insert(schema.leads).values({ source: "facebook", firstName: "Member", phone: "087 000 0031", clientId: member.id, status: "contacted" }).returning().get();
      db.insert(schema.socialContacts).values({ channel: "instagram", externalId: "igsid-1", pageId: "page-1", ownerType: "client", ownerId: member.id, name: "Member Example" }).run();
      const dm2 = await recordDmEvent(
        { channel: "instagram", accountId: "page-1", customerId: "igsid-1", isEcho: false, messageId: "mid-2", text: "Thanks", timestamp: now, attachments: [] },
        { pageId: "page-1", pageAccessToken: "test-token" },
      );
      ok(dm2?.ownerType === "client" && dm2.ownerId === member.id && dm2.viaLeadId === memberLead.id, "a DM on a client with one open lead: that lead is the card");
      ok(db.select().from(schema.leads).where(eq(schema.leads.id, memberLead.id)).get()?.status === "replied", "and reads as replied");
      db.insert(schema.leads).values({ source: "facebook", firstName: "Member", phone: "087 000 0032", clientId: member.id }).run();
      const dm3 = await recordDmEvent(
        { channel: "instagram", accountId: "page-1", customerId: "igsid-1", isEcho: false, messageId: "mid-3", text: "Hello?", timestamp: now + 1000, attachments: [] },
        { pageId: "page-1", pageAccessToken: "test-token" },
      );
      ok(dm3?.ownerType === "client" && dm3.viaLeadId === null, "with two open leads, no card is picked");

      // A member's earlier card that came in (attended) is not open: the new enquiry is the card.
      const attended =
        db.select().from(schema.pipelineStages).where(eq(schema.pipelineStages.role, "attended")).get() ??
        db.insert(schema.pipelineStages).values({ name: "Attended", colour: "#888888", position: 50, role: "attended" }).returning().get();
      const regular = db.insert(schema.clients).values({ firstName: "Regular", lastName: "Example", phone: "+353870000040" }).returning().get();
      db.insert(schema.leads).values({ source: "facebook", firstName: "Regular", phone: "087 000 0041", clientId: regular.id, stageId: attended.id }).run();
      const freshLead = db.insert(schema.leads).values({ source: "facebook", firstName: "Regular", phone: "087 000 0042", clientId: regular.id, status: "contacted" }).returning().get();
      db.insert(schema.socialContacts).values({ channel: "instagram", externalId: "igsid-2", pageId: "page-1", ownerType: "client", ownerId: regular.id, name: "Regular Example" }).run();
      const dm4 = await recordDmEvent(
        { channel: "instagram", accountId: "page-1", customerId: "igsid-2", isEcho: false, messageId: "mid-4", text: "Is Friday free?", timestamp: now + 2000, attachments: [] },
        { pageId: "page-1", pageAccessToken: "test-token" },
      );
      ok(dm4?.ownerType === "client" && dm4.viaLeadId === freshLead.id, "an attended earlier card is not open: the new enquiry is the card");
    });
    console.log(`conversation owner: ${n} checks passed.`);
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
