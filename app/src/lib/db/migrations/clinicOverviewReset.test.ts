// Run: npm test -- src/lib/db/migrations/clinicOverviewReset.test.ts
//
// 0015 moves a clinic business's saved Overview tabs onto the 2026-12 clinic
// Overview, once, against real scratch tenant DBs (openTenantDb: the full
// tenant schema, then the migration runner, as any tenant open):
//   1. a gym business (venue_type gym, or scheduling_mode timetable) is left
//      alone, tabs and visibility settings both;
//   2. a clinic business (no venue set, venue_type clinic, or a gym-type
//      business on appointments): every Overview row (own and team default)
//      gets the new order, extras the business added are kept at the end,
//      the money tile and Needs you are dropped, other tabs are untouched;
//   3. a staff visibility choice for the money tile is copied to the Today
//      strip, and one already made for the strip is kept;
//   4. running it again changes nothing, and it is recorded once;
//   5. a second, separate gym tenant opened fresh is untouched.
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

  const ID = "0015-clinic-overview-reset";
  const migration = TENANT_MIGRATIONS.find((m) => m.id === ID);
  assert.ok(migration, `${ID} is in TENANT_MIGRATIONS`);
  assert.equal(TENANT_MIGRATIONS[TENANT_MIGRATIONS.length - 1].id, ID, "it runs after every earlier tenant migration");

  const slugs = ["clinic-overview-reset-test", "clinic-overview-reset-gym-test"];
  const opened: BetterSqlite3[] = [];
  const tenantIds: number[] = [];
  const open = (slug: string, name: string): BetterSqlite3 => {
    const dbFile = `tenants/${slug}/${slug}.db`;
    controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
    const t = controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, name, dbFile) as { id: number };
    tenantIds.push(t.id);
    const s = openTenantDb(dbFile).sqlite;
    opened.push(s);
    return s;
  };
  const cleanup = () => {
    for (const s of opened) {
      try {
        s.close();
      } catch {
        // best effort
      }
    }
    for (const id of tenantIds) controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(id);
    for (const slug of slugs) {
      try {
        fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
  };

  try {
    const db = open(slugs[0], "Clinic Overview Reset Test");
    // A fresh tenant has no settings (so it is a clinic) and no saved tabs: the open already ran 0015.
    assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = ?").get(ID), "recorded on open");

    const oldClinic = [
      { key: "overview.todaysSchedule", size: "L" },
      { key: "overview.money", size: "S" },
      { key: "overview.needsYou", size: "L" },
      { key: "overview.people", size: "S" },
      { key: "overview.revenueTrend", size: "XL" },
      { key: "overview.pipelineSnapshot", size: "M" },
      { key: "overview.upcomingPosts", size: "M" },
    ];
    // What a business had added: two real widgets (one with a range) and a key the catalog dropped.
    const added = [
      { key: "frontdesk.noShowRate", size: "S" },
      { key: "overview.needsAttention", size: "L" },
      { key: "finance.churn", size: "S", range: "90d" },
    ];
    const ownOverview = [...oldClinic.slice(0, 3), added[0], ...oldClinic.slice(3), added[1], added[2]];
    const frontDesk = [{ key: "overview.todaysBookings", size: "S" }, { key: "overview.money", size: "S" }];
    const VIS = "dashboard_widget_visibility";

    const seed = (settings: Record<string, unknown>) => {
      db.exec(`DELETE FROM dashboards; DELETE FROM settings WHERE key IN ('venue_type', 'scheduling_mode', '${VIS}');`);
      for (const [k, v] of Object.entries(settings)) db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(k, JSON.stringify(v));
      const ins = db.prepare("INSERT INTO dashboards (user_id, name, preset_key, position, range, widgets) VALUES (?, ?, ?, ?, '30d', ?)");
      ins.run(7, "Overview", "overview", 0, JSON.stringify(ownOverview));
      ins.run(7, "Front desk", "frontdesk", 1, JSON.stringify(frontDesk));
      ins.run(7, "Mine", null, 2, JSON.stringify(oldClinic.slice(0, 2)));
      ins.run(null, "Front", "overview", 0, JSON.stringify(oldClinic));
      ins.run(8, "Overview", "overview", 0, "not json");
    };
    const rows = () =>
      (db.prepare("SELECT user_id AS userId, name, widgets FROM dashboards ORDER BY id").all() as { userId: number | null; name: string; widgets: string }[]).map(
        (r) => ({ ...r, widgets: (() => { try { return JSON.parse(r.widgets); } catch { return r.widgets; } })() }),
      );
    const visibility = () => {
      const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(VIS) as { value: string } | undefined;
      return row ? JSON.parse(row.value) : undefined;
    };
    const rerun = () => {
      db.prepare("DELETE FROM schema_migrations WHERE id = ?").run(ID);
      runMigrations(db, TENANT_MIGRATIONS);
    };

    // 1: gym businesses, untouched.
    for (const settings of [{ venue_type: "gym" }, { venue_type: "clinic", scheduling_mode: "timetable" }]) {
      seed({ ...settings, [VIS]: { "overview.money": true } });
      assert.equal(resolveSchedulingModeRaw(db), "timetable");
      const before = rows();
      rerun();
      assert.deepEqual(rows(), before, "a timetable-mode business is left alone");
      assert.deepEqual(visibility(), { "overview.money": true }, "its visibility settings too");
    }

    // 2: clinic businesses.
    const preset = presetWidgets("overview", "clinic")!;
    const clinicSettings: Record<string, unknown>[] = [{}, { venue_type: "clinic" }, { venue_type: "gym", scheduling_mode: "appointments" }];
    for (const settings of clinicSettings) {
      seed(settings);
      assert.equal(resolveSchedulingModeRaw(db), "appointments");
      rerun();
      const after = rows();
      assert.deepEqual(after[0].widgets, [...preset, added[0], added[2]], "own Overview: new order, extras kept at the end, retired key dropped");
      assert.deepEqual(after[0].widgets.slice(0, 3).map((w: { key: string }) => w.key), [
        "overview.todaysSchedule",
        "overview.attention",
        "overview.moneyToday",
      ]);
      for (const gone of ["overview.money", "overview.needsYou"]) {
        assert.ok(!after[0].widgets.some((w: { key: string }) => w.key === gone), `${gone} is not shown twice`);
      }
      for (const kept of ["overview.people", "overview.revenueTrend", "overview.pipelineSnapshot", "overview.upcomingPosts"]) {
        assert.ok(after[0].widgets.some((w: { key: string }) => w.key === kept), `${kept} is kept`);
      }
      assert.deepEqual(after[1].widgets, frontDesk, "another tab is untouched, even one holding the money tile");
      assert.deepEqual(after[2].widgets, oldClinic.slice(0, 2), "a blank tab is untouched");
      assert.deepEqual(after[3].widgets, preset, "the team default Overview is moved too");
      assert.deepEqual(after[4].widgets, preset, "an unreadable Overview gets the new preset");
      assert.equal(visibility(), undefined, "no visibility choices: none are made up");

      // 4: idempotent.
      rerun();
      assert.deepEqual(rows(), after, "running it again changes nothing");
      const recorded = db.prepare("SELECT count(*) AS n FROM schema_migrations WHERE id = ?").get(ID) as { n: number };
      assert.equal(recorded.n, 1);
    }

    // 3: the money tile's staff choice follows the figures onto the strip.
    seed({ venue_type: "clinic", [VIS]: { "overview.money": true, "overview.people": false } });
    rerun();
    assert.deepEqual(visibility(), { "overview.money": true, "overview.people": false, "overview.moneyToday": true }, "shown to staff: still shown");
    seed({ venue_type: "clinic", [VIS]: { "overview.money": false } });
    rerun();
    assert.deepEqual(visibility(), { "overview.money": false, "overview.moneyToday": false }, "hidden from staff: still hidden");
    seed({ venue_type: "clinic", [VIS]: { "overview.money": true, "overview.moneyToday": false } });
    rerun();
    assert.deepEqual(visibility(), { "overview.money": true, "overview.moneyToday": false }, "a choice already made for the strip is kept");
    rerun();
    assert.deepEqual(visibility(), { "overview.money": true, "overview.moneyToday": false }, "idempotent");
    seed({ venue_type: "clinic", [VIS]: { "overview.people": true } });
    rerun();
    assert.deepEqual(visibility(), { "overview.people": true }, "no choice for the money tile: nothing added");

    // 5: a separate gym tenant, set up before 0015 runs on it, is untouched.
    const gymDb = open(slugs[1], "Clinic Overview Reset Gym Test");
    gymDb.prepare("DELETE FROM schema_migrations WHERE id = ?").run(ID);
    gymDb.prepare("INSERT INTO settings (key, value) VALUES ('venue_type', ?)").run(JSON.stringify("gym"));
    const gymOverview = JSON.stringify(presetWidgets("overview", "gym"));
    gymDb.prepare("INSERT INTO dashboards (user_id, name, preset_key, position, range, widgets) VALUES (7, 'Overview', 'overview', 0, '30d', ?)").run(gymOverview);
    runMigrations(gymDb, TENANT_MIGRATIONS);
    const gymRow = gymDb.prepare("SELECT widgets FROM dashboards").get() as { widgets: string };
    assert.equal(gymRow.widgets, gymOverview, "the gym tenant's Overview is unchanged");
    assert.ok(gymDb.prepare("SELECT 1 FROM schema_migrations WHERE id = ?").get(ID), "and 0015 is recorded there as done");

    console.log("clinicOverviewReset.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
