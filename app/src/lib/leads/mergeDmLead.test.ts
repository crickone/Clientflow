// Run: npm test -- src/lib/leads/mergeDmLead.test.ts
//
// A Meta lead ad arrives twice: as a lead (leadgen) and as a Messenger
// message with the same answers. Against a scratch tenant:
//   - form first, then the Messenger copy: one lead on the board (the form
//     lead, with its campaign), carrying the conversation; the DM lead is gone
//     and later messages thread on the form lead;
//   - Messenger first, then the form: the form lead is kept, the DM lead (on
//     the board, moved to Hot lead automatically) is removed with its history;
//   - an old (over 24 hours) GoHighLevel lead with the same email is not
//     merged into;
//   - a lead the GoHighLevel import wrote is never joined, even when it looks recent;
//   - once the Messenger side has merged, joining from the form lead does nothing;
//   - a different person stays separate;
//   - a DM lead a person has already moved on the board is left alone;
//   - a DM conversation that existed before the form copy joins the form lead
//     and the old (empty) conversation row is kept.
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);
const DAY = 24 * 60 * 60 * 1000;

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const leads = requireLocal("../leads") as typeof import("../leads");
  const stage = requireLocal("../pipeline/stage") as typeof import("../pipeline/stage");
  const { listStages } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { recordDmEvent } = requireLocal("../social/dm") as typeof import("../social/dm");
  const { joinRecentDmLead } = requireLocal("./mergeDmLead") as typeof import("./mergeDmLead");

  const s = h.makeScratchTenant("merge-dm-leads-test");
  const fake = h.installFakeTransport();
  let n = 0;
  const ok = (cond: boolean, name: string) => {
    assert.ok(cond, name);
    n++;
  };

  try {
    await runWithTenant(s.tid, async () => {
      const tdb = getTenantDbById(s.tid);
      const page = { pageId: "page-1", pageAccessToken: "not-a-token" };
      let seq = 0;
      const dm = async (psid: string, text: string) => {
        const r = await recordDmEvent(
          { channel: "messenger", accountId: "page-1", customerId: psid, isEcho: false, messageId: `mid-${++seq}`, text, timestamp: Date.now(), attachments: [] },
          page,
        );
        assert.ok(r, "an inbound message is recorded");
        return r;
      };
      const row = (id: number) => tdb.select().from(schema.leads).where(eq(schema.leads.id, id)).get();
      const contactOwner = (psid: string) => tdb.select().from(schema.socialContacts).where(eq(schema.socialContacts.externalId, psid)).get()?.ownerId;
      const messagesOf = (id: number) => tdb.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, id)).all();
      const eventsOf = (id: number) => tdb.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, id)).all();
      const board = () => leads.listLeadsForBoard().map((l) => l.id);
      const formText = (name: string, email: string, phone: string) => `Full name: ${name}\nEmail: ${email}\nPhone number: ${phone}`;

      // ── form first, then the Messenger copy ──
      const { lead: form1 } = leads.upsertLead({
        source: "facebook",
        sourceLeadId: "fb-lead-1",
        campaign: "Spring offer",
        fullName: "Form Person",
        email: "form.person@example.test",
        phone: "+353870000021",
      });
      const r1 = await dm("psid-1", formText("Form Person", "Form.Person@example.test", "087 000 0021"));
      ok(r1.ownerType === "lead" && r1.ownerId === form1.id && r1.formCopy === true && r1.created === false, "the Messenger copy joins the form lead");
      ok(tdb.select().from(schema.leads).where(eq(schema.leads.source, "messenger")).all().length === 0, "the DM lead it made is removed");
      ok(contactOwner("psid-1") === form1.id, "the Messenger contact points at the form lead");
      ok(messagesOf(form1.id).length === 1, "the message is on the form lead");
      ok(board().filter((id) => id === form1.id).length === 1 && board().length === 1, "one lead on the board");
      const kept1 = row(form1.id)!;
      ok(kept1.campaign === "Spring offer" && kept1.sourceLeadId === "fb-lead-1" && kept1.stageId === form1.stageId, "it keeps the campaign, the Meta id and its column");
      ok(kept1.status === "new", "the copy is not counted as a reply");
      const r1b = await dm("psid-1", "Is Saturday ok?");
      ok(r1b.ownerId === form1.id && r1b.formCopy === false && messagesOf(form1.id).length === 2, "a later message threads on the form lead");

      // The Messenger side has already merged: the form lead has nothing left to join.
      ok(joinRecentDmLead(form1) === null && messagesOf(form1.id).length === 2 && contactOwner("psid-1") === form1.id, "joining again after the Messenger side merged does nothing");

      // ── Messenger first, then the form ──
      const r2 = await dm("psid-2", formText("Second Person", "second@example.test", "087 000 0022"));
      const dm2 = row(r2.ownerId)!;
      ok(dm2.source === "messenger" && dm2.inboxOnly === false && r2.formCopy === false, "with no form lead yet the DM lead goes on the board");
      stage.onInboundFromLead(dm2.id, { text: "form", channel: "messenger" });
      ok(eventsOf(dm2.id).length >= 1, "it has its automatic stage history");
      const { lead: form2 } = leads.upsertLead({
        source: "facebook",
        sourceLeadId: "fb-lead-2",
        campaign: "Spring offer",
        fullName: "Second Person",
        email: "second@example.test",
        phone: "+353870000022",
      });
      const j2 = joinRecentDmLead(form2);
      ok(j2?.dropped === true && j2.fromLeadId === dm2.id && j2.toLeadId === form2.id, "the form lead takes the DM lead's place");
      ok(row(dm2.id) === undefined && eventsOf(dm2.id).length === 0, "the DM lead and its automatic history are gone");
      ok(contactOwner("psid-2") === form2.id && messagesOf(form2.id).length === 1, "the conversation is on the form lead");
      ok(board().includes(form2.id) && !board().includes(dm2.id), "one lead on the board for them");
      const r2b = await dm("psid-2", "Thanks");
      ok(r2b.ownerId === form2.id, "their next message threads on the form lead");

      // ── an old GoHighLevel lead with the same email ──
      const { lead: ghl } = leads.upsertLead({ source: "gohighlevel", sourceLeadId: "ghl-1", fullName: "Old Person", email: "old.person@example.test" });
      tdb.update(schema.leads).set({ createdAt: new Date(Date.now() - 3 * DAY) }).where(eq(schema.leads.id, ghl.id)).run();
      const r3 = await dm("psid-3", formText("Old Person", "old.person@example.test", "087 000 0023"));
      ok(r3.ownerId !== ghl.id && r3.formCopy === false && row(r3.ownerId)!.inboxOnly === false, "a new enquiry, on the board as its own lead");
      ok(messagesOf(ghl.id).length === 0 && contactOwner("psid-3") === r3.ownerId, "the old lead is untouched");

      // ── an imported lead that looks recent ──
      // The import stamps createdAt with the import time when a row has none, so
      // this lead is inside the 24 hours. A lead the import wrote is never joined.
      const { lead: imported } = leads.upsertLead({ source: "gohighlevel", sourceLeadId: "ghl-2", fullName: "Imported Person", email: "imported.person@example.test" });
      tdb.insert(schema.ghlImportPeople).values({ ghlContactId: "ghl-contact-2", leadId: imported.id, outcome: "create", importedAt: new Date() }).run();
      const r3b = await dm("psid-3b", formText("Imported Person", "imported.person@example.test", "087 000 0026"));
      ok(r3b.ownerId !== imported.id && r3b.formCopy === false && row(r3b.ownerId)!.inboxOnly === false, "an imported lead is not joined, the enquiry is its own lead");
      ok(messagesOf(imported.id).length === 0 && contactOwner("psid-3b") === r3b.ownerId, "the imported lead is untouched");

      // ── a different person ──
      const r4 = await dm("psid-4", formText("Other Person", "other@example.test", "087 000 0024"));
      ok(![form1.id, form2.id, ghl.id].includes(r4.ownerId) && r4.formCopy === false && board().includes(r4.ownerId), "someone else is their own lead");
      const { lead: form4 } = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-lead-4", email: "someone.else@example.test", phone: "+353870000099" });
      ok(joinRecentDmLead(form4) === null && row(r4.ownerId) !== undefined, "a form lead for another person joins nothing");

      // ── a DM lead a person has already worked ──
      const r5 = await dm("psid-5", formText("Worked Person", "worked@example.test", "087 000 0025"));
      const other = listStages().find((c) => c.id !== row(r5.ownerId)!.stageId)!;
      stage.setStageToId(r5.ownerId, other.id, "user");
      const { lead: form5 } = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-lead-5", email: "worked@example.test" });
      ok(joinRecentDmLead(form5) === null, "not merged once a person has moved it");
      ok(row(r5.ownerId) !== undefined && contactOwner("psid-5") === r5.ownerId, "the worked lead keeps its conversation");

      // ── a conversation that started before the form copy ──
      const r6a = await dm("psid-6", "Hi there");
      ok(row(r6a.ownerId)!.inboxOnly === true, "a plain message stays in the Inbox");
      const { lead: form6 } = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-lead-6", fullName: "Sixth Person", email: "sixth@example.test" });
      ok(joinRecentDmLead(form6) === null, "nothing to match on yet");
      const r6b = await dm("psid-6", "Full name: Sixth Person\nEmail: sixth@example.test");
      ok(r6b.ownerId === form6.id && r6b.formCopy === true, "the form copy joins the form lead");
      ok(contactOwner("psid-6") === form6.id && messagesOf(form6.id).length === 2, "both messages moved with the contact");
      const old6 = row(r6a.ownerId);
      ok(old6 !== undefined && old6.inboxOnly === true && !board().includes(r6a.ownerId), "the older conversation row is kept, off the board");
    });
    console.log(`merge DM leads: ${n} checks passed.`);
  } finally {
    fake.restore();
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
