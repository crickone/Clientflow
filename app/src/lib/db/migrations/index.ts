import type { Database as BetterSqlite3 } from "better-sqlite3";
import { DEFAULT_STAGES, LEGACY_KEY_TO_ROLE, type StageRole } from "@/lib/pipeline/roles";
import { isFollowUpKey, planFollowUpColumns, type ColumnSlot } from "@/lib/pipeline/followUpColumns";
import { runExerciseLibraryBootstrap } from "./exerciseLibraryBootstrap";
import { dropWorkoutExerciseIdForeignKeys } from "./dropExerciseIdFk";
import { raiseDesignBodyTypeForTenant } from "./raiseDesignBodyType";
import { humanizeLegacyOptimalHealthProfile } from "@/lib/ai/naturalVoice";
import { INSPIRE_DESIGN_SYSTEM } from "@/lib/design/presets";
import { healReceipts } from "@/lib/receipts/backfill";
import { CATALOG_BY_KEY, MAX_WIDGETS_PER_TAB } from "@/lib/dashboard/catalog";
import { resetClinicOverview, resetGymOverview } from "@/lib/dashboard/presets";
import type { WidgetRef } from "@/lib/dashboard/types";
import { DEFAULT_SKILLS } from "@/lib/agents/defaultSkills";
import {
  parseEnabledSkills,
  RENAMED_DEFAULT_SKILLS,
  serialiseEnabledSkills,
} from "@/lib/agents/skills.parse";

/**
 * Versioned, transactional migration runner (Batch 6b —
 * improvement-plan-2026-08.md Theme E1, "biggest scale-maintainability
 * risk"). This does NOT replace `ensureTenantTables` (../tenant.ts) or
 * `ensureControlTables` (../control.ts) — those remain exactly as they are:
 * the idempotent `CREATE TABLE IF NOT EXISTS` + PRAGMA-guarded
 * `ALTER TABLE ... ADD COLUMN` bootstrap that runs on every open. This
 * module is an ADDITIONAL mechanism, layered on top, for schema changes
 * that bootstrap style can't safely express.
 *
 * Division of labour, going forward:
 *   - New tables, new nullable/defaulted columns — anything additive that's
 *     safe to blindly re-run on every boot — keep adding directly to
 *     ensureTenantTables / ensureControlTables, as before.
 *   - Anything NON-additive — rename/retype/drop a column, a constraint on
 *     existing data, a backfill or data transform that must run exactly
 *     once, multi-step changes that must all succeed together — add a
 *     migration here instead. `CREATE TABLE IF NOT EXISTS` can't express
 *     "do this once, in order, and leave no trace if it fails partway";
 *     this runner can.
 *
 * (Distinct from ../migrate.ts's `runBootMigration()`, which is a one-time,
 * already-completed identity copy for the original single-tenant -> control
 * plane swap — unrelated to ongoing schema evolution.)
 *
 * Mechanics: each migration has a unique id, ordered lexicographically (zero
 * -padded numeric prefixes, e.g. "0001-...", "0002-...", so string sort ==
 * intended order). `runMigrations` applies every migration in the given
 * array whose id isn't yet in `schema_migrations`, IN ARRAY ORDER, each
 * inside its own transaction: `up()` runs, then its id + timestamp is
 * inserted, atomically. If `up()` throws, the whole transaction — including
 * any DDL/DML it already issued; SQLite's schema changes are transactional
 * too — rolls back, its id is never recorded, and the error propagates
 * immediately: no later migration in the array is attempted that call. The
 * failed migration (and anything after it) is retried from scratch on the
 * next call (e.g. the next process boot). Already-applied ids are always
 * skipped without invoking `up()` again — safe to call on every boot, same
 * as ensureTenantTables/ensureControlTables.
 */
export interface Migration {
  id: string;
  description: string;
  up: (sqlite: BetterSqlite3) => void;
  /**
   * Defaults to true (omit for every ordinary migration): runMigrations
   * wraps up() in its own BEGIN IMMEDIATE transaction, atomic with recording
   * the migration's id in schema_migrations.
   *
   * Set to false ONLY when up() itself must toggle `PRAGMA foreign_keys` —
   * e.g. a table rebuild that drops a FK constraint via the standard
   * CREATE-new/copy/DROP-old/RENAME procedure. SQLite silently no-ops that
   * pragma while ANY transaction is pending ("This pragma is a no-op within
   * a transaction" — sqlite.org), and better-sqlite3's `sqlite.transaction()`
   * wrapper (which applyOne below uses) has already issued BEGIN by the time
   * up() runs — so a migration that needs the toggle to actually take effect
   * cannot run inside that wrapper. With transactional: false, runMigrations
   * invokes up(sqlite) directly, with the connection in autocommit mode, so
   * up() is free to toggle the pragma itself and manage its own transaction
   * boundaries (e.g. via its own `sqlite.transaction(fn).immediate()`).
   *
   * Trade-off: up() and the "record this id as applied" write are no longer
   * one atomic transaction, so up() MUST be independently idempotent/
   * self-atomic — if the process crashes after up() commits its own work but
   * before this runner records the id, the next boot re-invokes up() from
   * scratch, and it must be a safe no-op at that point (e.g. a
   * sqlite_master.sql guard, mirroring exerciseLibraryBootstrap's row-count
   * guard).
   */
  transactional?: boolean;
}

/**
 * Apply every not-yet-applied migration in `migrations`, in array order,
 * each in its own transaction (apply `up()` + record its id atomically).
 * Stops and re-throws on the first failure without attempting later
 * migrations. Idempotent + safe to call on every boot.
 */
export function runMigrations(sqlite: BetterSqlite3, migrations: Migration[]): void {
  // Idempotent, and deliberately redundant with the CREATE also added to
  // ensureTenantTables/ensureControlTables (see their Batch 6b comments) —
  // that way this runner also works standalone (e.g. against a bare
  // in-memory better-sqlite3 handle in tests) without depending on either
  // bootstrap having run first.
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = sqlite
    .prepare("SELECT id FROM schema_migrations")
    .all() as Array<{ id: string }>;
  const applied = new Set(appliedRows.map((row) => row.id));

  const insertApplied = sqlite.prepare(
    "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)",
  );

  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;

    if (migration.transactional === false) {
      // up() manages its own transaction boundaries — see the
      // `transactional` doc comment on the Migration interface above for
      // why (PRAGMA foreign_keys must be toggled outside any pending
      // transaction). Run it directly, NOT wrapped in applyOne's BEGIN
      // IMMEDIATE. Still re-check "already applied" immediately before
      // calling up() (same race this guards against for the transactional
      // path below: two processes both reading an empty schema_migrations
      // before either has run this migration) — up() itself must be
      // idempotent regardless, so a lost race here just means a harmless
      // extra no-op call rather than a correctness issue.
      const already = sqlite
        .prepare("SELECT 1 FROM schema_migrations WHERE id = ?")
        .get(migration.id);
      if (!already) {
        try {
          migration.up(sqlite);
          insertApplied.run(migration.id, Date.now());
        } catch (err) {
          console.error(
            `[db] migration ${migration.id} failed (non-transactional — up() must be safe to retry from scratch on the next boot):`,
            err,
          );
          throw err;
        }
      }
      console.log(`[db] migration applied: ${migration.id} — ${migration.description}`);
      continue;
    }

    // better-sqlite3's transaction() wraps the callback in BEGIN/COMMIT and,
    // if it throws, automatically issues ROLLBACK before re-throwing the
    // original error — so a migration that fails partway through `up()`
    // (including any CREATE/ALTER it already ran) leaves the DB exactly as
    // it was, and its id is never inserted.
    //
    // Re-checking applied-ness INSIDE the transaction (on top of the cheap
    // `applied` set check above) matters under concurrency: two processes can
    // both read an empty schema_migrations before either commits — e.g.
    // `next build`'s parallel page-data workers each bootstrapping a fresh
    // control.db in the Docker builder (deploy e492f8a9 failed exactly this
    // way). The loser of the lock race re-reads after the winner committed
    // and skips instead of double-applying.
    const applyOne = sqlite.transaction(() => {
      const already = sqlite
        .prepare("SELECT 1 FROM schema_migrations WHERE id = ?")
        .get(migration.id);
      if (already) return;
      migration.up(sqlite);
      insertApplied.run(migration.id, Date.now());
    });

    try {
      // BEGIN IMMEDIATE, not the default deferred BEGIN: with deferred, two
      // connections that both hold read locks and both try to upgrade to
      // write hit SQLite's upgrade deadlock, which returns SQLITE_BUSY
      // instantly WITHOUT consulting the busy handler — busy_timeout never
      // gets a say. IMMEDIATE takes the write lock up front, so the second
      // connection just waits out busy_timeout (15s on both planes) while
      // the first finishes, then re-checks and no-ops.
      applyOne.immediate();
    } catch (err) {
      console.error(
        `[db] migration ${migration.id} failed — rolled back and left unapplied, stopping:`,
        err,
      );
      throw err;
    }

    console.log(`[db] migration applied: ${migration.id} — ${migration.description}`);
  }
}

/** Resource names whose treatments a therapist sets up and leaves running (0012). */
export const SETUP_RESOURCE_PATTERN = /hbot|infrared|hifem|red light|pemf|sauna/i;

/**
 * Tenant-plane migrations, applied by openTenantDb() (../tenant.ts) right
 * after ensureTenantTables(). Effectively empty today — there is no pending
 * non-additive change — but "0001-baseline" proves the mechanism end-to-end:
 * its up() re-issues a `CREATE INDEX IF NOT EXISTS` that ensureTenantTables
 * already creates unconditionally (idx_agents_key), so it is a guaranteed
 * no-op at the SQL level on every tenant DB, old or new, while still
 * exercising a real up(sqlite) call inside a real transaction that gets
 * recorded. The NEXT non-additive tenant change is "0002-...".
 */
export const TENANT_MIGRATIONS: Migration[] = [
  {
    id: "0001-baseline",
    description:
      "Baseline: proves the tenant-plane migration runner end-to-end via a harmless no-op (re-asserts idx_agents_key, which ensureTenantTables already creates).",
    up: (sqlite) => {
      sqlite.exec("CREATE INDEX IF NOT EXISTS idx_agents_key ON agents(key)");
    },
  },
  {
    id: "0002-seed-pipeline-stages",
    description:
      "Seed the 9 canonical pipeline_stages (once, if empty) and backfill leads.stage_id from the frozen pipeline_stage text via role.",
    up: (sqlite) => {
      const count = (sqlite.prepare("SELECT count(*) AS n FROM pipeline_stages").get() as { n: number }).n;
      if (count === 0) {
        const insert = sqlite.prepare(
          "INSERT INTO pipeline_stages (name, colour, position, role, created_at) VALUES (?, ?, ?, ?, ?)",
        );
        const now = Date.now();
        for (const s of DEFAULT_STAGES) insert.run(s.name, s.colour, s.position, s.role, now);
      }
      // Backfill: map each lead's old text key → role → the seeded stage of that role.
      const stageIdByRole = new Map<string, number>();
      for (const row of sqlite.prepare("SELECT id, role FROM pipeline_stages").all() as Array<{ id: number; role: string | null }>) {
        if (row.role) stageIdByRole.set(row.role, row.id);
      }
      const setStage = sqlite.prepare("UPDATE leads SET stage_id = ? WHERE id = ?");
      const leads = sqlite.prepare("SELECT id, pipeline_stage FROM leads WHERE stage_id IS NULL").all() as Array<{ id: number; pipeline_stage: string }>;
      for (const l of leads) {
        const role = LEGACY_KEY_TO_ROLE[l.pipeline_stage] ?? "new";
        const stageId = stageIdByRole.get(role) ?? stageIdByRole.get("new");
        if (stageId != null) setStage.run(stageId, l.id);
      }
    },
  },
  {
    id: "0003-drop-exercise-id-fk",
    description:
      "Global Exercise Library blocking fix: drop the exercise_id FK to the (now vestigial) per-tenant exercise_library on workout_exercises/workout_items/circuit_items — exercise_id becomes a plain nullable INTEGER soft reference to the control-plane exercise_library, so saving a workout with a global (control-plane) exercise no longer throws an FK violation. See ./dropExerciseIdFk.ts.",
    // MUST be non-transactional: up() toggles PRAGMA foreign_keys, which
    // SQLite only honours outside a pending transaction — see the
    // `transactional` doc comment on the Migration interface above.
    transactional: false,
    up: dropWorkoutExerciseIdForeignKeys,
  },
  {
    id: "0004-purge-stale-ad-events",
    description:
      "Advertiser-page-match follow-up: delete competitor_events of type new_ad/ad_stopped. Before the page-match filter (lib/research/adPageMatch.ts), these were logged from search_terms matches on ad COPY (unrelated advertisers' ads), and the one-time competitor_ads purge (tenant.ts, on the page_name column-add) cleared the junk ADS but not the EVENTS they generated — leaving stale 'launched N new ads' feed rows contradicting a now-empty gallery. Clearing them once gives a clean slate; the next rescan regenerates accurate ad events from the page-matched set (diffAds over an empty prevActive). competitor_events is a derived feed with no incoming FK; non-ad event types (rating_up/down, review_spike, new_competitor) are deliberately left untouched.",
    up: (sqlite) => {
      sqlite.exec("DELETE FROM competitor_events WHERE type IN ('new_ad', 'ad_stopped')");
    },
  },
  {
    id: "0005-default-pipeline",
    description:
      "Seed the default pipeline (id 1) that every existing stage and lead already points at via their pipeline_id DEFAULT 1, so 'one board per campaign' starts from a board that exists.",
    up: (sqlite) => {
      const n = (sqlite.prepare("SELECT count(*) AS n FROM pipelines").get() as { n: number }).n;
      if (n > 0) return;
      sqlite
        .prepare("INSERT INTO pipelines (id, name, campaign_id, is_default) VALUES (1, 'Main pipeline', NULL, 1)")
        .run();
    },
  },
  {
    id: "0006-opus-5",
    description:
      "Move agents pinned to Opus 4.8 onto Opus 5. Opus 4.8 is legacy now and no longer offered in the picker, so an agent still naming it would show an empty model selector and sit on an older model nobody chose. Opus 5 is its direct successor at the same price ($5/$25 per MTok), so this changes capability upward and cost not at all. Deliberately scoped to that exact id: an agent on Sonnet, Haiku or an OpenRouter model is left alone, because moving somebody off a model they picked is a different act entirely.",
    up: (sqlite) => {
      sqlite
        .prepare("UPDATE agents SET model = 'claude-opus-5' WHERE model = 'claude-opus-4-8'")
        .run();
    },
  },
  {
    id: "0007-seed-therapy-resources",
    description:
      "Give every existing therapy its own resource at concurrency 1, and map the therapy to it. This is a BEHAVIOUR-PRESERVING seed: the old conflict rule was 'two appointments clash if they overlap and share a therapy', which is exactly what one capacity-1 resource per therapy expresses. A tenant sees no change until they edit their resources — at which point a spa can say it has three massage rooms and a gym can say every class wants the same floor, neither of which the old rule could express. Create-only: a therapy that already has a resource mapped is left alone, so re-running (or running after someone has configured their own) changes nothing.",
    up: (sqlite) => {
      const therapies = sqlite
        .prepare("SELECT id, name FROM therapies")
        .all() as { id: number; name: string }[];
      const mapped = new Set(
        (sqlite.prepare("SELECT DISTINCT therapy_id AS id FROM therapy_resources").all() as { id: number }[])
          .map((r) => r.id),
      );
      const insertResource = sqlite.prepare(
        "INSERT INTO resources (name, kind, concurrency, is_active) VALUES (?, 'equipment', 1, 1)",
      );
      const link = sqlite.prepare(
        "INSERT INTO therapy_resources (therapy_id, resource_id, units) VALUES (?, ?, 1)",
      );
      for (const t of therapies) {
        if (mapped.has(t.id)) continue;
        const res = insertResource.run(t.name);
        link.run(t.id, Number(res.lastInsertRowid));
      }
    },
  },
  {
    id: "0008-claude-5-5",
    description:
      "Move agents on Sonnet 5 and Opus 5 onto their direct successors, Sonnet 5.5 and Opus 5.5, which replace them in the picker. Same reasoning as 0006: an agent still naming a model the picker no longer offers shows an empty selector and sits on an older model nobody chose. Sonnet 5.5 is the same price as Sonnet 5 ($2/$10 per MTok) and Opus 5.5 is cheaper than Opus 5 ($4/$20 against $5/$25), so this moves capability up and cost flat or down. Opus 4.8 is included so a tenant whose database somehow skipped 0006 lands on the current Opus rather than the previous one. Scoped to those three exact ids: OpenRouter models are left alone here, because moving somebody off a model they picked is a different act. The tenant's campaign build model (settings key campaignBuildModel, a JSON string) moves the same way, and so does Haiku there: its id changed from the dated snapshot claude-haiku-4-5-20251001 to the alias claude-haiku-4-5, the same model, and a stored id the campaign list no longer offers silently falls back to the content model -- Sonnet, at twice Haiku's price.",
    up: (sqlite) => {
      const moves: [string[], string][] = [
        [["claude-sonnet-5"], "claude-sonnet-5-5"],
        [["claude-opus-5", "claude-opus-4-8"], "claude-opus-5-5"],
      ];
      const agent = sqlite.prepare("UPDATE agents SET model = ? WHERE model = ?");
      for (const [froms, to] of moves) for (const from of froms) agent.run(to, from);

      const setting = sqlite.prepare("UPDATE settings SET value = ? WHERE key = 'campaignBuildModel' AND value = ?");
      for (const [froms, to] of [...moves, [["claude-haiku-4-5-20251001"], "claude-haiku-4-5"]] as [string[], string][]) {
        for (const from of froms) setting.run(JSON.stringify(to), JSON.stringify(from));
      }
    },
  },
  {
    id: "0009-openrouter-successors",
    description:
      "Move agents on the five open/OpenAI models the picker replaced on 2026-10-01 onto the models that replaced them: DeepSeek V4 Flash 0731 -> V4.1 Flash, Kimi K2 0905 -> K2.6, Qwen3 235B 2507 -> Qwen 3.8 Flash, GLM 5.2 -> GLM 5.3, GPT-5 -> GPT-6.1 Sol. Each is the same family's newer release in the same slot, chosen by the operator, so this is 0006 and 0008's reasoning rather than moving somebody off a model they picked: an agent left on a superseded id shows an empty selector and stays on a model nobody now offers. Gemini 3.1 Pro is unchanged and not touched. Mapped one exact id to one exact id, so nothing a tenant chose outside these five moves. The campaign build model (settings key campaignBuildModel, a JSON string) offers the same catalog and moves the same way.",
    up: (sqlite) => {
      const move = sqlite.prepare("UPDATE agents SET model = ? WHERE model = ?");
      const setting = sqlite.prepare("UPDATE settings SET value = ? WHERE key = 'campaignBuildModel' AND value = ?");
      for (const [from, to] of [
        ["openrouter:deepseek/deepseek-v4-flash-0731", "openrouter:deepseek/deepseek-v4.1-flash"],
        ["openrouter:moonshotai/kimi-k2-0905", "openrouter:moonshotai/kimi-k2.6"],
        ["openrouter:qwen/qwen3-235b-a22b-2507", "openrouter:qwen/qwen3.8-flash"],
        ["openrouter:z-ai/glm-5.2", "openrouter:z-ai/glm-5.3"],
        ["openrouter:openai/gpt-5", "openrouter:openai/gpt-6.1-sol"],
      ]) {
        move.run(to, from);
        setting.run(JSON.stringify(to), JSON.stringify(from));
      }
    },
  },
  {
    id: "0010-appointment-cancelled-at-backfill",
    description:
      "Dashboard slice 2: approximate cancelled_at for existing cancelled/no-show appointments from updated_at, flagged cancelled_at_approx = 1. Historic memberships are not backfilled (no reliable date).",
    up: (sqlite) => {
      sqlite.exec(`
        UPDATE appointments
        SET cancelled_at = updated_at, cancelled_at_approx = 1
        WHERE status IN ('cancelled', 'no_show') AND cancelled_at IS NULL
      `);
    },
  },
  {
    id: "0011-follow-up-columns",
    description:
      "Lead follow-up flows: add the five follow-up columns (No answer, Call back later, Thinking about it, Long-term nurture, Message undelivered) to every board that lacks them, each tagged with its system_key so flows find it whatever it is renamed to. Create-only: a board that already has a column with that key is left alone. Existing columns keep their relative order; positions are renumbered 0..n-1 so the new ones sit after Hot lead and before Lapsed. No lead moves.",
    up: (sqlite) => {
      const boards = sqlite.prepare("SELECT DISTINCT pipeline_id AS id FROM pipeline_stages").all() as { id: number }[];
      const read = sqlite.prepare("SELECT id, position, role, system_key FROM pipeline_stages WHERE pipeline_id = ?");
      const move = sqlite.prepare("UPDATE pipeline_stages SET position = ? WHERE id = ?");
      const insert = sqlite.prepare(
        "INSERT INTO pipeline_stages (pipeline_id, name, colour, position, role, system_key, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)",
      );
      const now = Date.now();
      for (const b of boards) {
        const rows = read.all(b.id) as { id: number; position: number; role: string | null; system_key: string | null }[];
        const slots: ColumnSlot[] = rows.map((r) => ({
          id: r.id,
          position: r.position,
          role: r.role as StageRole | null,
          systemKey: isFollowUpKey(r.system_key) ? r.system_key : null,
        }));
        const plan = planFollowUpColumns(slots);
        for (const m of plan.moves) move.run(m.position, m.id);
        for (const i of plan.inserts) insert.run(b.id, i.name, i.colour, i.position, i.key, now);
      }
    },
  },
  {
    id: "0012-seed-therapy-staffing",
    description:
      "Staff rota: mark therapies mapped to a machine-like resource (HBOT, infrared, HIFEM, red light, PEMF, sauna, by resource name, case-insensitive) as 'setup', meaning one therapist can set several up and look after them together. Everything else keeps the column default 'whole'. Runs once. Nothing changes for a business until it uses the rota (setting staff_rota_on), because the staff rule is off by default.",
    up: (sqlite) => {
      const cols = sqlite.prepare("PRAGMA table_info(therapies)").all() as { name: string }[];
      if (!cols.some((c) => c.name === "staffing")) {
        sqlite.exec("ALTER TABLE therapies ADD COLUMN staffing TEXT NOT NULL DEFAULT 'whole'");
      }
      const rows = sqlite
        .prepare(
          "SELECT DISTINCT tr.therapy_id AS id, r.name AS name FROM therapy_resources tr JOIN resources r ON r.id = tr.resource_id",
        )
        .all() as { id: number; name: string }[];
      const setSetup = sqlite.prepare("UPDATE therapies SET staffing = 'setup' WHERE id = ?");
      for (const id of new Set(rows.filter((r) => SETUP_RESOURCE_PATTERN.test(r.name)).map((r) => r.id))) {
        setSetup.run(id);
      }
    },
  },
  {
    id: "0013-receipts-backfill",
    description:
      "Receipts: number everything paid before receipts existed, once, in the order it was paid (lib/receipts/backfill.ts): cash, card and bank transfer payments (not an online order's own payment row), paid or refunded online offer and voucher orders, and gift vouchers sold at the desk. Vouchers and packages used to pay get none. From then on a receipt is issued when the money is recorded.",
    up: (sqlite) => {
      // Fail-soft, in its own savepoint: a failure never stops the business's
      // DB opening, and the same check runs again on every open (tenant.ts).
      healReceipts(sqlite);
    },
  },
  {
    id: "0014-gym-overview-reset",
    description:
      "Gym Dashboard redesign (2026-12, owner approved a one-time reset): every saved Overview tab (dashboards rows with preset_key 'overview', each person's own and the team default) of a business whose dashboard is the gym one is rewritten to the new gym Overview: Classes today beside Needs attention, the This month strip, then the other tiles in their old order. Any widget the business had added that the new layout lacks is kept, appended in its saved order. The four widgets the new layout replaces (active members, recurring revenue and attendance tiles, now the strip; Needs you, now Needs attention) are dropped. Every other tab, and every clinic business, is left alone. 'Gym' is the dashboard's own test (app/dashboard/page.tsx): the scheduling mode is timetable, set explicitly or defaulted from venue type gym. Running it again changes nothing.",
    up: (sqlite) => {
      // A layout reset must never stop the business's DB opening: on an
      // unexpected error the saved tabs stay as they were (each row's rewrite
      // is whole on its own) and the migration is still recorded as done.
      try {
        resetGymOverviewTabs(sqlite);
      } catch (err) {
        console.error("[db] 0014-gym-overview-reset skipped:", err instanceof Error ? err.message : err);
      }
    },
  },
  {
    id: "0015-clinic-overview-reset",
    description:
      "Clinic Dashboard redesign (2026-12, owner approved a one-time reset, same rules as 0014): every saved Overview tab (dashboards rows with preset_key 'overview', each person's own and the team default) of a business whose dashboard is the clinic one (scheduling mode appointments) is rewritten to the new clinic Overview: Appointments today beside Needs attention, the Today money strip, then the other tiles in their old order. Any widget the business had added that the new layout lacks is kept, appended in its saved order. The two widgets the new layout replaces (the money tile, now the Today strip; Needs you, now Needs attention) are dropped. A staff visibility choice saved for the money tile is copied to the Today strip, so staff see money figures exactly as before. Every other tab, and every timetable-mode business, is left alone. Running it again changes nothing.",
    up: (sqlite) => {
      // As 0014: never stops the business's DB opening.
      try {
        resetClinicOverviewTabs(sqlite);
      } catch (err) {
        console.error("[db] 0015-clinic-overview-reset skipped:", err instanceof Error ? err.message : err);
      }
    },
  },
  {
    id: "0016-reconcile-completed-package-usage",
    description:
      "Package completion fix: backfill sessions.package_id and packages.sessions_used for appointments booked with payment_method = 'package' that were marked completed before the Complete dialog auto-linked the booking's package. Only touches completed package-paid appointments with no package-linked session yet, and never increments sessions_used above total_sessions.",
    up: (sqlite) => {
      reconcileCompletedPackageUsage(sqlite);
    },
  },
  {
    id: "0017-enable-default-skills",
    description:
      "Skills rollout (2026-12): seed all built-in DEFAULT_SKILLS (including using-superpowers + on-demand strategy, copy, SEO, design, video, and sandbox playbooks) and switch them ON once for Adonis (orchestrator) across every existing tenant while preserving custom skills and any future operator OFF toggles.",
    up: (sqlite) => {
      enableDefaultSkillsForTenant(sqlite);
    },
  },
  {
    id: "0018-refresh-sandbox-video-skill",
    description:
      "Refresh the built-in 'Sandbox Studio (Motion Graphics, Browser & Code)' skill body on existing tenants that still hold the original seeded text (detected by the legacy 'isolated E2B microVM' phrase) so Adonis uses sourceFolder staging and plain-English replies without overwriting operator edits.",
    up: (sqlite) => {
      const target = DEFAULT_SKILLS.find(
        (s) => s.name === "Sandbox Studio (Motion Graphics, Browser & Code)",
      );
      if (!target) return;
      const row = sqlite
        .prepare("SELECT id, body FROM skills WHERE name = ?")
        .get(target.name) as { id: number; body: string } | undefined;
      if (!row) return;
      if (!row.body.includes("isolated E2B microVM")) return;
      sqlite
        .prepare("UPDATE skills SET description = ?, body = ?, updated_at = ? WHERE id = ?")
        .run(target.description, target.body, Date.now(), row.id);
    },
  },
  {
    id: "0019-enable-appointment-notifications",
    description:
      "Enable 1-to-1 appointment confirmations (with 12-hour cancellation policy) and automatic 24h/2h reminders for appointment-mode businesses that have not explicitly configured them yet.",
    up: (sqlite) => {
      const modeRow = sqlite
        .prepare("SELECT value FROM settings WHERE key = 'schedulingMode'")
        .get() as { value: string } | undefined;
      const venueRow = sqlite
        .prepare("SELECT value FROM settings WHERE key = 'venueType'")
        .get() as { value: string } | undefined;
      const parseVal = (raw?: string) => {
        if (!raw) return "";
        try {
          return String(JSON.parse(raw));
        } catch {
          return raw;
        }
      };
      const mode = parseVal(modeRow?.value);
      const venue = parseVal(venueRow?.value);
      const isTimetable = mode === "timetable" || (!mode && venue === "gym");
      if (isTimetable) return;

      const exists = sqlite.prepare("SELECT id FROM automation_triggers WHERE key = ?");
      const insert = sqlite.prepare(
        "INSERT INTO automation_triggers (key, enabled, external_enabled, updated_at) VALUES (?, 1, 0, ?)",
      );
      const now = Date.now();
      for (const key of ["appointment_confirmed", "appointment_reminder"]) {
        if (!exists.get(key)) insert.run(key, now);
      }
    },
  },
  {
    id: "0020-raise-design-body-type",
    description:
      "Raise legacy small body, subhead, and label sizes in stored design_system settings (e.g. 21-24px -> 28-30px on a 1080px canvas) so generated social posts stay comfortably legible on mobile feeds, while preserving explicit operator type overrides.",
    up: (sqlite) => {
      raiseDesignBodyTypeForTenant(sqlite);
    },
  },
  {
    id: "0021-humanize-optimal-health-voice",
    description:
      "Replace legacy stiff, contraction-free phrasing in Optimal Health's seeded business_profile (brief, voiceNotes, marketingBrain) with natural Irish English while keeping every fact, service, pillar, and compliance rule intact, and clear any stale pre-fix video_idea_batches on that tenant.",
    up: (sqlite) => {
      const row = sqlite
        .prepare("SELECT value FROM settings WHERE key = 'business_profile'")
        .get() as { value: string } | undefined;
      if (!row) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(row.value) as Record<string, unknown>;
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      const res = humanizeLegacyOptimalHealthProfile(parsed);
      if (!res.changed) return;
      sqlite
        .prepare("UPDATE settings SET value = ? WHERE key = 'business_profile'")
        .run(JSON.stringify(res.next));
      // Clear un-bookmarked legacy video idea batches so the next Suggest Ideas
      // click generates fresh natural ideas without avoiding good topics.
      for (const tbl of ["video_idea_batches", "video_idea_seen"]) {
        const exists = sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(tbl);
        if (exists) {
          sqlite.prepare(`DELETE FROM ${tbl}`).run();
        }
      }
    },
  },
  {
    id: "0022-content-studio-photo-index-and-brand-kits",
    description:
      "Seed Inspire Health & Fitness's authored black/paper/gold design_system if no design_system is configured yet (never overwriting an operator-edited system).",
    up: (sqlite) => {
      const existing = sqlite
        .prepare("SELECT value FROM settings WHERE key = 'design_system'")
        .get() as { value: string } | undefined;
      if (existing && existing.value && existing.value !== "null") return;

      const profileRow = sqlite
        .prepare("SELECT value FROM settings WHERE key = 'business_profile'")
        .get() as { value: string } | undefined;
      if (!profileRow) return;
      let profile: Record<string, unknown>;
      try {
        profile = JSON.parse(profileRow.value) as Record<string, unknown>;
      } catch {
        return;
      }
      const name = typeof profile.businessName === "string" ? profile.businessName.toLowerCase() : "";
      const site = typeof profile.website === "string" ? profile.website.toLowerCase() : "";
      const isInspireGym =
        (name.includes("inspire health") && !name.includes("optimal")) ||
        site.includes("inspirehealthandfitness");
      if (!isInspireGym) return;

      sqlite
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('design_system', ?)")
        .run(JSON.stringify(INSPIRE_DESIGN_SYSTEM));
    },
  },
  {
    id: "0023-claude-5-6-and-effort",
    description:
      "Add agents.thinking_effort (default 'medium') and move agents and campaignBuildModel from Anthropic 5.5/4.5 models onto their direct successors: Sonnet 5.5 -> Sonnet 5.6, Opus 5.5 -> Opus 5.6, and Haiku 4.5 -> Haiku 5.5. OpenRouter model choices are left untouched.",
    up: (sqlite) => {
      const cols = sqlite.prepare("PRAGMA table_info(agents)").all() as { name: string }[];
      if (cols.length > 0 && !cols.some((c) => c.name === "thinking_effort")) {
        sqlite.exec("ALTER TABLE agents ADD COLUMN thinking_effort TEXT NOT NULL DEFAULT 'medium'");
      }

      const moves: [string[], string][] = [
        [["claude-sonnet-5-5", "claude-sonnet-5"], "claude-sonnet-5-6"],
        [["claude-opus-5-5", "claude-opus-5", "claude-opus-4-8"], "claude-opus-5-6"],
      ];
      const agentStmt = sqlite.prepare("UPDATE agents SET model = ? WHERE model = ?");
      for (const [froms, to] of moves) {
        for (const from of froms) agentStmt.run(to, from);
      }

      const settingStmt = sqlite.prepare(
        "UPDATE settings SET value = ? WHERE key = 'campaignBuildModel' AND value = ?",
      );
      for (const [froms, to] of [
        ...moves,
        [["claude-haiku-4-5", "claude-haiku-4-5-20251001"], "claude-haiku-5-5"],
      ] as [string[], string][]) {
        for (const from of froms) settingStmt.run(JSON.stringify(to), JSON.stringify(from));
      }
    },
  },
  {
    id: "0024-backfill-class-staff-id",
    description:
      "Ensure class_schedules.staff_id and class_sessions.staff_id exist and backfill them from matching staff.name rows for reliable FK-based payroll attribution.",
    up: (sqlite) => {
      for (const tbl of ["class_schedules", "class_sessions"]) {
        const cols = sqlite.prepare(`PRAGMA table_info(${tbl})`).all() as { name: string }[];
        if (cols.length > 0 && !cols.some((c) => c.name === "staff_id")) {
          sqlite.exec(`ALTER TABLE ${tbl} ADD COLUMN staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL`);
        }
      }
      const staffRows = sqlite
        .prepare("SELECT id, name FROM staff")
        .all() as Array<{ id: number; name: string }>;
      if (staffRows.length === 0) return;

      const byName = new Map<string, number>();
      for (const s of staffRows) {
        const key = (s.name ?? "").trim().toLowerCase();
        if (key && !byName.has(key)) byName.set(key, s.id);
      }

      for (const tbl of ["class_schedules", "class_sessions"]) {
        const rows = sqlite
          .prepare(`SELECT id, instructor FROM ${tbl} WHERE staff_id IS NULL AND instructor IS NOT NULL AND TRIM(instructor) != ''`)
          .all() as Array<{ id: number; instructor: string }>;
        const upd = sqlite.prepare(`UPDATE ${tbl} SET staff_id = ? WHERE id = ?`);
        for (const r of rows) {
          const matchedId = byName.get(r.instructor.trim().toLowerCase());
          if (matchedId != null) upd.run(matchedId, r.id);
        }
      }
    },
  },
  {
    id: "0025-gocardless-direct-debit",
    description:
      "Add GoCardless Direct Debit customer, mandate, subscription, status, and billing_request columns + indexes to client_memberships.",
    up: (sqlite) => {
      const cols = sqlite.prepare("PRAGMA table_info(client_memberships)").all() as { name: string }[];
      if (cols.length === 0) return;
      const have = new Set(cols.map((c) => c.name));
      for (const [col, ddl] of [
        ["gocardless_customer_id", "gocardless_customer_id TEXT"],
        ["gocardless_mandate_id", "gocardless_mandate_id TEXT"],
        ["gocardless_subscription_id", "gocardless_subscription_id TEXT"],
        ["gocardless_status", "gocardless_status TEXT"],
        ["gocardless_billing_request_id", "gocardless_billing_request_id TEXT"],
      ] as const) {
        if (!have.has(col)) sqlite.exec(`ALTER TABLE client_memberships ADD COLUMN ${ddl}`);
      }
      sqlite.exec(
        "CREATE INDEX IF NOT EXISTS idx_client_memberships_gc_sub ON client_memberships(gocardless_subscription_id)",
      );
      sqlite.exec(
        "CREATE INDEX IF NOT EXISTS idx_client_memberships_gc_mandate ON client_memberships(gocardless_mandate_id)",
      );
    },
  },
];

export interface DefaultSkillsSyncResult {
  /** Total number of built-in skills present after sync (including renamed/existing). */
  totalDefaults: number;
  /** Number of built-in skills newly inserted during this sync. */
  insertedCount: number;
  /** True when the orchestrator agent row existed and its enabled_skills was synced. */
  orchestratorSynced: boolean;
}

/**
 * Single shared idempotent default-skills sync used by BOTH tenant migration
 * 0017 and runtime skill reads (`@/lib/agents/skills`):
 * 1. Applies `RENAMED_DEFAULT_SKILLS` in place before checking missing names,
 *    so legacy tenants keep their existing row id, edits, and toggle state
 *    instead of receiving duplicate rows.
 * 2. Inserts any missing `DEFAULT_SKILLS` without overwriting existing rows.
 * 3. Updates `orchestrator.enabled_skills`:
 *    - If `enabled_skills` is NULL (brand-new / never-configured agent row),
 *      enables all built-in defaults.
 *    - If `enabled_skills` is already a JSON array (even `"[]"`), preserves
 *      every existing ON/OFF choice (and any custom skills) and appends ONLY
 *      newly-inserted built-in skill IDs.
 */
export function syncDefaultSkillsOnSqlite(sqlite: BetterSqlite3): DefaultSkillsSyncResult {
  const findByName = sqlite.prepare("SELECT id FROM skills WHERE name = ?");
  const renameSkill = sqlite.prepare("UPDATE skills SET name = ? WHERE id = ?");
  for (const [from, to] of Object.entries(RENAMED_DEFAULT_SKILLS)) {
    const old = findByName.get(from) as { id: number } | undefined;
    if (!old) continue;
    const taken = findByName.get(to) as { id: number } | undefined;
    if (!taken) renameSkill.run(to, old.id);
  }

  const existing = sqlite
    .prepare("SELECT id, name FROM skills")
    .all() as Array<{ id: number; name: string }>;
  const byName = new Map(existing.map((r) => [r.name, r.id]));
  const insertSkill = sqlite.prepare(
    "INSERT INTO skills (name, description, body, load_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
  );
  const now = Date.now();
  const defaultIds: number[] = [];
  const insertedIds: number[] = [];

  for (const d of DEFAULT_SKILLS) {
    const existingId = byName.get(d.name);
    if (existingId != null) {
      defaultIds.push(existingId);
    } else {
      const inserted = insertSkill.get(d.name, d.description, d.body, d.loadMode, now, now) as { id: number };
      byName.set(d.name, inserted.id);
      defaultIds.push(inserted.id);
      insertedIds.push(inserted.id);
    }
  }

  const orch = sqlite
    .prepare("SELECT enabled_skills FROM agents WHERE key = 'orchestrator'")
    .get() as { enabled_skills: string | null } | undefined;
  if (!orch) {
    return {
      totalDefaults: defaultIds.length,
      insertedCount: insertedIds.length,
      orchestratorSynced: false,
    };
  }

  if (orch.enabled_skills === null) {
    sqlite
      .prepare("UPDATE agents SET enabled_skills = ? WHERE key = 'orchestrator'")
      .run(serialiseEnabledSkills(defaultIds));
  } else if (insertedIds.length > 0) {
    const current = parseEnabledSkills(orch.enabled_skills);
    const merged = serialiseEnabledSkills([...current, ...insertedIds]);
    sqlite
      .prepare("UPDATE agents SET enabled_skills = ? WHERE key = 'orchestrator'")
      .run(merged);
  }

  return {
    totalDefaults: defaultIds.length,
    insertedCount: insertedIds.length,
    orchestratorSynced: true,
  };
}

/**
 * 0017's work: ensure every built-in DEFAULT_SKILLS entry exists in `skills`
 * (renaming legacy defaults in place and without overwriting operator edits)
 * and sync `orchestrator.enabled_skills` while respecting explicitly disabled
 * rows. Exported for direct unit testing.
 */
export function enableDefaultSkillsForTenant(sqlite: BetterSqlite3): number {
  return syncDefaultSkillsOnSqlite(sqlite).totalDefaults;
}

/**
 * 0016's work: reconcile completed appointments that were booked on a package
 * (payments.payment_method = 'package' AND package_id IS NOT NULL) but never
 * had their credit deducted when marked completed. Exported for direct testing.
 */
export function reconcileCompletedPackageUsage(sqlite: BetterSqlite3): number {
  const missed = sqlite
    .prepare(
      `SELECT DISTINCT a.id AS appointment_id, p.package_id AS package_id
         FROM appointments a
         JOIN payments p
           ON p.appointment_id = a.id
          AND p.payment_method = 'package'
          AND p.package_id IS NOT NULL
         JOIN packages pkg
           ON pkg.id = p.package_id
          AND pkg.client_id = a.client_id
        WHERE a.status = 'completed'
          AND NOT EXISTS (
            SELECT 1 FROM sessions s
             WHERE s.appointment_id = a.id
               AND s.package_id IS NOT NULL
          )`,
    )
    .all() as Array<{ appointment_id: number; package_id: number }>;

  const tagSessions = sqlite.prepare(
    "UPDATE sessions SET package_id = ? WHERE appointment_id = ? AND package_id IS NULL",
  );
  const bumpPackage = sqlite.prepare(
    "UPDATE packages SET sessions_used = sessions_used + 1 WHERE id = ? AND sessions_used < total_sessions",
  );

  let reconciled = 0;
  for (const row of missed) {
    tagSessions.run(row.package_id, row.appointment_id);
    const res = bumpPackage.run(row.package_id);
    if (res.changes > 0) reconciled++;
  }
  return reconciled;
}

/** 0015's work: rewrite each saved Overview tab of an appointments-mode business onto the new clinic layout. */
function resetClinicOverviewTabs(sqlite: BetterSqlite3): void {
  if (resolveSchedulingModeRaw(sqlite) !== "appointments") return;
  rewriteOverviewRows(sqlite, (saved) => resetClinicOverview(saved, (k) => CATALOG_BY_KEY.has(k), MAX_WIDGETS_PER_TAB));
  // Staff saw the money tile's figures if and only if the admin said so
  // (settings dashboard_widget_visibility, lib/dashboard/visibilityStore).
  // The strip carries the same figures, so it gets the same choice, unless
  // one was already made for it.
  const row = sqlite.prepare("SELECT value FROM settings WHERE key = 'dashboard_widget_visibility'").get() as { value: string } | undefined;
  if (!row) return;
  let vis: unknown;
  try {
    vis = JSON.parse(row.value);
  } catch {
    return;
  }
  if (!vis || typeof vis !== "object" || Array.isArray(vis)) return;
  const map = vis as Record<string, unknown>;
  if (typeof map["overview.money"] !== "boolean" || typeof map["overview.moneyToday"] === "boolean") return;
  sqlite
    .prepare("UPDATE settings SET value = ? WHERE key = 'dashboard_widget_visibility'")
    .run(JSON.stringify({ ...map, "overview.moneyToday": map["overview.money"] }));
}

/** Rewrite every saved Overview row (own and team default) with `reset`; unreadable JSON counts as an empty tab. */
function rewriteOverviewRows(sqlite: BetterSqlite3, reset: (saved: WidgetRef[]) => WidgetRef[]): void {
  const rows = sqlite
    .prepare("SELECT id, widgets FROM dashboards WHERE preset_key = 'overview'")
    .all() as { id: number; widgets: string }[];
  const update = sqlite.prepare("UPDATE dashboards SET widgets = ?, updated_at = ? WHERE id = ?");
  const now = Date.now();
  for (const r of rows) {
    let saved: unknown;
    try {
      saved = JSON.parse(r.widgets);
    } catch {
      saved = [];
    }
    const next = JSON.stringify(reset(Array.isArray(saved) ? (saved as WidgetRef[]) : []));
    if (next !== r.widgets) update.run(next, now, r.id);
  }
}

/** 0014's work: rewrite each saved Overview tab of a timetable-mode business onto the new gym layout. */
function resetGymOverviewTabs(sqlite: BetterSqlite3): void {
  if (resolveSchedulingModeRaw(sqlite) !== "timetable") return;
  rewriteOverviewRows(sqlite, (saved) => resetGymOverview(saved, (k) => CATALOG_BY_KEY.has(k), MAX_WIDGETS_PER_TAB));
}

/**
 * The scheduling mode straight from a tenant DB's settings rows, with the
 * same fallback as lib/settings getSchedulingMode: an explicit
 * scheduling_mode wins, else venue_type gym means timetable. Values are JSON.
 */
export function resolveSchedulingModeRaw(sqlite: BetterSqlite3): "timetable" | "appointments" {
  const read = (key: string): unknown => {
    const row = sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  };
  const mode = read("scheduling_mode");
  if (mode === "timetable" || mode === "appointments") return mode;
  return read("venue_type") === "gym" ? "timetable" : "appointments";
}

/**
 * Control-plane migrations, applied by rawControl() (../control.ts) right
 * after ensureControlTables(). Same baseline pattern as TENANT_MIGRATIONS:
 * "0001-baseline" re-asserts idx_auth_sessions_user, which
 * ensureControlTables already creates unconditionally — a guaranteed no-op
 * that still proves the runner end-to-end on the control DB.
 */
export const CONTROL_MIGRATIONS: Migration[] = [
  {
    id: "0001-baseline",
    description:
      "Baseline: proves the control-plane migration runner end-to-end via a harmless no-op (re-asserts idx_auth_sessions_user, which ensureControlTables already creates).",
    up: (sqlite) => {
      sqlite.exec("CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id)");
    },
  },
  {
    id: "0002-exercise-library-bootstrap",
    description:
      "Global Exercise Library bootstrap: import the Inspire tenant's curated exercise_library rows as GLOBAL control rows (tenant_id NULL) and every other active tenant's existing rows as their own customs. See docs/superpowers/specs/2026-08-24-global-exercise-library-design.md and ./exerciseLibraryBootstrap.ts.",
    up: runExerciseLibraryBootstrap,
  },
  {
    id: "0003-base-price-249",
    description:
      "Base subscription price €99 -> €249/mo. The DEFAULT in billing/settings.ts covers a control DB that never stored the setting; this covers one that DID (the admin console writes platform_settings on every save). Deliberately conditional on the value still being exactly the old 9900 default, so a price an operator has since set by hand is left alone — a migration must never silently overwrite a deliberate money decision.",
    up: (sqlite) => {
      sqlite
        .prepare("UPDATE platform_settings SET value = '24900' WHERE key = 'monthly_price_cents' AND value = '9900'")
        .run();
    },
  },
  {
    id: "0004-platform-roles",
    description:
      "Platform Console v2: give every existing platform admin the 'owner' role. The console has two roles (owner, manager) and everyone who had console access before roles existed had it unrestricted, so owner is the only honest backfill — a manager downgrade is a deliberate act, made from the console.",
    up: (sqlite) => {
      sqlite
        .prepare("UPDATE users SET platform_role = 'owner' WHERE is_platform_admin = 1 AND platform_role IS NULL")
        .run();
    },
  },
  {
    id: "0005-tenant-meta-hand-set-stages",
    description:
      "tenant_meta.stage accepts the two hand-set stages 'not_launched' and 'internal'. SQLite cannot alter a CHECK constraint, so a database created with the old five-value check has the table rebuilt (create-new, copy, drop-old, rename). A fresh database already has the wider check and is left alone. Nothing references tenant_meta, so the rebuild is safe with foreign keys on.",
    up: (sqlite) => {
      const row = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tenant_meta'").get() as { sql: string } | undefined;
      if (!row || row.sql.includes("not_launched")) return;
      sqlite.exec(`
        CREATE TABLE tenant_meta_new (
          tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
          stage TEXT CHECK (stage IN ('trial','onboarding','active','at_risk','churned','not_launched','internal')),
          owner_user_id INTEGER REFERENCES users(id),
          tags TEXT NOT NULL DEFAULT '[]',
          updated_at INTEGER
        );
        INSERT INTO tenant_meta_new (tenant_id, stage, owner_user_id, tags, updated_at)
          SELECT tenant_id, stage,
                 CASE WHEN owner_user_id IN (SELECT id FROM users) THEN owner_user_id ELSE NULL END,
                 tags, updated_at
            FROM tenant_meta
           WHERE tenant_id IN (SELECT id FROM tenants);
        DROP TABLE tenant_meta;
        ALTER TABLE tenant_meta_new RENAME TO tenant_meta;
      `);
    },
  },
  {
    id: "0006-multi-tenant-client-credentials",
    description:
      "Allow one member/player email to hold client-app credentials across multiple businesses (e.g. a local gym and a GAA club) by relaxing client_credentials.email from global UNIQUE to UNIQUE(email, tenant_id) + UNIQUE(tenant_id, client_id). Rebuilds client_credentials with PRAGMA foreign_keys = OFF so client_sessions and client_password_resets preserve their rows and credential IDs.",
    transactional: false,
    up: (sqlite) => {
      const row = sqlite
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'client_credentials'")
        .get() as { sql: string } | undefined;
      if (!row) return;
      const hasGlobalEmailUnique = /\bemail\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i.test(row.sql);
      if (!hasGlobalEmailUnique) {
        sqlite.exec(`
          CREATE UNIQUE INDEX IF NOT EXISTS uq_client_credentials_email_tenant ON client_credentials(email, tenant_id);
          CREATE UNIQUE INDEX IF NOT EXISTS uq_client_credentials_tenant_client ON client_credentials(tenant_id, client_id);
          CREATE INDEX IF NOT EXISTS idx_client_credentials_email ON client_credentials(email);
        `);
        return;
      }

      sqlite.pragma("foreign_keys = OFF");
      try {
        const rebuild = sqlite.transaction(() => {
          const recheck = sqlite
            .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'client_credentials'")
            .get() as { sql: string } | undefined;
          if (!recheck || !/\bemail\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i.test(recheck.sql)) return;
          sqlite.exec(`
            CREATE TABLE client_credentials_new (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              email TEXT NOT NULL,
              password_hash TEXT NOT NULL,
              tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
              client_id INTEGER NOT NULL,
              is_active INTEGER NOT NULL DEFAULT 1,
              must_change_password INTEGER NOT NULL DEFAULT 0,
              last_login_at INTEGER,
              created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
            );
            INSERT INTO client_credentials_new (
              id, email, password_hash, tenant_id, client_id,
              is_active, must_change_password, last_login_at, created_at
            )
            SELECT
              id, email, password_hash, tenant_id, client_id,
              is_active, must_change_password, last_login_at, created_at
            FROM client_credentials;
            DROP TABLE client_credentials;
            ALTER TABLE client_credentials_new RENAME TO client_credentials;
            CREATE UNIQUE INDEX IF NOT EXISTS uq_client_credentials_email_tenant ON client_credentials(email, tenant_id);
            CREATE UNIQUE INDEX IF NOT EXISTS uq_client_credentials_tenant_client ON client_credentials(tenant_id, client_id);
            CREATE INDEX IF NOT EXISTS idx_client_credentials_email ON client_credentials(email);
          `);
        });
        rebuild.immediate();
      } finally {
        sqlite.pragma("foreign_keys = ON");
      }
    },
  },
];
