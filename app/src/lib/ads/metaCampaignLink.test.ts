// Run: npm test -- src/lib/ads/metaCampaignLink.test.ts
//
// Linking a Meta campaign by its Meta id (meta_campaign_links), for a campaign
// made in Meta Ads Manager that has no ad_campaigns row. Against a faked Meta
// and a scratch business:
//   - link_ad_campaign links it; a new lead-form lead from it, brought in by
//     the real lead-form intake (leadQueue), lands on the marketing campaign's
//     board under its name; its lead-form ad spend counts for the campaign slug;
//   - unlinking: the next lead from it is not put on the board, and its spend
//     no longer counts; the earlier lead stays where it is;
//   - the tool refuses a Meta campaign on another ad account, and a marketing
//     campaign that does not exist; nothing is saved;
//   - an AdonisAgent campaign linked from its page keeps the table and its
//     own row in step, and unlinking clears both;
//   - the approval cards.
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const requireLocal = createRequire(import.meta.url);

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const grants = requireLocal("../facebook/grants") as typeof import("../facebook/grants");
  const pages = requireLocal("../facebook/pages") as typeof import("../facebook/pages");
  const queue = requireLocal("../facebook/leadQueue") as typeof import("../facebook/leadQueue");
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { createCampaign } = requireLocal("../campaigns/store") as typeof import("../campaigns/store");
  const { pipelineForCampaign } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { metaSpendForTenant } = requireLocal("../campaigns/metaSpend") as typeof import("../campaigns/metaSpend");
  const link = requireLocal("./campaignLink") as typeof import("./campaignLink");
  const { getAdCampaign, setAdCampaignMarketingCampaign } = requireLocal("./service") as typeof import("./service");

  const slug = "meta-campaign-link-test";
  const PAGE = "mcl-page";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Meta Campaign Link Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM meta_lead_queue WHERE page_id = ?").run(PAGE);
    controlSqlite.prepare("DELETE FROM facebook_pages WHERE page_id = ?").run(PAGE);
    controlSqlite.prepare("DELETE FROM meta_grants WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM facebook_ad_accounts WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenant_alerts WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  // Meta, faked: campaign 700 made in Ads Manager on act_77 (one lead-form ad,
  // 7001, no website link, 12.50 spent); campaign 900 on someone else's
  // account; leadgen ids lf-* are lead-form leads from campaign 700.
  const objects: Record<string, Record<string, string>> = {
    "700": { id: "700", name: "Lead form from Ads Manager", account_id: "77", objective: "OUTCOME_LEADS" },
    "900": { id: "900", name: "Not ours", account_id: "99", objective: "OUTCOME_LEADS" },
  };
  const posts: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (init?.method === "POST") {
      posts.push(url.pathname);
      return json({ success: true });
    }
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts[1];
    const edge = parts[2];
    if (id === "act_77" && edge === "ads") return json({ data: [{ id: "7001", campaign_id: "700", creative: { object_story_spec: { link_data: { message: "x" } } } }] });
    if (id === "act_77" && edge === "insights") return json({ data: [{ ad_id: "7001", spend: "12.50" }] });
    if (id.startsWith("lf-")) {
      return json({
        id,
        created_time: "2026-11-30T10:00:00+0000",
        campaign_id: "700",
        campaign_name: "Lead form from Ads Manager",
        ad_id: "7001",
        field_data: [{ name: "full_name", values: ["Form Person"] }, { name: "email", values: [`${id}@example.test`] }],
      });
    }
    const o = objects[id];
    if (!o || edge) return json({ error: { message: "Unsupported get request", code: 100 } }, 400);
    const wanted = (url.searchParams.get("fields") ?? "").split(",");
    if (wanted.some((f) => f && !(f in o))) return json({ error: { message: "nonexisting field", code: 100 } }, 400);
    return json(Object.fromEntries(Object.entries(o).filter(([k]) => wanted.includes(k))));
  }) as typeof fetch;

  const ctx = { tenantId: tid, userId: 7 };
  try {
    grants.saveGrant(tid, "EAAtokmcl00000000000000000000000", "system_user", null, 1);
    grants.saveAdAccounts(tid, [{ id: "act_77", name: "Test account", currency: "EUR" }]);
    controlSqlite
      .prepare("INSERT INTO facebook_pages (tenant_id, page_id, page_name, page_access_token) VALUES (?, ?, ?, ?)")
      .run(tid, PAGE, "Test Clinic", pages.sealPageToken("EAAtokmclpage000000000000000000000"));

    const tdb = getTenantDbById(tid);
    const leadOf = (leadgenId: string) => tdb.select().from(schema.leads).where(eq(schema.leads.sourceLeadId, leadgenId)).get();
    const intake = async (leadgenId: string) => {
      queue.enqueueLead(leadgenId, PAGE);
      return queue.processDueLeads({ leadgenIds: [leadgenId] });
    };

    const { spring, board, other } = await runWithTenant(tid, async () => {
      const spring = createCampaign({ name: "Spring offer", slug: "spring-offer", startsOn: "2026-01-01", endsOn: "2026-01-31", offer: "x", skipCalendarNote: true });
      const other = createCampaign({ name: "Autumn offer", slug: "autumn-offer", startsOn: "2026-01-01", endsOn: "2026-01-31", offer: "x", skipCalendarNote: true });
      return { spring, other, board: pipelineForCampaign(spring.id)!.id };
    });
    ok("no ad_campaigns row for the Ads Manager campaign", tdb.select().from(schema.adCampaigns).all().length === 0);

    // ── refusals first: nothing saved ──
    await runWithTenant(tid, async () => {
      const stranger = JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "900", campaignId: spring.id }, ctx)).text) as { error?: string };
      ok("a Meta campaign on another ad account is refused", /900/.test(stranger.error ?? "") || /not on|ad account/i.test(stranger.error ?? ""));
      const noCampaign = JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "700", campaignId: 999999 }, ctx)).text) as { error?: string };
      ok("a marketing campaign that does not exist is refused", /not found/i.test(noCampaign.error ?? ""));
      const missing = JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "700" }, ctx)).text) as { error?: string };
      ok("neither campaignId nor unlink is refused", typeof missing.error === "string");
      const both = JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "700", campaignId: spring.id, unlink: true }, ctx)).text) as { error?: string };
      ok("both campaignId and unlink is refused", typeof both.error === "string");
      const fractional = JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "700", campaignId: 1.5 }, ctx)).text) as { error?: string };
      ok("a campaignId that is not an integer is refused", typeof fractional.error === "string");
      const badId = JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "abc", campaignId: spring.id }, ctx)).text) as { error?: string };
      ok("a Meta id that is not a number is refused", typeof badId.error === "string");
    });
    ok("refusals save nothing", tdb.select().from(schema.metaCampaignLinks).all().length === 0);
    ok("nothing is sent to Meta", posts.length === 0);

    // ── link the Ads Manager campaign ──
    const linked = await runWithTenant(tid, async () => JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "700", campaignId: spring.id }, ctx)).text) as { result?: string; error?: string; campaign?: { id: number } });
    ok("link: reported with the Meta name", /Lead form from Ads Manager/.test(linked.result ?? "") && linked.campaign?.id === spring.id);
    const rows = tdb.select().from(schema.metaCampaignLinks).all();
    ok("link: one row by Meta campaign id", rows.length === 1 && rows[0].metaCampaignId === "700" && rows[0].campaignId === spring.id);
    ok("link: nothing sent to Meta", posts.length === 0);

    // a new lead-form lead from it, through the real intake
    ok("intake: the lead is saved", (await intake("lf-1")) === 1);
    const first = leadOf("lf-1")!;
    ok("intake: on the campaign's board", first.pipelineId === board);
    ok("intake: under the campaign's name", first.campaign === "Spring offer");
    const arrival = JSON.parse(first.arrival ?? "null") as { campaign?: string } | null;
    ok("intake: its arrival names the Meta campaign", arrival?.campaign === "700");

    // its lead-form ad spend counts for the campaign's slug
    const spend = await runWithTenant(tid, () => metaSpendForTenant());
    ok("spend: the lead-form ad counts for spring-offer", spend.ok && spend.bySlug.get("spring-offer")?.cents === 1250 && spend.bySlug.get("spring-offer")?.ads === 1);
    ok("spend: and nowhere else", spend.ok && !spend.bySlug.has("autumn-offer"));

    // relinking moves it, still one row
    await runWithTenant(tid, () => tools.executeTool("link_ad_campaign", { metaCampaignId: "700", campaignId: other.id }, ctx));
    ok("relink: one row, the new campaign", tdb.select().from(schema.metaCampaignLinks).all().map((r) => r.campaignId).join(",") === String(other.id));
    const moved = await runWithTenant(tid, () => metaSpendForTenant());
    ok("relink: spend follows at once", moved.ok && moved.bySlug.get("autumn-offer")?.cents === 1250 && !moved.bySlug.has("spring-offer"));

    // ── unlink ──
    const unlinked = await runWithTenant(tid, async () => JSON.parse((await tools.executeTool("link_ad_campaign", { metaCampaignId: "700", unlink: true }, ctx)).text) as { result?: string; campaign?: unknown });
    ok("unlink: reported", /no longer part/.test(unlinked.result ?? "") && unlinked.campaign === null);
    ok("unlink: the row is gone", tdb.select().from(schema.metaCampaignLinks).all().length === 0);
    ok("unlink: intake saves the next lead", (await intake("lf-2")) === 1);
    const second = leadOf("lf-2")!;
    ok("unlink: the next lead is not on a campaign board", second.pipelineId !== board && second.campaign === "Lead form from Ads Manager" && second.arrival == null);
    ok("unlink: the earlier lead stays where it is", leadOf("lf-1")!.pipelineId === board);
    const after = await runWithTenant(tid, () => metaSpendForTenant());
    ok("unlink: its spend counts nowhere", after.ok && after.bySlug.size === 0);

    // ── an AdonisAgent campaign linked from its page: table and row in step ──
    await runWithTenant(tid, async () => {
      const ad = tdb
        .insert(schema.adCampaigns)
        .values({ adAccountId: "act_77", name: "Ours", objective: "leads", status: "active", spec: JSON.stringify({ name: "Ours", objective: "leads", adSets: [] }), metaIds: JSON.stringify({ campaignId: "710" }) })
        .returning({ id: schema.adCampaigns.id })
        .get();
      setAdCampaignMarketingCampaign(ad.id, spring.id);
      ok("page link: the row shows it", getAdCampaign(ad.id)!.marketingCampaignId === spring.id);
      ok("page link: and the table has it by Meta id", tdb.select().from(schema.metaCampaignLinks).where(eq(schema.metaCampaignLinks.metaCampaignId, "710")).get()?.campaignId === spring.id);
      ok("page link: the lookup finds it", link.marketingCampaignForMetaCampaign("710")?.id === spring.id);
      setAdCampaignMarketingCampaign(ad.id, null);
      ok("page unlink: row and table both cleared", getAdCampaign(ad.id)!.marketingCampaignId === null && tdb.select().from(schema.metaCampaignLinks).all().length === 0);
      ok("page unlink: the lookup finds nothing", link.marketingCampaignForMetaCampaign("710") === null);
      // a draft (no Meta id yet) keeps its link on the row only
      const draft = tdb
        .insert(schema.adCampaigns)
        .values({ adAccountId: "act_77", name: "Draft", objective: "leads", status: "draft", spec: JSON.stringify({ name: "Draft", objective: "leads", adSets: [] }) })
        .returning({ id: schema.adCampaigns.id })
        .get();
      setAdCampaignMarketingCampaign(draft.id, other.id);
      ok("draft: on the row, not in the table", getAdCampaign(draft.id)!.marketingCampaignId === other.id && tdb.select().from(schema.metaCampaignLinks).all().length === 0);
      // draft_ad_campaign: key omitted keeps the saved link, null clears it
      const draftSpec = { name: "Draft", objective: "leads", adSets: [] };
      await tools.executeTool("draft_ad_campaign", { campaignId: draft.id, adAccountId: "act_77", spec: draftSpec }, ctx);
      ok("draft tool: marketingCampaignId omitted keeps the saved link", getAdCampaign(draft.id)!.marketingCampaignId === other.id);
      await tools.executeTool("draft_ad_campaign", { campaignId: draft.id, adAccountId: "act_77", spec: draftSpec, marketingCampaignId: null }, ctx);
      ok("draft tool: marketingCampaignId null clears the link", getAdCampaign(draft.id)!.marketingCampaignId === null);
      await tools.executeTool("draft_ad_campaign", { campaignId: draft.id, adAccountId: "act_77", spec: draftSpec, marketingCampaignId: other.id }, ctx);
      ok("draft tool: marketingCampaignId set links it", getAdCampaign(draft.id)!.marketingCampaignId === other.id);
      let threw = false;
      try {
        setAdCampaignMarketingCampaign(draft.id, 999999);
      } catch {
        threw = true;
      }
      ok("page link: a campaign that does not exist is refused", threw && getAdCampaign(draft.id)!.marketingCampaignId === other.id);
    });

    // ── deleting the marketing campaign drops its links ──
    await runWithTenant(tid, () => tools.executeTool("link_ad_campaign", { metaCampaignId: "700", campaignId: other.id }, ctx));
    tdb.delete(schema.campaigns).where(eq(schema.campaigns.id, other.id)).run();
    ok("a deleted campaign takes its links with it", tdb.select().from(schema.metaCampaignLinks).all().length === 0);

    // ── registry and cards ──
    ok("link_ad_campaign is gated", tools.isWriteTool("link_ad_campaign") && tools.TOOLS.some((t) => t.name === "link_ad_campaign"));
    ok(
      "card: link",
      tools.summarizeToolAction("link_ad_campaign", { metaCampaignId: "700", metaCampaignName: "Lead form", campaignId: 4, campaignName: "Spring offer" }) ===
        'Link Meta campaign "Lead form" to "Spring offer" so its leads and spend show there',
    );
    ok("card: unlink (unlink true)", tools.summarizeToolAction("link_ad_campaign", { metaCampaignId: "700", metaCampaignName: "Lead form", unlink: true }) === 'Unlink Meta campaign "Lead form" from its campaign');
    ok("card: unlink (campaignId null)", tools.summarizeToolAction("link_ad_campaign", { metaCampaignId: "700", metaCampaignName: "Lead form", campaignId: null }) === 'Unlink Meta campaign "Lead form" from its campaign');
  } finally {
    cleanup();
  }
  console.log(`metaCampaignLink.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
