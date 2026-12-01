// Run: npm test -- src/lib/agents/tools.campaignResults.test.ts
//
// get_campaign_results gives Adonis the figures the campaign page shows, from
// the same functions the page calls (getCampaignScoreboard, campaignAdSpend,
// campaignPageViews + landingViewsAllTime, getCampaignEmailMetrics,
// campaignFollowUpEmailsSent). Checked on a scratch tenant:
//   1. it is a read tool: in TOOLS, dispatched by executeTool, not in
//      WRITE_TOOLS, in a tool category and in Adonis's tool list;
//   2. leads, sales, cash, ad spend (Meta + other), CAC, ROAS, page views and
//      email stats equal what the page functions return;
//   3. ROAS is cash / ad spend, and MRR is reported beside it;
//   4. a campaign can be found by name, and an unknown id is a clean error;
//   5. the figures come back fenced as untrusted content, like the other
//      read tools (campaign names are typed by people).
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("next/navigation.redirect() stub called unexpectedly in tools.campaignResults.test.ts"); } };
  }
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

function unfence(text: string) {
  const open = "<untrusted_external_content>";
  const close = "</untrusted_external_content>";
  const a = text.indexOf(open);
  const b = text.indexOf(close);
  assert.ok(a !== -1 && b > a, "the result is fenced as untrusted content");
  return JSON.parse(text.slice(a + open.length, b).trim());
}

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { createCampaign, getCampaign, listAssets } = requireLocal("../campaigns/store") as typeof import("../campaigns/store");
  const { pipelineForCampaign } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { resolveEntryStageId, resolveStageIdByRole } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { getCampaignScoreboard } = requireLocal("../campaigns/scoreboardData") as typeof import("../campaigns/scoreboardData");
  const { campaignAdSpend } = requireLocal("../campaigns/metaSpend") as typeof import("../campaigns/metaSpend");
  const { getCampaignEmailMetrics, campaignFollowUpEmailsSent } = requireLocal("../campaigns/emailMetrics") as typeof import("../campaigns/emailMetrics");
  const { TOOLS, WRITE_TOOLS, executeTool } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { TOOL_CATEGORIES } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { ORCHESTRATOR_SPECIALIST } = requireLocal("./specialists/orchestrator") as typeof import("./specialists/orchestrator");

  // 1. Registration.
  assert.ok(TOOLS.some((t) => t.name === "get_campaign_results"), "get_campaign_results is in TOOLS");
  assert.ok(!WRITE_TOOLS.has("get_campaign_results"), "get_campaign_results is a read tool, not behind the approval gate");
  assert.ok(TOOL_CATEGORIES.some((c) => c.tools.includes("get_campaign_results")), "get_campaign_results has a tool category");
  assert.ok(ORCHESTRATOR_SPECIALIST.toolNames.includes("get_campaign_results"), "Adonis has get_campaign_results");
  assert.ok(ORCHESTRATOR_SPECIALIST.basePlaybook.includes("get_campaign_results"), "Adonis's instructions say when to use it");

  const slug = "agents-campaign-results-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Agents Campaign Results Test", `tenants/${slug}/${slug}.db`) as { id: number };
  const ctx = { tenantId: t.id };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    getTenantDbById(t.id);
    await runWithTenant(t.id, async () => {
      const today = new Date().toISOString().slice(0, 10);
      const c = createCampaign({ name: "Winter warm-up", slug: "winter-warm-up", startsOn: "2026-01-01", endsOn: "2026-12-31", offer: "x", skipCalendarNote: true });
      db.update(schema.campaigns).set({ adSpendCents: 4000, status: "active" }).where(eq(schema.campaigns.id, c.id)).run();
      const board = pipelineForCampaign(c.id)!.id;
      const entry = resolveEntryStageId(board)!;
      const won = resolveStageIdByRole("won", board)!;

      const buyer = db.insert(schema.clients).values({ firstName: "Test", lastName: "Buyer", phone: "0000000001", email: "buyer@example.com" }).returning().get().id;
      const offer = db.insert(schema.offers).values({ campaignId: c.id, title: "Intro pack", priceCents: 6000, useByDate: "2026-12-31", createdAt: Date.now(), updatedAt: Date.now() }).returning().get();
      db.insert(schema.offerOrders).values({ offerId: offer.id, stripeAccountId: "acct_test", currency: "eur", amountCents: 6000, status: "paid", clientId: buyer, createdAt: Date.now(), paidAt: Date.now() }).run();
      db.insert(schema.leads).values([
        { source: "offer", pipelineId: board, stageId: won, clientId: buyer },
        { source: "form", pipelineId: board, stageId: entry, email: "lead@example.com" },
        { source: "whatsapp", pipelineId: board, stageId: entry, inboxOnly: true },
      ]).run();

      db.insert(schema.sitePageViewsDaily).values({ siteId: 1, day: today, path: "/c/winter-warm-up", views: 25, uniques: 20 }).run();

      const email = db.insert(schema.emailCampaigns).values({
        name: "Winter email", subject: "s", fromName: "f", fromEmail: "f@example.com", bodyHtml: "<p>x</p>",
        audience: '{"kind":"all_subscribed"}', status: "sent",
      }).returning().get();
      const [s1] = db.insert(schema.campaignSends).values([
        { campaignId: email.id, email: "a@example.com", providerMessageId: "a", status: "delivered" },
        { campaignId: email.id, email: "b@example.com", providerMessageId: "b", status: "delivered" },
      ]).returning().all();
      db.insert(schema.emailEvents).values([{ campaignId: email.id, sendId: s1.id, event: "delivered" }, { campaignId: email.id, sendId: s1.id, event: "opened" }]).run();
      db.insert(schema.campaignAssets).values({ campaignId: c.id, kind: "email", title: "Announce", status: "approved", externalKind: "email_campaign", externalId: email.id }).run();

      // What the campaign page computes, from the page's own functions.
      const campaign = getCampaign(c.id)!;
      const [score, spend] = await Promise.all([getCampaignScoreboard(campaign, 0), campaignAdSpend(campaign)]);
      const emailStats = getCampaignEmailMetrics(listAssets(c.id));
      assert.ok(emailStats, "the seeded email has stats");

      // 2 + 3. The tool returns the same figures.
      const r = unfence((await executeTool("get_campaign_results", { campaignId: c.id }, ctx)).text);
      assert.equal(r.campaign.id, c.id);
      assert.equal(r.leads, score.leads, "leads as the page shows them");
      assert.equal(r.leads, 2, "the Inbox-only DM row is not a lead");
      assert.equal(r.sales, score.sales);
      assert.equal(r.converts, score.converts);
      assert.equal(r.cashCollectedEur, score.upfrontCashCents / 100, "cash collected as the page shows it");
      assert.equal(r.cashCollectedEur, 60);
      assert.equal(r.mrrEur, score.mrrCents / 100, "MRR beside cash");
      assert.equal(r.adSpend.totalEur, spend.totalCents / 100);
      assert.equal(r.adSpend.otherEur, 40, "the hand-typed other spend");
      assert.equal(r.adSpend.metaEur, 0);
      assert.equal(r.adSpend.metaNote, spend.metaNote, "why Meta spend could not be read");
      assert.equal(r.cacEur, score.cacCents === null ? null : score.cacCents / 100);
      assert.equal(r.roas, score.roas, "ROAS from the scoreboard");
      assert.equal(r.roas, 60 / 40, "ROAS = cash collected / ad spend");
      assert.equal(r.pageViews, 25, "landing views from the site tracker");
      assert.deepEqual(r.email, emailStats, "email stats from getCampaignEmailMetrics");
      assert.equal(r.followUpEmailsSent, campaignFollowUpEmailsSent(campaign));

      // 4. By name, and an unknown id.
      const byName = unfence((await executeTool("get_campaign_results", { name: "winter" }, ctx)).text);
      assert.equal(byName.campaign?.id, c.id, "found by part of its name");
      const missing = JSON.parse((await executeTool("get_campaign_results", { campaignId: 999_999 }, ctx)).text);
      assert.ok(missing.error, "an unknown id is a clean error");
    });
    console.log("tools.campaignResults.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
