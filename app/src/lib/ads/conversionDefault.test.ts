// Run: npm test -- src/lib/ads/conversionDefault.test.ts
//
// Meta does not let a published ad set's conversion event change, so it has
// to be right when the ad set is made. When the daily count check finds Meta
// is not counting a business's checkouts, purchases or leads (Meta's health
// and wellness rules can drop them), new Sales and Website leads plans
// default to View content, and say why. Events are never renamed. Checks:
//   - the rules: the default, the one line, the operator's choice stands,
//     Website leads can optimise for page views
//   - per business: what Meta is not counting, from the last check (a stale
//     check no longer counts)
//   - Adonis: list_ad_campaigns says what Meta is not counting; a draft with
//     no event gets View content and the reason; an explicit event is kept,
//     once Meta counts them again, new plans go back to Purchase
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

(async () => {
  globalThis.fetch = (async () => {
    throw new Error("nothing in this test may call Meta");
  }) as typeof fetch;

  const spec = requireLocal("./spec") as typeof import("./spec");

  // ── the rules ──
  assert.equal(spec.defaultConversionEvent("sales", ["InitiateCheckout", "Purchase"]), "CONTENT_VIEW");
  assert.equal(spec.defaultConversionEvent("website_leads", ["Lead"]), "CONTENT_VIEW");
  assert.equal(spec.defaultConversionEvent("sales", ["ViewContent"]), null, "only checkouts, purchases and leads count");
  assert.equal(spec.defaultConversionEvent("sales", []), null);
  assert.equal(spec.defaultConversionEvent("leads", ["Lead"]), null, "instant-form leads do not use the Pixel");
  assert.equal(spec.conversionDefaultNote("sales", ["InitiateCheckout"]), "Meta is not counting checkouts from your site, so this optimises for people viewing the offer.");
  assert.equal(spec.conversionDefaultNote("sales", ["InitiateCheckout", "Purchase"]), "Meta is not counting checkouts and purchases from your site, so this optimises for people viewing the offer.");
  assert.equal(spec.conversionDefaultNote("website_leads", ["Lead"]), "Meta is not counting enquiries from your site, so this optimises for people viewing the page.");
  assert.equal(spec.conversionDefaultNote("sales", []), null);
  const plan = { name: "BF", objective: "sales" as const, adSets: [] };
  assert.equal(spec.withConversionDefault(plan, ["Purchase"]).conversionEvent, "CONTENT_VIEW");
  assert.equal(spec.withConversionDefault({ ...plan, conversionEvent: "PURCHASE" }, ["Purchase"]).conversionEvent, "PURCHASE", "the operator's choice stands");
  assert.equal(spec.withConversionDefault(plan, []).conversionEvent, undefined, "nothing missing: Purchase as before");
  assert.equal(spec.objectiveSettings({ ...plan, conversionEvent: "CONTENT_VIEW" }).pixelEvent, "CONTENT_VIEW");
  assert.equal(spec.objectiveSettings({ ...plan, objective: "website_leads", conversionEvent: "CONTENT_VIEW" }).pixelEvent, "CONTENT_VIEW", "website leads can optimise for page views");
  assert.equal(spec.objectiveSettings({ ...plan, objective: "website_leads" }).pixelEvent, "LEAD");
  assert.equal(spec.objectiveSettings({ ...plan, conversionEvent: "LEAD" }).pixelEvent, "PURCHASE", "LEAD is for website leads only");

  // ── per business, and Adonis ──
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const grants = requireLocal("../facebook/grants") as typeof import("../facebook/grants");
  const capi = requireLocal("../facebook/capi") as typeof import("../facebook/capi");
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const service = requireLocal("./service") as typeof import("./service");

  const slug = "ads-conversion-default-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Ads Conversion Default Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const cleanup = () => {
    for (const t of ["capi_status", "meta_grants", "facebook_ad_accounts", "tenant_alerts"]) controlSqlite.prepare(`DELETE FROM ${t} WHERE tenant_id = ?`).run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    assert.deepEqual(capi.metaUncountedEvents(tid), [], "never checked: nothing known");
    const status = controlSqlite.prepare("INSERT INTO capi_status (tenant_id, pixel_id, meta_check_at, meta_missing) VALUES (?, ?, ?, ?)");
    status.run(tid, "1111111111111111", Date.now() - 20 * 24 * 60 * 60 * 1000, "Lead");
    assert.deepEqual(capi.metaUncountedEvents(tid), [], "a check from weeks ago no longer counts");
    status.run(tid, "2222222222222222", Date.now() - 60_000, "Purchase,InitiateCheckout");
    assert.deepEqual(capi.metaUncountedEvents(tid), ["InitiateCheckout", "Purchase"], "the last check, per business");

    grants.saveGrant(tid, "EAAtokdefault0000000000000000000000", "system_user", null, 1);
    grants.saveAdAccounts(tid, [{ id: "act_88", name: "Test account", currency: "EUR" }]);
    const ctx = { tenantId: tid, userId: 7 };
    const ad = { name: "a", creative: { format: "single", primaryText: "t", headline: "h", cta: "GET_OFFER", linkUrl: "https://www.example.ie/c/offer" } };
    const salesSpec = { name: "BF", objective: "sales", adSets: [{ name: "Massage - women", dailyBudget: 10, audience: {}, ads: [ad] }] };

    await runWithTenant(tid, async () => {
      const list = JSON.parse(String((await tools.executeTool("list_ad_campaigns", {}, ctx)).text).replace(/^[^{]*/, "").replace(/[^}]*$/, "")) as { metaNotCounting: string[]; conversionNote: string };
      assert.deepEqual(list.metaNotCounting, ["InitiateCheckout", "Purchase"], "Adonis sees what Meta is not counting");
      assert.equal(list.conversionNote, "Meta is not counting checkouts and purchases from your site, so this optimises for people viewing the offer.");

      const drafted = JSON.parse((await tools.executeTool("draft_ad_campaign", { adAccountId: "act_88", spec: salesSpec }, ctx)).text) as { result: string; optimisesFor?: string; why?: string };
      const id = Number(/#(\d+)/.exec(drafted.result)?.[1]);
      assert.equal(service.getAdCampaign(id)!.spec.conversionEvent, "CONTENT_VIEW", "no event chosen: View content");
      assert.equal(drafted.optimisesFor, "View content");
      assert.match(String(drafted.why), /not counting checkouts and purchases/);

      const chosen = JSON.parse((await tools.executeTool("draft_ad_campaign", { adAccountId: "act_88", spec: { ...salesSpec, conversionEvent: "PURCHASE" } }, ctx)).text) as { result: string; why?: string };
      const id2 = Number(/#(\d+)/.exec(chosen.result)?.[1]);
      assert.equal(service.getAdCampaign(id2)!.spec.conversionEvent, "PURCHASE", "an explicit event is kept");
      assert.equal(chosen.why, undefined);

      // A draft keeps the event it was saved with; once Meta counts the
      // events again, a new plan goes back to Purchase.
      const old = service.createAdDraft({ adAccountId: "act_88", spec: salesSpec as never, createdBy: "test" });
      controlSqlite.prepare("UPDATE capi_status SET meta_missing = '' WHERE tenant_id = ?").run(tid);
      assert.equal(service.getAdCampaign(old.id)!.spec.conversionEvent, "CONTENT_VIEW", "saved with the default at the time");
      const nothingMissing = service.createAdDraft({ adAccountId: "act_88", spec: salesSpec as never, createdBy: "test" });
      assert.equal(nothingMissing.spec.conversionEvent, undefined, "nothing missing now: Purchase as before");
    });
    console.log("conversionDefault: rules, per-business uncounted events, Adonis list and draft defaults; all checks passed.");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
