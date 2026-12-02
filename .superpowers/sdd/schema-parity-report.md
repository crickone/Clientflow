# Tenant schema parity (Task B, stage 1 of the Tenant schema bootstrap)

Branch: `worktree-agent-a0ae90551ab3f1633` (from main 30f17e64)

## What was added

`app/src/lib/db/schemaParity.test.ts`, one new test file. No production code changed.

1. **Self-check of the comparison.** A tiny Drizzle table and a hand-written database with planted drift. The comparison must report exactly the six planted differences: missing column, extra column, type, nullability, default value, extra table. It must also report a table that was never created. This stops the real check from passing because the comparison returns nothing.
2. **Fresh business database against schema.ts.** Opens a scratch database through `openTenantDb` (absolute temp path, so no registry row is needed). That is the real boot path: pragmas, `ensureTenantTables`, `runMigrations(TENANT_MIGRATIONS)` and `healReceipts`. The test then compares every Drizzle table in schema.ts with `PRAGMA table_info`:
   - table names, both directions
   - column names, both directions
   - declared type (`getSQLType()` against the declared type, case-insensitive)
   - NOT NULL (a single-column INTEGER PRIMARY KEY counts as NOT NULL)
   - defaults: present on one side only, and for plain literal defaults (string, number, boolean) the value

   SQL-expression defaults (`sql\`(unixepoch() * 1000)\``) and `$defaultFn` are compared for presence only. Known differences sit in three allow-lists, each entry with a reason. A stale entry fails the test.
3. **Control plane, names only.** Every one of the 19 control-plane tables in schema.ts, and every column on them, exists in the control database. This direction only, because the control database is whatever `data/control.db` the checkout has, and an older local copy may carry extra columns.

A mutation check by hand (adding `fooBar: text("foo_bar")` to `skills` in schema.ts, then reverting) fails with:
`skills.foo_bar missing-column: schema.ts text, not created at boot`.

Coverage: 144 tenant tables and 1,502 columns compared, plus 19 control tables.

## Mismatches found

**No table or column mismatch.** On a fresh business database, every schema.ts tenant table and column exists with the same declared type and NOT NULL. No column exists only in the database on a table schema.ts declares.

The known differences (allow-listed in the test):

| Where | Difference | Why it is left |
|---|---|---|
| 19 tables (`users`, `tenants`, `auth_sessions`, `memberships`, `api_keys`, `client_sessions`, `client_credentials`, `client_password_resets`, `email_credit_ledger`, `form_share_links`, `gmail_connections`, `google_business_connections`, `imap_connections`, `platform_audit`, `site_domains`, `stripe_connections`, `user_invites`, `user_password_resets`, `wearable_connections`) | In schema.ts, not in a business database | Control-plane tables (control.ts `ensureControlTables`). schema.ts holds both planes. The test checks they exist in the control database and not in the tenant one. |
| `voice_calls`, `voice_call_queue` | Created at boot, not in schema.ts | Read and written only with raw SQL (lib/voice/calls.ts, lib/voice/queue.ts, lib/leads/mergeDmLead.ts, lib/platform/*). Adding Drizzle definitions would add a declaration nothing imports. Listed, not added. |
| `post_ideas`, `post_idea_seen` | Created at boot, not in schema.ts | Raw SQL only (lib/content-studio/ideaLibrary.ts). Same reasoning. |
| `image_designs` | Created at boot, not in schema.ts | Dead: commit 48b67e97 removed its code and Drizzle table, and nothing reads it. Its CREATE TABLE, index and `tagline` ALTER still run on every boot. Left, because the bootstrap never drops a table that may hold data. A candidate for a later, explicit drop migration if the owner wants it. |
| `schema_migrations` | Created at boot, not in schema.ts | The migration runner's own ledger. |
| `skills.created_at`, `skills.updated_at` | Database has `DEFAULT (unixepoch() * 1000)`, schema.ts has no default | Harmless. schema.ts marks both NOT NULL with no default, so the Drizzle insert type requires them, and lib/agents/skills.ts passes them. Adding a default in schema.ts would change the insert type. That is not an additive bootstrap fix, so left. |

### Fixes made

None needed. No schema.ts column was missing from the bootstrap, and no database-only column on a declared table exists to consider.

### Extra diagnostic: the upgrade path (run once, not committed)

A fresh-database check cannot see the real production risk: a column added to a `CREATE TABLE` body with no guarded `ALTER`. Databases created before the change never receive that column. To check this once, I built a database where each of the 150 tables in tenant.ts has the shape from the first tenant.ts commit that created it (from git history, 61 distinct commits). Then I ran today's `ensureTenantTables` and migrations over it and compared the result with schema.ts.

Result:
- The boot completed without error.
- It added 176 columns across 44 tables.
- **No schema.ts column was left missing.** Every column added since its table was created has a working guard.

Limits:
- Only shapes since the repo's first commit (4319499b, 2026-07-10) are covered. Renova's legacy `data/clinic.db` is older than that, and its earlier shapes are not in history.
- The check needs full git history. CI checks out at depth 1. So it stays a one-off diagnostic. It was not committed as a test.

The script is kept outside the repo at `/private/tmp/claude-502/-Users-truep-Desktop-Clients-Renova/76afd0d7-75fd-4576-a2e5-b6a47b0676a5/scratchpad/probe-scripts/upgrade.ts`.

## What tenant.ts looks like today (evidence for stage 2)

- `ensureTenantTables` runs from line 439 to the end of the 3,740-line file. It has 151 `CREATE TABLE IF NOT EXISTS` statements (`skills` is created twice: once in the main block and again inside a try block at ~2064 that lacks `load_mode`, then fixed by an ALTER). There are 60 `PRAGMA table_info` probes, 106 `ADD COLUMN` statements and 62 `catch` blocks.
- At least six local add-column helpers: `addCol` (x2), `addColumn` (x2), `addGiftColumn` and `addOrderColumn`. The rest are inline probe-then-ALTER blocks.
- Two failure policies, chosen block by block:
  - About 50 blocks log and continue (`console.error`), so the business opens with the column missing and every Drizzle select of that table then fails.
  - A few blocks (the DIY `addColumn` at ~3389, the main `exec` blocks) throw, and the open fails and retries.

  Which policy applies depends on whether a block happens to sit inside a try.
- One-time data writes coupled to an ALTER inside the bootstrap: `leads.pipeline_stage` backfill (~1662), `gift_vouchers.balance_eur` (~1922), `block_outs.days_of_week` (~1936), `carousel_slides.slot_key` (~2111) and the `competitor_ads` purge (~2785). Each runs inside the same try as its ALTER, but not in a transaction with it. If the ALTER succeeds and the UPDATE fails, the error is logged, the guard sees the column on the next boot, and the backfill never runs again.
- Writes that run on every boot: the `site_visitor_hashes` purge (~3563) and two `INSERT OR IGNORE` settings markers (~3697, ~3705). The markers are idempotent. The purge is maintenance rather than schema.

## The restructuring I would do next (not done here, per the brief)

1. **One additive-column registry.** Turn every guarded ALTER into one declarative list: `{ table, column, ddl }[]`. One helper applies it: probe `PRAGMA table_info` once per table, then ALTER each missing column. This deletes the six local helpers and about 60 inline probe blocks. Behaviour stays the same, since each entry is the same probe-then-ALTER. Order matters only where a later CREATE INDEX names a new column, so apply the registry before index creation, or keep those indexes next to their entries.
2. **One failure policy, stated once.** An ALTER that fails on a table Drizzle reads must throw (the open fails and the next request retries), as the DIY block already does. Today about 50 blocks swallow that failure and leave a business half-open. Keep log-and-continue only for best-effort maintenance (the visitor-hash purge) and say so at that call site. This is a behaviour change (some boots that now "succeed" with a missing column would fail and retry), so it needs owner sign-off before it lands.
3. **Move the coupled backfills into the migration runner.** The five ALTER-plus-UPDATE pairs above become migrations, transactional with their id. The registry ALTER only adds the column. For databases that already ran the backfill, the migration must be a no-op. Each existing UPDATE is already written to be safe to re-run (`WHERE ... IS NULL`, or a CASE over the old column), but confirm that one by one first. The every-boot settings markers can stay; they are idempotent by construction.
4. **Derive the registry check from schema.ts.** With the registry in place, the parity test can also assert that every schema.ts column is either in its table's CREATE TABLE or in the registry. That catches the upgrade-path gap in CI without git history, which replaces the one-off diagnostic above.
5. **Split the file by plane section.** `ensureTenantTables` can become `lib/db/bootstrap/` with `tables.sql.ts` (the CREATE TABLE statements, unchanged), `columns.ts` (the registry), `indexes.ts` and `index.ts` (one `bootstrapTenant(sqlite)` that runs them in order under the single failure policy). `openTenantDb` keeps calling it the same way.
6. **Decide on the dead and raw-SQL tables.** Either give `voice_calls`, `voice_call_queue`, `post_ideas` and `post_idea_seen` Drizzle definitions, so the parity test covers their columns too, or keep them raw-SQL and allow-listed. Separately, decide whether `image_designs` gets an explicit drop migration.

Do steps 1, 4 and 5 first. They are mechanical and behaviour-preserving, and the parity test added here guards them. Steps 2 and 3 change failure behaviour and need the owner's approval.

## Notes

- The boot path touches the control database (some module on the migration/bootstrap import path opens `controlSqlite`). Running the test therefore creates `app/data/control.db` in a fresh checkout and reads it in an existing one, as `tenant.test.ts` already does. Section 3 only reads it.
- The scratch tenant database lives in `os.tmpdir()`. It is closed through `closeTenantConn` and removed afterwards, so nothing is left in `app/data/tenants/`.
