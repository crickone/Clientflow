import type Database from "better-sqlite3";

export const DEFAULT_SETTINGS: Record<string, string> = {
  serp_provider: "auto",
  monthly_spend_cap_usd: "25",
  serper_organic_depth: "30",
  serper_unit_cost_usd: "0.001",
  default_country_code: "IE",
  default_language_code: "en",
  default_location: "Dublin, Ireland",
};

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS businesses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        domain TEXT NOT NULL,
        normalized_domain TEXT NOT NULL,
        gbp_name TEXT,
        place_id TEXT,
        default_location TEXT NOT NULL,
        country_code TEXT NOT NULL DEFAULT 'IE',
        language_code TEXT NOT NULL DEFAULT 'en',
        schedule_cadence TEXT NOT NULL DEFAULT 'manual'
          CHECK (schedule_cadence IN ('manual', 'daily', 'weekly')),
        schedule_day_of_week INTEGER NOT NULL DEFAULT 1
          CHECK (schedule_day_of_week BETWEEN 0 AND 6),
        schedule_hour INTEGER NOT NULL DEFAULT 7
          CHECK (schedule_hour BETWEEN 0 AND 23),
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_businesses_domain
        ON businesses(normalized_domain);

      CREATE TABLE IF NOT EXISTS competitors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        domain TEXT,
        normalized_domain TEXT,
        gbp_name TEXT,
        place_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_competitors_business
        ON competitors(business_id);

      CREATE TABLE IF NOT EXISTS keywords (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        term TEXT NOT NULL,
        location TEXT NOT NULL,
        country_code TEXT NOT NULL DEFAULT 'IE',
        language_code TEXT NOT NULL DEFAULT 'en',
        device TEXT NOT NULL DEFAULT 'desktop'
          CHECK (device IN ('desktop', 'mobile')),
        tags_json TEXT NOT NULL DEFAULT '[]',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE(business_id, term, location, country_code, device)
      );

      CREATE INDEX IF NOT EXISTS idx_keywords_business_active
        ON keywords(business_id, is_active);

      CREATE TABLE IF NOT EXISTS check_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
        trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'scheduled', 'quick_lookup')),
        provider TEXT NOT NULL CHECK (provider IN ('dataforseo', 'serper', 'demo')),
        status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'partial', 'failed')),
        total_keywords INTEGER NOT NULL DEFAULT 0,
        completed_keywords INTEGER NOT NULL DEFAULT 0,
        failed_keywords INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        error_summary TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_check_runs_business_started
        ON check_runs(business_id, started_at DESC);

      CREATE INDEX IF NOT EXISTS idx_check_runs_started
        ON check_runs(started_at DESC);

      CREATE TABLE IF NOT EXISTS check_run_errors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        check_run_id INTEGER NOT NULL REFERENCES check_runs(id) ON DELETE CASCADE,
        keyword_id INTEGER REFERENCES keywords(id) ON DELETE SET NULL,
        term TEXT NOT NULL,
        search_type TEXT NOT NULL CHECK (search_type IN ('organic', 'maps')),
        error_message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_check_run_errors_run
        ON check_run_errors(check_run_id);

      CREATE TABLE IF NOT EXISTS serp_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        check_run_id INTEGER NOT NULL REFERENCES check_runs(id) ON DELETE CASCADE,
        keyword_id INTEGER REFERENCES keywords(id) ON DELETE SET NULL,
        query_key TEXT NOT NULL,
        term TEXT NOT NULL,
        location TEXT NOT NULL,
        country_code TEXT NOT NULL,
        language_code TEXT NOT NULL,
        device TEXT NOT NULL,
        search_type TEXT NOT NULL CHECK (search_type IN ('organic', 'maps')),
        provider TEXT NOT NULL,
        entries_json TEXT NOT NULL,
        local_pack_json TEXT NOT NULL DEFAULT '[]',
        cost_usd REAL NOT NULL DEFAULT 0,
        fetched_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_serp_snapshots_kw_type_date
        ON serp_snapshots(keyword_id, search_type, fetched_at DESC);

      CREATE INDEX IF NOT EXISTS idx_serp_snapshots_run
        ON serp_snapshots(check_run_id);

      CREATE TABLE IF NOT EXISTS rank_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        subject_type TEXT NOT NULL CHECK (subject_type IN ('self', 'competitor')),
        competitor_id INTEGER REFERENCES competitors(id) ON DELETE CASCADE,
        keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
        check_run_id INTEGER NOT NULL REFERENCES check_runs(id) ON DELETE CASCADE,
        organic_snapshot_id INTEGER REFERENCES serp_snapshots(id) ON DELETE SET NULL,
        maps_snapshot_id INTEGER REFERENCES serp_snapshots(id) ON DELETE SET NULL,
        organic_rank INTEGER,
        organic_url TEXT,
        local_pack_rank INTEGER,
        maps_rank INTEGER,
        maps_rating REAL,
        maps_review_count INTEGER,
        checked_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_rank_history_uniq
        ON rank_history(business_id, subject_type, COALESCE(competitor_id, 0), keyword_id, check_run_id);

      CREATE INDEX IF NOT EXISTS idx_rank_history_self_kw
        ON rank_history(business_id, subject_type, keyword_id, checked_at DESC);

      CREATE INDEX IF NOT EXISTS idx_rank_history_comp_kw
        ON rank_history(business_id, competitor_id, keyword_id, checked_at DESC);

      CREATE TABLE IF NOT EXISTS share_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        include_competitors INTEGER NOT NULL DEFAULT 1,
        expires_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_share_links_business
        ON share_links(business_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scheduler_locks (
        lock_name TEXT PRIMARY KEY,
        locked_until TEXT NOT NULL,
        holder TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "keyword_research_page_planner",
    sql: `
      CREATE TABLE IF NOT EXISTS research_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        seeds_json TEXT NOT NULL DEFAULT '[]',
        location TEXT NOT NULL,
        country_code TEXT NOT NULL DEFAULT 'IE',
        language_code TEXT NOT NULL DEFAULT 'en',
        provider TEXT NOT NULL CHECK (provider IN ('dataforseo', 'serper', 'demo')),
        volume_source TEXT NOT NULL DEFAULT 'autocomplete_signal'
          CHECK (volume_source IN ('dataforseo', 'autocomplete_signal')),
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
        error_message TEXT,
        created_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_research_sessions_created
        ON research_sessions(created_at DESC);

      CREATE TABLE IF NOT EXISTS research_clusters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        primary_keyword TEXT NOT NULL,
        slug TEXT NOT NULL,
        intent TEXT NOT NULL,
        keyword_count INTEGER NOT NULL DEFAULT 1,
        demand_score INTEGER NOT NULL DEFAULT 0,
        total_monthly_volume INTEGER,
        difficulty_score INTEGER NOT NULL DEFAULT 50,
        opportunity_score INTEGER NOT NULL DEFAULT 50,
        weak_serp_signals_json TEXT NOT NULL DEFAULT '[]',
        top_competitors_json TEXT NOT NULL DEFAULT '[]',
        paa_questions_json TEXT NOT NULL DEFAULT '[]',
        business_current_rank INTEGER,
        business_ranking_url TEXT,
        gap_status TEXT NOT NULL DEFAULT 'unlinked'
          CHECK (gap_status IN ('content_gap', 'page_2_plus', 'top_10', 'top_3', 'unlinked')),
        blueprint_json TEXT NOT NULL DEFAULT '{}',
        build_status TEXT NOT NULL DEFAULT 'planned'
          CHECK (build_status IN ('planned', 'in_progress', 'published')),
        published_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_research_clusters_session
        ON research_clusters(session_id, opportunity_score DESC);

      CREATE TABLE IF NOT EXISTS research_keywords (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
        cluster_id INTEGER REFERENCES research_clusters(id) ON DELETE SET NULL,
        term TEXT NOT NULL,
        normalized_term TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('seed', 'autocomplete', 'related', 'paa')),
        intent TEXT NOT NULL CHECK (intent IN ('local_commercial', 'transactional', 'informational', 'branded_rival')),
        is_branded_rival INTEGER NOT NULL DEFAULT 0,
        autocomplete_hits INTEGER NOT NULL DEFAULT 0,
        best_autocomplete_pos INTEGER,
        demand_score INTEGER NOT NULL DEFAULT 0,
        monthly_volume INTEGER,
        cpc_usd REAL,
        competition REAL,
        opportunity_score INTEGER NOT NULL DEFAULT 0,
        tracked_keyword_id INTEGER REFERENCES keywords(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        UNIQUE(session_id, normalized_term)
      );

      CREATE INDEX IF NOT EXISTS idx_research_keywords_session
        ON research_keywords(session_id, is_branded_rival, demand_score DESC);
    `,
  },
];

export const LATEST_MIGRATION_VERSION = 2;

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare("SELECT version FROM schema_migrations")
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => row.version));

  const now = new Date().toISOString();
  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const tx = db.transaction(() => {
      db.exec(migration.sql);
      insertMigration.run(migration.version, migration.name, now);
    });
    tx();
  }

  const seedSetting = db.prepare(
    "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)",
  );
  const seedTx = db.transaction(() => {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      seedSetting.run(key, value, now);
    }
  });
  seedTx();
}
