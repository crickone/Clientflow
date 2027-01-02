// Run: npm test -- src/lib/people/noDuplicates.test.ts
//
// One lead and one client per person, against a scratch tenant:
//   - a GoHighLevel lead parked in Long-term nurture, then a lead-ad lead with
//     the same email and a compatible first name: one lead, moved to the entry
//     column (system stage event), "Enquired again" logged, created false and
//     reopened true, empty fields filled and nothing overwritten;
//   - the same email with a different first name: a second lead;
//   - that person enquiring again while open on the same board: their card,
//     left where it is;
//   - a lead on the default board answering a campaign's form: moved to the
//     campaign board's entry column with the campaign's name;
//   - an Inbox-only WhatsApp conversation, then a lead-ad form from the same
//     person: one lead, on the board;
//   - a reopened lead carries the new lead-ad id (its old id kept in
//     lead_source_refs), a repeat delivery of either id is a no-op, and the
//     call flow queues one call for it, never two while one is pending;
//   - an online purchase by an existing client: no new client; a purchase
//     with a partner's email and a different first name: a new client who owns
//     the order;
//   - staff "Add client" for an existing person: refused with "<name> is
//     already a client"; someone else sharing the phone is added; the
//     quick-add picker and Adonis's create_client return the existing client;
//   - a CSV row matching an existing client fills it, no duplicate; a row
//     with no first name fills contact details only, never the notes;
//   - two people sharing an email on the website form: two leads, and the
//     contact-derived id is never kept as an earlier enquiry;
//   - a Messenger copy reopens an old lead, then the lead ad: the card takes
//     the leadgen id, "Enquired again" is noted and logged once;
//   - a lead in Long-term nurture enquiring again: that flow stops;
//   - an unfinished checkout by someone already a lead starts the follow-up,
//     a repeat of the same order's webhook does not;
//   - a consultation for a lead with no first name whose phone is a named
//     client's: refused, asking for the name.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

process.env.STRIPE_SECRET_KEY = "sk_test_no_duplicates";
process.env.STRIPE_API_BASE = "http://stripe.test";
process.env.APP_URL = "http://app.test";
process.env.EMAIL_TOKEN_SECRET = process.env.EMAIL_TOKEN_SECRET || "test-secret-not-real";
delete process.env.RESEND_API_KEY;

const fired: Array<[string, number]> = [];
class Redirect extends Error {
  constructor(public to: string) {
    super(`redirect ${to}`);
  }
}
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: (to: string) => {
        throw new Redirect(to);
      },
      notFound: () => {
        throw new Error("notFound stub");
      },
    };
  }
  if (request === "next/headers") {
    return {
      cookies: () => {
        throw new Error("no request scope");
      },
      headers: () => {
        throw new Error("no request scope");
      },
    };
  }
  if (request === "next/cache") return { revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn: unknown) => fn };
  if (request === "@/lib/automations") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      fireTrigger: async (key: string, clientId: number) => {
        fired.push([key, clientId]);
      },
    };
  }
  if (request === "@/lib/auth") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return { ...real, requireUser: async () => ({ id: 1 }), requireAdmin: async () => ({ id: 1 }) };
  }
  return realLoad.call(this, request, ...rest);
};
globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;

const requireLocal = createRequire(import.meta.url);
const YEAR = 365 * 24 * 60 * 60 * 1000;

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq, sql } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const leads = requireLocal("../leads") as typeof import("../leads");
  const { listStages, resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { defaultPipelineId, pipelineForCampaign } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { createCampaign } = requireLocal("../campaigns/store") as typeof import("../campaigns/store");
  const { saveStripeConnection, removeStripeConnection } = requireLocal("../stripe/connection") as typeof import("../stripe/connection");
  const store = requireLocal("../offers/store") as typeof import("../offers/store");
  const fulfil = requireLocal("../offers/fulfil") as typeof import("../offers/fulfil");
  const clientActions = requireLocal("../../app/(app)/clients/actions") as typeof import("../../app/(app)/clients/actions");
  const { importMembersAction } = requireLocal("../../app/(app)/clients/import/actions") as typeof import("../../app/(app)/clients/import/actions");
  const { executeTool } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { setCallFlow } = requireLocal("../voice/flow") as typeof import("../voice/flow");
  const { bookConsultation } = requireLocal("../scheduling/bookConsultation") as typeof import("../scheduling/bookConsultation");
  const { setKey } = requireLocal("../settings") as typeof import("../settings");
  const { addContactAsLeadAction } = requireLocal("../../app/(app)/contacts/actions") as typeof import("../../app/(app)/contacts/actions");

  const s = h.makeScratchTenant("no-duplicates-test");
  const fake = h.installFakeTransport();
  const account = "acct_test_noduplicates";
  let n = 0;
  const ok = (cond: boolean, name: string) => {
    assert.ok(cond, name);
    n++;
  };

  try {
    getTenantDbById(s.tid);
    saveStripeConnection(s.tid, account, false, null);
    await runWithTenant(s.tid, async () => {
      const tdb = getTenantDbById(s.tid);
      const row = (id: number) => tdb.select().from(schema.leads).where(eq(schema.leads.id, id)).get()!;
      const leadsWithEmail = (email: string) => tdb.select().from(schema.leads).where(sql`lower(${schema.leads.email}) = ${email}`).all();
      const activity = (leadId: number, type: string) =>
        tdb.select().from(schema.activityLog).all().filter((a) => a.type === type && JSON.parse(a.meta ?? "{}").leadId === leadId);
      const board = defaultPipelineId();
      const entry = resolveEntryStageId(board)!;
      const nurture = listStages(board).find((c) => c.systemKey === "nurture")!;
      ok(nurture != null && entry != null, "the default board has its entry and nurture columns");

      // ── a GoHighLevel lead in Long-term nurture, then a lead ad ──
      const ghl = tdb
        .insert(schema.leads)
        .values({ source: "gohighlevel", sourceLeadId: "ghl-c-1", firstName: "Cath", lastName: "Testperson", email: "cath@example.test", pipelineId: board, stageId: nurture.id, createdAt: new Date(Date.now() - 2 * YEAR) })
        .returning()
        .get();
      tdb.insert(schema.ghlImportPeople).values({ ghlContactId: "ghl-c-1", leadId: ghl.id, outcome: "create", importedAt: new Date() }).run();
      const again = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-1", campaign: "Spring offer", fullName: "Catherine Other", email: "CATH@example.test", phone: "+353870000041" });
      ok(again.created === false && again.reopened === true && again.samePerson === true, "created false, reopened true");
      ok(again.lead.id === ghl.id && leadsWithEmail("cath@example.test").length === 1, "one lead for her");
      const cath = row(ghl.id);
      ok(cath.stageId === entry && cath.pipelineId === board, "moved to the entry column");
      ok(cath.firstName === "Cath" && cath.lastName === "Testperson", "her name is not overwritten");
      ok(cath.phone === "+353870000041", "the empty phone is filled");
      ok(cath.campaign === "Spring offer", "the campaign is the new enquiry's");
      const moveEvent = tdb.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, ghl.id)).all().find((e) => e.toStageId === entry);
      ok(moveEvent?.actor === "system" && moveEvent.fromStageId === nurture.id, "the move is a system stage event out of nurture");
      ok(activity(ghl.id, "lead.reenquiry").some((a) => a.message === "Enquired again via a Facebook lead form"), "Enquired again via the lead form is logged");
      ok(/Enquired again via a Facebook lead form/.test(cath.notes ?? ""), "the enquiry is in her notes");
      ok(leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-1", email: "cath@example.test" }).lead.id === ghl.id, "the same lead-ad id again is still her card");

      // ── the same email, a different first name ──
      const tom = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-2", fullName: "Tom Other", email: "cath@example.test" });
      ok(tom.created === true && tom.lead.id !== ghl.id, "a different person sharing the email is a second lead");
      ok(leadsWithEmail("cath@example.test").length === 2, "two leads with that email");

      // ── open on the same board: stays ──
      const tomStage = row(tom.lead.id).stageId;
      const tomAgain = leads.upsertLead({ source: "website", sourceLeadId: "website:tom", fullName: "tom", email: "cath@example.test", notes: "Is Saturday free?" });
      ok(tomAgain.lead.id === tom.lead.id && tomAgain.created === false && tomAgain.reopened === false, "an open lead is reused, not reopened");
      ok(row(tom.lead.id).stageId === tomStage, "and left in its column");
      ok(/Is Saturday free\?/.test(row(tom.lead.id).notes ?? ""), "the new message is added to the notes");

      // ── another board asked for ──
      const campaign = createCampaign({ name: "Autumn offer", slug: "autumn-offer-noduplicates" });
      const campaignBoard = pipelineForCampaign(campaign.id)!.id;
      const campaignEntry = resolveEntryStageId(campaignBoard)!;
      const onCampaign = leads.upsertLead({ source: "landing", sourceLeadId: "landing:tom", campaign: "Autumn offer", pipelineId: campaignBoard, fullName: "Tom", email: "cath@example.test" });
      ok(onCampaign.lead.id === tom.lead.id && onCampaign.reopened === true, "the campaign form reuses the lead");
      ok(row(tom.lead.id).pipelineId === campaignBoard && row(tom.lead.id).stageId === campaignEntry && row(tom.lead.id).campaign === "Autumn offer", "it moves to the campaign board's entry column");

      // ── an Inbox-only conversation, then a lead ad ──
      const conv = leads.upsertLead({ source: "whatsapp", phone: "+353870000042", fullName: "Aoife Testperson", notes: "Inbound WhatsApp from an unknown number.", inboxOnly: true });
      ok(conv.lead.inboxOnly === true, "the WhatsApp conversation is Inbox-only");
      const form = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-3", fullName: "Aoife Testperson", phone: "087 000 0042", email: "aoife@example.test" });
      ok(form.lead.id === conv.lead.id && form.created === false && form.reopened === true, "the form is her conversation's lead");
      const aoife = row(conv.lead.id);
      ok(aoife.inboxOnly === false && aoife.stageId === entry && aoife.source === "facebook" && aoife.sourceLeadId === "fb-nd-3", "on the board as the lead-ad lead");
      ok(aoife.email === "aoife@example.test", "her email is filled");
      ok(leads.listLeadsForBoard().filter((l) => l.phone && l.phone.replace(/\D/g, "").endsWith("870000042")).length === 1, "one board lead for her");
      ok(leads.upsertLead({ source: "whatsapp", phone: "+353870000042", fullName: "Someone Else", inboxOnly: true }).created === true, "a different name on the same number is someone else");

      // ── source ids and the call flow on a reopened lead ──
      const lost = listStages(board).find((c) => c.role === "lost")!;
      const dana = tdb
        .insert(schema.leads)
        .values({ source: "gohighlevel", sourceLeadId: "ghl-d-1", firstName: "Dana", email: "dana@example.test", phone: "+353870000043", pipelineId: board, stageId: lost.id, status: "lost", createdAt: new Date(Date.now() - YEAR) })
        .returning()
        .get();
      tdb.insert(schema.ghlImportPeople).values({ ghlContactId: "ghl-d-1", leadId: dana.id, outcome: "create", importedAt: new Date() }).run();
      setCallFlow({ enabled: true, triggerDelayMinutes: 5 });
      const pendingCalls = () => tdb.all<{ n: number }>(sql`SELECT count(*) AS n FROM voice_call_queue WHERE lead_id = ${dana.id} AND status = 'pending'`)[0].n;
      const notesCount = () => (row(dana.id).notes ?? "").split("Enquired again").length - 1;
      const danaAgain = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-9", fullName: "Dana Testperson", email: "dana@example.test" });
      ok(danaAgain.lead.id === dana.id && danaAgain.reopened === true, "the lead ad reopens her lead");
      const danaRow = row(dana.id);
      ok(danaRow.source === "facebook" && danaRow.sourceLeadId === "fb-nd-9" && danaRow.status === "new", "she carries the new lead-ad id");
      const refs = tdb.select().from(schema.leadSourceRefs).where(eq(schema.leadSourceRefs.leadId, dana.id)).all();
      ok(refs.length === 1 && refs[0].source === "gohighlevel" && refs[0].sourceLeadId === "ghl-d-1", "the GoHighLevel id is kept as an earlier enquiry");
      ok(tdb.select().from(schema.ghlImportPeople).where(eq(schema.ghlImportPeople.leadId, dana.id)).get()?.ghlContactId === "ghl-d-1", "the import row keeps the GoHighLevel id");
      ok(pendingCalls() === 1, "the call flow queues a call for her");
      const danaNotes = notesCount();
      const repeat = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-9", fullName: "Dana Testperson", email: "dana@example.test" });
      ok(repeat.lead.id === dana.id && !repeat.created && !repeat.reopened && notesCount() === danaNotes, "a repeat delivery of the lead-ad id is a no-op");
      const oldId = leads.upsertLead({ source: "gohighlevel", sourceLeadId: "ghl-d-1", fullName: "Dana" });
      ok(oldId.lead.id === dana.id && !oldId.created && !oldId.reopened && notesCount() === danaNotes, "the old GoHighLevel id is still her card, a no-op");
      tdb.update(schema.leads).set({ stageId: lost.id, status: "lost" }).where(eq(schema.leads.id, dana.id)).run();
      const third = leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-10", fullName: "Dana", email: "dana@example.test" });
      ok(third.reopened === true && row(dana.id).sourceLeadId === "fb-nd-10", "a later lead ad reopens her again with its own id");
      ok(tdb.select().from(schema.leadSourceRefs).where(eq(schema.leadSourceRefs.leadId, dana.id)).all().length === 2, "both earlier ids are kept");
      ok(pendingCalls() === 1, "a call still pending is not queued twice");
      ok(leads.upsertLead({ source: "facebook", sourceLeadId: "fb-nd-9", email: "dana@example.test" }).reopened === false && notesCount() === danaNotes + 1, "the first lead-ad id is still a no-op");
      setCallFlow({ enabled: false });

      // ── two people sharing an email on the website form ──
      const site = (name: string) => leads.upsertLead({ source: "website", sourceLeadId: "website:family@example.test", fullName: name, email: "family@example.test" });
      const tomSite = site("Tom Household");
      const marySite = site("Mary Household");
      ok(tomSite.created && marySite.created && marySite.lead.id !== tomSite.lead.id, "Tom and Mary sharing an email are two leads");
      ok(site("Tom Household").lead.id === tomSite.lead.id && site("Mary").lead.id === marySite.lead.id, "each one's repeat finds their own lead");
      ok(tdb.select().from(schema.leadSourceRefs).all().every((r) => !r.sourceLeadId.startsWith("website:")), "a contact-derived id is never kept as an earlier enquiry");

      // ── a Messenger copy reopens an old lead, then the lead ad ──
      const eve = tdb
        .insert(schema.leads)
        .values({ source: "gohighlevel", sourceLeadId: "ghl-e-1", firstName: "Eve", email: "eve@example.test", pipelineId: board, stageId: nurture.id, createdAt: new Date(Date.now() - YEAR) })
        .returning()
        .get();
      const runs = (leadId: number) => tdb.select().from(schema.leadFlowRuns).where(eq(schema.leadFlowRuns.leadId, leadId)).all();
      tdb.insert(schema.leadFlowRuns).values({ leadId: eve.id, triggerKey: "lead_nurture", status: "active", startedAt: new Date() }).run();
      const viaMessenger = leads.reenquireLead(eve.id, { source: "messenger", firstName: "Eve", email: "eve@example.test", notes: "Sent their details in a Messenger form." });
      ok(viaMessenger?.reopened === true && row(eve.id).stageId === entry, "the Messenger copy moves her to the entry column");
      ok(runs(eve.id).find((r) => r.triggerKey === "lead_nurture")?.status === "stopped", "her Long-term nurture flow stops when she enquires again");
      const viaAd = leads.upsertLead({ source: "facebook", sourceLeadId: "1990000000000001", fullName: "Eve Testperson", email: "eve@example.test" });
      ok(viaAd.lead.id === eve.id && viaAd.reopened === false && viaAd.samePerson === true, "the lead ad finds her open card");
      const eveRow = row(eve.id);
      ok(eveRow.source === "facebook" && eveRow.sourceLeadId === "1990000000000001", "the card takes the lead-ad id");
      ok(tdb.select().from(schema.leadSourceRefs).where(eq(schema.leadSourceRefs.leadId, eve.id)).all().some((r) => r.sourceLeadId === "ghl-e-1"), "the GoHighLevel id is kept as an earlier enquiry");
      ok((eveRow.notes ?? "").split("Enquired again").length - 1 === 1, "one enquiry noted once");
      ok(activity(eve.id, "lead.reenquiry").length === 1, "and logged once");
      ok(leads.upsertLead({ source: "facebook", sourceLeadId: "1990000000000001", email: "eve@example.test" }).samePerson === false, "a repeat delivery of the lead-ad id is a no-op");

      // ── an Inbox conversation's own id survives its first enquiry ──
      const dmConv = leads.upsertLead({ source: "messenger", sourceLeadId: "pg-1:psid-1", fullName: "Fiona Testperson", email: "fiona@example.test", inboxOnly: true });
      const fionaForm = leads.upsertLead({ source: "manual", fullName: "Fiona Testperson", email: "fiona@example.test", actor: "user" });
      ok(fionaForm.lead.id === dmConv.lead.id && fionaForm.reopened && row(dmConv.lead.id).source === "manual", "a lead added by hand puts the conversation on the board");
      const dmAgain = leads.upsertLead({ source: "messenger", sourceLeadId: "pg-1:psid-1", fullName: "Fiona Testperson", inboxOnly: true });
      ok(dmAgain.lead.id === dmConv.lead.id && !dmAgain.created, "the conversation's Messenger id still finds the lead");

      // ── Contacts: an existing lead is opened, not logged as new ──
      const mailing = tdb.insert(schema.contacts).values({ email: "fiona@example.test", name: "Fiona Testperson" }).returning().get();
      const newLogs = () => tdb.select().from(schema.activityLog).all().filter((a) => a.type === "lead.new").length;
      const logsBefore = newLogs();
      const fromContacts = await addContactAsLeadAction({ kind: "mailing", id: mailing.id });
      ok(fromContacts.ok && fromContacts.leadId === dmConv.lead.id && newLogs() === logsBefore, "adding a contact who is already a lead logs no new lead");

      // ── online purchases ──
      const [therapy] = tdb
        .insert(schema.therapies)
        .values({ name: "Massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 } as typeof schema.therapies.$inferInsert)
        .returning()
        .all();
      const offerId = store.saveOffer(null, campaign.id, {
        title: "Autumn massage",
        description: null,
        priceCents: 6400,
        compareAtCents: null,
        items: [{ therapyId: therapy.id, sessions: 1 }],
        quantityLimit: null,
        saleStartsAt: null,
        saleEndsAt: null,
        useByDate: "2031-01-31",
        terms: null,
      });
      const offer = store.getOffer(offerId)!;
      let seq = 0;
      const buy = async (email: string, name: string) => {
        const sessionId = `cs_nodup_${++seq}`;
        const o = store.createPendingOrder(offer, account, null);
        store.setOrderSession(o.id, sessionId);
        const r = await fulfil.fulfilCheckout(s.tid, account, {
          id: sessionId,
          client_reference_id: String(o.id),
          payment_status: "paid",
          amount_total: 6400,
          currency: "eur",
          payment_intent: `pi_${sessionId}`,
          customer_details: { email, name, phone: "" },
        } as never);
        assert.equal(r.status, "fulfilled");
        return store.getOrder(o.id)!;
      };
      const niamh = tdb.insert(schema.clients).values({ firstName: "Niamh", lastName: "Testperson", email: "niamh@example.test", phone: "087 000 0043" }).returning().get();
      const clientsCount = () => tdb.select({ n: sql<number>`count(*)` }).from(schema.clients).get()!.n;
      const before = clientsCount();
      const own = await buy("Niamh@Example.test", "Niamh Testperson");
      ok(own.clientId === niamh.id && clientsCount() === before, "an existing client's purchase makes no new client");
      ok(!fired.some(([k, id]) => k === "new_client_created" && id === niamh.id), "and no New client automation");
      const partner = await buy("niamh@example.test", "Liam Testperson");
      ok(partner.clientId != null && partner.clientId !== niamh.id && clientsCount() === before + 1, "a partner buying with her email is a new client");
      const liam = tdb.select().from(schema.clients).where(eq(schema.clients.id, partner.clientId!)).get()!;
      ok(liam.firstName === "Liam", "the new client is the buyer");
      ok(fired.some(([k, id]) => k === "new_client_created" && id === liam.id), "the New client automation fires for them");
      const liamLead = tdb.select().from(schema.leads).where(eq(schema.leads.clientId, liam.id)).get();
      const niamhLead = tdb.select().from(schema.leads).where(eq(schema.leads.clientId, niamh.id)).get();
      ok(liamLead != null && niamhLead != null && liamLead.id !== niamhLead.id, "each buyer has their own lead");

      // ── an unfinished checkout by someone already a lead ──
      tdb.insert(schema.automationTriggers).values({ key: "checkout_abandoned", enabled: true }).onConflictDoUpdate({ target: schema.automationTriggers.key, set: { enabled: true } }).run();
      const orla = leads.upsertLead({ source: "website", sourceLeadId: "website:orla@example.test", fullName: "Orla Testperson", email: "orla@example.test" });
      const abandon = async (sessionId: string) => {
        const o = store.createPendingOrder(offer, account, null);
        store.setOrderSession(o.id, sessionId);
        await fulfil.recoverAbandonedCheckout(s.tid, { id: sessionId, customer_details: { email: "orla@example.test", name: "Orla Testperson" } } as never);
      };
      const checkoutRuns = () => tdb.select().from(schema.leadFlowRuns).where(eq(schema.leadFlowRuns.leadId, orla.lead.id)).all().filter((r) => r.triggerKey === "checkout_abandoned");
      await abandon("cs_nodup_abandon_1");
      ok(checkoutRuns().length === 1 && tdb.select().from(schema.leads).where(sql`lower(${schema.leads.email}) = 'orla@example.test'`).all().length === 1, "her card gets the checkout follow-up, no second card");
      await fulfil.recoverAbandonedCheckout(s.tid, { id: "cs_nodup_abandon_1", customer_details: { email: "orla@example.test", name: "Orla Testperson" } } as never);
      ok(checkoutRuns().length === 1 && activity(orla.lead.id, "offer_checkout_abandoned").length === 1, "a repeat of the same order's webhook changes nothing");
      (requireLocal("../workflows") as typeof import("../workflows")).stopAutomations({ kind: "contact", leadId: orla.lead.id, scope: "checkout_only" }, "stopped");
      await abandon("cs_nodup_abandon_2");
      ok(checkoutRuns().length === 2, "a second unfinished order (found by its checkout id) is followed up too");

      // ── a consultation for a lead with no first name ──
      setKey("consultation_therapy_ids", [therapy.id]);
      setKey("consultation_minutes", 30);
      const nameless = tdb.insert(schema.leads).values({ source: "manual", phone: "087 000 0043" }).returning().get();
      const consult = bookConsultation({ leadId: nameless.id, date: "2030-01-07", startTime: "13:00" });
      ok(!consult.ok && consult.error === "needs_name" && /Niamh Testperson is already a client/.test(consult.reason), "no name and a named client's phone: asks for the name");
      ok(row(nameless.id).clientId == null && tdb.select().from(schema.appointments).all().every((a) => !(a.notes ?? "").includes(`lead #${nameless.id}`)), "nothing is booked or linked");

      // ── staff Add client ──
      const form1 = new FormData();
      form1.set("firstName", "niamh");
      form1.set("lastName", "Testperson");
      form1.set("phone", "+353 87 000 0043");
      form1.set("email", "");
      const refused = await clientActions.createClientAction(null, form1);
      ok(refused.ok === false && refused.errors?.phone === "Niamh Testperson is already a client." && refused.clientId === niamh.id, "an existing person is refused with the message");
      ok(clientsCount() === before + 1, "no client is added");
      const form2 = new FormData();
      form2.set("firstName", "Sinead");
      form2.set("lastName", "Testperson");
      form2.set("phone", "087 000 0043");
      let redirected = "";
      try {
        await clientActions.createClientAction(null, form2);
      } catch (err) {
        if (err instanceof Redirect) redirected = err.to;
        else throw err;
      }
      ok(/^\/clients\/\d+$/.test(redirected) && clientsCount() === before + 2, "someone else sharing the phone is added");
      const quickForm = new FormData();
      quickForm.set("firstName", "Niamh");
      quickForm.set("lastName", "T");
      quickForm.set("phone", "0000000");
      quickForm.set("email", "NIAMH@example.test");
      const quick = await clientActions.quickAddClientAction(quickForm);
      ok(quick.id === niamh.id && quick.alreadyClient === "Niamh Testperson is already a client." && clientsCount() === before + 2, "the quick-add picker gets the existing client");
      const agent = JSON.parse((await executeTool("create_client", { firstName: "Niamh", lastName: "Testperson", email: "niamh@example.test" }, { tenantId: s.tid })).text) as { result?: string; clientId?: number };
      ok(agent.clientId === niamh.id && agent.result === "Niamh Testperson is already a client. No new record was made." && clientsCount() === before + 2, "Adonis's create_client returns the existing client");

      // ── CSV import ──
      const ruthClient = tdb.insert(schema.clients).values({ firstName: "Ruthless", lastName: "Testperson", email: "shared.home@example.test", phone: "—" }).returning().get();
      const before2 = clientsCount();
      const csv = [
        "First name,Last name,Email,Phone,Notes",
        "Niamh,Testperson,niamh@example.test,,Prefers mornings",
        "Niamh,Testperson,niamh@example.test,,",
        "Ruth,Newperson,ruth@example.test,087 000 0044,",
        ",Testperson,shared.home@example.test,087 000 0045,Knee injury",
      ].join("\n");
      const res = await importMembersAction({ csvText: csv, mapping: { firstName: 0, lastName: 1, email: 2, phone: 3, notes: 4 }, createMemberships: false });
      ok("inserted" in res && res.inserted === 1 && res.updated === 2 && res.duplicates === 1, "one new, two existing filled, one already the same");
      ok(clientsCount() === before2 + 1, "no duplicate client");
      ok(tdb.select().from(schema.clients).where(eq(schema.clients.id, niamh.id)).get()!.medicalNotes === "Prefers mornings", "the existing client's empty notes are filled");
      const ruthAfter = tdb.select().from(schema.clients).where(eq(schema.clients.id, ruthClient.id)).get()!;
      ok(ruthAfter.medicalNotes == null && ruthAfter.phone === "087 000 0045" && ruthAfter.firstName === "Ruthless", "a row with no first name fills the phone only, never the notes or name");
    });
    console.log(`no duplicates: ${n} checks passed.`);
  } finally {
    fake.restore();
    removeStripeConnection(s.tid);
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
