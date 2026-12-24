# Keyword Research & Page Planner Implementation Plan

**Goal:** Add saved keyword research, SERP opportunity scoring, two-pass anti-cannibalization page clustering, and copy-ready SEO page blueprints to `seo-tracker/`.

**Tasks:**
1. **Migration v2 & SERP Provider Research Extensions:** Add `research_sessions`, `research_clusters`, `research_keywords` in `migrations.ts`; add `relatedSearches` & `peopleAlsoAsk` to `OrganicSerpResult`, `fetchAutocomplete` to `SerpProvider`, and `fetchDataForSeoVolumes` batch helper in `dataforseo.ts`.
2. **Pure Research Engine (TDD):** Implement `classifier.ts`, `scoring.ts`, `cluster.ts`, `blueprint.ts` with comprehensive `*.test.ts` suites.
3. **Store & Discovery Orchestrator (TDD):** Implement `store.ts` and `discover.ts` with `discover.test.ts` (SQLite persistence, spend cap guard, send-to-tracker, build-status updates).
4. **REST API Routes:** `/api/research`, `/api/research/[id]`, `/api/research/[id]/clusters/[clusterId]`, `/api/research/[id]/track`, `/api/research/[id]/export.csv`.
5. **UI Workbench:** Sidebar entry in `AppShell.tsx`, `/research` (`ResearchHubClient.tsx`), `/research/[id]` (`ResearchSessionClient.tsx`), and `PageBlueprintDrawer.tsx`.
6. **Verification:** `npm run typecheck`, `npm test`, `npm run build`, and live verification against Clonmel on Serper.dev.
