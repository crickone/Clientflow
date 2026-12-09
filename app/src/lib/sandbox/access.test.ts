// Run: npm test -- src/lib/sandbox/access.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => { throw new Error("redirect() stub called in a test"); },
      notFound: () => { throw new Error("notFound() stub called in a test"); },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { setFeatureFlags } = requireLocal("../settings") as typeof import("../settings");
  const { setPlatformFlag } = requireLocal("../platform/flags") as typeof import("../platform/flags");
  const { sandboxConfigured, sandboxEnabled, sandboxTemplateId } = requireLocal("./access") as typeof import("./access");

  const prevKey = process.env.E2B_API_KEY;
  const prevTemplate = process.env.E2B_TEMPLATE_ID;
  const prevPlatformFlag = controlSqlite
    .prepare("SELECT key, mode, percent, allow FROM platform_flags WHERE key = 'adonis_sandbox'")
    .get() as { key: string; mode: "all" | "none" | "percent" | "allow"; percent: number; allow: string } | undefined;

  try {
    await withScratchTenant(`sandbox-access-test-${Date.now()}`, async (tenantId) => {
      // 1. Fails closed when E2B_API_KEY is unset or blank
      delete process.env.E2B_API_KEY;
      assert.equal(sandboxConfigured(), false);
      assert.equal(sandboxEnabled(tenantId), false);

      process.env.E2B_API_KEY = "   ";
      assert.equal(sandboxConfigured(), false);
      assert.equal(sandboxEnabled(tenantId), false);

      // 2. Enabled by default once E2B_API_KEY is set
      process.env.E2B_API_KEY = "e2b_test_key_12345";
      assert.equal(sandboxConfigured(), true);
      assert.equal(sandboxEnabled(tenantId), true);

      // 3. Respects per-tenant explicit false
      runWithTenant(tenantId, () => setFeatureFlags({ adonis_sandbox: false }));
      assert.equal(sandboxEnabled(tenantId), false);

      runWithTenant(tenantId, () => setFeatureFlags({ adonis_sandbox: true }));
      assert.equal(sandboxEnabled(tenantId), true);

      // 4. Respects platform rollout switch
      setPlatformFlag({ key: "adonis_sandbox", mode: "none", percent: 100, allow: [] });
      assert.equal(sandboxEnabled(tenantId), false);

      setPlatformFlag({ key: "adonis_sandbox", mode: "allow", percent: 100, allow: [tenantId] });
      assert.equal(sandboxEnabled(tenantId), true);

      // 5. Template id defaults to adonis-studio and honors override
      delete process.env.E2B_TEMPLATE_ID;
      assert.equal(sandboxTemplateId(), "adonis-studio");
      process.env.E2B_TEMPLATE_ID = "tpl_custom_42";
      assert.equal(sandboxTemplateId(), "tpl_custom_42");
    });

    console.log("sandbox access tests passed");
  } finally {
    if (prevKey === undefined) delete process.env.E2B_API_KEY;
    else process.env.E2B_API_KEY = prevKey;

    if (prevTemplate === undefined) delete process.env.E2B_TEMPLATE_ID;
    else process.env.E2B_TEMPLATE_ID = prevTemplate;

    if (prevPlatformFlag) {
      setPlatformFlag({
        key: "adonis_sandbox",
        mode: prevPlatformFlag.mode,
        percent: prevPlatformFlag.percent,
        allow: JSON.parse(prevPlatformFlag.allow) as number[],
      });
    } else {
      controlSqlite.prepare("DELETE FROM platform_flags WHERE key = 'adonis_sandbox'").run();
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
