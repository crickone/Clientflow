// Run: npm test -- src/lib/db/schemaParity.test.ts
//
// Tenant schema parity (stage 1 of the Tenant schema bootstrap deepening).
//
// A tenant table is declared twice: once as hand-written DDL in
// ensureTenantTables (./tenant.ts), which is what every business's database
// actually gets at boot, and once as a Drizzle table in ./schema.ts, which is
// what every query is typed and built against. Nothing else checks that the
// two agree. A column in schema.ts that the bootstrap never creates is a
// "no such column" on every select of that table, on a live business.
//
// This test opens a scratch database through the real boot path (openTenantDb:
// pragmas, ensureTenantTables, the migration runner, the receipts heal) and
// compares every table and column with Drizzle's table config: table names,
// column names, declared type, NOT NULL, and whether each side has a default
// (and, for plain literal defaults, the value). Every mismatch is printed, so a
// failure says exactly which column to add where.
//
// The allow-lists below are the known, deliberate differences. Each entry says
// why it is allowed; an entry that stops being true fails the test too, so the
// lists cannot quietly go stale.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Database as BetterSqlite3 } from "better-sqlite3";

// tenant.ts imports React's server-only `cache`; under the runner's
// --conditions=react-server that entry throws on load. Same shim as
// tenant.test.ts, installed before tenant.ts is required.
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

const { is, SQL } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
const { SQLiteTable, getTableConfig, sqliteTable, integer, text, real } =
  requireLocal("drizzle-orm/sqlite-core") as typeof import("drizzle-orm/sqlite-core");
type AnySQLiteTable = import("drizzle-orm/sqlite-core").SQLiteTable;

// ── Known differences ───────────────────────────────────────────────────────

/**
 * Tables in schema.ts that live in the CONTROL database (control.ts
 * ensureControlTables), not in a business's own database. schema.ts holds both
 * planes in one file.
 */
const CONTROL_PLANE_TABLES = new Set([
  "api_keys",
  "auth_sessions",
  "client_credentials",
  "client_password_resets",
  "client_sessions",
  "email_credit_ledger",
  "form_share_links",
  "gmail_connections",
  "google_business_connections",
  "imap_connections",
  "memberships",
  "platform_audit",
  "site_domains",
  "stripe_connections",
  "tenants",
  "user_invites",
  "user_password_resets",
  "users",
  "wearable_connections",
]);

/** Tables the bootstrap creates that schema.ts deliberately does not declare. */
const TENANT_TABLES_NOT_IN_SCHEMA: Record<string, string> = {
  schema_migrations: "the migration runner's own ledger (migrations/index.ts)",
  voice_calls: "read and written with raw SQL only (lib/voice/calls.ts)",
  voice_call_queue: "read and written with raw SQL only (lib/voice/queue.ts)",
  post_ideas: "read and written with raw SQL only (lib/content-studio/ideaLibrary.ts)",
  post_idea_seen: "read and written with raw SQL only (lib/content-studio/ideaLibrary.ts)",
  image_designs:
    "dead since 48b67e97 removed its code; kept because the bootstrap never drops a table that may hold data",
};

/** Column-level differences that are known and harmless. Key: "table.column kind". */
const KNOWN_COLUMN_DIFFERENCES: Record<string, string> = {
  "skills.created_at default":
    "the DB defaults it to now; schema.ts has no default, so every Drizzle insert must pass it (lib/agents/skills.ts does)",
  "skills.updated_at default": "same as skills.created_at",
};

// ── The comparison (pure: a database handle and a list of Drizzle tables) ──

type MismatchKind =
  | "missing-table"
  | "extra-table"
  | "missing-column"
  | "extra-column"
  | "type"
  | "nullability"
  | "default";

interface Mismatch {
  kind: MismatchKind;
  table: string;
  column?: string;
  detail: string;
}

interface DbColumn {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

function readDbTables(sqlite: BetterSqlite3): Map<string, DbColumn[]> {
  const out = new Map<string, DbColumn[]>();
  const names = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  for (const { name } of names) {
    out.set(name, sqlite.prepare(`PRAGMA table_info("${name}")`).all() as DbColumn[]);
  }
  return out;
}

/** The SQL text SQLite would store for a plain literal default, or null when not comparable. */
function literalDefaultSql(value: unknown): string | null {
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  return null;
}

function sameDefault(schemaSql: string, dbSql: string): boolean {
  const unwrap = (s: string) => s.trim().replace(/^\((.*)\)$/s, "$1").trim();
  const a = unwrap(schemaSql);
  const b = unwrap(dbSql);
  if (a === b) return true;
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

function compareSchema(
  sqlite: BetterSqlite3,
  tables: AnySQLiteTable[],
  opts: { notInDb: Set<string>; notInSchema: Set<string> },
): Mismatch[] {
  const db = readDbTables(sqlite);
  const out: Mismatch[] = [];
  const declared = new Set<string>();

  for (const table of tables) {
    const cfg = getTableConfig(table);
    declared.add(cfg.name);
    if (opts.notInDb.has(cfg.name)) continue;
    const dbCols = db.get(cfg.name);
    if (!dbCols) {
      out.push({ kind: "missing-table", table: cfg.name, detail: "declared in schema.ts, not created at boot" });
      continue;
    }
    const byName = new Map(dbCols.map((c) => [c.name, c]));
    // A single-column INTEGER PRIMARY KEY is the rowid: never NULL, though
    // PRAGMA table_info reports notnull = 0 for it.
    const pkCount = dbCols.filter((c) => c.pk > 0).length;

    for (const col of cfg.columns) {
      const d = byName.get(col.name);
      if (!d) {
        out.push({
          kind: "missing-column",
          table: cfg.name,
          column: col.name,
          detail: `schema.ts ${col.getSQLType()}${col.notNull ? " NOT NULL" : ""}, not created at boot`,
        });
        continue;
      }
      byName.delete(col.name);

      const schemaType = col.getSQLType().toLowerCase();
      const dbType = d.type.toLowerCase();
      if (schemaType !== dbType) {
        out.push({ kind: "type", table: cfg.name, column: col.name, detail: `schema.ts ${schemaType}, db ${dbType}` });
      }

      const dbNotNull = d.notnull === 1 || (d.pk === 1 && pkCount === 1);
      if (col.notNull !== dbNotNull) {
        out.push({
          kind: "nullability",
          table: cfg.name,
          column: col.name,
          detail: `schema.ts ${col.notNull ? "NOT NULL" : "nullable"}, db ${dbNotNull ? "NOT NULL" : "nullable"}`,
        });
      }

      if (d.pk > 0) continue; // key defaults (autoincrement) are not comparable
      const dbDefault = d.dflt_value === null || d.dflt_value.toUpperCase() === "NULL" ? null : d.dflt_value;
      const sqlDefault = col.default; // a SQL-level default: Drizzle sends it on insert
      const hasAnyDefault = sqlDefault !== undefined || col.defaultFn !== undefined || col.onUpdateFn !== undefined;
      if (dbDefault !== null && !hasAnyDefault) {
        out.push({
          kind: "default",
          table: cfg.name,
          column: col.name,
          detail: `db defaults to ${dbDefault}, schema.ts has none (a Drizzle insert without it writes NULL)`,
        });
      } else if (dbDefault === null && sqlDefault !== undefined) {
        out.push({
          kind: "default",
          table: cfg.name,
          column: col.name,
          detail: "schema.ts has a default, db has none (a raw-SQL insert without it differs)",
        });
      } else if (dbDefault !== null && sqlDefault !== undefined && !is(sqlDefault, SQL)) {
        const expected = literalDefaultSql(sqlDefault);
        if (expected !== null && !sameDefault(expected, dbDefault)) {
          out.push({
            kind: "default",
            table: cfg.name,
            column: col.name,
            detail: `schema.ts default ${expected}, db default ${dbDefault}`,
          });
        }
      }
    }

    for (const extra of byName.values()) {
      out.push({
        kind: "extra-column",
        table: cfg.name,
        column: extra.name,
        detail: `db ${extra.type}${extra.notnull ? " NOT NULL" : ""}, not declared in schema.ts`,
      });
    }
  }

  for (const name of db.keys()) {
    if (!declared.has(name) && !opts.notInSchema.has(name)) {
      out.push({ kind: "extra-table", table: name, detail: "created at boot, not declared in schema.ts" });
    }
  }
  return out;
}

const keyOf = (m: Mismatch) => (m.column ? `${m.table}.${m.column} ${m.kind}` : `${m.table} ${m.kind}`);
const show = (ms: Mismatch[]) => ms.map((m) => `  ${keyOf(m)}: ${m.detail}`).join("\n");

// ── 1. The comparison itself catches each kind of drift ────────────────────
// Without this, a comparison that silently returned [] would make the real
// check below pass for the wrong reason.
{
  const Database = requireLocal("better-sqlite3") as typeof import("better-sqlite3");
  const probe = sqliteTable("parity_probe", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull().default("x"),
    score: real("score"),
    flagged: integer("flagged", { mode: "boolean" }).notNull().default(false),
    onlyInSchema: text("only_in_schema"),
  });
  const twin = sqliteTable("parity_twin", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    label: text("label"),
  });

  const sqlite = new Database(":memory:");
  sqlite.exec(`
    CREATE TABLE parity_probe (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL DEFAULT 'y',
      score TEXT,
      flagged INTEGER DEFAULT 0,
      only_in_db TEXT
    );
    CREATE TABLE parity_twin (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT);
    CREATE TABLE parity_stray (id INTEGER PRIMARY KEY);
  `);
  const found = compareSchema(sqlite, [probe, twin], { notInDb: new Set(), notInSchema: new Set() });
  assert.deepEqual(
    found.map(keyOf).sort(),
    [
      "parity_probe.flagged nullability",
      "parity_probe.name default",
      "parity_probe.only_in_db extra-column",
      "parity_probe.only_in_schema missing-column",
      "parity_probe.score type",
      "parity_stray extra-table",
    ],
    `the comparison reports every planted difference and nothing else:\n${show(found)}`,
  );

  const empty = new Database(":memory:");
  const missing = compareSchema(empty, [twin], { notInDb: new Set(), notInSchema: new Set() });
  assert.deepEqual(missing.map(keyOf), ["parity_twin missing-table"], "a table never created is reported");
  sqlite.close();
  empty.close();
}

// ── 2. A fresh business database matches schema.ts ─────────────────────────
{
  const { openTenantDb, closeTenantConn } = requireLocal("./tenant") as typeof import("./tenant");
  const schema = requireLocal("./schema") as Record<string, unknown>;
  const allTables = Object.values(schema).filter((v): v is AnySQLiteTable => is(v, SQLiteTable));
  const allNames = new Set(allTables.map((t) => getTableConfig(t).name));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schema-parity-"));
  const dbFile = path.join(dir, "parity.db"); // absolute: openTenantDb uses it as-is
  try {
    // The real boot path: the same call every request makes for a business.
    const { sqlite } = openTenantDb(dbFile);

    const found = compareSchema(sqlite, allTables, {
      notInDb: CONTROL_PLANE_TABLES,
      notInSchema: new Set(Object.keys(TENANT_TABLES_NOT_IN_SCHEMA)),
    });
    const unexpected = found.filter((m) => !(keyOf(m) in KNOWN_COLUMN_DIFFERENCES));
    assert.equal(
      unexpected.length,
      0,
      `tenant database and schema.ts disagree. Add a missing column to ensureTenantTables ` +
        `(tenant.ts) the guarded way (PRAGMA table_info check, then ALTER TABLE ... ADD COLUMN ` +
        `with a default), or declare a column the code reads in schema.ts:\n${show(unexpected)}`,
    );

    // The allow-lists stay true: each entry still describes a real difference.
    const foundKeys = new Set(found.map(keyOf));
    for (const key of Object.keys(KNOWN_COLUMN_DIFFERENCES)) {
      assert.ok(foundKeys.has(key), `KNOWN_COLUMN_DIFFERENCES "${key}" no longer differs; remove the entry`);
    }
    const dbTables = readDbTables(sqlite);
    for (const name of Object.keys(TENANT_TABLES_NOT_IN_SCHEMA)) {
      assert.ok(dbTables.has(name), `TENANT_TABLES_NOT_IN_SCHEMA "${name}" is no longer created; remove the entry`);
      assert.ok(!allNames.has(name), `"${name}" is now declared in schema.ts; remove it from TENANT_TABLES_NOT_IN_SCHEMA`);
    }
    for (const name of CONTROL_PLANE_TABLES) {
      assert.ok(allNames.has(name), `CONTROL_PLANE_TABLES "${name}" is not declared in schema.ts; remove the entry`);
      assert.ok(!dbTables.has(name), `control-plane table "${name}" is also created in a business database`);
    }

    console.log(
      `db/schemaParity.test.ts: ${allNames.size - CONTROL_PLANE_TABLES.size} tenant tables match schema.ts`,
    );
  } finally {
    closeTenantConn(dbFile);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── 3. Every control-plane table and column exists in the control database ──
// Names only, and only schema.ts -> database: the control database here is
// whatever data/control.db this checkout has, which may carry columns an older
// build created. ensureControlTables still guarantees everything schema.ts
// names, so that direction holds on any copy.
{
  const { controlSqlite } = requireLocal("./control") as typeof import("./control");
  const schema = requireLocal("./schema") as Record<string, unknown>;
  const control = readDbTables(controlSqlite);
  const missing: string[] = [];
  for (const table of Object.values(schema)) {
    if (!is(table, SQLiteTable)) continue;
    const cfg = getTableConfig(table);
    if (!CONTROL_PLANE_TABLES.has(cfg.name)) continue;
    const cols = control.get(cfg.name);
    if (!cols) {
      missing.push(`${cfg.name} (table)`);
      continue;
    }
    const have = new Set(cols.map((c) => c.name));
    for (const col of cfg.columns) if (!have.has(col.name)) missing.push(`${cfg.name}.${col.name}`);
  }
  assert.deepEqual(missing, [], `control database is missing schema.ts tables or columns:\n  ${missing.join("\n  ")}`);
  console.log(`db/schemaParity.test.ts: ${CONTROL_PLANE_TABLES.size} control tables carry every schema.ts column`);
}
