# Adonis Phase A — 24/7 Proactive Operator & Verified ROI Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a 24/7 proactive operator engine backed by one tenant-scoped `adonis_actions` ledger table, six deterministic-first routine detectors, a single gated executor tied into Continuous Edit Learning and Earned Trust scoring, strict 7-day DB revenue attribution, and a unified Action Queue + `/adonis` home urgent strip.

**Architecture:** One tenant-plane SQLite table (`adonis_actions`) stores every proactive proposal across its lifecycle (`pending`, `shadow`, `auto_executed`, `approved`, `edited_approved`, `dismissed`, `held`, `expired`, `failed`). Pure decision, guardrail, Earned Trust, and KPI logic lives in `autonomyPolicy.ts` and `proactiveModel.ts`; DB storage, safe execution, detectors, and attribution live in focused server modules (`proactiveStore.ts`, `proactiveExecutor.ts`, `proactiveEngine.ts`, `proactiveAttribution.ts`) invoked calmly from `dispatch/ticker.ts` and `inbox/triagePipeline.ts`, and surfaced via `/api/adonis/actions` into `ActionQueuePanel.tsx` and `EmptyState.tsx`.

**Tech Stack:** Next.js 15 App Router, TypeScript, Drizzle ORM + better-sqlite3 (per-tenant SQLite DBs), Node `tsx` test runner (`npm test -- <path>`), monochrome Obsidian / Cream Paper CSS tokens (`adonisWorkspace.css`).

## Global Constraints

- Zero emojis anywhere in UI, copy, comments, logs, tests, or commit messages.
- Plain studio-owner language in all user-facing copy (no developer/AI jargon).
- Strict tenant isolation: every DB query and background job must run inside `runWithTenant(tenantId, ...)` or use `getTenantDbById(tenantId)`.
- Every LLM call must go through `meteredCreate` / existing metered AI helpers (`draftFollowup`, `draftReviewReply`, `triageMessage`) and fail soft on `AiCapError` or missing keys.
- Hard safety invariants are non-overridable: `checkClinicalGuardrail` flags, `sensitive: true`, and 1–3 star Google reviews ALWAYS return `hold_for_human` and are ALWAYS skipped by `batch_approve_safe`.
- Every new tenant table must be added in BOTH `app/src/lib/db/schema.ts` AND `ensureTenantTables` in `app/src/lib/db/tenant.ts` (`schemaParity.test.ts` pins parity).
- Never use `<Button disabled={pending/loading/saving}>` without `loading={...}` (`dohertyFeedback.test.ts` pins this).

---

### Task 1: Tenant DB Schema (`adonis_actions`) + Parity Verification

**Files:**
- Modify: `app/src/lib/db/schema.ts` (append `adonisActions` table and `AdonisAction` type at bottom)
- Modify: `app/src/lib/db/tenant.ts` (add `CREATE TABLE IF NOT EXISTS adonis_actions` + 3 indexes in `ensureTenantTables`)
- Test: `app/src/lib/db/schemaParity.test.ts`

**Interfaces:**
- Produces: `adonisActions` Drizzle table export and `AdonisAction` / `NewAdonisAction` types in `@/lib/db/schema`.

- [ ] **Step 1: Add `adonisActions` table to `app/src/lib/db/schema.ts`**

Append `adonisActions` with columns `id`, `domain`, `dedupeKey` (`dedupe_key`), `status`, `priority`, `confidence`, `targetType` (`target_type`), `targetId` (`target_id`), `targetLabel` (`target_label`), `title`, `rationale`, `previewText` (`preview_text`), `editedText` (`edited_text`), `payloadJson` (`payload_json`), `expectedValueCents` (`expected_value_cents`), `verifiedValueCents` (`verified_value_cents`), `verifiedReason` (`verified_reason`), `verifiedAt` (`verified_at`), `minutesSaved` (`minutes_saved`), `autonomyTier` (`autonomy_tier`), `guardrailReasonsJson` (`guardrail_reasons_json`), `outcomeError` (`outcome_error`), `decidedByUserId` (`decided_by_user_id`), `createdAt` (`created_at`), `decidedAt` (`decided_at`), `executedAt` (`executed_at`), `expiresAt` (`expires_at`), and indexes `idx_adonis_actions_status_prio`, `idx_adonis_actions_domain_dedupe`, and `idx_adonis_actions_target_exec`.

- [ ] **Step 2: Add matching `CREATE TABLE IF NOT EXISTS adonis_actions` and indexes to `app/src/lib/db/tenant.ts`**

Add matching SQL DDL inside `ensureTenantTables` right after `lead_source_refs`.

- [ ] **Step 3: Run schema parity verification**

Run: `cd app && npm test -- src/lib/db/schemaParity.test.ts`
Expected: PASS (`0` parity mismatches).

---

### Task 2: Extended `AutonomyPolicy`, `RoutinesModel` & Pure `proactiveModel.ts`

**Files:**
- Modify: `app/src/lib/adonis/autonomyPolicy.ts`
- Modify: `app/src/lib/adonis/autonomyPolicy.test.ts`
- Modify: `app/src/lib/adonis/routinesModel.ts`
- Modify: `app/src/lib/adonis/routinesModel.test.ts`
- Create: `app/src/lib/adonis/proactiveModel.ts`
- Create: `app/src/lib/adonis/proactiveModel.test.ts`

**Interfaces:**
- Produces in `autonomyPolicy.ts`:
  - `AutonomyDomain` union expanded with `"churn_recovery" | "lead_rescue" | "review_replies"`
  - `AutonomyPolicy` extended with `dailyProactiveOutreachCap`, `quietHoursStartHm`, `quietHoursEndHm`
  - `isWithinQuietHours(nowMs, startHm, endHm, timeZone?)`
  - `evaluateAutonomy` enforcing low-star `reviewRating <= 3`, studio quiet hours on proactive outreach, and daily outreach cap
- Produces in `proactiveModel.ts`:
  - `ProactiveDomain`, `ProactiveActionStatus`, `ProactiveActionPayload` discriminated union, `EarnedTrustSummary`, `ProactiveKpis30d`
  - `computeEarnedTrust(rows, policy, dismissedDomains, nowMs)`
  - `computeProactiveKpis30d(rows, nowMs)`
  - `isSafeForBatchApprove(row)` (strictly excludes `held` and non-`pending`)

- [ ] **Step 1: Extend `autonomyPolicy.ts` and `routinesModel.ts` backward-compatibly**
- [ ] **Step 2: Create `proactiveModel.ts` with pure payload typing, Earned Trust (`>= 10` decided & `>= 90%` unchanged), 30d KPI aggregation, and batch safety predicates**
- [ ] **Step 3: Add unit tests in `autonomyPolicy.test.ts`, `routinesModel.test.ts`, and `proactiveModel.test.ts` and verify all pass**

Run: `cd app && npm test -- src/lib/adonis/autonomyPolicy.test.ts && npm test -- src/lib/adonis/routinesModel.test.ts && npm test -- src/lib/adonis/proactiveModel.test.ts`
Expected: PASS.

---

### Task 3: Proactive Tenant Store (`proactiveStore.ts`) & Unified Gated Executor (`proactiveExecutor.ts`)

**Files:**
- Create: `app/src/lib/adonis/proactiveStore.ts`
- Create: `app/src/lib/adonis/proactiveExecutor.ts`

**Interfaces:**
- Consumes: `adonisActions` from `@/lib/db/schema`, `ProactiveDomain` / `ProactiveActionPayload` from `./proactiveModel`, `evaluateAutonomy` / `checkClinicalGuardrail` from `./autonomyPolicy`, `sendReply` from `@/lib/chat/reply`, `replyToGoogleReview` from `@/lib/google/business`, `setAdSetBudget` / `setCampaignBudget` from `@/lib/ads/service`, `recordHumanMessageEdit` from `./editLearning`.
- Produces:
  - `proactiveStore.ts`: `createProactiveAction`, `hasActiveOrRecentDedupe`, `wasContactedProactivelyWithinDays`, `countProactiveOutreachToday`, `expireStaleProactiveActions`, `listProactiveActions`, `getProactiveActionById`, `listActionsForTrustAndKpis`, `getDismissedTrustDomains`, `dismissTrustDomain`, `getLastProactiveScanAt`, `setLastProactiveScanAt`.
  - `proactiveExecutor.ts`: `executeProactiveAction(tenantId, actionId, opts)`, `dismissProactiveAction(tenantId, actionId, userId)`, `batchApproveSafeActions(tenantId, userId, ids?)`.

- [ ] **Step 1: Implement `proactiveStore.ts` with tenant-explicit `getTenantDbById(tenantId)` queries**
- [ ] **Step 2: Implement `proactiveExecutor.ts` enforcing clinical re-check, vetted provider execution, inline edit -> `recordHumanMessageEdit` wiring, and fail-soft status updates**

---

### Task 4: Proactive Detectors (`proactiveEngine.ts`), Strict 7-Day Attribution (`proactiveAttribution.ts`), Ticker & Inbox Triage Wiring

**Files:**
- Create: `app/src/lib/adonis/proactiveEngine.ts`
- Create: `app/src/lib/adonis/proactiveAttribution.ts`
- Modify: `app/src/lib/inbox/triagePipeline.ts`
- Modify: `app/src/lib/dispatch/ticker.ts`
- Create: `app/src/lib/adonis/proactiveEngine.test.ts`

**Interfaces:**
- Consumes: `proactiveStore.ts`, `proactiveExecutor.ts`, `computeClientChurnMap`, `buildClosedLoopRecommendations`, `draftFollowup`, `draftReviewReply`, `listStoredReviews`, `listAdCampaigns`, `getAdsOverview`, `dayPlan`/`offer`.
- Produces:
  - `runProactiveScan(tenantId, opts?)` and `runProactiveScanIfDue(tenantId, nowMs?)`
  - `runProactiveAttribution(tenantId, nowMs?)` and `runProactiveAttributionIfDue(tenantId, nowMs?)`

- [ ] **Step 1: Implement `proactiveEngine.ts` with the 5 scheduled deterministic-first detectors (`slot_fill_outreach`, `churn_recovery`, `lead_rescue`, `review_replies`, `ad_budget_shift`)**
- [ ] **Step 2: Implement `proactiveAttribution.ts` with strict 7-day DB booking/class/payment verification + Meta ad trim verification and anti-double-claim tagging**
- [ ] **Step 3: Wire `triagePipeline.ts` to consult `AutonomyPolicy.tiers.inbox_replies` + `checkClinicalGuardrail` and record inbox triage outcomes into `adonis_actions`**
- [ ] **Step 4: Wire `runProactiveScanIfDue` and `runProactiveAttributionIfDue` into `dispatch/ticker.ts`**
- [ ] **Step 5: Write and run `proactiveEngine.test.ts` covering dedupe, 7-day cooldown, quiet hours, clinical/low-star holds, batch safe skipping held rows, inline edit -> edit learning, and strict 7-day DB attribution**

Run: `cd app && npm test -- src/lib/adonis/proactiveEngine.test.ts`
Expected: PASS.

---

### Task 5: API Routes (`/api/adonis/actions` + Extended `/api/adonis/routines`)

**Files:**
- Create: `app/src/app/api/adonis/actions/route.ts`
- Modify: `app/src/app/api/adonis/routines/route.ts`

**Interfaces:**
- Produces:
  - `GET /api/adonis/actions` (`guard("user")`): returns `{ ok, actions, counts, kpis30d, trustScores, lastScanAt, canAct }`
  - `POST /api/adonis/actions` (`guard("admin")`): triggers immediate scan + attribution refresh
  - `PATCH /api/adonis/actions` (`guard("admin")`): handles `approve`, `dismiss`, `retry`, `batch_approve_safe`, `promote_autopilot`, `dismiss_trust_prompt`
  - `GET /api/adonis/routines`: includes `trustScores` alongside `policy`

- [ ] **Step 1: Create `app/src/app/api/adonis/actions/route.ts`**
- [ ] **Step 2: Extend `app/src/app/api/adonis/routines/route.ts` with `trustScores`**

---

### Task 6: Action Queue UI, Routines Upgrade & `/adonis` Home Screen Urgent Strip

**Files:**
- Create: `app/src/components/adonis/ActionQueuePanel.tsx`
- Modify: `app/src/components/adonis/AdonisView.tsx`
- Modify: `app/src/components/adonis/RoutinesPanel.tsx`
- Modify: `app/src/components/adonis/chat/EmptyState.tsx`
- Modify: `app/src/components/adonis/chat/AdonisChat.tsx`
- Modify: `app/src/components/adonis/adonisWorkspace.css`
- Modify: `app/src/components/adonis/chat/chat.css`

- [ ] **Step 1: Build `ActionQueuePanel.tsx` (Verified Impact Strip + expandable DB proof drawer, Earned Trust Banner with 1-click Switch to Autopilot, Needs Review / Shadow / Executed filters, Approve All Safe button, inline editable Action Cards with held guardrail badges)**
- [ ] **Step 2: Add `Action Queue` tab with live waiting count badge in `AdonisView.tsx` (supports `/adonis?tab=queue` and updates badge on approval/scan)**
- [ ] **Step 3: Update `RoutinesPanel.tsx` with daily proactive outreach cap input and per-routine Earned Trust progress badge**
- [ ] **Step 4: Add top-3 urgent proactive proposals strip on `/adonis` home screen (`EmptyState.tsx` + `AdonisChat.tsx`) with 1-click Approve and Open Action Queue link**
- [ ] **Step 5: Style cleanly in `adonisWorkspace.css` and `chat.css` matching Obsidian / Cream Paper monochrome system**

---

### Task 7: Full Verification, Clean Production Build, Commit, Push & Railway Deploy

- [ ] **Step 1: Run unit, integration, parity, AI guard, and UI guard tests + `tsc --noEmit`**
  - `npm test -- src/lib/db/schemaParity.test.ts`
  - `npm test -- src/lib/adonis/autonomyPolicy.test.ts`
  - `npm test -- src/lib/adonis/routinesModel.test.ts`
  - `npm test -- src/lib/adonis/proactiveModel.test.ts`
  - `npm test -- src/lib/adonis/proactiveEngine.test.ts`
  - `npm test -- src/lib/adonis/editLearningModel.test.ts`
  - `npm test -- src/lib/inbox/autoReplyDecision.test.ts`
  - `npm test -- src/lib/ai/meteredGuard.test.ts`
  - `npm test -- src/lib/ai/modelLiterals.test.ts`
  - `npm test -- src/components/emphasisBudget.app.test.ts`
  - Verify zero violations in touched files in `dohertyFeedback.test.ts` and zero emojis across all touched files.
  - `npm run typecheck`
- [ ] **Step 2: Clean production build (`rm -rf .next && npx next build`), restore `app/next-env.d.ts`, commit scoped Phase A files cleanly on `main`, push to `origin/main`**
- [ ] **Step 3: Deploy with `cd app && railway up --detach`, wait via `schedule`, verify `SUCCESS` and live HTTP checks on `/api/health` and `/api/adonis/actions`**
