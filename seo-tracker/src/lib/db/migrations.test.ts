import assert from "node:assert/strict";
import { openDatabase } from "./client";
import { DEFAULT_SETTINGS, runMigrations } from "./migrations";

const db = openDatabase(":memory:");

const tables = (
  db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as Array<{ name: string }>
).map((row) => row.name);

const expectedTables = [
  "app_settings",
  "businesses",
  "check_run_errors",
  "check_runs",
  "competitors",
  "keywords",
  "rank_history",
  "research_clusters",
  "research_keywords",
  "research_sessions",
  "scheduler_locks",
  "schema_migrations",
  "serp_snapshots",
  "share_links",
];

assert.deepEqual(tables, expectedTables, "all schema tables should exist");

// Idempotency check
runMigrations(db);
const migrationCount = (
  db.prepare("SELECT COUNT(*) as c FROM schema_migrations").get() as {
    c: number;
  }
).c;
assert.equal(migrationCount, 2, "migrations should run once idempotently");

// Default settings seeded
const settings = db
  .prepare("SELECT key, value FROM app_settings")
  .all() as Array<{ key: string; value: string }>;
const settingsMap = Object.fromEntries(settings.map((s) => [s.key, s.value]));
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  assert.equal(settingsMap[k], v, `default setting ${k} should be seeded`);
}

// Cascade delete check: deleting a business removes its keywords and competitors
const now = new Date().toISOString();
const bizId = Number(
  db
    .prepare(
      `INSERT INTO businesses (name, domain, normalized_domain, default_location, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run("Test Clinic", "example.ie", "example.ie", "Clonmel, Ireland", now, now)
    .lastInsertRowid,
);

db.prepare(
  `INSERT INTO keywords (business_id, term, location, created_at) VALUES (?, ?, ?, ?)`,
).run(bizId, "hbot clonmel", "Clonmel, Ireland", now);

db.prepare(
  `INSERT INTO competitors (business_id, name, domain, normalized_domain, created_at) VALUES (?, ?, ?, ?, ?)`,
).run(bizId, "Rival Clinic", "rival.ie", "rival.ie", now);

// Duplicate keyword rejected by UNIQUE constraint
assert.throws(() => {
  db.prepare(
    `INSERT INTO keywords (business_id, term, location, created_at) VALUES (?, ?, ?, ?)`,
  ).run(bizId, "hbot clonmel", "Clonmel, Ireland", now);
});

db.prepare("DELETE FROM businesses WHERE id = ?").run(bizId);

const kwRemaining = (
  db.prepare("SELECT COUNT(*) as c FROM keywords").get() as { c: number }
).c;
const compRemaining = (
  db.prepare("SELECT COUNT(*) as c FROM competitors").get() as { c: number }
).c;
assert.equal(kwRemaining, 0, "deleting business cascades keywords");
assert.equal(compRemaining, 0, "deleting business cascades competitors");

db.close();
console.log("migrations.test.ts passed");
