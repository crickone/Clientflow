// Run: npm test -- src/lib/db/migrations/gymOverviewReset.test.ts
//
// 0014 moves a gym business's saved Overview tabs onto the 2026-12 gym
// Overview, once, against a real scratch tenant DB (openTenantDb: the full
// tenant schema, then the migration runner, as any tenant open):
//   1. a clinic business is left alone;
//   2. a gym business (venue_type gym, or scheduling_mode timetable): every
//      Overview row (own and team default) gets the new order, extras the
//      business added are kept at the end, replaced widgets are dropped,
//      other tabs are untouched;
//   3. an explicit scheduling_mode appointments wins over venue_type gym;
//   4. running it again changes nothing, and it is recorded once.
import assert from "node:assert/strict";
import type { Database as BetterSqlite3 } from "better-sqlite3";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../control") as typeof import("../control");
  const { openTenantDb } = requireLocal("../tenant") as typeof import("../tenant");
  const { TENANT_MIGRATIONS, runMigrations, resolveSchedulingModeRaw } = requireLocal("./index") as typeof import("./index");
  const { presetWidgets } = requireLocal("../../dashboard/presets") as typeof import("../../dashboard/presets");

  const ID = "0014-gym-overview-reset";
  const migration = TENANT_MIGRATIONS.find((m) => m.id === ID);
  assert.ok(migration, `${ID} is in TENANT_MIGRATIONS`);
  assert.ok(
    TENANT_MIGRATIONS.findIndex((m) => m.id === ID) > TENANT_MIGRATIONS.findIndex((m) => m.id === "0013-receipts-backfill"),
    "it runs after every earlier tenant migration",
  );

  const slug = "gym-overview-reset-test";
  const dbFile = `tenants/${slug}/${slug}.db`;
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Gym Overview Reset Test", dbFile) as { id: number };
  let sqlite: BetterSqlite3 | undefined;
  const cleanup = () => {
    try {
      sqlite?.close();
    } catch {
      // best effort
    }
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    sqlite = openTenantDb(dbFile).sqlite;
    const db = sqlite;
    // A fresh tenant has no settings: the open already ran 0014 as a no-op.
    assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = ?").get(ID), "recorded on open");

    const oldGym = [
      { key: "overview.activeMembers", size: "S" },
      { key: "overview.mrr", size: "S" },
      { key: "overview.classesThisWeek", size: "S" },
      { key: "overview.attendance", size: "S" },
      { key: "overview.needsYou", size: "L" },
      { key: "overview.newLeads", size: "S" },
      { key: "overview.unreadMessages", size: "S" },
      { key: "overview.pipelineSnapshot", size: "M" },
      { key: "overview.todaysClasses", size: "L" },
      { key: "overview.recentActivity", size: "S" },
      { key: "overview.revenueTrend", size: "XL" },
      { key: "overview.upcomingPosts", size: "M" },
    ];
    // What a business had added: two real widgets (one with a range) and a key the catalog dropped.
    const added = [
      { key: "classes.noShows", size: "S" },
      { key: "overview.needsAttention", size: "L" },
      { key: "finance.churn", size: "S", range: "90d" },
    ];
    const ownOverview = [...oldGym.slice(0, 6), added[0], ...oldGym.slice(6), added[1], added[2]];
    const classesTab = [{ key: "classes.avgFill", size: "S" }, { key: "overview.mrr", size: "S" }];

    const seed = (settings: Record<string, string>) => {
      db.exec("DELETE FROM dashboards; DELETE FROM settings WHERE key IN ('venue_type', 'scheduling_mode');");
      for (const [k, v] of Object.entries(settings)) db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(k, JSON.stringify(v));
      const ins = db.prepare("INSERT INTO dashboards (user_id, name, preset_key, position, range, widgets) VALUES (?, ?, ?, ?, '30d', ?)");
      ins.run(7, "Overview", "overview", 0, JSON.stringify(ownOverview));
      ins.run(7, "Classes", "classes", 1, JSON.stringify(classesTab));
      ins.run(7, "Mine", null, 2, JSON.stringify(oldGym.slice(0, 2)));
      ins.run(null, "Front", "overview", 0, JSON.stringify(oldGym));
      ins.run(8, "Overview", "overview", 0, "not json");
    };
    const rows = () =>
      (db.prepare("SELECT user_id AS userId, name, widgets FROM dashboards ORDER BY id").all() as { userId: number | null; name: string; widgets: string }[]).map(
        (r) => ({ ...r, widgets: (() => { try { return JSON.parse(r.widgets); } catch { return r.widgets; } })() }),
      );
    const rerun = () => {
      db.prepare("DELETE FROM schema_migrations WHERE id = ?").run(ID);
      runMigrations(db, TENANT_MIGRATIONS);
    };

    // 1: clinic business, untouched.
    seed({ venue_type: "clinic" });
    const before = rows();
    rerun();
    assert.deepEqual(rows(), before, "a clinic business is left alone");
    seed({});
    rerun();
    assert.deepEqual(rows(), before, "no venue set means clinic: left alone");

    // 3: scheduling_mode appointments wins over venue_type gym.
    seed({ venue_type: "gym", scheduling_mode: "appointments" });
    assert.equal(resolveSchedulingModeRaw(db), "appointments");
    rerun();
    assert.deepEqual(rows(), before, "a gym-type business on appointments is left alone");

    // 2: gym business.
    const preset = presetWidgets("overview", "gym")!;
    const gymSettings: Record<string, string>[] = [{ venue_type: "gym" }, { venue_type: "clinic", scheduling_mode: "timetable" }];
    for (const settings of gymSettings) {
      seed(settings);
      assert.equal(resolveSchedulingModeRaw(db), "timetable");
      rerun();
      const after = rows();
      assert.deepEqual(after[0].widgets, [...preset, added[0], added[2]], "own Overview: new order, extras kept at the end, retired key dropped");
      assert.deepEqual(after[0].widgets.slice(0, 3).map((w: { key: string }) => w.key), [
        "overview.todaysClasses",
        "overview.attention",
        "overview.thisMonth",
      ]);
      for (const gone of ["overview.activeMembers", "overview.mrr", "overview.attendance", "overview.needsYou"]) {
        assert.ok(!after[0].widgets.some((w: { key: string }) => w.key === gone), `${gone} is not shown twice`);
      }
      assert.deepEqual(after[1].widgets, classesTab, "another tab is untouched");
      assert.deepEqual(after[2].widgets, oldGym.slice(0, 2), "a blank tab is untouched");
      assert.deepEqual(after[3].widgets, preset, "the team default Overview is moved too");
      assert.deepEqual(after[4].widgets, preset, "an unreadable Overview gets the new preset");

      // 4: idempotent.
      rerun();
      assert.deepEqual(rows(), after, "running it again changes nothing");
      const recorded = db.prepare("SELECT count(*) AS n FROM schema_migrations WHERE id = ?").get(ID) as { n: number };
      assert.equal(recorded.n, 1);
    }

    console.log("gymOverviewReset.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
