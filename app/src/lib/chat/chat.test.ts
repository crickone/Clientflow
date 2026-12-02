// Run: npm test -- src/lib/chat/chat.test.ts
//
// Chat messages through its interface, on a scratch business with the fake
// transport (lib/chat/fake.ts): nothing reaches WhatsApp or Meta.
//
// Replies (sendReply):
//   - every reply from staff or Adonis, whichever page sent it, marks the chat
//     read, resolves the waiting AI suggestion, sets the lead contacted, and
//     clears an unsent lead-page draft only when it has the same words (the
//     words decide, not the draft's channel);
//   - a reply to a client moves the lead its number wrote from, else the
//     client's one open lead, else none;
//   - a closed card (lost) or an Inbox-only conversation is never set
//     contacted, and its draft is left; the reply still goes;
//   - an automation (triage auto-reply, a lead flow) only sends and stores;
//   - the send itself: text then each file, a refused file stored failed with
//     its reason, nothing stored when nothing went, a transport refusal
//     before anything goes; a DM reply goes on the conversation they wrote on
//     with the same follow-ons (Meta's window: dmSend.test.ts, real adapter).
//
// Arrivals (messageArrived, deliveryUpdated), the AI triage stubbed:
//   - a WhatsApp from a client's number lands on the client once, noting the
//     linked lead with that number; that lead reads as replied, the message
//     is triaged as a reply on that card;
//   - an unknown number is an Inbox-only conversation, not a lead;
//   - STOP from an opted-in client opts them out of WhatsApp news and offers
//     and the confirmation goes to the number that wrote; STOP on Messenger
//     withdraws the lead's marketing consent (as on WhatsApp);
//   - a client with no linked lead: a lead with the same number hears about it;
//   - a new Messenger sender: an Inbox-only conversation named from Meta's
//     profile; the business's own echo is stored outbound with no follow-ons;
//   - a WhatsApp sent from the business's phone lands on the person's record,
//     an unknown number is left alone; a delivery status lands on its row.
import "@/lib/inbox/testing/stubTriage";
import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant } from "@/lib/leadFlows/testing/harness";
import type { OutgoingFile } from "@/lib/attachments/outgoingModel";
import type { MessageMedia } from "@/lib/inbox/mediaModel";

const SLUG = "chat-messages-test";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

let fileSeq = 0;
function file(kind: MessageMedia["kind"], mime: string, name: string): OutgoingFile {
  const hex = (++fileSeq).toString(16).padStart(32, "0");
  const bytes = Buffer.from(`bytes of ${name}`);
  return { media: { kind, file: `${hex}.bin`, mime, name, size: bytes.length }, bytes };
}

(async () => {
  const { installFakeChat } = await import("./fake");
  const { sendReply, messageArrived, deliveryUpdated } = await import("@/lib/chat");
  const conv = await import("@/lib/conversation");
  const { setKey } = await import("@/lib/settings");
  const chat = installFakeChat();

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
      const lead = (id: number) => db.select().from(schema.leads).where(eq(schema.leads.id, id)).get()!;
      const inbound = (leadId: number, text: string, extra: Partial<typeof schema.leadMessages.$inferInsert> = {}) =>
        db
          .insert(schema.leadMessages)
          .values({ leadId, direction: "inbound", channel: "whatsapp", content: text, sentAt: at(now - H), createdAt: at(now - H), ...extra })
          .returning()
          .get();

      // ── a staff reply from the lead page: read, suggestion resolved, contacted ──
      const a = db.insert(schema.leads).values({ source: "facebook", firstName: "Alpha", phone: "087 000 0101", status: "replied" }).returning().get();
      const asked = inbound(a.id, "Is Saturday free?", { aiTriagedAt: at(now - H), aiPriority: "high", aiSuggestedReply: "Yes, 10 to 2.", autoReplyStatus: "drafted" });
      // Unsent lead-page drafts. `same` and `other` differ only in the words (both sms);
      // `sameByEmail` differs from `same` only in the channel: the words decide, not the channel.
      const draft = (channel: "sms" | "email", content: string) =>
        db.insert(schema.leadMessages).values({ leadId: a.id, direction: "outbound", channel, content, aiGenerated: true, sentAt: null }).returning().get();
      const same = draft("sms", "Yes, we are open 10 to 2.");
      const other = draft("sms", "Yes, we are open 9 to 5.");
      const sameByEmail = draft("email", "Yes, we are open 10 to 2.");
      const before = conv.conversationState({ type: "lead", id: a.id });
      ok(before.needsReply && before.unread && before.suggestion?.text === "Yes, 10 to 2.", "before: owed, unread, a suggestion waits");

      const sent = await sendReply({ to: { type: "lead", id: a.id }, on: "whatsapp", text: "  Yes, we are open 10 to 2.  ", by: "staff" });
      ok(chat.sent.length === 1 && chat.sent[0].to === "087 000 0101" && chat.sent[0].text === "Yes, we are open 10 to 2.", "sent once, trimmed, to the lead's number");
      ok(sent.channel === "whatsapp" && sent.storedOn.type === "lead" && sent.storedOn.id === a.id, "stored on the lead");
      const after = conv.conversationState({ type: "lead", id: a.id });
      ok(!after.needsReply && !after.unread && after.suggestion === null, "after: answered, read, no suggestion");
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.id, asked.id)).get()!.autoReplyStatus === "approved", "the AI's drafted reply is resolved");
      ok(lead(a.id).status === "contacted", "the lead is contacted");
      const ids = db.select({ id: schema.leadMessages.id }).from(schema.leadMessages).where(eq(schema.leadMessages.leadId, a.id)).all().map((r) => r.id);
      ok(!ids.includes(same.id), "the unsent draft with the same words is cleared");
      ok(ids.includes(other.id), "a draft on the same channel with other words is left");
      ok(!ids.includes(sameByEmail.id), "a draft with the same words on another channel is cleared too");

      // ── Adonis replying: the same follow-ons ──
      const b = db.insert(schema.leads).values({ source: "facebook", firstName: "Bravo", phone: "087 000 0102", status: "replied" }).returning().get();
      inbound(b.id, "Can I bring a friend?", { aiTriagedAt: at(now - H), aiSuggestedReply: "Of course.", autoReplyStatus: "drafted" });
      await sendReply({ to: { type: "lead", id: b.id }, on: "whatsapp", text: "Of course, bring them along.", aiGenerated: true, by: "adonis" });
      const bState = conv.conversationState({ type: "lead", id: b.id });
      ok(!bState.unread && bState.suggestion === null && lead(b.id).status === "contacted", "Adonis's reply: read, suggestion resolved, contacted");

      // ── an automation only sends and stores ──
      const c = db.insert(schema.leads).values({ source: "facebook", firstName: "Charlie", phone: "087 000 0103", status: "replied" }).returning().get();
      const cAsked = inbound(c.id, "Hello?", { aiTriagedAt: at(now - H), aiSuggestedReply: "Hi there.", autoReplyStatus: "drafted" });
      await sendReply({ to: { type: "lead", id: c.id }, on: "whatsapp", text: "Hi there.", aiGenerated: true, by: "automation" });
      const cState = conv.conversationState({ type: "lead", id: c.id });
      ok(cState.unread && lead(c.id).status === "replied", "an automation: still unread, status unchanged");
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.id, cAsked.id)).get()!.autoReplyStatus === "drafted", "and the suggestion is not touched (the triage marks its own auto_sent)");

      // ── a reply to a client: which lead card is contacted ──
      // A client with no number of its own: the reply goes to the linked lead that wrote, and that lead is contacted.
      const bare = db.insert(schema.clients).values({ firstName: "Delta", lastName: "Example", phone: "" }).returning().get();
      const bareLead = db.insert(schema.leads).values({ source: "facebook", firstName: "Delta", phone: "087 000 0104", clientId: bare.id, status: "replied" }).returning().get();
      db.insert(schema.clientMessages).values({ clientId: bare.id, direction: "inbound", channel: "whatsapp", content: "Running late", viaLeadId: bareLead.id, sentAt: at(now - H), createdAt: at(now - H) }).run();
      await sendReply({ to: { type: "client", id: bare.id }, text: "No problem", by: "staff" });
      ok(chat.sent.at(-1)!.to === "087 000 0104", "a client reply goes to the number that wrote");
      ok(lead(bareLead.id).status === "contacted", "and that lead is contacted");
      ok(db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, bare.id)).all().length === 2, "stored on the client");

      // A client writing from its own number with one open lead: that lead is the card.
      const solo = db.insert(schema.clients).values({ firstName: "Echo", lastName: "Example", phone: "+353870000105" }).returning().get();
      const soloLead = db.insert(schema.leads).values({ source: "facebook", firstName: "Echo", phone: "087 000 0106", clientId: solo.id, status: "replied" }).returning().get();
      await sendReply({ to: { type: "client", id: solo.id }, text: "See you Friday", by: "staff" });
      ok(chat.sent.at(-1)!.to === "+353870000105" && lead(soloLead.id).status === "contacted", "own number, one open lead: that lead is contacted");

      // Two open leads and neither wrote: no card moves on a guess.
      const pair = db.insert(schema.clients).values({ firstName: "Foxtrot", lastName: "Example", phone: "+353870000107" }).returning().get();
      const p1 = db.insert(schema.leads).values({ source: "facebook", firstName: "Foxtrot", phone: "087 000 0108", clientId: pair.id, status: "replied" }).returning().get();
      const p2 = db.insert(schema.leads).values({ source: "ghl", firstName: "Foxtrot", phone: "087 000 0109", clientId: pair.id, status: "replied" }).returning().get();
      await sendReply({ to: { type: "client", id: pair.id }, text: "Thanks", by: "staff" });
      ok(lead(p1.id).status === "replied" && lead(p2.id).status === "replied", "two open leads: neither moves");

      // ── a closed card is never touched ──
      const lostStage =
        db.select().from(schema.pipelineStages).where(eq(schema.pipelineStages.role, "lost")).get() ??
        db.insert(schema.pipelineStages).values({ name: "Lost", colour: "#888888", position: 90, role: "lost" }).returning().get();
      // A numberless client whose only linked lead is lost: the reply goes to that lead's number, the lead stays lost.
      const india = db.insert(schema.clients).values({ firstName: "India", lastName: "Example", phone: "" }).returning().get();
      const lostLead = db.insert(schema.leads).values({ source: "facebook", firstName: "India", phone: "087 000 0111", clientId: india.id, stageId: lostStage.id, status: "lost" }).returning().get();
      db.insert(schema.leadMessages).values({ leadId: lostLead.id, direction: "outbound", channel: "sms", content: "Welcome back", aiGenerated: true, sentAt: null }).run();
      await sendReply({ to: { type: "client", id: india.id }, text: "Welcome back", by: "staff" });
      ok(chat.sent.at(-1)!.to === "087 000 0111", "the reply is sent to the lost lead's number");
      ok(lead(lostLead.id).status === "lost" && lead(lostLead.id).stageId === lostStage.id, "the lost lead stays lost");
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, lostLead.id)).all().length === 1, "and its draft is left");
      // A reply to a lost lead itself, and to an Inbox-only conversation: sent, status left.
      await sendReply({ to: { type: "lead", id: lostLead.id }, on: "whatsapp", text: "Still here if you need us", by: "staff" });
      ok(lead(lostLead.id).status === "lost", "a reply to a lost lead leaves it lost");
      const juliet = db.insert(schema.leads).values({ source: "whatsapp", firstName: "Juliet", phone: "087 000 0112", inboxOnly: true, status: "new" }).returning().get();
      await sendReply({ to: { type: "lead", id: juliet.id }, on: "whatsapp", text: "Hello", by: "staff" });
      ok(chat.sent.at(-1)!.to === "087 000 0112" && lead(juliet.id).status === "new", "an Inbox-only conversation: sent, status left");
      ok(!conv.conversationState({ type: "lead", id: juliet.id }).unread, "but still marked read");

      // ── the send: text, then files ──
      const g = db.insert(schema.leads).values({ source: "facebook", firstName: "Golf", phone: "087 000 0110" }).returning().get();
      const rows = () => db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, g.id)).all();
      chat.failFile = (f) => (f.media.name === "big.mp4" ? "too large" : null);
      const withFiles = await sendReply({ to: { type: "lead", id: g.id }, on: "whatsapp", text: "Here you go", attachments: [file("video", "video/mp4", "big.mp4"), file("file", "application/pdf", "menu.pdf")], by: "staff" });
      ok(rows().length === 3 && rows()[0].content === "Here you go", "text first, then a row per file");
      ok(rows()[1].status === "failed" && rows()[1].error === "too large" && rows()[2].status === "sent", "the refused file is stored failed with its reason, the other went");
      ok(withFiles.failed.length === 1 && withFiles.failed[0] === "big.mp4: too large" && withFiles.messageId === rows()[0].id, "failed names it; the text's row is returned");
      await assert.rejects(() => sendReply({ to: { type: "lead", id: g.id }, on: "whatsapp", attachments: [file("video", "video/mp4", "big.mp4")], by: "staff" }), /big\.mp4: too large/);
      ok(rows().length === 3, "nothing went: nothing stored");
      chat.failFile = () => null;
      await assert.rejects(() => sendReply({ to: { type: "lead", id: g.id }, text: "  ", by: "staff" }), /Message is empty\./);
      chat.refuse = () => "WhatsApp is not connected.";
      await assert.rejects(() => sendReply({ to: { type: "lead", id: g.id }, text: "Hi", by: "staff" }), /not connected/);
      ok(rows().length === 3, "a refused line: nothing stored");
      chat.refuse = () => null;
      const nophone = db.insert(schema.leads).values({ source: "messenger", firstName: "Hotel" }).returning().get();
      await assert.rejects(() => sendReply({ to: { type: "lead", id: nophone.id }, on: "whatsapp", text: "Hi", by: "staff" }), /No phone number on file/);
      await assert.rejects(() => sendReply({ to: { type: "lead", id: nophone.id }, on: "dm", text: "Hi", by: "staff" }), /no Messenger or Instagram conversation/);

      // ── a DM reply: the conversation they wrote on, Meta's window ──
      db.insert(schema.socialContacts).values({ channel: "instagram", externalId: "igsid-200", pageId: "page-1", ownerType: "lead", ownerId: nophone.id, lastInboundAt: at(now - 60_000) }).run();
      db.insert(schema.leadMessages).values({ leadId: nophone.id, direction: "inbound", channel: "instagram", content: "Hi", createdAt: at(now - 60_000) }).run();
      const dm = await sendReply({ to: { type: "lead", id: nophone.id }, text: "Hello", by: "staff" });
      ok(dm.channel === "instagram" && chat.sent.at(-1)!.channel === "instagram" && chat.sent.at(-1)!.to === "igsid-200", "a reply goes on the Instagram conversation they wrote on");
      ok(lead(nophone.id).status === "contacted" && !conv.conversationState({ type: "lead", id: nophone.id }).unread, "with the same follow-ons");

      // ════ arrivals ════
      const settle = async (check: () => boolean) => {
        for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
      };
      let wamid = 0;
      const whatsApp = (from: string, text: string) => messageArrived({ channel: "whatsapp", from, text, providerMessageId: `wamid-${++wamid}`, at: Date.now() });
      const clientRows = (clientId: number) => db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, clientId)).all();
      const sentBefore = chat.sent.length;

      // A client's number, a linked lead on that number and an older one on another.
      const kilo = db.insert(schema.clients).values({ firstName: "Kilo", lastName: "Example", phone: "+353870000201" }).returning().get();
      const kiloOld = db.insert(schema.leads).values({ source: "ghl", firstName: "Kilo", phone: "087 000 0209", clientId: kilo.id }).returning().get();
      const kiloLead = db.insert(schema.leads).values({ source: "facebook", firstName: "Kilo", phone: "087 000 0201", clientId: kilo.id }).returning().get();
      const k = await messageArrived({ channel: "whatsapp", from: "353870000201", text: "Is 6pm free?", providerMessageId: "wamid-k1", at: Date.now() });
      ok(k?.ownerType === "client" && k.ownerId === kilo.id && k.cardLeadId === kiloLead.id, "a client's number: on the client, that lead is the card");
      const kRows = clientRows(kilo.id);
      ok(kRows.length === 1 && kRows[0].viaLeadId === kiloLead.id && kRows[0].direction === "inbound", "stored once, noting the lead whose number wrote");
      ok(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, kiloLead.id)).all().length === 0, "and not on the lead");
      ok(lead(kiloLead.id).status === "replied" && lead(kiloOld.id).status !== "replied", "that lead reads as replied, the other is left alone");
      await settle(() => clientRows(kilo.id)[0].aiTriagedAt != null);
      ok(clientRows(kilo.id)[0].aiTriagedAt != null && clientRows(kilo.id)[0].aiCategory === "other", "triaged in the background");
      ok(conv.conversationState({ type: "lead", id: kiloLead.id }).needsReply, "the Conversation owes a reply");

      // An unknown number: a conversation in the Inbox, not a lead on the board.
      const u = await whatsApp("353870000299", "Hello, are you open?");
      const uLead = lead(u!.ownerId);
      ok(u?.ownerType === "lead" && u.created && uLead.inboxOnly === true, "an unknown number is an Inbox-only conversation");

      // STOP from an opted-in client: opted out, told so on the number that wrote.
      const { recordConsent } = await import("@/lib/marketingConsent");
      const { isOptedIn } = await import("@/lib/whatsappBroadcasts");
      const lima = db.insert(schema.clients).values({ firstName: "Lima", lastName: "Example", phone: "" }).returning().get();
      db.insert(schema.leads).values({ source: "ghl", firstName: "Lima", phone: "087 000 0207", clientId: lima.id }).run();
      recordConsent(scratch.tid, lima, "Example Studio", "sms", true, "staff");
      ok(isOptedIn(lima.id), "opted in before");
      await whatsApp("353870000207", "STOP");
      ok(!isOptedIn(lima.id), "STOP opts the client out");
      const confirm = chat.sent.at(-1)!;
      ok(chat.sent.length === sentBefore + 1 && confirm.to === "353870000207" && /news and offers/.test(confirm.text ?? ""), "the confirmation goes to the number that wrote");
      ok(clientRows(lima.id).length === 2 && clientRows(lima.id)[1].direction === "outbound", "the STOP and its confirmation are on the client");

      // STOP on Messenger: the lead's marketing consent is withdrawn, as on WhatsApp.
      const page = { pageId: "page-1", pageAccessToken: "test-token" };
      const mike = db.insert(schema.leads).values({ source: "messenger", firstName: "Mike", marketingConsentAt: Date.now(), marketingConsentSource: "form" }).returning().get();
      db.insert(schema.socialContacts).values({ channel: "messenger", externalId: "psid-300", pageId: "page-1", ownerType: "lead", ownerId: mike.id, name: "Mike Example" }).run();
      const m = await messageArrived({ channel: "messenger", page, customerId: "psid-300", echo: false, text: "stop", providerMessageId: "mid-300", at: Date.now(), attachments: [] });
      ok(m?.ownerType === "lead" && m.ownerId === mike.id && lead(mike.id).status === "replied", "a Messenger message on the lead: replied");
      ok(lead(mike.id).marketingConsentAt === null, "STOP on Messenger withdraws marketing consent");
      ok(chat.sent.length === sentBefore + 1, "and sends nothing (broadcast opt-out is WhatsApp only)");

      // A client with no linked lead: a lead with the same number hears about it (its stage moves).
      const { upsertLead } = await import("@/lib/leads");
      const november = db.insert(schema.clients).values({ firstName: "November", lastName: "Example", phone: "+353870000211" }).returning().get();
      const { lead: sameNumber } = upsertLead({ source: "facebook", firstName: "November", phone: "087 000 0211" });
      const stageBefore = lead(sameNumber.id).stageId;
      const nArr = await whatsApp("353870000211", "Hi");
      ok(nArr?.ownerType === "client" && nArr.ownerId === november.id && nArr.cardLeadId === null, "on the client, no linked lead as the card");
      ok(lead(sameNumber.id).stageId !== stageBefore, "the lead with the same number is moved on (replied)");

      // A new Messenger sender: an Inbox-only conversation, named from Meta's profile.
      chat.profiles.set("psid-400", { firstName: "Oscar", lastName: "Example" });
      const o = await messageArrived({ channel: "messenger", page, customerId: "psid-400", echo: false, text: "Hi there", providerMessageId: "mid-400", at: Date.now(), attachments: [] });
      const oLead = lead(o!.ownerId);
      ok(!!o?.created && oLead.inboxOnly && oLead.firstName === "Oscar", "a new sender: an Inbox-only conversation with their name");
      const oContact = db.select().from(schema.socialContacts).where(eq(schema.socialContacts.externalId, "psid-400")).get();
      ok(oContact?.ownerId === oLead.id && oContact.name === "Oscar Example" && oContact.lastInboundAt != null, "their DM contact is kept, with when they wrote");
      ok((await messageArrived({ channel: "messenger", page, customerId: "psid-400", echo: false, text: "Hi there", providerMessageId: "mid-400", at: Date.now(), attachments: [] })) === null, "the same message again is not stored twice");
      const echo = await messageArrived({ channel: "messenger", page, customerId: "psid-400", echo: true, text: "Hello Oscar", providerMessageId: "mid-401", at: Date.now(), attachments: [] });
      const oRows = db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, oLead.id)).all();
      ok(echo === null && oRows.length === 2 && oRows[1].direction === "outbound" && oRows[1].status === "sent", "the business's echo is stored outbound, with no follow-ons");

      // Sent from the business's phone: onto the person's record; an unknown number is left alone.
      ok((await messageArrived({ channel: "whatsapp", echo: true, to: "353870000201", text: "Typed on the phone", providerMessageId: "phone-1", at: Date.now(), source: "mobile" })) === null, "an echo returns nothing");
      ok(clientRows(kilo.id).some((r) => r.providerMessageId === "phone-1" && r.direction === "outbound" && r.origin === "phone"), "a phone send lands on the client");
      const leadsBefore = db.select().from(schema.leads).all().length;
      await messageArrived({ channel: "whatsapp", echo: true, to: "353870000999", text: "Hello", providerMessageId: "phone-2", at: Date.now(), source: "mobile" });
      ok(db.select().from(schema.leads).all().length === leadsBefore && !db.select().from(schema.leadMessages).all().some((r) => r.providerMessageId === "phone-2"), "an outbound message never makes a lead");

      // A delivery status lands on its row.
      const out = clientRows(lima.id)[1];
      await deliveryUpdated({ providerMessageId: out.providerMessageId!, status: "read" });
      ok(clientRows(lima.id)[1].status === "read", "delivered/read lands on the stored row");
    });
    console.log(`chat messages: ${n} checks passed.`);
  } finally {
    chat.restore();
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  scratch.cleanup();
  process.exit(1);
});
