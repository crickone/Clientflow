# GAA Club Vertical, Unified Cardio/Circuits & Team-Sheet Visualiser — Design Spec

**Date:** 2026-12-17  
**Status:** Proposed for review  
**Scope:** Native `gaa_club` business type, unified Strength / Cardio / Circuit coaching & player-app logging, multi-squad roster & fixture planner with RSVP/availability, interactive GAA 1–15 pitch team-sheet visualiser with shareable PNG export, and GAA Adonis AI tools layered on top of all existing Adonis capabilities.

---

## 1. Goals & Non-Goals

### Goals
1. Support **GAA Clubs** as a first-class `VenueType` (`"gaa_club"`) alongside `"clinic"` and `"gym"`, with multi-squad club accounts (e.g. *Senior Hurling*, *Junior Football*, *U21s*, *Camogie*, *LGFA*).
2. Extend the existing workout program builder, standalone circuits, and client-app logger to natively handle **Cardio / Conditioning** (runs, pitch shuttles, bike/row/ski erg intervals, pace, distance, duration, RPE) and **Circuits** (rounds, EMOM, AMRAP, for-time with a built-in interval timer) — benefiting GAA clubs, gyms, and clinics alike.
3. Give GAA management a **Squads & Fixtures** workspace to plan matches and pitch training sessions (date, throw-in/start time, meet time, venue/address/Eircode/Google Maps link, home/away/neutral, competition), track player **RSVP availability** and **injury flags**, and log post-match GAA `Goals-Points` scorelines (e.g. `2-14` vs `1-13`) and attendance.
4. Provide an interactive **GAA Pitch Team-Sheet Visualiser** supporting the classic **1–15** (`1-3-3-2-3-3`) formation (plus 13/11/9-a-side underage/junior modes) with Draft/Published visibility control, live RSVP/injury indicators, player-app lineup view, and 1-tap server-rendered **PNG Team Sheet graphic** in club colours/crest for WhatsApp and Instagram.
5. Keep 100% of Adonis AI's existing capabilities active for GAA clubs while layering dedicated **GAA tools** on top (squads, bulk program assignment, fixtures, availability checks, 1–15 team sheets, and cardio/circuit programming).

### Non-Goals (YAGNI for v1)
- Live ball-by-ball match stats / GPS telemetry streaming from STATSports/PlayerTek (existing Garmin/Strava wearables already sync steps/sleep/HRV).
- GAA Foireann API sync or GAA referee/fixture scraping.
- Club lotto / juvenile safeguarding vetting workflows (can reuse existing Forms/Agreements).

---

## 2. Architecture & Domain Seams

Following `CONTEXT.md` and `/codebase-design` principles, the work is structured around three clean seams rather than spreading logic across routes:

1. **Venue Type & Feature Flag Seam (`lib/vocabulary.ts`, `lib/features.ts`, `lib/settings.ts`, `lib/tenants.ts`)**
   - `VenueType = "clinic" | "gym" | "gaa_club"`.
   - New toggleable module `gaa` in `MODULE_CATALOG` owning `/squads`, `/fixtures`, and `/team-sheet`: because `lib/features.ts` treats unset keys as ON for legacy modules, `gaa` uses `venueOnly: "gaa_club"` (or `isGaaEnabled(venueType, flags)`): ON by default for `gaa_club` tenants unless explicitly `false`, and OFF by default for `clinic`/`gym` tenants unless explicitly `true` — guaranteeing zero sidebar clutter for existing clinics and gyms.
   - `gaa_club` vocabulary:
     - `member: "Player"`, `members: "Players"`, `service: "Session"`, `services: "Sessions"`, `booking: "Fixture"`, `bookings: "Fixtures"`, `plan: "Club Membership"`, `plans: "Club Memberships"`, `bookVerb: "Schedule"`, `bookCta: "Schedule fixture"`, `programmes: "Coaching"`.
   - Default `gaa_club` tenant seeding (`seedTenant(sqlite, "gaa_club")`):
     - Seeds GAA core inbox tags (`Squad`, `Fixtures`, `Injury`, `Availability`, `Membership`, `S&C`, `Urgent`).
     - Sets default feature flags turning off clinic-only modules (`calendar: false`, `voucher_store: false`) while leaving **Squads & Fixtures (`gaa`)**, **Coaching (`workout`, `nutrition`, `forms`)**, **Client App (`client_app`)**, **Communication (`communication`)**, **Automations (`automations`)**, **Content Studio (`content_studio`)**, **Marketing (`marketing`, `email_campaigns`)**, **Memberships (`products`)**, and **Adonis** enabled and toggleable.
     - `getSchedulingMode()` returns `"timetable"` for `"gym"` and `"gaa_club"` (never showing 1-to-1 clinic treatment diaries by default).

2. **Unified Conditioning Seam (Extending `lib/workoutModel.ts`, `lib/workout.ts`, `lib/workoutLogModel.ts`, `lib/workoutLog.ts`, `lib/coaching/assignments.ts`)**
   - Every exercise row in a workout program day (`workout_exercises`) gains an additive `block_type` (`"strength" | "cardio" | "circuit"`, default `"strength"`) plus nullable structured conditioning columns so zero existing strength programs break:
     - `block_type TEXT NOT NULL DEFAULT 'strength'`
     - `cardio_modality TEXT` (`"run" | "pitch_shuttles" | "bike" | "row" | "ski" | "swim" | "other"`)
     - `distance_m INTEGER` (target distance in metres, e.g. `5000` for 5 km or `100` for 100 m shuttles)
     - `duration_sec INTEGER` (target duration in seconds, e.g. `1200` for 20 min)
     - `intervals INTEGER` (number of repeats/intervals, e.g. `8`)
     - `work_sec INTEGER` (work interval in seconds, e.g. `30`)
     - `target_pace TEXT` (free-text target pace or HR zone, e.g. `"4:15/km"` or `"Zone 2 · 140-150 bpm"`)
     - `target_rpe REAL` (1–10 scale)
     - `circuit_mode TEXT` (`"rounds" | "amrap" | "emom" | "for_time"`)
     - `circuit_id INTEGER` (soft reference to `workout_circuits.id` when linking a saved circuit)
   - Standalone circuit assignments: add `client_workout_circuits` (`id`, `client_id`, `circuit_id`, `assigned_at`) managed through `Coaching assignments` (`lib/coaching/assignments.ts`) so standalone circuits built under `/workout/circuits` can be assigned to individual players or whole squads and started directly from `/app/workouts`.
   - Workout logging actuals:
     - Extend `workout_session_exercises` with `block_type` (`"strength" | "cardio" | "circuit"`), `cardio_meta_json` (prescribed targets snapshot), and `session_rpe REAL` on `workout_sessions` (post-session 1–10 RPE + optional soreness 1–5).
     - Extend `workout_set_logs` with nullable `distance_m INTEGER`, `duration_sec INTEGER`, `rounds_completed REAL`, and `pace_text TEXT` (all additive columns via idempotent `ALTER TABLE` in `ensureTenantTables`).

3. **Deep GAA Squads, Fixtures & Team-Sheet Module (`lib/gaa/`)**
   - `lib/gaa/model.ts` (pure types, formation slot geometry, GAA `Goals-Points` math & formatting, RSVP/injury enums, Google Maps URL builder from Eircode/address — zero server-only imports).
   - `lib/gaa/store.ts` (one server-only module owning all reads/writes for squads, squad membership, player GAA profiles, fixtures/training sessions, RSVPs, attendance, and team sheets, plus bulk squad assignment delegating through `lib/coaching/assignments.ts`).
   - `lib/gaa/teamSheetImage.ts` (Satori + Sharp server-side PNG generator producing a 1080×1350 Instagram/WhatsApp-ready GAA team-sheet graphic using the club's logo, theme accent, competition, opponent, venue, throw-in time, 1–15 pitch layout, and substitutes list).

---

## 3. Database Schema Additions (Per-Tenant SQLite)

All new tables live in `app/src/lib/db/schema.ts` and `app/src/lib/db/tenant.ts` (`CREATE TABLE IF NOT EXISTS` + idempotent `ensureColumn` checks for the additive workout columns).

### `gaa_squads`
| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL` | e.g. `"Senior Hurling"`, `"Junior Football"`, `"U21 Hurling"` |
| `code` | `TEXT NOT NULL DEFAULT 'hurling'` | `"hurling" \| "football" \| "camogie" \| "lgfa"` |
| `age_group` | `TEXT` | e.g. `"Senior"`, `"Intermediate"`, `"Junior"`, `"U21"`, `"Minor"` |
| `season` | `TEXT` | e.g. `"2026"` |
| `default_format` | `INTEGER NOT NULL DEFAULT 15` | `15 \| 13 \| 11 \| 9` |
| `primary_colour` | `TEXT` | Optional squad jersey hex (falls back to tenant accent) |
| `secondary_colour` | `TEXT` | Optional trim hex |
| `is_archived` | `INTEGER NOT NULL DEFAULT 0` | |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |
| `updated_at` | `INTEGER NOT NULL` | Epoch ms |

### `gaa_squad_members`
| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK AUTOINCREMENT` | |
| `squad_id` | `INTEGER NOT NULL FK -> gaa_squads(id) CASCADE` | |
| `client_id` | `INTEGER NOT NULL FK -> clients(id) CASCADE` | |
| `primary_position` | `TEXT` | e.g. `"GK"`, `"FB"`, `"HB"`, `"MF"`, `"HF"`, `"FF"` or exact slot 1–15 |
| `secondary_position` | `TEXT` | Optional |
| `position_group` | `TEXT` | `"goalkeeper" \| "backs" \| "midfield" \| "forwards"` (for bulk assignment) |
| `default_jersey` | `INTEGER` | Optional preferred number `1..35` |
| `preferred_side` | `TEXT` | `"right" \| "left" \| "both"` |
| `availability_status` | `TEXT NOT NULL DEFAULT 'fit'` | `"fit" \| "doubtful" \| "injured" \| "unavailable"` |
| `availability_note` | `TEXT` | e.g. `"Hamstring — back 24 Dec"` |
| `added_at` | `INTEGER NOT NULL` | Epoch ms |
- Unique index: `(squad_id, client_id)`.

### `gaa_events` (Matches & Pitch Training Sessions)
| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK AUTOINCREMENT` | |
| `squad_id` | `INTEGER NOT NULL FK -> gaa_squads(id) CASCADE` | |
| `kind` | `TEXT NOT NULL` | `"match" \| "training"` |
| `title` | `TEXT NOT NULL` | e.g. `"Senior Hurling vs Thurles Sarsfields"` or `"Tuesday Pitch Session"` |
| `opponent` | `TEXT` | For matches |
| `competition` | `TEXT` | e.g. `"County Championship"`, `"League Rd 3"`, `"Challenge"` |
| `home_away` | `TEXT NOT NULL DEFAULT 'home'` | `"home" \| "away" \| "neutral"` |
| `date` | `TEXT NOT NULL` | `YYYY-MM-DD` |
| `start_time` | `TEXT NOT NULL` | `HH:mm` (throw-in or session start) |
| `meet_time` | `TEXT` | Optional `HH:mm` (e.g. `"12:45"`) |
| `venue_name` | `TEXT` | e.g. `"Semple Stadium"` or `"Main Pitch"` |
| `venue_address` | `TEXT` | Street / town |
| `venue_eircode` | `TEXT` | Irish Eircode (auto-builds Google Maps link if URL not set) |
| `venue_maps_url` | `TEXT` | Optional explicit Google Maps link |
| `notes` | `TEXT` | Kit colours, bus departure, warm-up plan |
| `status` | `TEXT NOT NULL DEFAULT 'scheduled'` | `"scheduled" \| "completed" \| "postponed" \| "cancelled"` |
| `our_goals` | `INTEGER` | Post-match GAA score |
| `our_points` | `INTEGER` | Post-match GAA score |
| `opp_goals` | `INTEGER` | Post-match GAA score |
| `opp_points` | `INTEGER` | Post-match GAA score |
| `created_at` | `INTEGER NOT NULL` | |
| `updated_at` | `INTEGER NOT NULL` | |
- Index: `(squad_id, date, start_time)`.

### `gaa_event_rsvps`
| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK AUTOINCREMENT` | |
| `event_id` | `INTEGER NOT NULL FK -> gaa_events(id) CASCADE` | |
| `client_id` | `INTEGER NOT NULL FK -> clients(id) CASCADE` | |
| `status` | `TEXT NOT NULL` | `"in" \| "doubtful" \| "out"` |
| `reason` | `TEXT` | Optional note (work, college, injury) |
| `attended` | `INTEGER` | `null \| 0 \| 1` (coach post-event roll call) |
| `minutes_played` | `INTEGER` | Optional match minutes |
| `updated_at` | `INTEGER NOT NULL` | |
- Unique index: `(event_id, client_id)`.

### `gaa_team_sheets` & `gaa_team_sheet_slots`
- **`gaa_team_sheets`**: `id`, `squad_id` (FK), `event_id` (nullable FK `gaa_events.id` ON DELETE SET NULL — null means reusable squad template), `title`, `format` (`15 | 13 | 11 | 9`, default `15`), `status` (`"draft" | "published"`), `published_at` (nullable epoch ms), `tactical_notes`, `created_at`, `updated_at`. Unique index on `event_id` (when non-null: one team sheet per match).
- **`gaa_team_sheet_slots`**: `id`, `team_sheet_id` (FK CASCADE), `slot_number` (`1..15` for starting pitch positions, `16..35` for subs bench), `client_id` (nullable FK `clients.id` ON DELETE SET NULL), `custom_label` (optional guest/unregistered player name fallback), `role_badge` (`"captain" | "vice_captain" | null`), `note` (optional match-up or tactical instruction). Unique index on `(team_sheet_id, slot_number)`.

---

## 4. GAA Pitch Formation Model (`1–15` + Underage Modes)

Defined purely in `lib/gaa/model.ts` so both the interactive web pitch board and the Satori PNG generator render from the exact same formation rows:

| Row (Bottom → Top or Top → Bottom) | 15-a-side (`1-3-3-2-3-3`) | 13-a-side (`1-2-3-2-3-2`) | 11-a-side (`1-2-2-2-2-2`) | 9-a-side (`1-2-2-2-2`) |
|---|---|---|---|---|
| **Goalkeeper** | `1` (GK) | `1` (GK) | `1` (GK) | `1` (GK) |
| **Full-Back Line** | `2` (RCB) · `3` (FB) · `4` (LCB) | `2` (RCB) · `4` (LCB) | `2` (RCB) · `4` (LCB) | `2` · `3` |
| **Half-Back Line** | `5` (RHB) · `6` (CB) · `7` (LHB) | `5` (RHB) · `6` (CB) · `7` (LHB) | `5` (RHB) · `7` (LHB) | `4` · `5` |
| **Midfield** | `8` (MF) · `9` (MF) | `8` (MF) · `9` (MF) | `8` (MF) · `9` (MF) | `6` · `7` |
| **Half-Forward Line** | `10` (RHF) · `11` (CF) · `12` (LHF) | `10` (RHF) · `11` (CF) · `12` (LHF) | `10` (RHF) · `12` (LHF) | — |
| **Full-Forward Line** | `13` (RCF) · `14` (FF) · `15` (LCF) | `13` (RCF) · `15` (LCF) | `13` (RCF) · `15` (LCF) | `8` · `9` |
| **Subs Bench** | `16+` | `14+` | `12+` | `10+` |

- GAA scoreline helper (`formatGaaScore(goals, points)`): renders `2-14 (20)` and computes winner/draw cleanly (`goals * 3 + points`).

---

## 5. UI Surfaces

### Coach / Management Web App
1. **Settings & Platform Console:** Add `"GAA Club"` option wherever `VenueType` is selectable (Settings → Venue, Platform Console tenant creation & venue-type switcher) and `gaa` toggle in Modules.
2. **Sidebar (for `gaa_club`):** Clean navigation with **Squads** (`/squads`), **Fixtures** (`/fixtures`), **Players** (`/clients`), **Coaching** (`/workout`, `/nutrition`, `/forms`), **Inbox**, **Content Studio**, **Automations**, **Adonis**.
3. **Squads (`/squads` & `/squads/[id]`):**
   - Squad cards showing code badge, player count, fit/doubtful/injured summary, and next fixture.
   - Squad detail page: player roster table (position, group, jersey #, injury status inline toggle, app-login status), **"Add players"** picker, **"Assign program / circuit / nutrition to squad"** modal (whole squad or filtered by *Backs / Midfield / Forwards*), and squad fixtures list.
4. **Fixtures & Training (`/fixtures` & `/fixtures/[id]`):**
   - Upcoming & past list with squad filter, Match vs Training filter, throw-in & meet times, venue + Google Maps link, live RSVP pill counts (`24 in · 3 doubtful · 2 out`), and GAA scoreline badges on completed matches.
   - Fixture detail page: full event details, RSVP & roll-call breakdown (who is In / Doubtful / Out / No response with reasons), post-match scoreline entry (`Goals - Points`), and direct **"Open team sheet"** action.
5. **Interactive GAA Pitch Team Sheet (`/fixtures/[id]/team-sheet`):**
   - Visual GAA pitch canvas with crisp pitch markings (20m, 45m/65m, halfway, goalposts) and the 1–15 jersey slots positioned in authentic `1-3-3-2-3-3` rows.
   - Squad panel beside the pitch showing every squad member with their live **RSVP dot** (green In / amber Doubtful / red Out / grey Pending) and **Injury badge** so selectors immediately see availability.
   - Click-to-place or drag-and-drop into any starting jersey or subs bench slot; toggle Captain `(C)` / Vice-Captain `(VC)`; copy from previous match; switch `Draft` ↔ `Published`; click **"Download team sheet PNG"** (`/api/gaa/team-sheets/[id]/image`).
6. **Workout Builder (`/workout/[id]`):**
   - Each exercise row supports switching block type between **Strength**, **Cardio**, and **Circuit** (linking a saved Circuit or entering inline stations/rounds/work/rest).

### Player App (`/app`)
1. **Bottom Nav / Home Adaptation (when `gaa` module is on and player belongs to ≥1 squad):**
   - Home surfaces the player's **Next Fixture / Pitch Session** card with 1-tap **In / Doubtful / Out** RSVP buttons + venue Maps link + **Published Team Sheet** pill when management has published the lineup.
   - Dedicated **Fixtures** page (`/app/fixtures`) listing all upcoming matches & pitch training sessions across the player's squads, with RSVP controls and tap-to-view published 1–15 pitch team sheet (`/app/fixtures/[id]`).
2. **Workouts & Conditioning (`/app/workouts` & `/app/workouts/log/[id]`):**
   - Shows assigned Workout Programs AND assigned standalone **Circuits**.
   - Active Workout Logger renders tailored inputs per `blockType`:
     - **Strength:** existing weight × reps × done checkboxes + Demo video modal.
     - **Cardio:** target distance/duration/pace/intervals badge + actual distance (km/m), time (mm:ss), pace, intervals completed, and RPE.
     - **Circuit:** built-in **Work / Rest / Round / AMRAP / EMOM countdown timer** with station checklist, rounds completed, and RPE.
   - Post-session prompt captures overall **Session RPE (1–10)** before finishing.
3. **Progress (`/app/progress`):**
   - Adds a **Conditioning & Load** card showing weekly cardio volume (km & minutes) and recent session RPE trend alongside Strength and Weight/Measurements.

---

## 6. Adonis AI Additions (Additive — All Existing Capabilities Preserved)

All existing Adonis tools, routines, Content Studio, Inbox, Marketing, and Coaching tools remain intact. On top of them, add a `gaa` tool pack (`app/src/lib/agents/tools.gaa.ts`, registered in `TOOL_DEFINITIONS` and `toolPacks.ts`, auto-loaded on `gaa_club` tenants and on-demand when GAA keywords appear):

- `list_squads` — List club squads with player counts and injury summary.
- `manage_squad` *(write)* — Create a squad, add/remove players, set player position/jersey/injury status.
- `assign_to_squad` *(write)* — Bulk assign a workout program, standalone circuit, or nutrition plan to a whole squad or position group (routes through `Coaching assignments`).
- `list_gaa_events` — List upcoming or past matches and pitch training sessions with RSVP counts and scorelines.
- `create_gaa_event` *(write)* — Schedule a match or pitch training session with opponent, competition, date, throw-in time, meet time, venue, address, Eircode, and notes.
- `update_gaa_event` *(write)* — Reschedule, update venue/notes, change status, or record final GAA scoreline (`ourGoals`, `ourPoints`, `oppGoals`, `oppPoints`).
- `get_squad_availability` — Return per-player RSVP (`in`, `doubtful`, `out`, `no_response`) and injury status for a fixture or squad.
- `set_team_sheet` *(write)* — Populate/update the 1–15 starting lineup + subs bench on a match team sheet and optionally publish it to the squad.
- Extend `create_workout_program` & `add_workout_program_days` in `tools.coaching.ts` to accept `blockType: "strength" | "cardio" | "circuit"` and conditioning fields (`cardioModality`, `distanceM`, `durationSec`, `intervals`, `workSec`, `targetPace`, `targetRpe`, `circuitMode`, `circuitId`).

---

## 7. Phased Delivery & Verification Plan

Because this spans four distinct vertical layers, it will be planned and shipped in **4 clean, independently testable phases** (each passing unit/integration tests + `npm run typecheck`):

- **Phase 1 — Foundation (`gaa_club` Venue Type + DB Schema + `lib/gaa/` Core Module + Tests):**
  `VenueType`, `VOCAB.gaa_club`, `gaa` module flag, `seedTenant("gaa_club")`, Settings/Platform Console wiring, all 6 `gaa_*` tables + additive conditioning columns, `lib/gaa/model.ts`, `lib/gaa/store.ts`, and scratch-tenant DB tests.
- **Phase 2 — Unified Cardio & Circuits (Builder + Standalone Circuit Assignment + Player Logger & Timer + Progress):**
  `workoutModel.ts`, `workout.ts`, `workoutLog.ts`, `Coaching assignments` standalone circuits, Workout Builder UI, Player App `/app/workouts` + `WorkoutLogger` (cardio inputs + circuit interval timer + session RPE) + `/app/progress` conditioning summary.
- **Phase 3 — GAA Squads, Fixtures, RSVP & Interactive 1–15 Team Sheet + Satori PNG Export + Player App Fixtures:**
  `/squads`, `/squads/[id]`, `/fixtures`, `/fixtures/[id]`, `/fixtures/[id]/team-sheet`, `/api/gaa/team-sheets/[id]/image` (Satori PNG), and Player App `/app/fixtures` + `/app/fixtures/[id]` + Home fixture/RSVP card.
- **Phase 4 — Adonis AI GAA Tools + Cardio/Circuit Program Tool Support + `CONTEXT.md` Update + End-to-End Verification:**
  `tools.gaa.ts`, `tools.coaching.ts` cardio/circuit extensions, tool registry golden snapshot update, unit/integration tests, live verification, and deployment.
