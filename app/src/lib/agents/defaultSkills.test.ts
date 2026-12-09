// Run: npm test -- src/lib/agents/defaultSkills.test.ts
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
  const {
    MAX_SKILL_BODY,
    MAX_SKILL_DESCRIPTION,
    MAX_SKILL_NAME,
    RENAMED_DEFAULT_SKILLS,
  } = requireLocal("./skills.parse") as typeof import("./skills.parse");
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { ensureAgents } = requireLocal("./registry") as typeof import("./registry");
  const { composeAgentSystem } = requireLocal("./context") as typeof import("./context");
  const {
    createSkill,
    enabledSkillsFor,
    listSkills,
    promptSkillsFor,
    setAgentSkills,
    skillBodiesFor,
    skillMenuFor,
    skillTogglesFor,
    updateSkill,
  } = requireLocal("./skills") as typeof import("./skills");
  const { enableDefaultSkillsForTenant } = requireLocal("../db/migrations") as typeof import("../db/migrations");
  const { SANDBOX_SKILLS } = requireLocal("../sandbox/skillsCatalog") as typeof import("../sandbox/skillsCatalog");

  // 1. Validate every built-in skill definition against platform caps (Q5=A: MAX_SKILL_DESCRIPTION = 300)
  assert.equal(MAX_SKILL_DESCRIPTION, 300, "MAX_SKILL_DESCRIPTION must be 300 so built-in descriptions never truncate");
  const seen = new Set<string>();
  assert.ok(DEFAULT_SKILLS.length >= 25, `expected at least 25 default skills, got ${DEFAULT_SKILLS.length}`);
  const noAiSlop = DEFAULT_SKILLS.find((s) => s.name === "no-ai-slop");
  assert.ok(noAiSlop, "no-ai-slop must exist in DEFAULT_SKILLS");
  assert.ok(
    noAiSlop.description.length > 200 && noAiSlop.description.length <= MAX_SKILL_DESCRIPTION,
    `no-ai-slop description (${noAiSlop.description.length} chars) fits within MAX_SKILL_DESCRIPTION (${MAX_SKILL_DESCRIPTION})`,
  );
  for (const s of DEFAULT_SKILLS) {
    assert.ok(s.name.trim().length > 0 && s.name.length <= MAX_SKILL_NAME, `valid name: ${s.name}`);
    assert.ok(!seen.has(s.name), `unique name: ${s.name}`);
    seen.add(s.name);
    assert.ok(
      s.description.trim().length > 0 && s.description.length <= MAX_SKILL_DESCRIPTION,
      `valid description length (${s.description.length}/${MAX_SKILL_DESCRIPTION}) for "${s.name}"`,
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

  // 2. Brand-new tenant seeding, promptSkillsFor single-query + cache, and description cap
  await withScratchTenant(`default-skills-test-${Date.now()}-a`, async (tenantId) => {
    ensureAgents(tenantId);

    const toggles = skillTogglesFor(tenantId, "orchestrator");
    assert.equal(toggles.length, DEFAULT_SKILLS.length);
    assert.ok(toggles.every((t) => t.enabled), "every built-in skill is enabled by default on a new tenant");

    // 2a. Editing / saving a built-in skill with a >200-char description (e.g. no-ai-slop) does not truncate
    const noAiSlopRow = listSkills(tenantId).find((s) => s.name === "no-ai-slop")!;
    updateSkill(tenantId, noAiSlopRow.id, {
      name: noAiSlopRow.name,
      description: noAiSlop.description,
      body: noAiSlopRow.body,
      loadMode: noAiSlopRow.loadMode,
    });
    const afterUpdate = listSkills(tenantId).find((s) => s.id === noAiSlopRow.id)!;
    assert.equal(
      afterUpdate.description,
      noAiSlop.description,
      "updateSkill preserves full 266-char no-ai-slop description without silent truncation",
    );

    const customId = createSkill(tenantId, {
      name: "Long description check",
      description: noAiSlop.description,
      body: "Custom body",
      loadMode: "onDemand",
    });
    const customRow = listSkills(tenantId).find((s) => s.id === customId)!;
    assert.equal(customRow.description.length, noAiSlop.description.length, "createSkill preserves >200-char description");

    // 2b. promptSkillsFor matches skillBodiesFor + skillMenuFor and runs ONE query with ZERO seeding writes on repeat calls
    const combined = promptSkillsFor(tenantId, "orchestrator");
    assert.deepEqual(combined.bodies, skillBodiesFor(tenantId, "orchestrator"), "promptSkillsFor.bodies matches skillBodiesFor");
    assert.deepEqual(combined.menu, skillMenuFor(tenantId, "orchestrator"), "promptSkillsFor.menu matches skillMenuFor");
    assert.equal(combined.bodies.length, 1, "only using-superpowers is always-on");
    assert.equal(combined.bodies[0].name, "using-superpowers");
    assert.equal(combined.menu.length, DEFAULT_SKILLS.length - 1, "all other default skills are in menu");

    const sqlite = (getTenantDbById(tenantId) as unknown as { $client: import("better-sqlite3").Database }).$client;
    const preparedSql: string[] = [];
    const origPrepare = sqlite.prepare.bind(sqlite);
    sqlite.prepare = ((sql: string, ...rest: unknown[]) => {
      preparedSql.push(sql);
      return (origPrepare as (s: string, ...r: unknown[]) => ReturnType<typeof sqlite.prepare>)(sql, ...rest);
    }) as typeof sqlite.prepare;
    try {
      const repeat = promptSkillsFor(tenantId, "orchestrator");
      assert.deepEqual(repeat, combined, "repeated promptSkillsFor returns identical result");
    } finally {
      sqlite.prepare = origPrepare;
    }
    assert.equal(preparedSql.length, 1, `expected exactly 1 SQL query on cached promptSkillsFor, got ${preparedSql.length}`);
    assert.equal(
      preparedSql.some((s) => /^\s*(INSERT|UPDATE|DELETE)\b/i.test(s)),
      false,
      "repeated promptSkillsFor performs zero seeding writes",
    );

    const prompt = runWithTenant(tenantId, () => composeAgentSystem(tenantId, "orchestrator"));
    assert.ok(prompt.includes("=== SKILLS ==="), "always-on SKILLS section present");
    assert.ok(prompt.includes("using-superpowers"), "using-superpowers injected in prompt");
    assert.ok(prompt.includes("=== AVAILABLE SKILLS ==="), "on-demand AVAILABLE SKILLS menu present");
    assert.ok(prompt.includes("- brainstorming:"), "brainstorming listed in menu");
    assert.ok(prompt.includes("- grilling:"), "grilling listed in menu");
    assert.ok(prompt.includes("- seo-local:"), "seo-local listed in menu");
    assert.ok(prompt.includes("- logo-design:"), "logo-design listed in menu");
    assert.ok(prompt.includes("- frontend-design-deslop:"), "frontend-design-deslop listed in menu");

    // 3. Operator turning one skill OFF stays OFF across reads AND across enableDefaultSkillsForTenant
    const grill = toggles.find((t) => t.name === "grilling")!;
    setAgentSkills(
      tenantId,
      "orchestrator",
      toggles.filter((t) => t.id !== grill.id).map((t) => t.id),
    );
    const afterOff = enabledSkillsFor(tenantId, "orchestrator");
    assert.equal(afterOff.some((s) => s.name === "grilling"), false, "operator OFF toggle persists");
    assert.equal(afterOff.length, DEFAULT_SKILLS.length - 1);

    const rerunCount = enableDefaultSkillsForTenant(sqlite);
    assert.equal(rerunCount, DEFAULT_SKILLS.length);
    const afterSync = enabledSkillsFor(tenantId, "orchestrator");
    assert.equal(
      afterSync.some((s) => s.name === "grilling"),
      false,
      "enableDefaultSkillsForTenant respects explicitly disabled skill",
    );
    assert.equal(afterSync.length, DEFAULT_SKILLS.length - 1);

    // Explicitly empty allowlist ("[]") also stays empty when no new default skills are missing
    sqlite.prepare("UPDATE agents SET enabled_skills = '[]' WHERE key = 'orchestrator'").run();
    enableDefaultSkillsForTenant(sqlite);
    assert.equal(
      enabledSkillsFor(tenantId, "orchestrator").length,
      0,
      "enableDefaultSkillsForTenant keeps explicit empty allowlist when all defaults already exist",
    );

    // Malformed enabled_skills never throws on promptSkillsFor
    sqlite.prepare("UPDATE agents SET enabled_skills = '[1,2' WHERE key = 'orchestrator'").run();
    assert.deepEqual(promptSkillsFor(tenantId, "orchestrator"), { bodies: [], menu: [] });
  });

  // 4. Legacy tenant migration: "Money models" -> "Offer design" rename without duplicates + respects disabled rows
  await withScratchTenant(`default-skills-test-${Date.now()}-legacy`, async (tenantId) => {
    ensureAgents(tenantId);
    const sqlite = (getTenantDbById(tenantId) as unknown as { $client: import("better-sqlite3").Database }).$client;

    // Simulate a legacy tenant before 0017: has renamed "Money models" (with custom edits, ON)
    // and "grilling" (explicitly turned OFF), while the remaining default skills have not been seeded yet.
    sqlite.exec("DELETE FROM skills");
    const now = Date.now();
    const moneyRow = sqlite
      .prepare(
        "INSERT INTO skills (name, description, body, load_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
      )
      .get("Money models", "Legacy money models description", "CUSTOM OPERATOR OFFER BODY", "onDemand", now, now) as {
      id: number;
    };
    const grillingRow = sqlite
      .prepare(
        "INSERT INTO skills (name, description, body, load_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
      )
      .get("grilling", "Legacy grilling", "Grilling body", "onDemand", now, now) as { id: number };
    assert.equal(RENAMED_DEFAULT_SKILLS["Money models"], "Offer design");

    // Operator explicitly enabled ONLY Money models (so grilling is explicitly OFF)
    sqlite
      .prepare("UPDATE agents SET enabled_skills = ? WHERE key = 'orchestrator'")
      .run(JSON.stringify([moneyRow.id]));

    const syncedTotal = enableDefaultSkillsForTenant(sqlite);
    assert.equal(syncedTotal, DEFAULT_SKILLS.length);

    const allRows = listSkills(tenantId);
    assert.equal(allRows.length, DEFAULT_SKILLS.length, "no duplicate rows created when renaming legacy Money models");
    assert.equal(allRows.some((r) => r.name === "Money models"), false, "old name Money models is gone");
    const renamed = allRows.filter((r) => r.name === "Offer design");
    assert.equal(renamed.length, 1, "exactly one Offer design row exists");
    assert.equal(renamed[0].id, moneyRow.id, "Offer design kept legacy row id");
    assert.equal(renamed[0].body, "CUSTOM OPERATOR OFFER BODY", "operator edits preserved across rename");

    const enabled = enabledSkillsFor(tenantId, "orchestrator");
    assert.equal(enabled.some((s) => s.id === moneyRow.id && s.name === "Offer design"), true, "renamed Offer design stayed enabled");
    assert.equal(enabled.some((s) => s.id === grillingRow.id), false, "explicitly disabled grilling stayed OFF");
    assert.equal(
      enabled.length,
      DEFAULT_SKILLS.length - 1,
      "newly inserted defaults were enabled while explicitly disabled grilling stayed OFF",
    );

    // Re-running enableDefaultSkillsForTenant is completely idempotent
    enableDefaultSkillsForTenant(sqlite);
    assert.equal(listSkills(tenantId).length, DEFAULT_SKILLS.length, "second sync creates zero duplicates");
    assert.equal(
      enabledSkillsFor(tenantId, "orchestrator").some((s) => s.id === grillingRow.id),
      false,
      "second sync still respects disabled grilling",
    );
  });

  // 5. Fresh scratch tenant with WeakSet cache always seeds automatically without cross-test pollution
  await withScratchTenant(`default-skills-test-${Date.now()}-fresh`, async (tenantId) => {
    ensureAgents(tenantId);
    const { bodies, menu } = promptSkillsFor(tenantId, "orchestrator");
    assert.equal(bodies.length, 1, "fresh scratch tenant seeds always-on skill");
    assert.equal(menu.length, DEFAULT_SKILLS.length - 1, "fresh scratch tenant seeds all on-demand skills");
  });

  // 6. Single sandbox skills manifest matches SANDBOX_SKILLS 1-to-1 with valid paths
  const manifestPath = path.resolve(process.cwd(), "src", "lib", "sandbox", "skills-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
    version: number;
    searchRoots: string[];
    skills: Array<{
      name: string;
      path: string;
      source: string;
      category: string;
      summary: string;
      whenToUse: string;
    }>;
  };
  assert.equal(manifest.skills.length, 24, "manifest lists all 24 sandbox skills");
  assert.equal(SANDBOX_SKILLS.length, manifest.skills.length, "SANDBOX_SKILLS length matches manifest");
  const seenSandbox = new Set<string>();
  for (let i = 0; i < manifest.skills.length; i++) {
    const m = manifest.skills[i];
    const c = SANDBOX_SKILLS[i];
    assert.ok(!seenSandbox.has(m.name), `unique sandbox skill name: ${m.name}`);
    seenSandbox.add(m.name);
    assert.equal(c.name, m.name, `SANDBOX_SKILLS[${i}].name matches manifest`);
    assert.equal(c.path, m.path, `SANDBOX_SKILLS[${i}].path matches manifest`);
    assert.equal(m.path, `/skills/${m.name}/SKILL.md`, `valid /skills/<name>/SKILL.md path for ${m.name}`);
    assert.ok(m.source.trim().length > 0, `non-empty source for ${m.name}`);
    assert.equal(c.category, m.category, `SANDBOX_SKILLS[${i}].category matches manifest`);
    assert.equal(c.summary, m.summary, `SANDBOX_SKILLS[${i}].summary matches manifest`);
    assert.equal(c.whenToUse, m.whenToUse, `SANDBOX_SKILLS[${i}].whenToUse matches manifest`);
  }

  console.log("defaultSkills tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
