// Run: npm test -- src/lib/ads/controls.test.ts
//
// Adonis changing single ads, ad sets and campaigns on Meta, and a sale's
// offer dates (2026-11-29: "the agent should be able to do anything").
// Against a faked Meta and a scratch business:
//   - the rules: ids, ownership (all or nothing), the plan kept in line
//     when an ad or ad set is deleted, end dates;
//   - list_campaign_ads reads every ad set and ad with its numbers, for an
//     AdonisAgent campaign and for one made in Ads Manager;
//   - set_ads_status pauses single ads; a stranger id refuses the whole
//     change and nothing is sent; deleting an ad frees its place in the plan;
//   - set_ad_end_date moves ad set end dates on Meta and in the plan;
//   - the offer tools change sale dates and on/off sale;
//   - every new write is gated, every new read is not, all are Adonis's.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

(async () => {
  const m = requireLocal("./controlsModel") as typeof import("./controlsModel");

  // ── the rules ──
  ok("same account with and without act_", m.sameAdAccount("act_77", "77") && !m.sameAdAccount("act_77", "78") && !m.sameAdAccount("", ""));
  const ids = m.cleanMetaIds(["111", " 222 ", "111"]);
  ok("ids trimmed and deduped", ids.ok && ids.ids.join(",") === "111,222");
  ok("non-numeric id refused", !m.cleanMetaIds(["111", "abc"]).ok);
  ok("empty refused", !m.cleanMetaIds([]).ok && !m.cleanMetaIds("111").ok);
  ok("too many refused", !m.cleanMetaIds(Array.from({ length: 51 }, (_, i) => String(1000 + i))).ok);
  const info = (id: string, accountId: string, campaignId: string | null, adSetId: string | null) => ({ id, name: `n${id}`, accountId, campaignId, adSetId });
  ok("own ads pass", m.checkOwnership("ad", [info("1001", "77", "500", "600")], ["1001"], ["act_77"]).ok);
  const stranger = m.checkOwnership("ad", [info("1001", "77", "500", "600"), info("1002", "99", "501", "601")], ["1001", "1002"], ["act_77"]);
  ok("one stranger refuses all", !stranger.ok && /1002/.test(stranger.ok ? "" : stranger.error));
  ok("not found refuses", !m.checkOwnership("ad", [null], ["1003"], ["act_77"]).ok);
  ok("wrong level refused", !m.checkOwnership("ad_set", [info("1001", "77", "500", "600")], ["1001"], ["act_77"]).ok && m.checkOwnership("ad_set", [info("600", "77", "500", null)], ["600"], ["act_77"]).ok && m.checkOwnership("campaign", [info("500", "77", null, null)], ["500"], ["act_77"]).ok);

  const ad = (name: string) => ({ name, creative: { format: "single", primaryText: "t", headline: "h", cta: "LEARN_MORE" } });
  const spec = {
    name: "BF",
    objective: "sales",
    adSets: [
      { name: "Massage - women", dailyBudget: 0, audience: {}, ads: [ad("old square"), ad("new feed"), ad("new story")] },
      { name: "HBOT - women", dailyBudget: 0, audience: {}, ads: [ad("hbot old"), ad("hbot new")] },
    ],
  } as unknown as import("./spec").CampaignSpec;
  const metaIds = { campaignId: "500", adSets: [{ adSetId: "600", adIds: ["1001", "1002", "1003"] }, { adSetId: "601", adIds: ["1004", "1005"] }] };
  const dropped = m.dropAd(spec, metaIds, "1002")!;
  ok("dropAd: ad and its id leave together", dropped.spec.adSets[0].ads.map((a) => a.name).join(",") === "old square,new story" && dropped.metaIds.adSets![0].adIds.join(",") === "1001,1003");
  ok("dropAd: other ad set untouched", dropped.spec.adSets[1].ads.length === 2 && dropped.metaIds.adSets![1].adIds.length === 2);
  ok("dropAd: input not mutated", spec.adSets[0].ads.length === 3 && metaIds.adSets[0].adIds.length === 3);
  ok("dropAd: unknown ad is null", m.dropAd(spec, metaIds, "9999") === null);
  const droppedSet = m.dropAdSet(spec, metaIds, "600")!;
  ok("dropAdSet: plan and ids stay lined up", droppedSet.spec.adSets.length === 1 && droppedSet.spec.adSets[0].name === "HBOT - women" && droppedSet.metaIds.adSets![0].adSetId === "601");
  ok("adSetIndexOf", m.adSetIndexOf(metaIds, "601") === 1 && m.adSetIndexOf(metaIds, "999") === -1);
  const now = Date.UTC(2026, 10, 29, 12);
  ok("end date: future ok", m.checkEndDate("2026-12-07T23:59:00+00:00", now).ok);
  ok("end date: past refused", !m.checkEndDate("2026-11-01T00:00:00Z", now).ok);
  ok("end date: garbage refused", !m.checkEndDate("next week", now).ok);
  ok("end date: before start refused", !m.checkEndDate("2026-12-07T00:00:00Z", now, "2026-12-08T00:00:00Z").ok);
  ok("status words", m.statusWord("ACTIVE") === "running" && m.statusWord("ADSET_PAUSED").startsWith("paused") && m.statusWord("DISAPPROVED") === "rejected by Meta" && m.statusWord("PENDING_REVIEW") === "in review");

  // ── against a faked Meta ──
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const grants = requireLocal("../facebook/grants") as typeof import("../facebook/grants");
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { getAdCampaign } = requireLocal("./service") as typeof import("./service");
  const { SPECIALISTS } = requireLocal("../agents/specialists") as typeof import("../agents/specialists");

  const slug = "ads-controls-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Ads Controls Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const cleanup = () => {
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

  // Meta's objects: campaign 500 (ours) and 510 (made in Ads Manager) on
  // act_77; campaign 900 with ad 1999 on someone else's account.
  const objects: Record<string, Record<string, string>> = {
    "500": { id: "500", name: "BF 2026", account_id: "77", objective: "OUTCOME_SALES", effective_status: "ACTIVE" },
    "510": { id: "510", name: "Made in Ads Manager", account_id: "77", objective: "OUTCOME_LEADS", effective_status: "ACTIVE" },
    "600": { id: "600", name: "Massage - women", account_id: "77", campaign_id: "500", optimization_goal: "OFFSITE_CONVERSIONS", start_time: "2026-11-20T00:00:00+0000" },
    "601": { id: "601", name: "HBOT - women", account_id: "77", campaign_id: "500", optimization_goal: "OFFSITE_CONVERSIONS" },
    "1001": { id: "1001", name: "old square", account_id: "77", campaign_id: "500", adset_id: "600" },
    "1002": { id: "1002", name: "new feed", account_id: "77", campaign_id: "500", adset_id: "600" },
    "1003": { id: "1003", name: "new story", account_id: "77", campaign_id: "500", adset_id: "600" },
    "1004": { id: "1004", name: "hbot old", account_id: "77", campaign_id: "500", adset_id: "601" },
    "1005": { id: "1005", name: "hbot new", account_id: "77", campaign_id: "500", adset_id: "601" },
    "1999": { id: "1999", name: "not ours", account_id: "99", campaign_id: "900", adset_id: "901" },
  };
  const posts: Array<{ id: string; body: Record<string, string> }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts[1];
    const edge = parts[2];
    if (init?.method === "POST") {
      const body = Object.fromEntries(new URLSearchParams(String(init.body)));
      delete body.access_token;
      posts.push({ id, body });
      return json({ success: true });
    }
    const o = objects[id];
    if (!o) return json({ error: { message: "Unsupported get request", code: 100 } }, 400);
    if (!edge) {
      const wanted = (url.searchParams.get("fields") ?? "").split(",");
      // Meta refuses a field the object does not have.
      if (wanted.some((f) => f && f !== "start_time" && f !== "effective_status" && !(f in o))) return json({ error: { message: "nonexisting field", code: 100 } }, 400);
      return json(Object.fromEntries(Object.entries(o).filter(([k]) => wanted.includes(k))));
    }
    const children = (key: string) => Object.values(objects).filter((x) => x[key] === id);
    if (edge === "adsets") return json({ data: children("campaign_id").filter((x) => !x.adset_id).map((x) => ({ ...x, effective_status: "ACTIVE", daily_budget: "500", end_time: "2026-12-01T23:59:00+0000" })) });
    if (edge === "ads") return json({ data: children("campaign_id").filter((x) => x.adset_id).map((x) => ({ ...x, effective_status: x.id === "1001" ? "ACTIVE" : "PENDING_REVIEW" })) });
    if (edge === "insights") return json({ data: [{ ad_id: "1001", spend: "12.5", impressions: "900", inline_link_clicks: "30", actions: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "2" }] }] });
    return json({}, 404);
  }) as typeof fetch;

  const ctx = { tenantId: tid, userId: 7 };
  const unfence = (t: string) => t.slice(t.indexOf("\n") + 1, t.indexOf("\n</untrusted_external_content>"));
  try {
    grants.saveGrant(tid, "EAAtokads000000000000000000000000", "system_user", null, 1);
    grants.saveAdAccounts(tid, [{ id: "act_77", name: "Optimal Health", currency: "EUR" }]);
    await runWithTenant(tid, async () => {
      const row = getTenantDbById(tid)
        .insert(schema.adCampaigns)
        .values({ adAccountId: "act_77", name: "BF 2026", objective: "sales", status: "active", spec: JSON.stringify(spec), metaIds: JSON.stringify(metaIds) } as typeof schema.adCampaigns.$inferInsert)
        .returning({ id: schema.adCampaigns.id })
        .get();
      const cid = row.id;

      // list_campaign_ads, ours
      const listed = await tools.executeTool("list_campaign_ads", { campaignId: cid }, ctx);
      const live = JSON.parse(unfence(listed.text)) as import("./service").LiveCampaignAds;
      ok("list: both ad sets with their plan index", live.adSets.length === 2 && live.adSets[0].adSetIndex === 0 && live.adSets[1].adSetIndex === 1);
      ok("list: every ad with its Meta id and status", live.adSets[0].ads.map((a) => `${a.metaAdId}:${a.status}`).join(",") === "1001:running,1002:in review,1003:in review");
      ok("list: per-ad numbers", live.adSets[0].ads[0].spend === 12.5 && live.adSets[0].ads[0].results === 2 && live.resultLabel === "Purchases");
      ok("list: budget and end date", live.adSets[0].dailyBudget === 5 && live.adSets[0].endsAt === "2026-12-01T23:59:00+0000");
      ok("list: linked to the AdonisAgent campaign", live.adonisCampaignId === cid);
      // Ads Manager campaign by Meta id
      const other = JSON.parse(unfence((await tools.executeTool("list_campaign_ads", { metaCampaignId: "510" }, ctx)).text)) as import("./service").LiveCampaignAds;
      ok("list: an Ads Manager campaign by Meta id", other.name === "Made in Ads Manager" && other.adonisCampaignId === null);
      const notOurs = JSON.parse((await tools.executeTool("list_campaign_ads", { metaCampaignId: "900" }, ctx)).text) as { error?: string };
      ok("list: someone else's campaign refused", typeof notOurs.error === "string");

      // set_ads_status: a stranger id refuses everything, nothing sent
      posts.length = 0;
      const refused = JSON.parse((await tools.executeTool("set_ads_status", { level: "ad", ids: ["1001", "1999"], status: "paused" }, ctx)).text) as { error?: string };
      ok("stranger: refused", /1999/.test(refused.error ?? "") && posts.length === 0);
      // wrong level: an ad id passed as an ad set
      const wrong = JSON.parse((await tools.executeTool("set_ads_status", { level: "ad_set", ids: ["1001"], status: "paused" }, ctx)).text) as { error?: string };
      ok("wrong level: refused, nothing sent", typeof wrong.error === "string" && posts.length === 0);

      // pause the two old ads
      const paused = JSON.parse((await tools.executeTool("set_ads_status", { level: "ad", ids: ["1001", "1004"], status: "paused" }, ctx)).text) as { result: string; changed: { id: string }[] };
      ok("pause: both sent as PAUSED", posts.length === 2 && posts.every((p) => p.body.status === "PAUSED") && posts.map((p) => p.id).join(",") === "1001,1004");
      ok("pause: reported", paused.changed.length === 2 && /2 paused/.test(paused.result));
      ok("pause: plan unchanged", getAdCampaign(cid)!.spec.adSets[0].ads.length === 3 && getAdCampaign(cid)!.status === "active");

      // delete one: leaves the plan, frees a place
      posts.length = 0;
      await tools.executeTool("set_ads_status", { level: "ad", ids: ["1001"], status: "deleted" }, ctx);
      const afterDelete = getAdCampaign(cid)!;
      ok("delete: sent as DELETED", posts.length === 1 && posts[0].body.status === "DELETED");
      ok("delete: ad left the plan with its id", afterDelete.spec.adSets[0].ads.map((a) => a.name).join(",") === "new feed,new story" && afterDelete.metaIds.adSets![0].adIds.join(",") === "1002,1003");

      // pause a whole ad set; pausing the campaign updates our row
      posts.length = 0;
      await tools.executeTool("set_ads_status", { level: "ad_set", ids: ["601"], status: "paused" }, ctx);
      ok("ad set paused", posts.length === 1 && posts[0].id === "601" && posts[0].body.status === "PAUSED");
      await tools.executeTool("set_ads_status", { level: "campaign", ids: ["500"], status: "paused" }, ctx);
      ok("campaign paused, our row follows", getAdCampaign(cid)!.status === "paused");

      // end date
      posts.length = 0;
      const end = JSON.parse((await tools.executeTool("set_ad_end_date", { adSetIds: ["600", "601"], endAt: "2099-12-07T23:59:00+00:00" }, ctx)).text) as { result: string; changed: unknown[] };
      ok("end date: sent to both ad sets", posts.length === 2 && posts.every((p) => p.body.end_time === "2099-12-07T23:59:00.000Z"));
      ok("end date: plan follows", getAdCampaign(cid)!.spec.adSets.every((s) => s.endAt === "2099-12-07T23:59:00.000Z") && end.changed.length === 2);
      const pastEnd = JSON.parse((await tools.executeTool("set_ad_end_date", { adSetIds: ["600"], endAt: "2020-01-01T00:00:00Z" }, ctx)).text) as { error?: string };
      ok("end date: past refused", typeof pastEnd.error === "string");

      // ── the offer tools ──
      const tdb = getTenantDbById(tid);
      const camp = tdb.insert(schema.campaigns).values({ name: "Black Friday", slug: "black-friday" } as typeof schema.campaigns.$inferInsert).returning({ id: schema.campaigns.id }).get();
      const t0 = Date.now();
      const endsSoon = Date.UTC(2026, 11, 1, 23, 59);
      for (const title of ["2 for 200", "20 off massage"]) {
        tdb.insert(schema.offers).values({ campaignId: camp.id, title, priceCents: 20000, useByDate: "2027-03-01", saleStartsAt: Date.UTC(2026, 10, 20), saleEndsAt: endsSoon, createdAt: t0, updatedAt: t0 } as typeof schema.offers.$inferInsert).run();
      }
      const offersRead = JSON.parse(unfence((await tools.executeTool("list_campaign_offers", { campaignId: camp.id }, ctx)).text)) as { offers: { title: string; saleEndsAt: string; onSale: boolean }[] };
      ok("offers: read", offersRead.offers.length === 2 && offersRead.offers[0].saleEndsAt === new Date(endsSoon).toISOString() && offersRead.offers[0].onSale === false);
      const longer = JSON.parse((await tools.executeTool("set_offer_sale_dates", { campaignId: camp.id, saleEndsAt: "2099-12-07T23:59:00+00:00" }, ctx)).text) as { result: string; useByDate: string; saleStartsAt: string };
      const afterOffers = tdb.select().from(schema.offers).all();
      ok("offers: end moved on both", afterOffers.every((o) => o.saleEndsAt === Date.parse("2099-12-07T23:59:00Z")) && /2 offers/.test(longer.result));
      ok("offers: start and use-by kept", afterOffers.every((o) => o.saleStartsAt === Date.UTC(2026, 10, 20) && o.useByDate === "2027-03-01"));
      const badEnd = JSON.parse((await tools.executeTool("set_offer_sale_dates", { campaignId: camp.id, saleEndsAt: "2020-01-01T00:00:00Z" }, ctx)).text) as { error?: string };
      ok("offers: past end refused", typeof badEnd.error === "string");
      const noStripe = JSON.parse((await tools.executeTool("set_offers_on_sale", { campaignId: camp.id, onSale: true }, ctx)).text) as { error?: string };
      ok("offers: on sale needs Stripe", /Stripe/.test(noStripe.error ?? ""));
      await tools.executeTool("set_offers_on_sale", { campaignId: camp.id, onSale: false }, ctx);
      ok("offers: off sale", tdb.select().from(schema.offers).all().every((o) => o.isActive === false));
    });

    // ── registry ──
    const reads = ["list_campaign_ads", "list_campaign_offers"];
    const writes = ["set_ads_status", "set_ad_end_date", "set_offer_sale_dates", "set_offers_on_sale"];
    ok("all registered", [...reads, ...writes].every((n) => tools.TOOLS.some((t) => t.name === n)));
    ok("writes are gated", writes.every((n) => tools.isWriteTool(n)));
    ok("reads are not", reads.every((n) => !tools.isWriteTool(n)));
    const adonis = new Set(SPECIALISTS.orchestrator.toolNames);
    ok("Adonis has them all", [...reads, ...writes].every((n) => adonis.has(n)));
    ok("card: pause names the ads", tools.summarizeToolAction("set_ads_status", { level: "ad", ids: ["1", "2"], status: "paused", names: ["old square", "hbot old"] }) === "Pause 2 ads on Meta: \"old square\", \"hbot old\"");
    ok("card: delete says it cannot be undone", /^Delete \(cannot be undone\) 1 ad set on Meta/.test(tools.summarizeToolAction("set_ads_status", { level: "ad_set", ids: ["1"], status: "deleted" })));
    ok("card: resume says it spends", /^Resume \(starts spending\)/.test(tools.summarizeToolAction("set_ads_status", { level: "campaign", ids: ["1"], status: "active" })));
  } finally {
    cleanup();
  }
  console.log(`controls.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
