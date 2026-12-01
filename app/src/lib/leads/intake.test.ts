// Run: npm test -- src/lib/leads/intake.test.ts
//
// Enquiry intake (lib/leads/intake.ts), through enquiryArrived per channel,
// against a scratch tenant:
//   - a lead ad: created, in the entry column, one "lead.new" entry;
//   - the same lead-ad id again: a repeat delivery, nothing changes;
//   - a household member sharing the email (another first name): their own lead;
//   - the same person on a parked card enquiring on the website: reopened,
//     moved to the entry column, and a Meta Lead event under a per-enquiry id;
//     the same form again: a repeat, noted, no second event; the same person
//     enquiring while open: their card, left where it is;
//   - a direct message from someone new: Inbox-only, off the board, no entry;
//   - a lead ad, then its Messenger copy: the copy joins the lead-ad lead;
//     the Messenger copy first, then the lead ad: the lead ad keeps its card
//     and the Messenger lead is gone;
//   - a lead ad from a Meta campaign linked to a marketing campaign lands on
//     that campaign's board;
//   - each channel's "lead.new" wording (or none), and an Inbox conversation
//     put on the board by staff logged once;
//   - no app code outside the intake and the lead store creates a lead or
//     writes a "lead.new" entry itself.
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);
const YEAR = 365 * 24 * 60 * 60 * 1000;

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const intake = requireLocal("./intake") as typeof import("./intake");
  const { listStages, resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { defaultPipelineId, pipelineForCampaign } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { createCampaign } = requireLocal("../campaigns/store") as typeof import("../campaigns/store");
  const { writeMetaCampaignLink } = requireLocal("../ads/campaignLink") as typeof import("../ads/campaignLink");
  const { websiteLeadEventId } = requireLocal("../facebook/capi") as typeof import("../facebook/capi");

  const s = h.makeScratchTenant("enquiry-intake-test");
  const fake = h.installFakeTransport();
  let n = 0;
  const ok = (cond: boolean, name: string) => {
    assert.ok(cond, name);
    n++;
  };

  try {
    await runWithTenant(s.tid, async () => {
      const tdb = getTenantDbById(s.tid);
      const row = (id: number) => tdb.select().from(schema.leads).where(eq(schema.leads.id, id)).get();
      const entries = (leadId: number) =>
        tdb
          .select()
          .from(schema.activityLog)
          .all()
          .filter((a) => a.type === "lead.new" && JSON.parse(a.meta ?? "{}").leadId === leadId)
          .map((a) => a.message);
      const metaEvents = () => (controlSqlite.prepare("SELECT event_key FROM capi_events WHERE tenant_id = ? AND event_name = 'Lead'").all(s.tid) as Array<{ event_key: string }>).map((r) => r.event_key);
      const board = defaultPipelineId();
      const entry = resolveEntryStageId(board)!;
      const nurture = listStages(board).find((c) => c.systemKey === "nurture")!;
      const leadAd = (metaLeadId: string, person: import("./intake").EnquiryPerson, raw?: unknown) => intake.enquiryArrived({ channel: "lead_ad", metaLeadId, person, raw });

      // ── a lead ad: created ──
      const ada = await leadAd("ad-1", { fullName: "Ada Testperson", email: "ada@example.test", phone: "+353870000051" });
      ok(ada.outcome === "created" && row(ada.lead.id)?.stageId === entry && ada.lead.source === "facebook" && ada.lead.sourceLeadId === "ad-1", "a lead ad is a new lead in the entry column");
      ok(entries(ada.lead.id).join("|") === "New lead via facebook: Ada Testperson", "one lead.new entry in the lead-ad wording");

      // ── the same lead-ad id again ──
      const again = await leadAd("ad-1", { fullName: "Ada Testperson", email: "ada@example.test" });
      ok(again.outcome === "repeat_delivery" && again.lead.id === ada.lead.id && entries(ada.lead.id).length === 1, "a repeat delivery is a no-op");

      // ── a household member sharing the email ──
      const ben = await leadAd("ad-2", { fullName: "Ben Testperson", email: "ada@example.test" });
      ok(ben.outcome === "created" && ben.lead.id !== ada.lead.id, "a different first name on the same email is their own lead");

      // ── the same person while their card is open ──
      const adaAgain = await leadAd("ad-3", { fullName: "Ada", email: "ada@example.test" });
      ok(adaAgain.outcome === "same_person" && adaAgain.lead.id === ada.lead.id && row(ada.lead.id)?.stageId === entry, "the same person enquiring while open: their card, left where it is");

      // ── the website form: reopened, and the Meta Lead event ──
      const [site] = tdb
        .insert(schema.sites)
        .values({ slug: "enquiry-intake-site", name: "Intake Test", status: "live", metaPixelId: "1234567890123456" } as typeof schema.sites.$inferInsert)
        .returning()
        .all();
      const consented = { consent: true, fbp: "fb.1.1700000000000.42", fbc: null, ip: "192.0.2.1", userAgent: "Test", url: "https://www.example.test/contact" };
      const website = (person: import("./intake").EnquiryPerson, notes: string, at?: number) =>
        intake.enquiryArrived({ channel: "website_form", site: { id: site.id, programme: null, about: null }, adContext: consented, person, notes, at });
      const cara = tdb
        .insert(schema.leads)
        .values({ source: "gohighlevel", sourceLeadId: "ghl-cara", firstName: "Cara", email: "cara@example.test", pipelineId: board, stageId: nurture.id, createdAt: new Date(Date.now() - YEAR) })
        .returning()
        .get();
      const AT = Date.parse("2030-03-04T10:00:00Z");
      const caraWeb = await website({ fullName: "Cara Testperson", email: "cara@example.test" }, "Is Monday free?", AT);
      ok(caraWeb.outcome === "reopened" && caraWeb.lead.id === cara.id && row(cara.id)?.stageId === entry, "the same person on a parked card is reopened in the entry column");
      ok(entries(cara.id).join("|") === "Repeat website enquiry reopened the lead: Cara Testperson", "logged in the website wording");
      ok(metaEvents().includes(websiteLeadEventId(s.tid, cara.id, AT)), "the re-enquiry sends a Meta Lead event under its own id");
      const eventsBefore = metaEvents().length;
      const caraRepeat = await website({ fullName: "Cara Testperson", email: "cara@example.test" }, "Or Tuesday?");
      ok(caraRepeat.outcome === "repeat_delivery" && caraRepeat.lead.id === cara.id, "the same form again is a repeat");
      ok(/Repeat enquiry \d{4}-\d{2}-\d{2}: Or Tuesday\?/.test(row(cara.id)?.notes ?? ""), "the repeat's message is kept on the card");
      ok(metaEvents().length === eventsBefore, "a repeat from a contact already on the board sends no Lead event");
      const dan = await website({ fullName: "Dan Testperson", email: "dan@example.test" }, "Hello");
      ok(dan.outcome === "created" && metaEvents().includes(websiteLeadEventId(s.tid, dan.lead.id)), "a new website lead sends its Lead event");
      ok(entries(dan.lead.id).join("|") === "Website enquiry: Dan Testperson", "a new website enquiry is logged");

      // ── a direct message from someone new ──
      const dm = (providerRef: string, fullName: string) =>
        intake.enquiryArrived({ channel: "dm", platform: "messenger", providerRef, person: { fullName }, notes: "Started a conversation on Messenger." });
      const dee = await dm("page-1:psid-dee", "Dee Testperson");
      ok(dee.outcome === "inbox_only" && dee.lead.inboxOnly === true && dee.lead.stageId == null, "a direct message is an Inbox-only conversation, off the board");
      ok(entries(dee.lead.id).length === 0, "and no lead.new entry");

      // ── a lead ad, then its Messenger copy ──
      const eve = await leadAd("ad-eve", { fullName: "Eve Testperson", email: "eve@example.test", phone: "+353870000052" });
      const eveDm = await dm("page-1:psid-eve", "Eve Testperson");
      const copy = await intake.enquiryArrived({
        channel: "dm",
        platform: "messenger",
        person: { firstName: "Eve", lastName: "Testperson", email: "eve@example.test", phone: "087 000 0052" },
        conversation: { leadId: eveDm.lead.id, createdNow: true },
      });
      ok(copy.lead.id === eve.lead.id && copy.joined?.toLeadId === eve.lead.id && copy.joined.dropped, "the Messenger copy joins the lead-ad lead");
      ok(row(eveDm.lead.id) === undefined, "the conversation's own lead is gone");

      // ── the Messenger copy first, then the lead ad ──
      const finnDm = await dm("page-1:psid-finn", "Finn Testperson");
      const finnCopy = await intake.enquiryArrived({
        channel: "dm",
        platform: "messenger",
        person: { firstName: "Finn", lastName: "Testperson", email: "finn@example.test" },
        conversation: { leadId: finnDm.lead.id, createdNow: true },
      });
      ok(finnCopy.outcome === "created" && finnCopy.joined == null && row(finnDm.lead.id)?.inboxOnly === false, "with no lead ad yet the conversation goes on the board");
      const finnAd = await leadAd("ad-finn", { fullName: "Finn Testperson", email: "finn@example.test" });
      ok(finnAd.outcome === "created" && finnAd.lead.id !== finnDm.lead.id, "the lead ad keeps its own card");
      ok(row(finnDm.lead.id) === undefined, "and the Messenger lead joins it");

      // ── a lead ad from a linked Meta campaign ──
      const winter = createCampaign({ name: "Winter offer", slug: "winter-offer-intake", startsOn: "2030-01-01", endsOn: "2030-01-31", offer: "x", skipCalendarNote: true });
      writeMetaCampaignLink("120200000000777", winter.id);
      const winterBoard = pipelineForCampaign(winter.id)!.id;
      const gus = await leadAd("ad-gus", { fullName: "Gus Testperson", email: "gus@example.test" }, { campaign_id: "120200000000777", ad_id: "120200000000778" });
      ok(gus.lead.pipelineId === winterBoard && gus.lead.stageId === resolveEntryStageId(winterBoard) && gus.lead.campaign === "Winter offer", "it lands on the campaign's board under its name");

      // ── each channel's lead.new wording ──
      const manual = await intake.enquiryArrived({ channel: "manual", person: { firstName: "Hal", lastName: "Testperson", email: "hal@example.test" } });
      ok(entries(manual.lead.id).join("|") === "Lead added manually: Hal Testperson", "manual");
      const contact = await intake.enquiryArrived({ channel: "contacts", from: "whatsapp", person: { phone: "+353870000053", fullName: null } });
      ok(contact.lead.sourceLeadId === "wa:353870000053" && entries(contact.lead.id).join("|") === "Lead added from Contacts: +353870000053", "Contacts");
      const sender = await intake.enquiryArrived({ channel: "inbox", person: { fullName: null, email: "ivy@example.test" } });
      ok(sender.lead.sourceLeadId === "email:ivy@example.test" && entries(sender.lead.id).join("|") === "Lead added from the inbox: ivy@example.test", "Inbox sender");
      const demo = await intake.enquiryArrived({ channel: "demo_request", business: "Jo Gym", person: { firstName: "Jo", lastName: "Testperson", fullName: "Jo Testperson", email: "jo@example.test" } });
      ok(entries(demo.lead.id).join("|") === "Demo request via adonisagent.ie: Jo Testperson (Jo Gym)", "demo request");
      const zap = await intake.enquiryArrived({ channel: "inbound_integration", source: "zapier", providerRef: "zap-1", person: { fullName: "Kay Testperson", email: "kay@example.test" }, therapyInterest: "HBOT" });
      ok(entries(zap.lead.id).join("|") === "New lead via zapier: Kay Testperson · HBOT", "inbound integration");
      const agent = await intake.enquiryArrived({ channel: "adonis", person: { firstName: "Lee", lastName: "Testperson", email: "lee@example.test" } });
      ok(agent.outcome === "created" && agent.lead.source === "manual" && entries(agent.lead.id).length === 0, "Adonis: a manual lead, no entry (as before)");
      const signup = await intake.enquiryArrived({ channel: "campaign_signup", campaignId: winter.id, campaign: winter.name, adContext: consented, person: { fullName: "Mo Testperson", email: "mo@example.test" } });
      ok(signup.lead.pipelineId === winterBoard && signup.lead.sourceLeadId === `landing:${winter.id}:mo@example.test`, "a sign-up is on its campaign's board");
      ok(entries(signup.lead.id).length === 0 && metaEvents().includes(websiteLeadEventId(s.tid, signup.lead.id)), "no entry, a Meta Lead event");
      const added = await intake.conversationToBoard(dee.lead.id, { channel: "inbox" });
      const addedAgain = await intake.conversationToBoard(dee.lead.id, { channel: "inbox" });
      ok(added?.added === true && addedAgain?.added === false && entries(dee.lead.id).join("|") === "Lead added from the inbox: Dee Testperson", "a conversation put on the board is logged once");
    });

    // ── one way in ──
    // The intake's steps, named anywhere (a call, an import, an alias) outside
    // the modules that define them and the intake itself.
    const src = path.join(process.cwd(), "src");
    const owners = new Set([path.join("lib", "leads.ts"), path.join("lib", "leads", "intake.ts"), path.join("lib", "leads", "mergeDmLead.ts"), path.join("lib", "facebook", "capi.ts"), path.join("lib", "pipeline", "stage.ts")]);
    const steps = /\b(upsertLead|upsertImportedLead|joinRecentDmLead|joinFormCopyToEnquiry|joinFormCopyToSamePerson|queueWebsiteLead|reopenLostLead)\b/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
          const rel = path.relative(src, p);
          if (owners.has(rel)) continue;
          // Comments may name a step; code may not.
          const code = fs.readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
          if (steps.test(code) || /logActivity\(\s*["'`]lead\.new["'`]/.test(code)) offenders.push(rel);
        }
      }
    };
    walk(src);
    ok(offenders.length === 0, `only Enquiry intake creates or reopens a lead, joins a Messenger copy, sends the Meta Lead event or logs lead.new (found: ${offenders.join(", ")})`);

    console.log(`enquiry intake: ${n} checks passed.`);
  } finally {
    fake.restore();
    controlSqlite.prepare("DELETE FROM capi_events WHERE tenant_id = ?").run(s.tid);
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
