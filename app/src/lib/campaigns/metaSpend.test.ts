// Run: npm test -- src/lib/campaigns/metaSpend.test.ts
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
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const grants = requireLocal("../facebook/grants") as typeof import("../facebook/grants");
  const { installFakeGraph } = requireLocal("../facebook/fakeGraph") as typeof import("../facebook/fakeGraph");
  const { metaSpendForTenant } = requireLocal("./metaSpend") as typeof import("./metaSpend");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");

  const slug = "meta-spend-swr-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Meta Spend SWR Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM meta_grants WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM facebook_ad_accounts WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  let spendAmount = "42.50";
  const meta = installFakeGraph((call) => {
    if (call.path === "act_88/ads") {
      return {
        data: [
          {
            id: "ad-1",
            campaign_id: "camp-1",
            creative: { link_url: "https://clinic.ie/c/spring-offer" },
          },
        ],
      };
    }
    if (call.path === "act_88/insights") {
      return {
        data: [{ ad_id: "ad-1", spend: spendAmount }],
      };
    }
    return { data: [] };
  });

  try {
    grants.saveGrant(tid, "EAAtokspend0000000000000000000000", "system_user", null, 1);
    grants.saveAdAccounts(tid, [{ id: "act_88", name: "Clinic Ads", currency: "EUR" }]);

    await runWithTenant(tid, async () => {
      // 1. Cold fetch populates both RAM and SQLite snapshot.
      const r1 = await metaSpendForTenant();
      assert.equal(r1.ok, true);
      if (r1.ok) assert.equal(r1.bySlug.get("spring-offer")?.cents, 4250);
      const callsAfterCold = meta.calls.length;
      assert.equal(callsAfterCold, 2, "cold fetch called ads + insights once");

      // 2. Simulate a process restart (wipe RAM map) while snapshot is fresh: 0 Meta calls.
      const g = globalThis as unknown as { __campaignMetaSpendRaw?: Map<number, unknown> };
      g.__campaignMetaSpendRaw?.clear();
      const t0 = performance.now();
      const r2 = await metaSpendForTenant();
      const elapsed = performance.now() - t0;
      assert.equal(r2.ok, true);
      if (r2.ok) assert.equal(r2.bySlug.get("spring-offer")?.cents, 4250);
      assert.equal(meta.calls.length, callsAfterCold, "restart hydrated from SQLite with 0 Meta calls");
      assert.ok(elapsed < 50, `hydrated read stayed instant (${elapsed.toFixed(1)}ms)`);

      // 3. Age the persisted snapshot past TTL (20m old) + wipe RAM:
      //    SWR returns stale snapshot immediately AND refreshes in background.
      const tdb = getTenantDbById(tid);
      const staleAt = Date.now() - 20 * 60 * 1000;
      const row = tdb.select().from(schema.settings).where(eq(schema.settings.key, "meta_spend_cache_v1")).get();
      assert.ok(row, "persisted snapshot row exists");
      const parsed = JSON.parse(row!.value) as { at: number; ads: unknown[]; spend: unknown[] };
      tdb
        .update(schema.settings)
        .set({ value: JSON.stringify({ ...parsed, at: staleAt }) })
        .where(eq(schema.settings.key, "meta_spend_cache_v1"))
        .run();
      g.__campaignMetaSpendRaw?.clear();

      spendAmount = "99.00";
      const r3 = await metaSpendForTenant();
      assert.equal(r3.ok, true);
      if (r3.ok) assert.equal(r3.bySlug.get("spring-offer")?.cents, 4250, "SWR returned stale snapshot immediately");

      // Wait briefly for the background refresh to settle, then verify fresh spend landed.
      await new Promise((res) => setTimeout(res, 50));
      const r4 = await metaSpendForTenant();
      assert.equal(r4.ok, true);
      if (r4.ok) assert.equal(r4.bySlug.get("spring-offer")?.cents, 9900, "background refresh updated spend");
    });

    console.log("metaSpend: cold persist, restart hydration, and SWR background refresh all passed.");
  } finally {
    meta.restore();
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
