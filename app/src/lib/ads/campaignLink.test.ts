// Run: npm test -- src/lib/ads/campaignLink.test.ts
//
// An ad campaign linked to a marketing campaign (ad_campaigns.campaign_id,
// D7), against a scratch tenant:
//   - a lead-form lead (through Enquiry intake, lib/leads/intake.ts) from the
//     linked Meta campaign lands on the campaign's board, in its entry column,
//     under its name, with the Meta campaign id as its arrival campaign;
//   - a lead from a Meta campaign that is not linked is left as it came;
//   - metaCampaignSlugs maps the Meta campaign id to the campaign's slug, and
//     skips an ad campaign not yet on Meta and a link to a deleted campaign;
//   - campaignIdForSpec finds the campaign every ad links to;
//   - a Messenger copy of the form that came in first still joins the lead;
//   - a Facebook lead ad posted to /api/leads/inbound (Make/Zapier) takes the
//     link too; another source does not.
import "../inbox/testing/stubTriage";
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const intake = requireLocal("../leads/intake") as typeof import("../leads/intake");
  const { createCampaign } = requireLocal("../campaigns/store") as typeof import("../campaigns/store");
  const { defaultPipelineId, pipelineForCampaign } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { messageArrived } = requireLocal("../chat") as typeof import("../chat");
  const link = requireLocal("./campaignLink") as typeof import("./campaignLink");
  const { deleteCampaign } = requireLocal("../campaigns/deleteCampaign") as typeof import("../campaigns/deleteCampaign");

  const s = h.makeScratchTenant("ad-campaign-link-test");
  const fake = h.installFakeTransport();
  let n = 0;
  const ok = (cond: boolean, name: string) => {
    assert.ok(cond, name);
    n++;
  };

  try {
    await runWithTenant(s.tid, async () => {
      const tdb = getTenantDbById(s.tid);
      const spring = createCampaign({ name: "Spring offer", slug: "spring-offer", startsOn: "2026-01-01", endsOn: "2026-01-31", offer: "x", skipCalendarNote: true });
      const gone = createCampaign({ name: "Gone", slug: "gone", startsOn: "2026-01-01", endsOn: "2026-01-31", offer: "x", skipCalendarNote: true });
      const board = pipelineForCampaign(spring.id)!.id;
      const adRow = (metaCampaignId: string | null, campaignId: number | null) =>
        tdb
          .insert(schema.adCampaigns)
          .values({
            adAccountId: "act_1",
            name: "Lead ads",
            objective: "leads",
            status: metaCampaignId ? "active" : "draft",
            spec: JSON.stringify({ name: "Lead ads", objective: "leads", adSets: [] }),
            metaIds: metaCampaignId ? JSON.stringify({ campaignId: metaCampaignId }) : null,
            campaignId,
          })
          .run();
      adRow("120200000000001", spring.id);
      adRow("120200000000002", null);
      adRow(null, spring.id);
      adRow("120200000000003", gone.id);
      tdb.delete(schema.campaigns).where(eq(schema.campaigns.id, gone.id)).run();

      // ── spend map ──
      const slugs = link.metaCampaignSlugs();
      ok(slugs.get("120200000000001") === "spring-offer" && slugs.size === 1, "the linked Meta campaign maps to the campaign slug, nothing else does");

      // ── a lead from the linked Meta campaign ──
      const leadAd = (id: string, metaCampaignId: string | null, email: string, person: { fullName?: string; phone?: string } = {}) => ({
        channel: "lead_ad" as const,
        metaLeadId: id,
        campaign: "Meta campaign name",
        person: { fullName: "Form Person", email, ...person },
        raw: metaCampaignId ? { campaign_id: metaCampaignId, campaign_name: "Meta campaign name", ad_id: "120200000000099" } : null,
      });
      const { lead } = await intake.enquiryArrived(leadAd("fb-1", "120200000000001", "one@example.test"));
      ok(lead.campaign === "Spring offer", "it takes the marketing campaign's name");
      ok(lead.pipelineId === board && lead.stageId === resolveEntryStageId(board), "it is on the campaign's board, in the entry column");
      const arrival = JSON.parse(lead.arrival ?? "null") as { campaign?: string; source?: string; content?: string } | null;
      ok(arrival?.campaign === "120200000000001" && arrival.source === "facebook" && arrival.content === "120200000000099", "its arrival names the Meta campaign id");

      // ── not linked ──
      // Unlinked Meta lead ads stay on the default board under their Meta campaign name,
      // while ALWAYS keeping their Meta campaign id in `arrival` for Ads ROAS tracking.
      const unlinkedOnDefault = (l: { campaign: string | null; pipelineId: number; arrival: string | null }, expectedCampaignId: string | null) => {
        const a = JSON.parse(l.arrival ?? "null") as { campaign?: string } | null;
        return l.campaign === "Meta campaign name" && l.pipelineId === defaultPipelineId() && (expectedCampaignId ? a?.campaign === expectedCampaignId : a == null);
      };
      ok(unlinkedOnDefault((await intake.enquiryArrived(leadAd("fb-2", "120200000000002", "two@example.test"))).lead, "120200000000002"), "unlinked lead ad stays on default board but keeps its Meta campaign id in arrival");
      ok(unlinkedOnDefault((await intake.enquiryArrived(leadAd("fb-2b", null, "two.b@example.test"))).lead, null), "a lead with no Meta ids has no arrival");
      ok(unlinkedOnDefault((await intake.enquiryArrived(leadAd("fb-3", "120200000000003", "three@example.test"))).lead, "120200000000003"), "a link to a deleted campaign stays on default board while keeping Meta arrival");

      // ── the inbound API (Make/Zapier) ──
      const inbound = (source: string, id: string, email: string) => {
        const { metaLeadId, campaign, person, raw } = leadAd(id, "120200000000001", email);
        return intake.enquiryArrived({ channel: "inbound_integration", source, providerRef: metaLeadId, campaign, person, raw });
      };
      const viaMake = (await inbound("facebook", "make-1", "make@example.test")).lead;
      ok(viaMake.campaign === "Spring offer" && viaMake.pipelineId === board, "a Facebook lead ad from Make lands on the linked campaign's board");
      ok(unlinkedOnDefault((await inbound("zapier", "zap-1", "zap@example.test")).lead, null), "another source is left as it came");

      // ── campaignIdForSpec ──
      const ad = (linkUrl: string) => ({ name: "Ad", creative: { designId: 1, format: "single", primaryText: "", headline: "", cta: "LEARN_MORE", linkUrl } });
      const spec = (links: string[]) => ({ name: "T", objective: "traffic", adSets: [{ name: "S", dailyBudget: 5, audience: {}, ads: links.map(ad) }] }) as never;
      ok(link.campaignIdForSpec(spec(["https://a.example/c/spring-offer", "https://a.example/c/spring-offer?x=1"])) === spring.id, "every ad links to the campaign page: that campaign");
      ok(link.campaignIdForSpec(spec(["https://a.example/c/spring-offer", "https://a.example/"])) === undefined, "one ad elsewhere: no campaign");
      ok(link.campaignIdForSpec(spec(["https://a.example/c/no-such-campaign"])) === undefined, "a page of no campaign: none");

      // ── the Messenger copy came first: it still joins the linked lead ──
      const r = await messageArrived({ channel: "messenger", page: { pageId: "page-1", pageAccessToken: "not-a-token" }, customerId: "psid-1", echo: false, providerMessageId: "mid-1", text: "Full name: Dm Person\nEmail: dm.person@example.test\nPhone number: 087 000 0031", at: Date.now(), attachments: [] });
      ok(Boolean(r), "the Messenger copy is recorded");
      const { lead: form } = await intake.enquiryArrived(leadAd("fb-4", "120200000000001", "dm.person@example.test", { fullName: "Dm Person", phone: "+353870000031" }));
      ok(tdb.select().from(schema.socialContacts).where(eq(schema.socialContacts.externalId, "psid-1")).get()?.ownerId === form.id, "the Messenger lead joins the form lead");
      ok(tdb.select().from(schema.leads).where(eq(schema.leads.source, "messenger")).all().length === 0, "the Messenger lead is gone");
      const kept = tdb.select().from(schema.leads).where(eq(schema.leads.id, form.id)).get()!;
      ok(kept.pipelineId === board && kept.campaign === "Spring offer", "the form lead keeps the campaign's board and name");

      // ── deleting a marketing campaign clears the ad campaigns' link to it ──
      const doomed = createCampaign({ name: "Doomed", slug: "doomed", startsOn: "2026-01-01", endsOn: "2026-01-31", offer: "x", skipCalendarNote: true });
      adRow("120200000000004", doomed.id);
      const linkedTo = (metaId: string) => tdb.select().from(schema.adCampaigns).all().find((r) => (r.metaIds ?? "").includes(metaId))!.campaignId;
      ok(linkedTo("120200000000004") === doomed.id, "the ad campaign is linked before the delete");
      const del = deleteCampaign(doomed.id);
      ok(del.ok, "the campaign is deleted");
      ok(linkedTo("120200000000004") === null, "the ad campaign's link is cleared");
      ok(linkedTo("120200000000001") === spring.id, "an ad campaign linked to another campaign is left alone");
    });
    console.log(`campaignLink: ${n} checks passed`);
  } finally {
    fake.restore();
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
