# Adonis Phase A — 24/7 Proactive Operator & Verified ROI Engine Design

**Date:** 2026-12-03
**Status:** Approved design — ready for user spec review before implementation planning
**Roadmap Context:** Phase A of the 4-phase Adonis upgrade (Phase A: 24/7 Proactive Operator + ROI Engine -> Phase B: Owner Command Anywhere -> Phase C: 100x Smarter Core -> Phase D: Custom Plain-English Routines & Frontier Interactive Workspace).

---

## 1. Purpose & Success Criteria

Today Adonis has 90+ tools, Studio Memory, Continuous Edit Learning, and a Graduated Autonomy Policy (`shadow` | `approve` | `autopilot`), yet 4 of its 5 routines are not wired to proactive background execution and operators have no single Action Queue or verified proof of revenue recovered.

Phase A turns Adonis into a **24/7 proactive studio operator** with a self-improving trust flywheel:

1. **Detect real opportunities deterministically** across 6 operational routines with near-zero idle LLM cost.
2. **Surface every proposal in one prioritized Action Queue** (plus a 3-item urgent strip on the `/adonis` home screen) with exact message/budget previews, inline editing, and 1-click Approve / Batch Approve / Dismiss.
3. **Close the Edit-Learning + Earned Trust flywheel:** Inline edits feed directly into Continuous Edit Learning (`recordHumanMessageEdit`); once any `approve`-tier routine achieves >= 90% unchanged approval over >= 10 decided actions, Adonis prompts a calm 1-click upgrade to `autopilot`.
4. **Prove real payback honestly:** A strict 7-day DB Attribution Verifier separates **Verified EUR Recovered** (backed only by confirmed bookings, class check-ins, payments, or executed Meta budget trims) from **Pending Opportunity EUR** and **Hours Saved**.

---

## 2. Data Model (`adonis_actions`)

Add one tenant-scoped SQLite table `adonis_actions` to both `app/src/lib/db/schema.ts` and `ensureTenantTables()` in `app/src/lib/db/tenant.ts` (preserving `schemaParity.test.ts`).

### Columns
| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Action identifier |
| `domain` | `TEXT NOT NULL` | `slot_fill_outreach` \| `churn_recovery` \| `lead_rescue` \| `review_replies` \| `ad_budget_shift` \| `inbox_replies` |
| `dedupe_key` | `TEXT NOT NULL` | Deterministic key preventing duplicates per client/slot/review/ad-set/message |
| `status` | `TEXT NOT NULL` | `pending` \| `shadow` \| `auto_executed` \| `approved` \| `edited_approved` \| `dismissed` \| `held` \| `expired` \| `failed` |
| `priority` | `INTEGER NOT NULL DEFAULT 50` | 0..100 queue sort order (higher surfaces first) |
| `confidence` | `REAL NOT NULL DEFAULT 0.9` | 0..1 model/detector confidence |
| `target_type` | `TEXT NOT NULL` | `client` \| `lead` \| `google_review` \| `ad_set` \| `message` |
| `target_id` | `TEXT NOT NULL` | Stringified target record ID (supports numeric IDs and Meta/Google string IDs) |
| `target_label` | `TEXT NOT NULL` | Human name shown on card (e.g. client name, ad-set name, reviewer name) |
| `title` | `TEXT NOT NULL` | Short imperative summary shown in queue |
| `rationale` | `TEXT NOT NULL` | Plain-English explanation of why Adonis proposed this action |
| `preview_text` | `TEXT NOT NULL` | Exact outbound message or Meta budget diff shown to the operator |
| `edited_text` | `TEXT` | Final outbound text when edited inline before approving |
| `payload_json` | `TEXT NOT NULL` | Frozen structured JSON payload executed verbatim on approval/autopilot |
| `expected_value_cents` | `INTEGER NOT NULL DEFAULT 0` | Pending opportunity estimate in minor currency units |
| `verified_value_cents` | `INTEGER` | Strictly NULL until confirmed by DB booking/payment or verified Meta trim |
| `verified_reason` | `TEXT` | Human-readable DB proof (e.g. `"Booked Sports massage Thu 14:00 — EUR 64"`) |
| `verified_at` | `INTEGER` | Epoch ms when attribution was verified |
| `minutes_saved` | `INTEGER NOT NULL DEFAULT 4` | Conservative staff-time estimate credited only once executed |
| `autonomy_tier` | `TEXT NOT NULL` | Effective tier (`shadow` \| `approve` \| `autopilot`) when created |
| `guardrail_reasons_json` | `TEXT NOT NULL DEFAULT '[]'` | JSON string array of any triggered safety/guardrail reasons |
| `outcome_error` | `TEXT` | Last provider failure reason if status is `failed` |
| `decided_by_user_id` | `INTEGER` | Staff user ID who approved/edited/dismissed (NULL for autopilot/shadow) |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |
| `decided_at` | `INTEGER` | Epoch ms |
| `executed_at` | `INTEGER` | Epoch ms |
| `expires_at` | `INTEGER` | Optional expiry epoch ms (e.g. slot start time for slot-fill outreach) |

### Indexes
- `idx_adonis_actions_status_prio` on `(status, priority DESC, created_at DESC)` — fast Action Queue queries & live badge counts.
- `idx_adonis_actions_domain_dedupe` on `(domain, dedupe_key)` — instant duplicate suppression.
- `idx_adonis_actions_target_exec` on `(target_type, target_id, executed_at)` — 7-day contact cooldown checks and 7-day DB attribution scans.

---

## 3. Unified Autonomy Policy & Non-Overridable Guardrails

Extend `app/src/lib/adonis/autonomyPolicy.ts` backward-compatibly:

1. **Domains:** `morning_brief`, `inbox_replies`, `slot_fill_outreach`, `churn_recovery`, `lead_rescue`, `review_replies`, `ad_budget_shift`, `voice_booking`. All default to `"approve"`.
2. **Additional Policy Controls:**
   - `dailyProactiveOutreachCap`: integer `1..40`, default `15` (hard ceiling `40`).
   - `quietHoursStartHm` / `quietHoursEndHm`: defaults `"20:00"` to `"08:30"` (`Europe/Dublin`), protecting clients from late-night automated texts.
3. **Non-Overridable Rules inside `evaluateAutonomy`:**
   - **Clinical & sensitive hold:** `checkClinicalGuardrail(outboundText)` or `sensitive: true` always returns `hold_for_human` across every tier.
   - **Low-star review hold:** `reviewRating <= 3` always returns `hold_for_human`. Only 4–5 star reviews are eligible for `autopilot`.
   - **Studio daytime hours:** Proactive customer outreach (`slot_fill_outreach`, `churn_recovery`, `lead_rescue`) outside daytime hours downgrades `execute_now` -> `queue_approval` (held calmly until morning).
   - **7-day client cooldown:** Any proactive outreach target contacted by an executed proactive action within the last 7 days is skipped at detection time and blocked again at execution time.
   - **Daily caps:** Exceeding `dailyProactiveOutreachCap` or daily Meta ad-shift `%` / `EUR` caps downgrades `execute_now` -> `queue_approval`.
4. **Unified Inbox Pipeline:** `app/src/lib/inbox/triagePipeline.ts` evaluates `AutonomyPolicy.tiers.inbox_replies` + `checkClinicalGuardrail` and records each inbox triage decision (`shadow`, `pending`, `auto_executed`, `held`) into `adonis_actions` while preserving existing inbox draft rows so `/communication` continues working seamlessly.

---

## 4. Proactive Engine, Detectors & Safe Execution

### 4.1 Scan Cadence (`app/src/lib/adonis/proactiveEngine.ts`)
- Wired into `app/src/lib/dispatch/ticker.ts` (`runTenant`) via a per-tenant 15-minute throttle (`settings` key `adonis_proactive_last_scan_ms`), plus an on-demand **Scan now** endpoint (`POST /api/adonis/actions`).
- Every detector runs deterministic SQL/domain checks first and skips metered drafting whenever zero fresh candidates exist or the tenant is at its monthly AI cap.
- Before creating new items, expires stale `pending` rows whose `expires_at <= now`.

### 4.2 The Six Detectors
1. **`slot_fill_outreach`:** Checks open appointment/class slots over the next 48 hours (prioritizing same-day/next-day openings). Matches active opted-in clients with unused package credits or matching past therapies who have no upcoming booking and are outside the 7-day cooldown. Drafts a short WhatsApp invite using Studio Memory + Learned Edit Style (`expected_value_cents` = therapy/session price; `expires_at` = slot start time; max 3 proposals per scan).
2. **`churn_recovery`:** Pulls high-risk regulars from `app/src/lib/retention/clientChurn.ts` plus appointments/bookings marked `no_show` in the last 48 hours (excluding clients with an upcoming booking or within the 7-day cooldown). Drafts a warm WhatsApp check-in (`expected_value_cents` = average therapy price or EUR 50 fallback; max 3 proposals per scan).
3. **`lead_rescue`:** Finds open leads (excluding won/lost/unsubscribed) with no reply or gone silent for 24–72 hours. Reuses `app/src/lib/ai/draftFollowup.ts` to produce a single concrete next-step nudge (`expected_value_cents` = studio's median intro/therapy value; max 3 proposals per scan).
4. **`review_replies`:** Scans synced unanswered Google reviews (`google_reviews`). Reuses `app/src/lib/ai/draftReviewReply.ts`. Reviews with rating `<= 3` are marked `held`; 4–5 star reviews follow `policy.tiers.review_replies` (`minutes_saved` = 3).
5. **`ad_budget_shift`:** Once per local day (after `08:30`), computes 7-day room/service utilization + active Meta ad-set metrics and invokes `buildClosedLoopRecommendations()` in `app/src/lib/ads/closedLoopModel.ts`. Emits budget trim/scale actions with exact before -> after daily EUR diff (`minutes_saved` = 10).
6. **`inbox_replies`:** Recorded live from `triagePipeline.ts` whenever inbound WhatsApp/DM messages are triaged (`minutes_saved` = 3).

### 4.3 Unified Gated Executor (`app/src/lib/adonis/proactiveExecutor.ts`)
One function `executeProactiveAction(tenantId, actionId, opts)` serves Autopilot, 1-click Approve, and Batch Approve:
- Re-validates action status (`pending`, `held` for individual human approve only, or `failed` on retry) and re-runs `checkClinicalGuardrail` on the final outbound text (if Autopilot, any flag aborts execution and moves status to `held`).
- Executes strictly via vetted existing primitives:
  - Outreach (`slot_fill_outreach`, `churn_recovery`, `lead_rescue`, `inbox_replies`): `sendReply` in `app/src/lib/chat/reply.ts`.
  - Reviews (`review_replies`): Google Business Profile reply service in `app/src/lib/google/business.ts`.
  - Meta Ads (`ad_budget_shift`): `setAdSetBudget` / `setCampaignBudget` in `app/src/lib/ads/service.ts`.
- **Edit-Learning & Earned Trust wiring:** When `opts.editedText` differs from `preview_text`, saves `edited_text`, sets status to `edited_approved`, and triggers non-blocking `recordHumanMessageEdit(...)`. Unchanged approvals record status `approved`.
- **Failure isolation:** Provider errors set `status = 'failed'` and `outcome_error`, never throwing unhandled errors into the ticker.

---

## 5. Strict 7-Day Verified Attribution & Earned Trust

### 5.1 Attribution Verifier (`app/src/lib/adonis/proactiveAttribution.ts`)
Runs hourly (throttled per tenant in `ticker.ts`) over executed actions (`approved`, `edited_approved`, `auto_executed`) from the last 7 days where `verified_at IS NULL`:
- **Client/Lead outreach (`slot_fill_outreach`, `churn_recovery`, `lead_rescue`, `inbox_replies`):**
  - Checks tenant DB for a non-cancelled `appointments` row, `class_bookings` row, or positive revenue `payments` row linked to that client/lead created strictly *after* `executed_at` and within 7 days.
  - On first confirmed match, records `verified_value_cents` (actual appointment price or payment amount in cents), `verified_reason` (human proof line), and `verified_at`.
  - Never attributes duplicate revenue from the same appointment/payment to two different actions (first matching executed action claims the booking/payment ID via a deterministic tag in `verified_reason`).
- **Ad budget trims (`ad_budget_shift` with negative delta):**
  - Once at least 24 hours have passed since execution and the ad set budget remains at or below the trimmed budget, credits `abs(delta_cents) * min(7, elapsedDays)` as verified ad spend saved.
- **No inflation:** Unmatched actions leave `verified_value_cents = NULL`. Pending items contribute only to **Pending Opportunity EUR**, never to **Verified EUR Recovered**.

### 5.2 Earned Trust Scoring (`app/src/lib/adonis/proactiveModel.ts`)
Pure function `computeEarnedTrust(rows, policy)`:
- For each routine domain currently in `approve` tier, counts decided reviews (`approved`, `edited_approved`, `dismissed`) over the last 60 days.
- `unchangedRate = approved / (approved + edited_approved + dismissed)`.
- When `totalDecided >= 10` and `unchangedRate >= 0.90`, marks `readyForAutopilot = true` and emits a 1-click upgrade recommendation for the UI (respecting a per-domain dismiss flag in `settings` so dismissed banners never nag).

---

## 6. UI Architecture & API Contracts

### 6.1 API Routes
- **`GET /api/adonis/actions`** (`guard("user")`): Query `?tab=needs_review|shadow|executed&domain=all|...`. Returns `{ ok, actions, counts: { needsReview, shadow, executed }, kpis30d: { verifiedValueCents, pendingOpportunityCents, minutesSaved, actionsExecuted, verifiedProofs }, trustScores, lastScanAt, canAct }`.
- **`POST /api/adonis/actions`** (`guard("admin")`): Runs an immediate proactive scan + attribution refresh for the current tenant and returns updated counts.
- **`PATCH /api/adonis/actions`** (`guard("admin")`): Actions `{ op: "approve", id, editedText? }`, `{ op: "dismiss", id }`, `{ op: "retry", id }`, `{ op: "batch_approve_safe", ids? }` (strictly skips `held` rows), `{ op: "promote_autopilot", domain }`, `{ op: "dismiss_trust_prompt", domain }`.
- **`GET/PUT /api/adonis/routines`**: Extended cleanly with the 3 new domains, `dailyProactiveOutreachCap`, and per-routine `trustScore`.

### 6.2 Workspace UI (`/adonis`)
1. **`AdonisView.tsx`:** Adds **`Action Queue`** tab beside `Chat`, `Routines`, and `Studio Memory` with a live hairline badge displaying `counts.needsReview` when `> 0`.
2. **`ActionQueuePanel.tsx`:**
   - Monochrome Obsidian / Cream Paper design system matching `adonisWorkspace.css` (zero emojis, plain studio-owner language).
   - **Verified Impact Strip:** 4 crisp cells (**Verified EUR Recovered (30d)** with expandable DB proof list, **Pending Opportunity EUR**, **Hours Saved (30d)**, **Actions Run**) + **Scan now** button.
   - **Earned Trust Banner:** Calm 1-click **Switch to Autopilot** / **Not now** prompt whenever a routine crosses 90%+ unchanged approval across >= 10 actions.
   - **Filter tabs & Batch Approve:** `Needs review`, `Shadow log`, `Executed & verified`, plus **Approve all safe** (explicitly excludes `held` clinical or 1–3 star review items).
   - **Action Cards:** Routine badge, target name, rationale, expected EUR, inline editable message box (or Meta budget diff table), confidence pill, and **Approve & run** / **Dismiss** / **Retry**. Held items display their exact guardrail reason cleanly.
3. **`EmptyState.tsx` / `AdonisChat.tsx` Home Strip:** Displays up to 3 top-priority waiting proposals directly under the Morning Brief cards with 1-click **Approve** and **Open Action Queue** link.

---

## 7. Verification & Testing Plan

1. **Pure unit tests (`app/src/lib/adonis/proactiveModel.test.ts`):**
   - Guardrails: clinical hold, 1–3 star review hold, quiet hours downgrade, daily cap downgrade, 7-day cooldown filtering.
   - Earned Trust calculation (`<10` sample stays ineligible, `>=10` at `90%+` triggers prompt, dismissed domains stay muted).
   - 30-day KPI aggregation separating verified EUR, pending EUR, and hours saved.
2. **Tenant DB integration tests (`app/src/lib/adonis/proactiveEngine.test.ts`):**
   - Deduplication and 7-day cooldown across repeated scans.
   - Inline edit approval triggers `recordHumanMessageEdit` and records `edited_approved`.
   - `batch_approve_safe` executes `pending` rows and strictly refuses `held` clinical/low-star rows.
   - Strict 7-day DB attribution verifies real bookings/payments after `executed_at`, ignores pre-existing bookings, and never double-credits one booking to two actions.
3. **Repo guards & build checks:**
   - `schemaParity.test.ts`, `autonomyPolicy.test.ts`, `routinesModel.test.ts`, `emphasisBudget.app.test.ts`, `dohertyFeedback.test.ts` (zero violations in touched files), `tsc --noEmit`, and clean `npx next build`.
