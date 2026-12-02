# Stage 1B: Simplified Sidebar IA + Live `/adonis` Cockpit — Design Spec

Date: 2026-12-02
Status: Approved

## Goal

Remove navigation nesting bloat and label collisions from the staff sidebar, adopt `<AdonisMark />` with a Clinical Cobalt attention pulse for the flagship Adonis entry, remove LLM vendor UI (`ModelPicker`) from everyday staff chat, and upgrade `/adonis` into an actionable Morning Brief + desktop Split-Pane Proposal & Preview Cockpit.

## 1. Simplified Sidebar IA & Workspace Tabs

- **Flagship Adonis Entry (`Sidebar.tsx`):**
  - Replace the generic `Bot` icon on `ADONIS_LINK` with `<AdonisMark size={18} pulse={adonisAttention > 0} />`, where `adonisAttention` reflects active items needing attention (`(navBadges["/leads"] ?? 0) + (navBadges["/communication"] ?? 0)`).
  - Style `.app-sidebar` with `background: var(--sidebar-bg)` and `border-right: 1px solid var(--hairline)` for crisp rail separation in both Obsidian and Daylight modes.
- **Flat, Unambiguous Navigation Tree (`Sidebar.tsx` + `CommandPalette.tsx`):**
  - **Pinned:** `Adonis` (`/adonis`), `Home` (`/dashboard`, renamed from `Dashboard`)
  - **Core daily (flat):** `Inbox` (`/communication`), `Leads` (`/leads`), `Clients` / `Members` (`/clients`), `Contacts` (`/contacts`), `Appointments` (`/appointments`, appointments mode) / `Timetable` (`/timetable`, timetable mode), `Diary` (`/calendar`)
  - **Single-level sections (zero 2-level nested accordions):**
    - **Growth:** `Campaign kits` (`/marketing/campaigns`), `Broadcasts & email` (`/campaigns`), `Ads` (`/marketing/ads`), `Content Studio` (`/content-studio`), `Website` (`/cms`), `Competitors` (`/marketing/research`), `Automations` (`/automations`), `Seasonal calendar` (`/marketing/calendar`)
    - **Programmes / Coaching** (`labelKey: "programmes"`): `Nutrition` (`/nutrition`), `Workouts` (`/workout`), `Forms` (`/forms`), `Attendance` (`/attendance`, timetable mode)
    - **Commerce:** `Memberships` (`/memberships`), `Package plans` (`/session-packages`), `Client bundles` (`/packages`), `Gift vouchers` (`/vouchers`), `Reports` (`/reports`)
    - **Settings:** `Settings` (`/settings`), `Staff` (`/staff`), `Client app` (`/my-app`), `Sales training` (`/training`, `optimal-health`/`renova` only), `Set-up guide` (`/setup`)
  - **Palette Coverage:** Export `PALETTE_SUB_LINKS` alongside `NAV_TOP` and `NAV_GROUPS` and include them in `CommandPalette.tsx` so every sub-route (`/campaigns/whatsapp`, `/campaigns/contacts`, `/campaigns/domains`, `/nutrition/meals`, `/nutrition/foods`, `/workout/workouts`, `/workout/exercises`, `/workout/circuits`, `/workout/library`, `/forms/initial`, `/forms/checkin`, `/forms/habits`, `/forms/contact`, `/forms/terms`) remains 100% reachable via `Cmd+K` with unambiguous titles (e.g., `Email audience` instead of duplicate `Contacts`).
- **Workspace Sub-Navigation (`WorkspaceTabs.tsx`):**
  - Create a shared client `WorkspaceTabs` bar styled with Obsidian/Daylight + Clinical Cobalt active underline and mount it in four new route layouts:
    - `app/src/app/campaigns/layout.tsx`: `Email blasts` | `WhatsApp broadcasts` | `Email audience` | `Sending domains`
    - `app/src/app/nutrition/layout.tsx`: `Plans` | `Meals` | `Foods`
    - `app/src/app/workout/layout.tsx`: `Programs` | `Workouts` | `Exercise library` | `Circuits` | (`Program library` gated on `programs` flag)
    - `app/src/app/forms/layout.tsx`: `Contact forms` | `Initial questionnaire` | `Check-in form` | `Daily habits` | `Terms and conditions`

## 2. Live `/adonis` Cockpit

- **Remove Developer Leakage (`AdonisView.tsx`):**
  - Remove `ModelPicker` from `/adonis` (admins continue to configure models at `/agents` via the header settings gear). Keep `modelChip` optional on `AdonisChatProps` for backward compatibility.
- **Morning Brief Action Cards (`lib/adonis/briefModel.ts` + `EmptyState.tsx`):**
  - Replace the plain text `"A"` emblem in `EmptyState.tsx` with `<AdonisMark size={26} pulse={hasAttention} />`.
  - Pure `buildMorningBrief(today, businessName)` generates 3 actionable cards from `/api/adonis/today`:
    1. **Lead Response:** Shows `leadsWaiting` count; clicking dispatches a prioritized draft-replies prompt straight to Adonis.
    2. **Drafts Queue:** Shows `draftsToApprove` count; clicking asks Adonis to review and summarize waiting AI drafts.
    3. **Weekly Sales / Today's Schedule:** For admins (`salesCents !== null`), shows formatted weekly online sales + order count and prompts a sales/bookings/open-slot summary; for staff, prompts today's schedule, no-shows, and open slots.
- **Desktop Split-Pane Proposal & Preview Rail (`ProposalQueuePanel.tsx` + `AdonisChat.tsx` + `chat.css`):**
  - Pure `collectCockpitPanel(exchanges)` extracts active pending proposals (`status === "awaiting" || status === "approving"`) and the latest exchange's artifacts.
  - When a conversation has open proposals, an active campaign checklist, or latest artifacts, `AdonisChat` enables `.ax-body--split`:
    - Desktop (`>= 1200px`): sticky 400px right-hand `ProposalQueuePanel` displaying pending `ApprovalCard`s, active `CampaignChecklist`, and latest `ResultCards`; inline duplicates inside `.ax-col` are hidden via CSS so Approve actions appear once.
    - Narrower viewports (`< 1200px`): right-hand rail collapses via CSS and inline cards remain in the conversation flow.

## 3. Verification

- Add `app/src/lib/adonis/briefModel.test.ts` covering `buildMorningBrief` (zero counts, active counts, staff vs admin sales visibility) and `collectCockpitPanel` (pending filtering, latest artifacts extraction).
- Add `app/src/components/layout/sidebarStructure.test.ts` asserting no 2-level nested groups remain in `NAV_GROUPS`, no duplicate labels exist across top-level nav entries, and every sub-route is indexed for `Cmd+K`.
- Run `cd app && npm run typecheck && npm test && npx next build`.
