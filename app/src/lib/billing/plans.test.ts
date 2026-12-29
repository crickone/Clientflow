// Run: npm test -- src/lib/billing/plans.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => {} };
  return realLoad.call(this, request, ...rest);
};
const req = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = req("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { getTenantCapCents } = req("../ai/usage") as typeof import("../ai/usage");
  const { getEffectiveMonthlyPriceCents } = req("./adjustments") as typeof import("./adjustments");
  const { getBilling } = req("./engine") as typeof import("./engine");
  const { applyPlanToTenant, defaultPlanForVenue, PLAN_CATALOG } = req("./plans") as typeof import("./plans");
  const { getFeatureFlagsForTenant, getSchedulingModeForTenant } = req("../settings") as typeof import("../settings");
  const { setTenantVenueType } = req("../platform/queries") as typeof import("../platform/queries");
  const { isModuleOn } = req("../features") as typeof import("../features");

  assert.equal(defaultPlanForVenue("gaa_club"), "gaa_club");
  assert.equal(defaultPlanForVenue("gym"), "performance_os");
  assert.equal(defaultPlanForVenue("clinic"), "performance_os");
  assert.equal(PLAN_CATALOG.growth_layer.monthlyPriceCents, 24900);
  assert.equal(PLAN_CATALOG.performance_os.monthlyPriceCents, 34900);
  assert.equal(PLAN_CATALOG.hybrid_os.monthlyPriceCents, 49900);
  assert.equal(PLAN_CATALOG.gaa_club.monthlyPriceCents, 9900);
  assert.equal(PLAN_CATALOG.gaa_club.aiAllowanceCents, 2000);

  await withScratchTenant(`plan-gaa-${Date.now()}`, async (tenantId) => {
    setTenantVenueType(tenantId, "gaa_club");

    const applied = applyPlanToTenant(tenantId, {
      planKey: "gaa_club",
      actor: "admin:1",
    });
    assert.equal(applied.monthlyPriceCents, 9900);
    assert.equal(applied.aiAllowanceCents, 2000);
    assert.equal(getEffectiveMonthlyPriceCents(tenantId), 9900);
    assert.equal(getTenantCapCents(tenantId), 2000);

    const flags = getFeatureFlagsForTenant(tenantId);
    assert.equal(isModuleOn(flags, "gaa"), true);
    assert.equal(isModuleOn(flags, "workout"), true);
    assert.equal(isModuleOn(flags, "nutrition"), true);
    assert.equal(isModuleOn(flags, "client_app"), true);
    assert.equal(isModuleOn(flags, "products"), true);
    assert.equal(isModuleOn(flags, "leads"), false);
    assert.equal(isModuleOn(flags, "timetable"), false);
    assert.equal(isModuleOn(flags, "calendar"), false);
    assert.equal(isModuleOn(flags, "marketing"), false);
    assert.equal(isModuleOn(flags, "content_studio"), false);

    // Custom override + billing exempt pilot
    const custom = applyPlanToTenant(tenantId, {
      planKey: "custom",
      monthlyPriceCents: 7500,
      aiAllowanceCents: 1500,
      billingExempt: true,
      actor: "admin:1",
    });
    assert.equal(custom.monthlyPriceCents, 7500);
    assert.equal(getEffectiveMonthlyPriceCents(tenantId), 7500);
    assert.equal(getTenantCapCents(tenantId), 1500);
    assert.equal(getBilling(tenantId)?.billingExempt, true);

    // Hybrid OS activates hybrid scheduling mode (both classes + 1:1 recovery rooms)
    const hybrid = applyPlanToTenant(tenantId, {
      planKey: "hybrid_os",
      actor: "admin:1",
    });
    assert.equal(hybrid.monthlyPriceCents, 49900);
    assert.equal(getSchedulingModeForTenant(tenantId), "hybrid");
  });

  console.log("billing/plans.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
