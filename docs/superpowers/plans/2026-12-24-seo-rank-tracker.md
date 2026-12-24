# SEO Rank Tracker Implementation Plan

> **For agentic workers:** Execute task-by-task using TDD, running `npm test` and `npm run typecheck` after each task and committing only `seo-tracker/` and plan files (never touching unrelated dirty files in `app/`, `sites/`, or `tools/`).

**Goal:** Build a standalone internal agency SEO rank tracker (`seo-tracker/`) that tracks Google Organic (#1-#100) and Google Local Pack / Maps (#1-#20) positions for businesses and competitors using DataForSEO, Serper.dev, and a deterministic Demo provider.

**Architecture:** Self-contained Next.js 15 App Router + TypeScript + SQLite (`better-sqlite3`, WAL mode) application on port `3200`. Every rank check stores reusable `serp_snapshots` (Organic + Local 3-Pack + Maps) and derives materialized `rank_history` rows for both the target business and all named competitors, enabling free competitor tracking, retroactive competitor history backfill, and a full SERP Inspector drawer.

**Tech Stack:** Node 22, Next.js 15 (`output: "standalone"`), React 19, TypeScript 5, Tailwind CSS 3, `better-sqlite3`, `lucide-react`, `recharts`, `zod`, `tsx`.

## Global Constraints
- Location: `/Users/truep/Desktop/Clients/Renova/seo-tracker/` (standalone package, `dev` on port `3200`).
- Zero emojis anywhere in UI, code, comments, logs, docs, or commit messages; use `lucide-react` icons.
- Dark-first Obsidian OLED palette (`#000000` bg, `#0E0E10` surface-1, `#161618` surface-2, `#5B95FF` accent, `#3FB950` success, `#E5B449` warning, `#F85149` danger), crisp `tabular-nums` for ranks and deltas.
- Web Crypto (`crypto.subtle`) for session HMAC so `src/lib/auth/session.ts` works in both Edge `middleware.ts` and Node API routes.
- All external SERP provider calls accept an injectable `fetchImpl` so tests run offline with zero API spend.
- Analytics must distinguish "checked and not ranked" (`snapshot_id IS NOT NULL AND rank IS NULL`) from "check failed" (`snapshot_id IS NULL`).
- Never stage or commit unrelated pre-existing dirty files outside `seo-tracker/` and `docs/superpowers/plans/`.

---

## File Map

- **Config & Runtime:** `seo-tracker/package.json`, `tsconfig.json`, `next.config.mjs`, `tailwind.config.ts`, `postcss.config.mjs`, `.gitignore`, `.env.local.example`, `Dockerfile`, `.dockerignore`, `scripts/test.mjs`
- **Database:** `src/lib/db/client.ts`, `src/lib/db/migrations.ts`, `src/lib/db/migrations.test.ts`
- **Matcher & Reports:** `src/lib/tracker/matcher.ts`, `src/lib/tracker/matcher.test.ts`, `src/lib/reports/csv.ts`, `src/lib/reports/csv.test.ts`
- **SERP Providers:** `src/lib/serp/types.ts`, `src/lib/serp/locations.ts`, `src/lib/serp/dataforseo.ts`, `src/lib/serp/dataforseo.test.ts`, `src/lib/serp/serper.ts`, `src/lib/serp/serper.test.ts`, `src/lib/serp/demo.ts`, `src/lib/serp/demo.test.ts`, `src/lib/serp/registry.ts`
- **Tracker Core:** `src/lib/tracker/store.ts`, `src/lib/tracker/runner.ts`, `src/lib/tracker/runner.test.ts`, `src/lib/tracker/analytics.ts`, `src/lib/tracker/analytics.test.ts`, `src/lib/tracker/demoSeed.ts`
- **Scheduler & Auth:** `src/lib/scheduler/ticker.ts`, `src/lib/scheduler/ticker.test.ts`, `src/lib/auth/session.ts`, `src/lib/auth/session.test.ts`, `src/middleware.ts`
- **API Routes:** `src/app/api/{health,auth/login,auth/logout,businesses,businesses/[id],businesses/[id]/keywords,businesses/[id]/keywords/[keywordId],businesses/[id]/competitors,businesses/[id]/competitors/[competitorId],businesses/[id]/check,businesses/[id]/history,businesses/[id]/export.csv,businesses/[id]/shares,businesses/[id]/shares/[shareId],snapshots/[id],lookup,lookup/save,demo/seed,settings,settings/test-provider,cron/run}/route.ts`
- **UI & Components:** `src/app/globals.css`, `src/app/layout.tsx`, `src/app/login/page.tsx`, `src/app/page.tsx`, `src/app/lookup/page.tsx`, `src/app/businesses/[id]/page.tsx`, `src/app/r/[token]/page.tsx`, `src/app/settings/page.tsx`, `src/components/{AppShell,RankBadge,SerpInspectorDrawer,TrendChart,BusinessDetailClient,OverviewClient,LookupClient,SettingsClient,PublicReportClient}.tsx`

---

### Task 1: Project Scaffold, Config, SQLite Client & Migrations

**Files:**
- Create: `seo-tracker/package.json`, `seo-tracker/tsconfig.json`, `seo-tracker/next.config.mjs`, `seo-tracker/tailwind.config.ts`, `seo-tracker/postcss.config.mjs`, `seo-tracker/.gitignore`, `seo-tracker/.env.local.example`, `seo-tracker/Dockerfile`, `seo-tracker/.dockerignore`, `seo-tracker/scripts/test.mjs`
- Create: `seo-tracker/src/lib/db/client.ts`, `seo-tracker/src/lib/db/migrations.ts`, `seo-tracker/src/lib/db/migrations.test.ts`
- Create: `seo-tracker/src/app/api/health/route.ts`

**Interfaces:**
- Produces:
  - `openDatabase(dbPath?: string): Database.Database` (creates parent dir, enables WAL, FK, busy_timeout, runs migrations)
  - `getDb(): Database.Database` (process singleton reading `process.env.SEO_TRACKER_DB_PATH` or `data/seo-tracker.db`)
  - `runMigrations(db: Database.Database): void` (idempotent table + index creation + default `app_settings` seeding)
  - `DEFAULT_SETTINGS: Record<string, string>`

- [ ] **Step 1:** Create project config files (`package.json`, `tsconfig.json`, `next.config.mjs`, `tailwind.config.ts`, `postcss.config.mjs`, `.gitignore`, `.env.local.example`, `Dockerfile`, `.dockerignore`, `scripts/test.mjs`).
- [ ] **Step 2:** Run `cd seo-tracker && npm install` and confirm dependencies install cleanly.
- [ ] **Step 3:** Write `src/lib/db/migrations.test.ts` verifying all 10 tables (`schema_migrations`, `businesses`, `competitors`, `keywords`, `check_runs`, `check_run_errors`, `serp_snapshots`, `rank_history`, `share_links`, `app_settings`, `scheduler_locks`), unique constraints, cascade deletes, default settings, and idempotent re-runs.
- [ ] **Step 4:** Implement `src/lib/db/migrations.ts`, `src/lib/db/client.ts`, and `src/app/api/health/route.ts`.
- [ ] **Step 5:** Run `cd seo-tracker && npm test -- src/lib/db/migrations.test.ts && npm run typecheck`. Expected: PASS.
- [ ] **Step 6:** Commit Task 1 files (`git add seo-tracker`).

---

### Task 2: Pure Domain/Maps Matcher & CSV Export Builder

**Files:**
- Create: `seo-tracker/src/lib/tracker/matcher.ts`, `seo-tracker/src/lib/tracker/matcher.test.ts`
- Create: `seo-tracker/src/lib/reports/csv.ts`, `seo-tracker/src/lib/reports/csv.test.ts`

**Interfaces:**
- Consumes: `OrganicEntry`, `MapsEntry` shape (defined cleanly in `src/lib/serp/types.ts` or exported matching types shared with `lib/serp`).
- Produces:
  - `normalizeDomain(input: string | null | undefined): string`
  - `normalizeBusinessName(input: string | null | undefined): string`
  - `matchOrganic(entries: OrganicEntry[], targetDomain: string): { rank: number; url: string } | null`
  - `matchMaps(entries: MapsEntry[], target: MatchTarget): { rank: number; rating: number | null; reviewCount: number | null; placeId: string | null; title: string } | null`
  - `buildRankingsCsv(rows: CsvRankingRow[]): string`

- [ ] **Step 1:** Create `src/lib/serp/types.ts` with canonical `SerpQuery`, `OrganicEntry`, `MapsEntry`, `OrganicSerpResult`, `MapsSerpResult`, `SerpProvider`, `SerpProviderError`.
- [ ] **Step 2:** Write failing tests in `src/lib/tracker/matcher.test.ts` covering URL/domain normalization, subdomain matching, sponsored exclusion, Place ID precedence over name match, legal suffix stripping (`Ltd`, `Limited`, `Inc`, `LLC`), and short-word false-positive rejection.
- [ ] **Step 3:** Write failing tests in `src/lib/reports/csv.test.ts` covering RFC-4180 quoting (commas, quotes, newlines), null ranks, and header order.
- [ ] **Step 4:** Implement `src/lib/tracker/matcher.ts` and `src/lib/reports/csv.ts`.
- [ ] **Step 5:** Run `cd seo-tracker && npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 6:** Commit Task 2 files.

---

### Task 3: SERP Providers (DataForSEO, Serper.dev, Demo, Registry)

**Files:**
- Create: `seo-tracker/src/lib/serp/locations.ts`
- Create: `seo-tracker/src/lib/serp/dataforseo.ts`, `seo-tracker/src/lib/serp/dataforseo.test.ts`
- Create: `seo-tracker/src/lib/serp/serper.ts`, `seo-tracker/src/lib/serp/serper.test.ts`
- Create: `seo-tracker/src/lib/serp/demo.ts`, `seo-tracker/src/lib/serp/demo.test.ts`
- Create: `seo-tracker/src/lib/serp/registry.ts`

**Interfaces:**
- Consumes: `SerpProvider`, `SerpQuery`, `SerpProviderError` (`src/lib/serp/types.ts`), `normalizeDomain` (`src/lib/tracker/matcher.ts`), `AppSettings` from `app_settings`.
- Produces:
  - `formatDataForSeoLocation(location: string, countryCode: string): string`
  - `createDataForSeoProvider(opts?: { login?: string; password?: string; fetchImpl?: typeof fetch }): SerpProvider`
  - `createSerperProvider(opts?: { apiKey?: string; unitCostUsd?: number; fetchImpl?: typeof fetch }): SerpProvider`
  - `createDemoProvider(opts?: { nowFn?: () => Date }): SerpProvider`
  - `resolveActiveProvider(settings: Record<string, string>): { provider: SerpProvider; configuredProviders: Record<"dataforseo" | "serper" | "demo", boolean>; effectiveMode: "dataforseo" | "serper" | "demo" }`

- [ ] **Step 1:** Write failing unit tests for DataForSEO, Serper.dev, and Demo providers with mocked `fetchImpl` fixture responses (Organic + Local 3-Pack + Maps, cost extraction, early pagination exit, auth/rate-limit/invalid-location errors, deterministic demo output with `demoHints`).
- [ ] **Step 2:** Implement `locations.ts`, `dataforseo.ts`, `serper.ts`, `demo.ts`, and `registry.ts`.
- [ ] **Step 3:** Run `cd seo-tracker && npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 4:** Commit Task 3 files.

---

### Task 4: Tracker Store, Check Runner, Analytics & Demo Seeder

**Files:**
- Create: `seo-tracker/src/lib/tracker/store.ts`
- Create: `seo-tracker/src/lib/tracker/runner.ts`, `seo-tracker/src/lib/tracker/runner.test.ts`
- Create: `seo-tracker/src/lib/tracker/analytics.ts`, `seo-tracker/src/lib/tracker/analytics.test.ts`
- Create: `seo-tracker/src/lib/tracker/demoSeed.ts`

**Interfaces:**
- Consumes: `getDb`/`openDatabase`, `SerpProvider`, `resolveActiveProvider`, `matchOrganic`, `matchMaps`, `normalizeDomain`.
- Produces:
  - Store CRUD for `businesses`, `competitors` (auto-triggers `backfillCompetitorHistory`), `keywords` (single & bulk paste with deduplication), `share_links`, `app_settings`, `serp_snapshots`, `check_runs`.
  - `runBusinessCheck(db, businessId, opts)`: dedup by `query_key`, concurrency cap 3, retry 429/5xx up to 2 times, monthly spend cap check, partial-failure persistence, optional `keywordIds` / `retryRunId`.
  - `runQuickLookup(db, input, opts)` & `saveQuickLookupAsBusiness(db, payload)`.
  - `backfillCompetitorHistory(db, businessId, competitorId): number`.
  - Analytics queries: `getPortfolioSummary(db)`, `getBusinessOverview(db, businessId)`, `getKeywordTable(db, businessId)`, `getBusinessTrendSeries(db, businessId, keywordId?)`, `getCompetitorMatrix(db, businessId)`, `getPublicReportPayload(db, token)`.
  - `seedDemoWorkspace(db)`: creates 2 realistic Irish local businesses (e.g. a wellness clinic in Clonmel and a gym in Cork) with competitors, keywords, and 14 days of historical snapshots and rank rows.

- [ ] **Step 1:** Write failing integration tests in `src/lib/tracker/runner.test.ts` and `src/lib/tracker/analytics.test.ts` using isolated temp SQLite files and stub providers.
- [ ] **Step 2:** Implement `store.ts`, `runner.ts`, `analytics.ts`, and `demoSeed.ts`.
- [ ] **Step 3:** Run `cd seo-tracker && npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 4:** Commit Task 4 files.

---

### Task 5: Scheduler, Web Crypto Auth Session, Middleware & REST API Routes

**Files:**
- Create: `seo-tracker/src/lib/scheduler/ticker.ts`, `seo-tracker/src/lib/scheduler/ticker.test.ts`
- Create: `seo-tracker/src/lib/auth/session.ts`, `seo-tracker/src/lib/auth/session.test.ts`
- Create: `seo-tracker/src/middleware.ts`
- Create all API route handlers under `seo-tracker/src/app/api/**`

**Interfaces:**
- Consumes: `getDb`, `store.ts`, `runner.ts`, `analytics.ts`, `demoSeed.ts`, `registry.ts`, `buildRankingsCsv`.
- Produces:
  - `runDueSchedules(db, opts?: { now?: Date; providerOverride?: SerpProvider })`: SQLite lease lock + daily/weekly due-window check + idempotency.
  - `startScheduler()`: safe idempotent 15-minute `setInterval` (skipped when `DISABLE_SCHEDULER=1`).
  - `signSessionToken`, `verifySessionToken`, `isAuthEnabled`, `verifyAdminPassword`.
  - Complete JSON/CSV REST API with Zod request validation and proper HTTP status codes (`200`, `201`, `400`, `401`, `402` spend cap, `404`, `409` duplicate).

- [ ] **Step 1:** Write failing tests in `ticker.test.ts` (daily/weekly due logic, same-day idempotency, lock prevents overlap) and `session.test.ts` (sign/verify roundtrip, tamper rejection, expiry rejection).
- [ ] **Step 2:** Implement `ticker.ts`, `session.ts`, `middleware.ts`, and all API routes.
- [ ] **Step 3:** Run `cd seo-tracker && npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 4:** Commit Task 5 files.

---

### Task 6: Obsidian Workbench UI, Charts, SERP Inspector & Shareable Report

**Files:**
- Create: `seo-tracker/src/app/globals.css`, `seo-tracker/src/app/layout.tsx`
- Create: `seo-tracker/src/components/AppShell.tsx`, `src/components/RankBadge.tsx`, `src/components/TrendChart.tsx`, `src/components/SerpInspectorDrawer.tsx`
- Create: `seo-tracker/src/app/login/page.tsx`
- Create: `seo-tracker/src/app/page.tsx` + `src/components/OverviewClient.tsx`
- Create: `seo-tracker/src/app/lookup/page.tsx` + `src/components/LookupClient.tsx`
- Create: `seo-tracker/src/app/businesses/[id]/page.tsx` + `src/components/BusinessDetailClient.tsx`
- Create: `seo-tracker/src/app/r/[token]/page.tsx` + `src/components/PublicReportClient.tsx`
- Create: `seo-tracker/src/app/settings/page.tsx` + `src/components/SettingsClient.tsx`

**Interfaces:**
- Consumes: Server queries from `analytics.ts` / `store.ts` / `registry.ts` and client mutations against `/api/*`.
- Visual rules: Obsidian OLED tokens matching AdonisAgent, zero emojis, `lucide-react` icons, `tabular-nums`, inverted Y-axis Recharts line chart (`#1` at top), slide-over SERP Inspector drawer with one-click `+ Track` competitor promotion, `@media print` clean white sheet for `/r/[token]`.

- [ ] **Step 1:** Create `globals.css`, `layout.tsx`, and shared UI components (`AppShell`, `RankBadge`, `TrendChart`, `SerpInspectorDrawer`).
- [ ] **Step 2:** Implement `Overview` (`/`), `Quick Lookup` (`/lookup`), `Business Detail` (`/businesses/[id]`), `Public Report` (`/r/[token]`), `Settings` (`/settings`), and `Login` (`/login`).
- [ ] **Step 3:** Run `cd seo-tracker && npm run typecheck && npm run build`. Fix any type or SSR/client boundary issues.
- [ ] **Step 4:** Commit Task 6 files.

---

### Task 7: Final Verification & Live Smoke Test

- [ ] **Step 1:** Run full `cd seo-tracker && npm run typecheck && npm test && npm run build`.
- [ ] **Step 2:** Boot local server (`PORT=3200 node .next/standalone/server.js` or `npm run dev` against a temporary test DB) and exercise live HTTP flows:
  - `GET /api/health` -> `200 ok`
  - `POST /api/demo/seed` -> creates 2 sample businesses with 14-day history
  - Verify `/`, `/lookup`, `/businesses/1`, `/settings` return `200` with rendered HTML
  - Exercise `POST /api/lookup`, `POST /api/lookup/save`, `POST /api/businesses/1/check`, `GET /api/businesses/1/export.csv`, `POST /api/businesses/1/shares` -> `GET /r/<token>` -> `200`
  - Stop temporary server and remove temporary verification DB.
- [ ] **Step 3:** Verify `git status` confirms only intended `seo-tracker/` and plan/spec commits were created, with zero regressions to unrelated workspace files.
