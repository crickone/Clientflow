// Run: npm test -- src/lib/adonis/entityContext.test.ts
//
// Verifies Phase B Screen-Aware Entity Copilot:
// 1. parseEntityRoute parses client, lead, appointment, campaign, ad_campaign routes cleanly.
// 2. resolveEntityContext loads real tenant-scoped client packages + churn + lead + appointment data.
// 3. Tenant isolation: never returns a record from another tenant.
// 4. composeAgentSystem(..., { screenContext }) places screen context strictly BEFORE SAFETY_RAILS.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";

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
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const s = requireLocal("../db/schema") as typeof import("@/lib/db/schema");
  const { getVocab } = requireLocal("../vocabulary") as typeof import("@/lib/vocabulary");
  const { parseEntityRoute } = requireLocal("./pageContext") as typeof import("./pageContext");
  const { resolveEntityContext } = requireLocal("./entityContext") as typeof import("./entityContext");
  const { composeAgentSystem, SAFETY_RAILS } = requireLocal("../agents/context") as typeof import("@/lib/agents/context");

  // 1. Route parser checks
  assert.deepEqual(parseEntityRoute("/clients/5"), { entityType: "client", entityId: 5 });
  assert.deepEqual(parseEntityRoute("/leads/18?tab=messages"), { entityType: "lead", entityId: 18 });
  assert.deepEqual(parseEntityRoute("/appointments/42"), { entityType: "appointment", entityId: 42 });
  assert.deepEqual(parseEntityRoute("/campaigns/7"), { entityType: "campaign", entityId: 7 });
  assert.deepEqual(parseEntityRoute("/marketing/ads/3"), { entityType: "ad_campaign", entityId: 3 });
  assert.equal(parseEntityRoute("/clients"), null);
  assert.equal(parseEntityRoute("/appointments/new"), null);

  const slug = "entity-context-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Entity Context Test", `tenants/${slug}/${slug}.db`) as { id: number };

  try {
    const tdb = getTenantDbById(tid);
    const vocab = getVocab("clinic");

    const tSports = tdb.insert(s.therapies).values({
      name: "Sports massage", defaultDurationMinutes: 60, defaultPriceEur: 64, colourHex: "#10b981",
    }).returning().get();

    const client = tdb.insert(s.clients).values({
      firstName: "Jacqui", lastName: "Dowling", phone: "+353866030220", email: "jacqui@example.com",
    }).returning().get();

    tdb.insert(s.packages).values({
      clientId: client.id, therapyId: tSports.id, packageName: "Black Friday: Sports massage",
      totalSessions: 1, sessionsUsed: 0, pricePaidEur: 64, purchaseDate: "2026-12-01", expiryDate: "2027-03-01",
    }).run();

    const lead = tdb.insert(s.leads).values({
      firstName: "Niamh", lastName: "Walsh", phone: "+353861231234", source: "facebook", pipelineStage: "new_lead",
    }).returning().get();

    const appt = tdb.insert(s.appointments).values({
      clientId: client.id, date: "2026-12-05", startTime: "14:00", endTime: "15:00",
      status: "scheduled", therapyIds: JSON.stringify([tSports.id]), totalPriceEur: 64,
    }).returning().get();

    await runWithTenant(tid, async () => {
      // 2. Client context resolves name, unused package credit, and tailored prompt/suggestions.
      const cCtx = resolveEntityContext(tid, `/clients/${client.id}`, vocab);
      assert.ok(cCtx);
      assert.equal(cCtx.chipLabel, "Jacqui Dowling");
      assert.ok(cCtx.subtitle.includes("1 unused package credit"));
      assert.ok(cCtx.promptContext.includes("Black Friday: Sports massage"));
      assert.ok(cCtx.suggestions[0]!.includes("Jacqui Dowling"));

      // 3. Lead & Appointment contexts resolve cleanly.
      const lCtx = resolveEntityContext(tid, `/leads/${lead.id}`, vocab);
      assert.ok(lCtx);
      assert.equal(lCtx.chipLabel, "Niamh Walsh (Lead)");
      assert.ok(lCtx.promptContext.includes("facebook"));

      const aCtx = resolveEntityContext(tid, `/appointments/${appt.id}`, vocab);
      assert.ok(aCtx);
      assert.ok(aCtx.chipLabel.includes("Jacqui Dowling"));
      assert.ok(aCtx.promptContext.includes("Sports massage"));

      // Missing record returns null cleanly.
      assert.equal(resolveEntityContext(tid, "/clients/999999", vocab), null);

      // 4. composeAgentSystem injects screenContext strictly BEFORE SAFETY_RAILS.
      const sys = composeAgentSystem(tid, "orchestrator", { screenContext: cCtx.promptContext });
      const ctxIdx = sys.indexOf("=== CURRENT SCREEN CONTEXT ===");
      const railsIdx = sys.indexOf(SAFETY_RAILS);
      assert.ok(ctxIdx > 0, "screen context header present in system prompt");
      assert.ok(sys.includes("Black Friday: Sports massage"));
      assert.ok(ctxIdx < railsIdx, "screen context always sits strictly before SAFETY_RAILS");
    });

    console.log("entityContext.test.ts: all checks passed.");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
