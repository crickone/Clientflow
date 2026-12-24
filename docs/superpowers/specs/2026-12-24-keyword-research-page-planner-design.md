# Keyword Research & Page Planner — Design Specification

Date: 2026-12-24
Module: `seo-tracker/src/lib/research/` + `/research` UI

## 1. Goal
Add a standalone Keyword Research & Page Opportunity Planner inside `seo-tracker/` that discovers popular local search terms, separates rival brand searches from real page opportunities, scores SERP difficulty and content gaps, groups related keywords into non-cannibalizing **Recommended Pages**, and generates copy-ready **SEO Page Blueprints** that feed directly into RankPulse's rank tracker.

## 2. Data Sources & Provider Upgrades
- **Immediate Serper.dev support:** Uses `/autocomplete` (Google Suggest popularity order + cross-expansion frequency) and `/search` (`relatedSearches`, `peopleAlsoAsk`, top-10 organic SERP audit) within a bounded ~12-18 credit budget per session, guarded by the existing monthly spend cap.
- **Automatic DataForSEO Volume Enrichment:** Whenever `DATAFORSEO_LOGIN` + `DATAFORSEO_PASSWORD` are configured, fires one batch call to `POST /v3/keywords_data/google_ads/search_volume/live` to attach exact `monthly_volume`, `cpc_usd`, and `competition` for every discovered keyword in the target country.
- **Demo Mode:** Deterministic offline autocomplete + SERP + mock volume generator so the feature works with zero API keys and in automated tests.

## 3. SQLite Migration v2
- `research_sessions`: `id`, `business_id` (nullable FK), `title`, `seeds_json`, `location`, `country_code`, `language_code`, `provider`, `volume_source` (`'dataforseo' | 'autocomplete_signal'`), `estimated_cost_usd`, `status` (`'running' | 'completed' | 'failed'`), `error_message`, `created_at`, `finished_at`.
- `research_clusters`: `id`, `session_id` (FK CASCADE), `title`, `primary_keyword`, `slug`, `intent`, `keyword_count`, `demand_score`, `total_monthly_volume`, `difficulty_score`, `opportunity_score`, `weak_serp_signals_json`, `top_competitors_json`, `paa_questions_json`, `business_current_rank`, `business_ranking_url`, `gap_status` (`'content_gap' | 'page_2_plus' | 'top_10' | 'top_3' | 'unlinked'`), `blueprint_json`, `build_status` (`'planned' | 'in_progress' | 'published'`), `published_url`, `created_at`, `updated_at`.
- `research_keywords`: `id`, `session_id` (FK CASCADE), `cluster_id` (nullable FK SET NULL), `term`, `normalized_term`, `source` (`'seed' | 'autocomplete' | 'related' | 'paa'`), `intent` (`'local_commercial' | 'transactional' | 'informational' | 'branded_rival'`), `is_branded_rival`, `autocomplete_hits`, `best_autocomplete_pos`, `demand_score`, `monthly_volume`, `cpc_usd`, `competition`, `opportunity_score`, `tracked_keyword_id` (nullable FK SET NULL), `created_at`.

## 4. Pipeline Modules
1. **Classifier (`classifier.ts`):** Separates branded rival searches (matching tracked competitors or business titles spotted in top-10/Maps SERPs) from non-branded opportunities; tags intent (`local_commercial`, `transactional`, `informational`, `branded_rival`).
2. **Clustering (`cluster.ts`):** Pass 1 groups lexical variants by topic stem (stripping town/country/filler modifiers); Pass 2 merges candidate clusters sharing `>= 3` identical top-10 Google URLs to prevent page cannibalization.
3. **Scoring (`scoring.ts`):** Computes transparent Demand Score (`0-100`, using DataForSEO volume when available or clearly labeled Google Demand Signal on Serper), SERP Difficulty (`0-100`, flagging weak competitors like Facebook, Instagram, TripAdvisor, Yelp, Reddit, Golden Pages), Content Gap status vs linked business domain, and Opportunity Score (`0-100`).
4. **Page Blueprints (`blueprint.ts`):** Generates URL slug, 50-60 char `<title>` (service + town + shortened brand), 140-160 char meta description (service + town + CTA), H1, intent-tailored H2 outline, real FAQs, schema recommendation, and a copyable Markdown brief.

## 5. UI & Routes
- Sidebar link: **Keyword Research** (`/research`).
- `/research`: Create Research Session form (1-5 seeds, town, country, optional linked business) + saved sessions list with page-build progress.
- `/research/[id]`: Three tabs (**Recommended Pages**, **All Keywords**, **Competitor Brand Searches**), slide-over **Page Blueprint Drawer** with Copy Markdown / Copy Title & Meta, build-status tracker (`Planned` / `In Progress` / `Published`), one-click **Send to Rank Tracker**, one-click **+ Track as Competitor**, and CSV export.
