// Run: npm test -- src/lib/ads/optimisation.test.ts
//
// Adonis changing what ad sets optimise for on Meta (2026-11-30: Meta drops
// checkout/purchase/lead events for a health business and keeps page and
// content views, so Black Friday ad sets move to View content). Against a
// faked Meta and a scratch business:
//   - the rules: labels, promoted_object kept apart from the event;
//   - two ad sets move to CONTENT_VIEW keeping pixel_id and smart_pse_enabled,
//     the result says "from Initiate checkout to View content", and the saved
//     Sales plan follows;
//   - another account's ad set refuses the whole change and nothing is sent;
//   - Meta's own refusal comes back as the error;
//   - a published ad set (active, paused, or one that ever delivered) is
//     refused before any write, with the new-ad-sets way forward, since Meta
//     does not allow changing it; unpublished ad sets still change;
//   - the tool is gated, Adonis's, and its card names the ad sets.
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
  ok("describe: pixel event", m.describeOptimisation("OFFSITE_CONVERSIONS", { pixel_id: "1", custom_event_type: "INITIATED_CHECKOUT" }) === "Initiate checkout");
  ok("describe: goal", m.describeOptimisation("LANDING_PAGE_VIEWS", null) === "Landing page views");
  ok("describe: unknown goal readable", m.describeOptimisation("REACH", null) === "reach");
  const swap = m.optimisationParams("view_content", { pixel_id: "333", custom_event_type: "INITIATED_CHECKOUT", smart_pse_enabled: true }, null);
  ok("params: keeps pixel and other keys, swaps the event", swap.ok && JSON.stringify(swap.params) === JSON.stringify({ optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: { pixel_id: "333", custom_event_type: "CONTENT_VIEW", smart_pse_enabled: true } }));
  ok("params: landing page views is a goal only", (() => { const r = m.optimisationParams("landing_page_views", { pixel_id: "333" }, null); return r.ok && JSON.stringify(r.params) === JSON.stringify({ optimization_goal: "LANDING_PAGE_VIEWS" }); })());
  ok("params: no pixel anywhere refused", !m.optimisationParams("purchase", null, null).ok);
  ok("published: active", m.isPublishedAdSet({ status: "ACTIVE" }));
  ok("published: paused", m.isPublishedAdSet({ status: "PAUSED", effective_status: "ADSET_PAUSED" }));
  ok("published: ever delivered", m.isPublishedAdSet({ status: "DRAFT", impressions: 12 }));
  ok("unpublished: no status, never delivered", !m.isPublishedAdSet({ status: "DRAFT", impressions: 0 }));
  ok("refusal names the way forward", /build new ad sets with the same ads, saved as a draft/.test(m.PUBLISHED_OPTIMISATION_REFUSAL));
  ok("params: fallback pixel used", (() => { const r = m.optimisationParams("purchase", null, "444"); return r.ok && (r.params.promoted_object as { pixel_id: string }).pixel_id === "444"; })());

  // ── against a faked Meta ──
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const grants = requireLocal("../facebook/grants") as typeof import("../facebook/grants");
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { getAdCampaign } = requireLocal("./service") as typeof import("./service");
  const { SPECIALISTS } = requireLocal("../agents/specialists") as typeof import("../agents/specialists");

  const slug = "ads-optimisation-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Ads Optimisation Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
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

  // Ad sets 600/601 on act_77 in campaign 500 (ours, not yet published: a
  // stand-in status, as Meta has none for a draft); 700/701 published (active,
  // paused); 702 unpublished by status but has delivered; 901 on someone
  // else's account.
  const promoted = { pixel_id: "333", custom_event_type: "INITIATED_CHECKOUT", smart_pse_enabled: true };
  const objects: Record<string, Record<string, unknown>> = {
    "600": { id: "600", name: "Massage - women", account_id: "77", campaign_id: "500", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: promoted, status: "DRAFT", effective_status: "DRAFT" },
    "601": { id: "601", name: "HBOT - women", account_id: "77", campaign_id: "500", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: promoted, status: "DRAFT", effective_status: "DRAFT" },
    "700": { id: "700", name: "Infrared - men", account_id: "77", campaign_id: "510", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: promoted, status: "ACTIVE", effective_status: "ACTIVE" },
    "701": { id: "701", name: "Infrared - women", account_id: "77", campaign_id: "510", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: promoted, status: "PAUSED", effective_status: "PAUSED" },
    "702": { id: "702", name: "Delivered once", account_id: "77", campaign_id: "510", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: promoted, status: "DRAFT", effective_status: "DRAFT" },
    "901": { id: "901", name: "not ours", account_id: "99", campaign_id: "900", optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: promoted },
  };
  const impressions: Record<string, number> = { "702": 340 };
  const insightsAsked: string[] = [];
  const posts: Array<{ id: string; body: Record<string, string> }> = [];
  let refuseNextPost: string | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const id = url.pathname.split("/").filter(Boolean)[1];
    if (init?.method === "POST") {
      if (refuseNextPost) {
        const msg = refuseNextPost;
        refuseNextPost = null;
        return json({ error: { message: "Invalid parameter", error_user_msg: msg, code: 100 } }, 400);
      }
      const body = Object.fromEntries(new URLSearchParams(String(init.body)));
      delete body.access_token;
      posts.push({ id, body });
      return json({ success: true });
    }
    if (url.pathname.split("/").filter(Boolean)[2] === "insights") {
      insightsAsked.push(id);
      return json({ data: [{ impressions: String(impressions[id] ?? 0) }] });
    }
    const o = objects[id];
    if (!o) return json({ error: { message: "Unsupported get request", code: 100 } }, 400);
    const wanted = (url.searchParams.get("fields") ?? "").split(",");
    if (wanted.some((f) => f && !(f in o))) return json({ error: { message: "nonexisting field", code: 100 } }, 400);
    return json(Object.fromEntries(Object.entries(o).filter(([k]) => wanted.includes(k))));
  }) as typeof fetch;

  const ad = (name: string) => ({ name, creative: { format: "single", primaryText: "t", headline: "h", cta: "GET_OFFER" } });
  const spec = {
    name: "BF",
    objective: "sales",
    conversionEvent: "INITIATED_CHECKOUT",
    adSets: [
      { name: "Massage - women", dailyBudget: 0, audience: {}, ads: [ad("a")] },
      { name: "HBOT - women", dailyBudget: 0, audience: {}, ads: [ad("b")] },
    ],
  };
  const metaIds = { campaignId: "500", adSets: [{ adSetId: "600", adIds: ["1001"] }, { adSetId: "601", adIds: ["1002"] }] };

  const ctx = { tenantId: tid, userId: 7 };
  try {
    grants.saveGrant(tid, "EAAtokopt000000000000000000000000", "system_user", null, 1);
    grants.saveAdAccounts(tid, [{ id: "act_77", name: "Test account", currency: "EUR" }]);
    await runWithTenant(tid, async () => {
      const cid = getTenantDbById(tid)
        .insert(schema.adCampaigns)
        .values({ adAccountId: "act_77", name: "BF 2026", objective: "sales", status: "active", spec: JSON.stringify(spec), metaIds: JSON.stringify(metaIds) } as typeof schema.adCampaigns.$inferInsert)
        .returning({ id: schema.adCampaigns.id })
        .get().id;

      // another account's ad set: refused, nothing sent
      posts.length = 0;
      const refused = JSON.parse((await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["600", "901"], event: "view_content" }, ctx)).text) as { error?: string };
      ok("stranger: refused naming the id", /901/.test(refused.error ?? ""));
      ok("stranger: nothing posted", posts.length === 0);

      const badEvent = JSON.parse((await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["600"], event: "page_view" }, ctx)).text) as { error?: string };
      ok("unknown event refused", typeof badEvent.error === "string" && posts.length === 0);

      // switch both to View content
      const r = JSON.parse((await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["600", "601"], event: "view_content" }, ctx)).text) as { result: string; changed: Array<{ id: string; from: string; to: string; change: string }> };
      ok("switch: two posts", posts.length === 2 && posts.map((p) => p.id).join(",") === "600,601");
      ok("switch: optimisation goal stays offsite conversions", posts.every((p) => p.body.optimization_goal === "OFFSITE_CONVERSIONS"));
      const sent = posts.map((p) => JSON.parse(p.body.promoted_object) as Record<string, unknown>);
      ok("switch: CONTENT_VIEW with pixel and smart_pse kept", sent.every((o) => o.custom_event_type === "CONTENT_VIEW" && o.pixel_id === "333" && o.smart_pse_enabled === true));
      ok("switch: nothing else sent", posts.every((p) => Object.keys(p.body).sort().join(",") === "optimization_goal,promoted_object"));
      ok("switch: result says from and to", r.changed.length === 2 && r.changed[0].change === "from Initiate checkout to View content" && /2 ad sets now optimise for View content/.test(r.result));
      ok("switch: saved Sales plan follows", getAdCampaign(cid)!.spec.conversionEvent === "CONTENT_VIEW");

      // published ad sets: refused before any write, with the way forward
      posts.length = 0;
      const pub = JSON.parse((await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["700", "701"], event: "view_content" }, ctx)).text) as { error?: string };
      ok("published: refused with the plain reason", pub.error === m.PUBLISHED_OPTIMISATION_REFUSAL);
      ok("published: nothing posted", posts.length === 0);
      ok("published: active/paused decided from the status, no delivery lookup", !insightsAsked.includes("700") && !insightsAsked.includes("701"));
      const delivered = JSON.parse((await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["702"], event: "view_content" }, ctx)).text) as { error?: string };
      ok("ever delivered: refused", delivered.error === m.PUBLISHED_OPTIMISATION_REFUSAL && posts.length === 0);
      const mixed = JSON.parse((await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["700", "600"], event: "view_content" }, ctx)).text) as { changed: Array<{ id: string }>; notChanged: Array<{ id: string; error: string }> };
      ok("mixed: the unpublished one changes", mixed.changed.map((c) => c.id).join(",") === "600" && posts.length === 1 && posts[0].id === "600");
      ok("mixed: the published one says why", mixed.notChanged.length === 1 && mixed.notChanged[0].id === "700" && mixed.notChanged[0].error === m.PUBLISHED_OPTIMISATION_REFUSAL);
      ok("tool description says published ad sets are refused", /UNPUBLISHED/.test(tools.TOOLS.find((t) => t.name === "set_ad_set_conversion_event")?.description ?? ""));
      ok("Adonis offers new ad sets", /build new ad sets with the same ads/.test(SPECIALISTS.orchestrator.basePlaybook));

      // only one ad set of the plan: the plan's single event is left alone
      posts.length = 0;
      await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["600"], event: "purchase" }, ctx);
      ok("partial: posted", posts.length === 1 && JSON.parse(posts[0].body.promoted_object).custom_event_type === "PURCHASE");
      ok("partial: plan unchanged", getAdCampaign(cid)!.spec.conversionEvent === "CONTENT_VIEW");

      // Meta refuses (e.g. landing page views on a Sales campaign): its message comes back
      posts.length = 0;
      refuseNextPost = "Landing page views is not available for this campaign objective.";
      const metaNo = JSON.parse((await tools.executeTool("set_ad_set_conversion_event", { adSetIds: ["600"], event: "landing_page_views" }, ctx)).text) as { error?: string };
      ok("meta refusal: surfaced as the error", metaNo.error === "Landing page views is not available for this campaign objective.");
      ok("meta refusal: nothing recorded as sent", posts.length === 0);
    });

    // ── registry ──
    ok("registered", tools.TOOLS.some((t) => t.name === "set_ad_set_conversion_event"));
    ok("gated", tools.isWriteTool("set_ad_set_conversion_event"));
    ok("Adonis has it", SPECIALISTS.orchestrator.toolNames.includes("set_ad_set_conversion_event"));
    ok(
      "card names the ad sets",
      tools.summarizeToolAction("set_ad_set_conversion_event", { adSetIds: ["1", "2", "3", "4"], event: "view_content", names: ["a", "b", "c", "d"] }) ===
        'Change what 4 ad sets optimise for to View content: "a", "b", "c", "d" (Meta re-learns; budgets and ads unchanged)',
    );
    ok(
      "card: one ad set",
      tools.summarizeToolAction("set_ad_set_conversion_event", { adSetIds: ["1"], event: "lead" }) === "Change what 1 ad set optimises for to Lead (Meta re-learns; budgets and ads unchanged)",
    );
  } finally {
    cleanup();
  }
  console.log(`optimisation.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
