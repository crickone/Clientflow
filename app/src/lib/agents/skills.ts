import "server-only";

import type { Database as BetterSqlite3 } from "better-sqlite3";
import { asc, eq } from "drizzle-orm";

import { getTenantDbById } from "@/lib/db/tenant";
import { syncDefaultSkillsOnSqlite } from "@/lib/db/migrations";
import * as schema from "@/lib/db/schema";
import {
  MAX_SKILL_BODY,
  MAX_SKILL_DESCRIPTION,
  MAX_SKILL_NAME,
  parseEnabledSkills,
  parseLoadMode,
  serialiseEnabledSkills,
  type SkillLoadMode,
  type SkillToggle,
} from "./skills.parse";

export type { SkillToggle, SkillLoadMode };
export {
  MAX_SKILL_BODY,
  MAX_SKILL_DESCRIPTION,
  MAX_SKILL_NAME,
  parseEnabledSkills,
  serialiseEnabledSkills,
};

export interface Skill {
  id: number;
  name: string;
  description: string;
  body: string;
  loadMode: SkillLoadMode;
  updatedAt: Date;
}

/**
 * Per-connection cache of tenant SQLite handles whose default skills +
 * orchestrator allowlist have already been synced in this process.
 *
 * Keyed on the underlying `BetterSqlite3` instance via a `WeakSet`, so:
 * - repeated reads / chat turns on a tenant DB skip seeding scans entirely,
 * - closed/evicted handles are GC'd automatically with zero memory leaks, and
 * - every fresh scratch tenant DB in tests gets a new handle and always seeds.
 */
let seededConnections = new WeakSet<BetterSqlite3>();

/**
 * Invalidate the default-skills seeding cache (primarily for tests that mutate
 * SQLite rows directly and want to re-trigger seeding on the same handle).
 */
export function resetDefaultSkillsCache(sqlite?: BetterSqlite3): void {
  if (sqlite) {
    seededConnections.delete(sqlite);
  } else {
    seededConnections = new WeakSet<BetterSqlite3>();
  }
}

function rawSqliteOf(db: ReturnType<typeof getTenantDbById>): BetterSqlite3 {
  return (db as unknown as { $client: BetterSqlite3 }).$client;
}

/**
 * Ensure this tenant has the built-in skills (via the single shared sync in
 * `@/lib/db/migrations`), at most once per SQLite connection once the
 * orchestrator row exists.
 */
function ensureDefaultSkills(tenantId: number): BetterSqlite3 {
  const db = getTenantDbById(tenantId);
  const sqlite = rawSqliteOf(db);
  if (seededConnections.has(sqlite)) return sqlite;
  const result = syncDefaultSkillsOnSqlite(sqlite);
  if (result.orchestratorSynced) {
    seededConnections.add(sqlite);
  }
  return sqlite;
}

/** Every skill the tenant has, name-ordered for a stable list. */
export function listSkills(tenantId: number): Skill[] {
  ensureDefaultSkills(tenantId);
  const db = getTenantDbById(tenantId);
  return db
    .select()
    .from(schema.skills)
    .orderBy(asc(schema.skills.name))
    .all()
    .map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      body: r.body,
      loadMode: parseLoadMode(r.loadMode),
      updatedAt: r.updatedAt,
    }));
}

export function createSkill(
  tenantId: number,
  input: { name: string; description: string; body: string; loadMode?: SkillLoadMode },
): number {
  const db = getTenantDbById(tenantId);
  const now = new Date();
  const row = db
    .insert(schema.skills)
    .values({
      name: input.name.trim().slice(0, MAX_SKILL_NAME),
      description: input.description.trim().slice(0, MAX_SKILL_DESCRIPTION),
      body: input.body.slice(0, MAX_SKILL_BODY),
      loadMode: input.loadMode ?? "always",
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: schema.skills.id })
    .get();
  return row.id;
}

export function updateSkill(
  tenantId: number,
  id: number,
  input: { name: string; description: string; body: string; loadMode?: SkillLoadMode },
): void {
  const db = getTenantDbById(tenantId);
  db.update(schema.skills)
    .set({
      name: input.name.trim().slice(0, MAX_SKILL_NAME),
      description: input.description.trim().slice(0, MAX_SKILL_DESCRIPTION),
      body: input.body.slice(0, MAX_SKILL_BODY),
      ...(input.loadMode ? { loadMode: input.loadMode } : {}),
      updatedAt: new Date(),
    })
    .where(eq(schema.skills.id, id))
    .run();
}

/**
 * Delete a skill, and take it off every agent that had it on.
 *
 * The allowlist is ids in a JSON column with no foreign key behind it, so
 * without this second step a deleted skill leaves a dead id on each agent --
 * harmless while it is only skipped at compose time, and a live one again the
 * day an autoincrement reuses the number.
 */
export function deleteSkill(tenantId: number, id: number): void {
  const db = getTenantDbById(tenantId);
  db.delete(schema.skills).where(eq(schema.skills.id, id)).run();
  for (const agent of db.select().from(schema.agents).all()) {
    const ids = parseEnabledSkills(agent.enabledSkills);
    if (!ids.includes(id)) continue;
    db.update(schema.agents)
      .set({ enabledSkills: serialiseEnabledSkills(ids.filter((n) => n !== id)) })
      .where(eq(schema.agents.key, agent.key))
      .run();
  }
}

/** The tenant's skills, each marked on or off for this agent. */
export function skillTogglesFor(tenantId: number, agentKey: string): SkillToggle[] {
  const all = listSkills(tenantId);
  const db = getTenantDbById(tenantId);
  const agent = db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.key, agentKey))
    .get();
  const on = new Set(parseEnabledSkills(agent?.enabledSkills));
  return all.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    enabled: on.has(s.id),
    size: s.body.length,
    loadMode: s.loadMode,
  }));
}

export function setAgentSkills(tenantId: number, agentKey: string, ids: number[]): void {
  const db = getTenantDbById(tenantId);
  // Only ids that exist. A stale one from a form posted before a delete would
  // otherwise be written straight back onto the agent.
  const real = new Set(listSkills(tenantId).map((s) => s.id));
  db.update(schema.agents)
    .set({ enabledSkills: serialiseEnabledSkills(ids.filter((n) => real.has(n))) })
    .where(eq(schema.agents.key, agentKey))
    .run();
}

export interface PromptSkills {
  bodies: { name: string; body: string }[];
  menu: { name: string; description: string }[];
}

/**
 * Every skill switched on for this agent, whatever its load mode, fetched in a
 * single SQLite query.
 *
 * TOTAL on malformed `agents.enabled_skills`: `json_valid` + `json_type` guard
 * the `json_each` join so bad/null JSON produces [] instead of throwing while
 * composing a system prompt. Empty bodies are skipped so the model never gets
 * an empty heading to interpret.
 */
export function enabledSkillsFor(tenantId: number, agentKey: string): Skill[] {
  const sqlite = ensureDefaultSkills(tenantId);
  const rows = sqlite
    .prepare(
      `SELECT DISTINCT
         s.id AS id,
         s.name AS name,
         s.description AS description,
         s.body AS body,
         s.load_mode AS loadMode,
         s.updated_at AS updatedAt
       FROM agents a
       JOIN json_each(
         CASE
           WHEN json_valid(a.enabled_skills) AND json_type(a.enabled_skills) = 'array'
             THEN a.enabled_skills
           ELSE '[]'
         END
       ) je
       JOIN skills s ON je.type = 'integer' AND je.value > 0 AND je.value = s.id
       WHERE a.key = ?
       ORDER BY s.name ASC`,
    )
    .all(agentKey) as Array<{
    id: number;
    name: string;
    description: string;
    body: string;
    loadMode: string | null;
    updatedAt: number;
  }>;

  const out: Skill[] = [];
  for (const r of rows) {
    if (!r.body.trim()) continue;
    out.push({
      id: r.id,
      name: r.name,
      description: r.description,
      body: r.body,
      loadMode: parseLoadMode(r.loadMode),
      updatedAt: new Date(r.updatedAt),
    });
  }
  return out;
}

/**
 * Both prompt layers for an agent — always-injected bodies and the on-demand
 * menu — loaded in a single query and split in memory.
 */
export function promptSkillsFor(tenantId: number, agentKey: string): PromptSkills {
  const bodies: { name: string; body: string }[] = [];
  const menu: { name: string; description: string }[] = [];
  for (const s of enabledSkillsFor(tenantId, agentKey)) {
    if (s.loadMode === "always") {
      bodies.push({ name: s.name, body: s.body.trim() });
    } else {
      menu.push({ name: s.name, description: s.description });
    }
  }
  return { bodies, menu };
}

/**
 * The bodies of the skills this agent is given, in the order the operator sees
 * them, ready to drop into a system prompt.
 *
 * Empty skills are skipped: a named skill with nothing in it is a heading the
 * model would have to interpret, which is worse than its absence.
 */
export function skillBodiesFor(tenantId: number, agentKey: string): { name: string; body: string }[] {
  return promptSkillsFor(tenantId, agentKey).bodies;
}

/**
 * The on-demand skills, as the menu that goes in the system prompt.
 *
 * Names and descriptions only -- a few dozen tokens each against the
 * thousands a body costs. The agent reads this list and calls load_skill when
 * a job actually needs one.
 */
export function skillMenuFor(tenantId: number, agentKey: string): { name: string; description: string }[] {
  return promptSkillsFor(tenantId, agentKey).menu;
}

/** One skill's body by name, for the load_skill tool. Case-insensitive
 *  because the model is quoting a name it read, not an identifier. */
export function skillBodyByName(tenantId: number, agentKey: string, name: string): Skill | null {
  const wanted = name.trim().toLowerCase();
  return (
    enabledSkillsFor(tenantId, agentKey).find((s) => s.name.toLowerCase() === wanted) ?? null
  );
}
