// Run: npm test -- src/lib/chat/chat.test.ts
//
// Chat messages through its interface, on a scratch business with the fake
// transport (lib/chat/fake.ts): nothing reaches WhatsApp or Meta.
//
// Replies (sendReply):
//   - every reply from staff or Adonis, whichever page sent it, marks the chat
//     read, resolves the waiting AI suggestion, sets the lead contacted, and
//     clears an unsent lead-page draft only when it has the same words;
//   - a reply to a client moves the lead its number wrote from, else the
//     client's one open lead, else none;
//   - an automation (triage auto-reply, a lead flow) only sends and stores;
//   - the send itself: text then each file, a refused file stored failed with
//     its reason, nothing stored when nothing went, a transport refusal
//     before anything goes; a DM reply goes on the conversation they wrote on
//     with the same follow-ons (Meta's window: dmSend.test.ts, real adapter).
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
  const { sendReply } = await import("@/lib/chat");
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
      // Two unsent lead-page drafts: one with the words staff send, one with others.
      const same = db.insert(schema.leadMessages).values({ leadId: a.id, direction: "outbound", channel: "sms", content: "Yes, we are open 10 to 2.", aiGenerated: true, sentAt: null }).returning().get();
      const other = db.insert(schema.leadMessages).values({ leadId: a.id, direction: "outbound", channel: "email", content: "Our prices are attached.", aiGenerated: true, sentAt: null }).returning().get();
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
      ok(ids.includes(other.id), "a draft with other words is left");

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
