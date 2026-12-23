# SEO Rank Tracker — Design Specification

Date: 2026-12-23
Location: `seo-tracker/` (standalone Next.js app in repository root)

## 1. Goal & Scope

Build an internal agency SEO rank tracking web application (`seo-tracker/`) that tracks where businesses, prospects, and local competitors rank on Google for target keywords across both **Google Organic Search (#1-#100)** and **Google Local Pack / Google Maps (#1-#20)**.

### Core Capabilities
- Track any business (client, prospect, or rival) independently of AdonisAgent tenants.
- Run on-demand checks (whole business, selected keywords, or instant ad-hoc prospect lookups) and scheduled daily/weekly checks.
- Store full reusable **SERP snapshots** so checking a keyword once tracks the target business and all named competitors without multiplying API spend, enables retroactive competitor history backfill, and powers a SERP Inspector.
- Support **DataForSEO** and **Serper.dev** behind one pluggable `SerpProvider` seam, plus a built-in **Demo** provider for zero-cost local development and testing.
- Visualize historical Organic and Maps rank movement, compare competitors side by side, export CSVs, and publish revocable read-only client reports (`/r/[token]`) with print-to-PDF styling.

### Explicit Non-Goals (YAGNI for v1)
- Multi-tenant client logins, role-based access control, or Stripe billing.
- Geo-grid GPS heatmaps (multi-pin 5x5 / 7x7 scans).
- Async DataForSEO Standard Queue polling/webhooks (can be added later behind the same `SerpProvider` interface).
- Direct Google HTML scraping (blocked by CAPTCHAs/IP bans).

---

## 2. Tech Stack & Runtime

Matches the existing workspace conventions (`app/` and `admin/`):
- **Runtime:** Node 22 (`engines.node = "22.x"`).
- **Framework:** Next.js 15 (App Router, `output: "standalone"`), React 19, TypeScript 5.
- **Styling & UI:** Tailwind CSS 3, `lucide-react` icons, `recharts` charts, `zod` input validation. Dark-first workbench palette matching AdonisAgent; strictly zero emojis in UI, code, logs, or docs.
- **Database:** `better-sqlite3` in WAL mode (`data/seo-tracker.db` by default, configurable via `SEO_TRACKER_DB_PATH`).
- **Ports:** Dev runs on `http://localhost:3200` (`next dev --turbopack -p 3200`) so it runs alongside `app/` (`3000`) and `admin/` (`3100`). Production binds `PORT` (default `3000`).
- **Deployment:** Multi-stage `seo-tracker/Dockerfile` targeting a persistent Railway Node process with a mounted volume for SQLite.

---

## 3. Module Architecture

```text
seo-tracker/
  Dockerfile
  next.config.mjs
  package.json
  tsconfig.json
  scripts/
    test.mjs                    # Runs all *.test.ts files via tsx
  src/
    middleware.ts               # Optional single-password agency auth gate
    lib/
      auth/
        session.ts              # HMAC-signed session cookie + password verify
      db/
        client.ts               # Singleton better-sqlite3 handle (WAL, FK, busy_timeout)
        migrations.ts           # Idempotent schema creation & version tracking
      serp/
        types.ts                # SerpProvider interface, SerpQuery, OrganicEntry, MapsEntry
        dataforseo.ts           # DataForSEO Organic Live Advanced + Maps Live Advanced
        serper.ts               # Serper.dev /search (paged) + /maps
        demo.ts                 # Deterministic offline SERP generator
        registry.ts             # Provider resolution, status, and connection test
      tracker/
        matcher.ts              # Pure domain normalization, GBP name normalization, matching
        store.ts                # Businesses, competitors, keywords, settings, share links CRUD
        runner.ts               # Check orchestration, dedup, concurrency, spend cap, backfill
        analytics.ts            # Portfolio KPIs, keyword deltas, trend series, competitor matrix
        demoSeed.ts             # Optional one-click sample dataset seeder
      scheduler/
        ticker.ts               # In-process 15-min due-schedule scanner + SQLite lease lock
      reports/
        csv.ts                  # RFC-4180 CSV serializer for latest ranks & history
    app/
      layout.tsx                # Dark-first shell, sidebar nav, boot scheduler hook
      login/page.tsx            # Single-password sign-in (only used when ADMIN_PASSWORD is set)
      page.tsx                  # Portfolio Overview (/)
      lookup/page.tsx           # Quick Prospect Lookup (/lookup)
      businesses/[id]/page.tsx  # Business Detail (Keywords, Trends, Competitors, Runs/Schedule)
      r/[token]/page.tsx        # Public read-only shareable client report (print-ready)
      settings/page.tsx         # Provider selection, budget cap, defaults, test connection
      api/
        health/route.ts
        auth/login/route.ts
        auth/logout/route.ts
        businesses/route.ts
        businesses/[id]/route.ts
        businesses/[id]/keywords/route.ts
        businesses/[id]/keywords/[keywordId]/route.ts
        businesses/[id]/competitors/route.ts
        businesses/[id]/competitors/[competitorId]/route.ts
        businesses/[id]/check/route.ts
        businesses/[id]/history/route.ts
        businesses/[id]/export.csv/route.ts
        businesses/[id]/shares/route.ts
        businesses/[id]/shares/[shareId]/route.ts
        snapshots/[id]/route.ts
        lookup/route.ts
        lookup/save/route.ts
        demo/seed/route.ts
        settings/route.ts
        settings/test-provider/route.ts
        cron/run/route.ts
```

---

## 4. Database Schema (SQLite)

All timestamps are stored as ISO-8601 UTC strings (`YYYY-MM-DDTHH:mm:ss.sssZ`).

### `businesses`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `name` TEXT NOT NULL
- `domain` TEXT NOT NULL
- `normalized_domain` TEXT NOT NULL
- `gbp_name` TEXT (defaults to `name` when matching Maps if unset)
- `place_id` TEXT (optional Google Place ID or CID for exact Maps matching)
- `default_location` TEXT NOT NULL (e.g., `"Clonmel, County Tipperary, Ireland"`)
- `country_code` TEXT NOT NULL DEFAULT `'IE'` (ISO-3166 alpha-2 uppercase)
- `language_code` TEXT NOT NULL DEFAULT `'en'`
- `schedule_cadence` TEXT NOT NULL DEFAULT `'manual'` (`'manual' | 'daily' | 'weekly'`)
- `schedule_day_of_week` INTEGER NOT NULL DEFAULT `1` (0 = Sun .. 6 = Sat, used when `weekly`)
- `schedule_hour` INTEGER NOT NULL DEFAULT `7` (UTC hour 0..23)
- `notes` TEXT
- `created_at` TEXT NOT NULL
- `updated_at` TEXT NOT NULL

### `competitors`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `business_id` INTEGER NOT NULL REFERENCES `businesses(id)` ON DELETE CASCADE
- `name` TEXT NOT NULL
- `domain` TEXT
- `normalized_domain` TEXT
- `gbp_name` TEXT
- `place_id` TEXT
- `created_at` TEXT NOT NULL

### `keywords`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `business_id` INTEGER NOT NULL REFERENCES `businesses(id)` ON DELETE CASCADE
- `term` TEXT NOT NULL
- `location` TEXT NOT NULL
- `country_code` TEXT NOT NULL DEFAULT `'IE'`
- `language_code` TEXT NOT NULL DEFAULT `'en'`
- `device` TEXT NOT NULL DEFAULT `'desktop'` (`'desktop' | 'mobile'`)
- `tags_json` TEXT NOT NULL DEFAULT `'[]'`
- `is_active` INTEGER NOT NULL DEFAULT `1`
- `created_at` TEXT NOT NULL
- `UNIQUE(business_id, term, location, country_code, device)`

### `check_runs`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `business_id` INTEGER REFERENCES `businesses(id)` ON DELETE SET NULL
- `trigger` TEXT NOT NULL (`'manual' | 'scheduled' | 'quick_lookup'`)
- `provider` TEXT NOT NULL (`'dataforseo' | 'serper' | 'demo'`)
- `status` TEXT NOT NULL (`'running' | 'completed' | 'partial' | 'failed'`)
- `total_keywords` INTEGER NOT NULL DEFAULT `0`
- `completed_keywords` INTEGER NOT NULL DEFAULT `0`
- `failed_keywords` INTEGER NOT NULL DEFAULT `0`
- `estimated_cost_usd` REAL NOT NULL DEFAULT `0`
- `error_summary` TEXT
- `started_at` TEXT NOT NULL
- `finished_at` TEXT

### `check_run_errors`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `check_run_id` INTEGER NOT NULL REFERENCES `check_runs(id)` ON DELETE CASCADE
- `keyword_id` INTEGER REFERENCES `keywords(id)` ON DELETE SET NULL
- `term` TEXT NOT NULL
- `search_type` TEXT NOT NULL (`'organic' | 'maps'`)
- `error_message` TEXT NOT NULL
- `created_at` TEXT NOT NULL

### `serp_snapshots`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `check_run_id` INTEGER NOT NULL REFERENCES `check_runs(id)` ON DELETE CASCADE
- `keyword_id` INTEGER REFERENCES `keywords(id)` ON DELETE SET NULL
- `query_key` TEXT NOT NULL (`lowercase(term)|lowercase(location)|country|lang|device`)
- `term` TEXT NOT NULL
- `location` TEXT NOT NULL
- `country_code` TEXT NOT NULL
- `language_code` TEXT NOT NULL
- `device` TEXT NOT NULL
- `search_type` TEXT NOT NULL (`'organic' | 'maps'`)
- `provider` TEXT NOT NULL
- `entries_json` TEXT NOT NULL (array of normalized `OrganicEntry` or `MapsEntry`)
- `local_pack_json` TEXT NOT NULL DEFAULT `'[]'` (embedded Local 3-Pack items from organic SERP)
- `cost_usd` REAL NOT NULL DEFAULT `0`
- `fetched_at` TEXT NOT NULL
- Indexes: `(keyword_id, search_type, fetched_at DESC)`, `(check_run_id)`.

### `rank_history`
Materialized per-subject ranking row derived from `serp_snapshots`:
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `business_id` INTEGER NOT NULL REFERENCES `businesses(id)` ON DELETE CASCADE
- `subject_type` TEXT NOT NULL (`'self' | 'competitor'`)
- `competitor_id` INTEGER REFERENCES `competitors(id)` ON DELETE CASCADE (`NULL` when `subject_type = 'self'`)
- `keyword_id` INTEGER NOT NULL REFERENCES `keywords(id)` ON DELETE CASCADE
- `check_run_id` INTEGER NOT NULL REFERENCES `check_runs(id)` ON DELETE CASCADE
- `organic_snapshot_id` INTEGER REFERENCES `serp_snapshots(id)` ON DELETE SET NULL
- `maps_snapshot_id` INTEGER REFERENCES `serp_snapshots(id)` ON DELETE SET NULL
- `organic_rank` INTEGER (`1..100` or `NULL` if not ranked in fetched depth)
- `organic_url` TEXT
- `local_pack_rank` INTEGER (`1..3`+ or `NULL`)
- `maps_rank` INTEGER (`1..20` or `NULL`)
- `maps_rating` REAL
- `maps_review_count` INTEGER
- `checked_at` TEXT NOT NULL
- Unique index: `CREATE UNIQUE INDEX idx_rank_history_uniq ON rank_history(business_id, subject_type, COALESCE(competitor_id, 0), keyword_id, check_run_id)`.
- Query indexes: `(business_id, subject_type, keyword_id, checked_at DESC)` and `(business_id, competitor_id, keyword_id, checked_at DESC)`.

### `share_links`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `business_id` INTEGER NOT NULL REFERENCES `businesses(id)` ON DELETE CASCADE
- `token` TEXT NOT NULL UNIQUE (32-byte random hex)
- `label` TEXT NOT NULL
- `include_competitors` INTEGER NOT NULL DEFAULT `1`
- `expires_at` TEXT (nullable)
- `revoked_at` TEXT (nullable)
- `created_at` TEXT NOT NULL

### `app_settings` & `scheduler_locks`
- `app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`
  - Defaults: `serp_provider = "auto"`, `monthly_spend_cap_usd = "25"`, `serper_organic_depth = "30"`, `serper_unit_cost_usd = "0.001"`, `default_country_code = "IE"`, `default_language_code = "en"`, `default_location = "Dublin, Ireland"`.
- `scheduler_locks(lock_name TEXT PRIMARY KEY, locked_until TEXT NOT NULL, holder TEXT NOT NULL)`

---

## 5. Matching Engine (`lib/tracker/matcher.ts`)

Pure, deterministic functions with zero DB or network dependencies:

1. **Domain normalization (`normalizeDomain`):**
   - Accepts bare domains (`optimalhealthatinspire.ie`), `www.` domains, or full URLs (`https://www.optimalhealthatinspire.ie/hbot?ref=1`).
   - Strips protocol, credentials, port, path, query, hash, and leading `www.`; lowercases the hostname.
2. **Organic matching (`matchOrganic`):**
   - Ignores entries where `isSponsored === true`.
   - Scans in ascending `rank` order; matches when `entryDomain === targetDomain` or `entryDomain.endsWith("." + targetDomain)`.
   - Returns the highest-ranking (lowest rank integer) match with `{ rank, url }`, or `null`.
3. **Business name normalization (`normalizeBusinessName`):**
   - Lowercases, strips diacritics, strips punctuation (`&` -> `and`), removes standalone legal suffixes (`ltd`, `limited`, `inc`, `incorporated`, `llc`, `plc`, `corp`, `corporation`, `co`), and collapses whitespace.
4. **Local Pack & Maps matching (`matchMaps`):**
   - Ignores entries where `isSponsored === true`.
   - Evaluates tiers in strict precedence across all entries (picking the highest-ranking entry within the highest-precedence tier that matches):
     1. Exact `placeId` or `cid` match (when target has `placeId`).
     2. Normalized website domain match (`entry.domain` matches `target.normalizedDomain`).
     3. Exact normalized business name match (`normalizeBusinessName(entry.title) === normalizeBusinessName(target.gbpName || target.name)`).
     4. Whole-word containment fallback: only if the shorter normalized name has at least 2 words and 8 characters and appears as a complete word sequence inside the longer name (handles `"Optimal Health at Inspire"` matching `"Optimal Health at Inspire - Clonmel"` without false positives on single generic words).
5. **Retroactive Competitor Backfill (`backfillCompetitorHistory`):**
   - When a competitor is added to a business, scans all existing `serp_snapshots` linked to that business's keywords, runs `matchOrganic` and `matchMaps`, and upserts `rank_history` rows with `subject_type = 'competitor'` in a single SQLite transaction. Zero API calls spent.

---

## 6. SERP Providers (`lib/serp/`)

### Provider Interface
```ts
export interface SerpQuery {
  term: string;
  location: string;
  countryCode: string;   // e.g. "IE"
  languageCode: string;  // e.g. "en"
  device: "desktop" | "mobile";
  organicDepth: number;  // 10..100
}

export interface SerpProvider {
  readonly id: "dataforseo" | "serper" | "demo";
  readonly label: string;
  isConfigured(): boolean;
  fetchOrganic(query: SerpQuery): Promise<OrganicSerpResult>;
  fetchMaps(query: SerpQuery): Promise<MapsSerpResult>;
  testConnection(): Promise<{ ok: boolean; message: string }>;
}
```
All network providers accept an injectable `fetchImpl` so tests run offline against recorded fixtures.

### DataForSEO (`lib/serp/dataforseo.ts`)
- Auth: HTTP Basic (`DATAFORSEO_LOGIN` + `DATAFORSEO_PASSWORD`).
- **Organic + Local Pack:** `POST https://api.dataforseo.com/v3/serp/google/organic/live/advanced` with `{ keyword, location_name, language_code, device, depth: 100 }`.
  - Parses `type === "organic"` items into `organicEntries[]` (`rank_group`, `url`, `domain`, `title`, `description`) and `type === "local_pack"` items (plus nested items) into `localPackEntries[]` (`rank`, `title`, `domain`, `cid`, `place_id`, `rating`, `reviews_count`, `address`, `is_paid`).
- **Maps:** `POST https://api.dataforseo.com/v3/serp/google/maps/live/advanced` with `{ keyword, location_name, language_code, device, depth: 20 }`.
  - Parses `type === "maps_search"` items into `mapsEntries[]` (excluding `is_paid`).
- **Location formatting:** Normalizes `"Town, County, Ireland"` into DataForSEO `location_name` format (`"Town,County,Ireland"` without spaces after commas; appends full country name from `countryCode` when omitted). If DataForSEO rejects an unrecognized location name, returns a structured `SerpProviderError` with `code: "INVALID_LOCATION"` and an actionable message instead of silently querying the wrong city.
- **Cost:** Reads exact `tasks[0].cost` from the API payload.

### Serper.dev (`lib/serp/serper.ts`)
- Auth: `X-API-KEY: SERPER_API_KEY`.
- **Organic + Local Pack:** `POST https://google.serper.dev/search` with `{ q, gl: countryCode.toLowerCase(), hl: languageCode, location, num: 10, page }`.
  - Pages from `1` up to `Math.ceil(query.organicDepth / 10)` (default `organicDepth = 30`, configurable `10 | 20 | 30 | 50 | 100` in Settings). Stops early if a page returns fewer than 10 results.
  - Page 1 `places[]` maps to `localPackEntries[]`.
  - Organic positions are computed cumulatively (`(page - 1) * 10 + item.position`).
- **Maps:** `POST https://google.serper.dev/maps` with `{ q, gl: countryCode.toLowerCase(), hl: languageCode, location }`.
  - Maps `places[]` into `mapsEntries[]` (`position`, `title`, `placeId`, `cid`, `website`, `rating`, `ratingCount`, `address`, `type`).
- **Cost:** Computes `callsMade * serper_unit_cost_usd` (default `$0.001` per call).

### Demo Provider (`lib/serp/demo.ts`)
- Always configured, zero external HTTP calls, `$0` cost.
- Generates deterministic, realistic Organic (#1-#100), Local 3-Pack (#1-#3), and Maps (#1-#20) entries seeded by `(term, location, device, utcDay)`. Accepts optional `demoHints` (`domains` and `businessNames` of the queried business/competitors — ignored by live providers) so newly added custom businesses and Quick Lookups appear at realistic deterministic ranks with subtle day-to-day movement instead of always returning "Not ranked".

### Active Provider Resolution
1. Read `app_settings.serp_provider` (default `"auto"`).
2. If set to `"dataforseo"`, `"serper"`, or `"demo"`, use that provider (failing fast with a clear setup error if `"dataforseo"` or `"serper"` lacks env credentials).
3. If `"auto"`, check `process.env.SEO_SERP_PROVIDER` first; if unset or `"auto"`, pick `dataforseo` when `DATAFORSEO_LOGIN` + `DATAFORSEO_PASSWORD` are set, else `serper` when `SERPER_API_KEY` is set, else `demo`.

---

## 7. Check Runner, Spend Controls & Scheduler

### Check Runner (`lib/tracker/runner.ts`)
- **Pre-flight spend check:** For non-demo providers, sums `check_runs.estimated_cost_usd` for the current UTC calendar month and rejects the run with HTTP `402` / readable message if already at or above `monthly_spend_cap_usd`.
- **Within-run deduplication:** Groups keywords by `query_key` so duplicate `(term, location, country, lang, device)` queries fetch once and reuse the snapshot.
- **Concurrency & retries:** Executes up to 3 keyword checks concurrently. Each keyword runs `fetchOrganic` and `fetchMaps` in parallel. Retries transient `429` / `5xx` / network timeouts up to 2 times with exponential backoff (500ms, 1500ms). Does not retry `400`/`401`/`INVALID_LOCATION`.
- **Partial-failure durability:** Saves each completed snapshot and `rank_history` row as soon as it returns. If one side (`organic` or `maps`) or one keyword fails, logs the exact error to `check_run_errors`, marks the run `partial` (or `failed` if 0 succeeded), and lets the operator click **Retry Failed** to re-run only the errored keywords. Analytics distinguish "checked and not found" (`organic_snapshot_id IS NOT NULL AND organic_rank IS NULL`) from "check failed" (`organic_snapshot_id IS NULL`) so a transient API error never looks like a rank drop.
- **Quick Lookup (`POST /api/lookup`):** Runs the same provider + matcher pipeline in memory for 1-10 ad-hoc keywords without writing to `businesses`, returning the live ranks plus top discovered rivals. Clicking **Save as Tracked Business** (`POST /api/lookup/save`) persists the business, keywords, and the already-fetched snapshots/rank rows in one transaction without re-querying the API.

### Scheduler (`lib/scheduler/ticker.ts`)
- Started once via a module guard imported from server layout/boot (when `DISABLE_SCHEDULER !== "1"`).
- Runs every 15 minutes; acquires a 10-minute SQLite lease in `scheduler_locks` so overlapping ticks never double-run.
- Selects businesses with `schedule_cadence = 'daily'` (due once `currentUtcHour >= schedule_hour` and no completed/running scheduled run exists today) or `schedule_cadence = 'weekly'` (due on `schedule_day_of_week` when `currentUtcHour >= schedule_hour` and no scheduled run exists in the current ISO week).
- `POST /api/cron/run` (authenticated by `Authorization: Bearer $CRON_SECRET`) calls the exact same `runDueSchedules()` function for external cron compatibility.

---

## 8. Authentication & Public Routes

- **Optional single-password gate:**
  - When `ADMIN_PASSWORD` is unset (default in local dev), all app routes are directly accessible and Settings displays a subtle "Local mode (set ADMIN_PASSWORD to require sign-in)" banner.
  - When `ADMIN_PASSWORD` is set (production), `src/middleware.ts` validates a Web Crypto (`crypto.subtle`) HMAC-SHA256 signed HTTP-only cookie (`seo_tracker_session`, 14-day TTL, `SameSite=Lax`, `Secure` in production) so the same session helper runs in both Edge middleware and Node API routes. Unauthenticated page requests redirect to `/login`; `/api/*` returns `401`.
- **Always-public routes:** `/login`, `/api/auth/login`, `/api/auth/logout`, `/r/[token]`, `/api/health`, `/api/cron/run` (bearer-protected), and Next.js static assets.
- **Share link security:** `/r/[token]` validates that the token exists, `revoked_at IS NULL`, and `expires_at` is null or in the future. Never exposes API spend, provider credentials, internal notes, or check run error traces.

---

## 9. UI & User Flows

1. **App Shell:** Left sidebar with `Overview`, `Quick Lookup`, tracked businesses quick-list, and `Settings`. Top status badge displays active SERP provider (`DataForSEO`, `Serper.dev`, or `Demo Mode`).
2. **Portfolio Overview (`/`):**
   - 5 KPI cards: Tracked Businesses, Active Keywords, Local 3-Pack Hits, Organic Top 10 Hits, and MTD API Spend vs. Cap.
   - Businesses table with Organic avg rank, Maps avg rank, 3-Pack count, net rank delta vs. previous check, schedule pill, last checked timestamp, and inline **Run Check** action.
   - Empty state offers **Add Business**, **Quick Lookup**, and a one-click **Load Sample Data** button (seeds 2 demo businesses with 14 days of realistic history).
3. **Quick Prospect Lookup (`/lookup`):**
   - Form: Business name, website domain, optional GBP name, location, country (`IE` default), device, and 1-10 keywords (one per line).
   - Results view: Organic rank + ranking URL, Local 3-Pack badge, Maps rank, top discovered local rivals across those SERPs, and **Save as Tracked Business** CTA.
4. **Business Detail (`/businesses/[id]`):**
   - Header: Business name, domain, location, **Run Check** button, **Share Report** modal (create/copy/revoke `/r/[token]` links), **Export CSV**, and **Edit / Delete Business**.
   - **Keywords tab:** Filter by search term, tag, device, or ranking bucket (Top 3, Top 10, Not Ranked). Shows Organic rank + delta + URL, Local 3-Pack badge, Maps rank + delta, last checked time, bulk keyword paste modal, and single-keyword refresh button. Clicking any row opens the **SERP Inspector Drawer** showing the keyword's rank history sparkline plus the full Organic and Maps top results from that check with your business and competitors highlighted and a **+ Track** button next to any rival.
   - **Trends tab:** Recharts line chart with inverted Y-axis (`#1` at top) showing Organic and Maps rank trajectories over time (filterable to a single keyword or overall portfolio averages + Top 3 / Top 10 visibility counts).
   - **Competitors tab:** Add/remove rivals manually or from SERP Inspector; displays an Organic + Maps side-by-side comparison matrix across all keywords with color-coded advantage indicators and retroactive history.
   - **Runs & Schedule tab:** Cadence controls (`manual` / `daily` / `weekly`, day, UTC hour) and run history table with status, keyword counts, USD cost, expandable error list, and **Retry Failed**.
5. **Shareable Report (`/r/[token]`):**
   - Clean client-ready layout without admin sidebar or spend data. Displays KPI cards, rank trend chart, full keyword table (Organic, Local 3-Pack, Maps, delta), optional competitor matrix, and a **Print / Save PDF** button backed by `@media print` CSS.
6. **Settings (`/settings`):**
   - Provider selector (`auto` / `dataforseo` / `serper` / `demo`), env credential health indicators, **Test Connection** button, Serper organic depth selector, monthly USD spend cap, and default country/language/location.

---

## 10. Testing & Verification Strategy

`npm test` runs `node scripts/test.mjs`, executing all `src/**/*.test.ts` suites via `tsx` (matching `app/` and `admin/`):

1. **Matcher unit tests (`matcher.test.ts`):**
   - `normalizeDomain` (protocols, `www.`, subdomains, paths, invalid input).
   - `matchOrganic` (exact root, subdomain match, ad exclusion, multiple occurrences picks highest rank).
   - `matchMaps` (Place ID priority over fuzzy name, domain fallback, legal suffix stripping, whole-word containment guard against short generic false positives).
2. **Provider unit tests (`dataforseo.test.ts`, `serper.test.ts`, `demo.test.ts`):**
   - Request payload formatting (location normalization, auth headers, pagination stops early on `< 10` results).
   - Fixture response parsing for Organic, embedded Local 3-Pack, Maps, cost extraction, and error handling (`401`, `429`, `INVALID_LOCATION`).
3. **Tracker & store integration tests (`runner.test.ts`, `analytics.test.ts`):**
   - In-memory/temp SQLite migrations and CRUD constraints.
   - Within-run query deduplication, monthly spend cap rejection, retry on `429`, partial-failure persistence, and **Retry Failed** recovery.
   - Retroactive competitor backfill against existing snapshots with zero extra provider calls.
   - Quick lookup -> Save as Tracked Business preserves fetched snapshots without re-fetching.
4. **Scheduler, Auth & Report tests (`ticker.test.ts`, `session.test.ts`, `csv.test.ts`):**
   - Daily/weekly due-window calculation, idempotency within the same day/week, and SQLite lease lock preventing overlap.
   - Session cookie signing/tamper rejection and share-link expiry/revocation enforcement.
   - CSV quoting/escaping for commas, quotes, and empty ranks.
5. **Build & runtime checks:**
   - `npm run typecheck` (`tsc --noEmit`)
   - `npm test`
   - `npm run build` (`next build` standalone)
   - Local live verification at `http://localhost:3200` using Demo mode (seed sample data, run check, inspect SERP drawer, add competitor with backfill, run quick lookup, open `/r/[token]`).
