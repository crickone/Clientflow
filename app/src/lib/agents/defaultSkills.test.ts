// Run: npm test -- src/lib/agents/defaultSkills.test.ts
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
  const { DEFAULT_SKILLS } = requireLocal("./defaultSkills") as typeof import("./defaultSkills");
  const { MAX_SKILL_BODY, MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME } = requireLocal("./skills.parse") as typeof import("./skills.parse");
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { ensureAgents } = requireLocal("./registry") as typeof import("./registry");
  const { composeAgentSystem } = requireLocal("./context") as typeof import("./context");
  const { enabledSkillsFor, listSkills, setAgentSkills, skillTogglesFor } = requireLocal("./skills") as typeof import("./skills");
  const { enableDefaultSkillsForTenant } = requireLocal("../db/migrations") as typeof import("../db/migrations");

  // 1. Validate every built-in skill definition against platform caps
  const seen = new Set<string>();
  assert.ok(DEFAULT_SKILLS.length >= 25, `expected at least 25 default skills, got ${DEFAULT_SKILLS.length}`);
  for (const s of DEFAULT_SKILLS) {
    assert.ok(s.name.trim().length > 0 && s.name.length <= MAX_SKILL_NAME, `valid name: ${s.name}`);
    assert.ok(!seen.has(s.name), `unique name: ${s.name}`);
    seen.add(s.name);
    assert.ok(
      s.description.trim().length > 0 && s.description.length <= 300,
      `valid description length (${s.description.length}/300) for "${s.name}"`,
    );
    assert.ok(
      s.body.trim().length > 0 && s.body.length <= MAX_SKILL_BODY,
      `valid body length (${s.body.length}/${MAX_SKILL_BODY}) for "${s.name}"`,
    );
    if (s.name === "using-superpowers") {
      assert.equal(s.loadMode, "always", "using-superpowers must stay always-on");
    } else {
      assert.equal(s.loadMode, "onDemand", `"${s.name}" must be onDemand to keep base prompt lean`);
    }
  }

  // 2. Brand-new tenant gets using-superpowers + all on-demand skills enabled automatically
  await withScratchTenant(`default-skills-test-${Date.now()}`, async (tenantId) => {
    ensureAgents(tenantId);

    const toggles = skillTogglesFor(tenantId, "orchestrator");
    assert.equal(toggles.length, DEFAULT_SKILLS.length);
    assert.ok(toggles.every((t) => t.enabled), "every built-in skill is enabled by default on a new tenant");

    const prompt = runWithTenant(tenantId, () => composeAgentSystem(tenantId, "orchestrator"));
    assert.ok(prompt.includes("=== SKILLS ==="), "always-on SKILLS section present");
    assert.ok(prompt.includes("using-superpowers"), "using-superpowers injected in prompt");
    assert.ok(prompt.includes("=== AVAILABLE SKILLS ==="), "on-demand AVAILABLE SKILLS menu present");
    assert.ok(prompt.includes("- brainstorming:"), "brainstorming listed in menu");
    assert.ok(prompt.includes("- grilling:"), "grilling listed in menu");
    assert.ok(prompt.includes("- seo-local:"), "seo-local listed in menu");
    assert.ok(prompt.includes("- logo-design:"), "logo-design listed in menu");
    assert.ok(prompt.includes("- frontend-design-deslop:"), "frontend-design-deslop listed in menu");

    // 3. Operator turning one skill OFF stays OFF across subsequent reads
    const grill = toggles.find((t) => t.name === "grilling")!;
    setAgentSkills(
      tenantId,
      "orchestrator",
      toggles.filter((t) => t.id !== grill.id).map((t) => t.id),
    );
    const afterOff = enabledSkillsFor(tenantId, "orchestrator");
    assert.equal(afterOff.some((s) => s.name === "grilling"), false, "operator OFF toggle persists");
    assert.equal(afterOff.length, DEFAULT_SKILLS.length - 1);

    // 4. One-time migration 0017 backfills an existing tenant whose skills were previously off
    const sqlite = (getTenantDbById(tenantId) as unknown as { $client: import("better-sqlite3").Database }).$client;
    sqlite.prepare("UPDATE agents SET enabled_skills = '[]' WHERE key = 'orchestrator'").run();
    const count = enableDefaultSkillsForTenant(sqlite);
    assert.equal(count, DEFAULT_SKILLS.length);
    const afterMigration = enabledSkillsFor(tenantId, "orchestrator");
    assert.equal(afterMigration.length, DEFAULT_SKILLS.length, "0017 re-enabled all default skills for existing tenant");
    assert.equal(listSkills(tenantId).length, DEFAULT_SKILLS.length, "no duplicate skills inserted");
  });

  console.log("defaultSkills tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
