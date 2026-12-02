# Stage 1E — Member Mobile App (`/app`) Elevation & Curated Tenant Presets

Date: 2026-12-02
Status: Approved (Track 1 final stage; no agency whitelabeling of Adonis)

## Goal

Elevate the customer-facing member mobile PWA (`/app`) and its operator preview screen (`/my-app`) from a generic sRGB theme shell into a designer-crafted consumer wellness experience that wears each business's brand proudly while retaining subtle "Powered by ADONIS" attribution.

## Scope & Boundaries

- **Staff dashboard stays ADONIS:** Staff chrome continues to use hand-tuned ADONIS Obsidian / Daylight + Clinical Cobalt (`themeForMode(themeMode)`). No agency whitelabeling of the staff workspace.
- **Customer surfaces wear the business's brand:** `/app`, campaign landing pages, and transactional client emails read `getTheme()` / `getThemeForTenant(tenantId)`.
- **Zero broken routes or tests:** Existing `/app` tab routes (`/app`, `/app/timetable`, `/app/nutrition`, `/app/workouts`, `/app/programs`, `/app/progress`, `/app/body`, `/app/profile`) remain intact.
- **Strict repo rules:** Zero emojis anywhere in UI, copy, comments, or tests; all biometric/milestone metrics strictly derived from real logged data with zero fabricated claims.

## 1. Curated Perceptual Tenant Presets (`app/src/lib/theme.ts`)

Add `CLIENT_APP_PRESETS`: 6 hand-tuned, WCAG AA contrast-verified surface palettes selectable per tenant:

1. **Obsidian Performance** (`obsidian-performance`) — `#0B0C0E` canvas, `#131519` / `#1A1D23` / `#232730` dark slate ladder, `#5B95FF` Cobalt accent (`#071226` button ink).
2. **Warm Clinical** (`warm-clinical`) — `#F6F4EF` warm ivory canvas, `#FFFFFF` lifted cards, `#ECE8DF` secondary, `#1F6E5C` deep clinical teal accent (`#FFFFFF` button ink).
3. **Botanical Wellness** (`botanical-wellness`) — `#0D1412` deep pine canvas, `#141F1C` / `#1B2A26` / `#243631` surfaces, `#34D399` botanical mint accent (`#062018` button ink).
4. **Editorial Light** (`editorial-light`) — `#F7F5F2` alabaster canvas, `#FFFFFF` lifted cards, `#EFEAE3` secondary, `#B84B27` terracotta clay accent (`#FFFFFF` button ink).
5. **Athletic Carbon** (`athletic-carbon`) — `#0D0F12` carbon canvas, `#15181D` / `#1D2128` / `#262B34` surfaces, `#F0823E` solar copper accent (`#1A0D05` button ink).
6. **Monochrome Minimal** (`monochrome-minimal`) — `#0A0A0B` obsidian ink canvas, `#141416` / `#1C1C20` / `#26262B` surfaces, `#E4E4E7` brushed silver accent (`#0A0A0B` button ink).

- Extend `ThemeConfig` with optional `presetId?: string`, persisted via `setTheme()` in `settings.ts`.
- When `presetId` matches a preset, `resolveThemeVars` uses its exact perceptual surface ladder and adapts `--accent`, `--accent-hover`, `--accent-ink`, and `--accent-contrast` if the operator selects a custom accent override, guaranteeing WCAG AA contrast (`>= 4.5:1`) on text and buttons.
- Pin every preset's primary/secondary/tertiary text and button contrast in `app/src/lib/theme.test.ts`.

## 2. Live Client App Theme Studio on `/my-app`

- Replace the stale "Settings -> Appearance" note on `/my-app` with `ClientAppThemeStudio` (`app/src/components/clientapp/ClientAppThemeStudio.tsx`) backed by `saveClientAppThemeAction` (`app/src/app/my-app/actions.ts`, admin-gated via `requireAdmin()`).
- Operators select any of the 6 presets or customize their accent hex swatch, save, and see the embedded live `/app/login` mobile preview refresh immediately.

## 3. Elevated Mobile Frame & Subtle ADONIS Colophon

- Upgrade `ClientAppFrame.tsx`:
  - iOS safe-area bottom inset (`paddingBottom: max(10px, env(safe-area-inset-bottom))`).
  - Active pill highlight (`var(--accent-soft)`) on active dock tab + `aria-current="page"`.
  - Clean sticky frosted header using tenant logo.
- Add `PoweredByAdonis` component (`<AdonisMark size={13} /> Powered by ADONIS`) placed unobtrusively at the foot of `/app/login` and `/app/profile`.

## 4. Wearable Readiness Ring & Biometric Summary

- Pure model `app/src/lib/wearables/readiness.ts` (+ `readiness.test.ts`):
  - Computes `ReadinessSnapshot` (`score` 0-100, `band`: `"peak" | "steady" | "recover"`, plain-English cue, latest sleep/HRV/RHR/steps, source label) from recent `WearableDay[]`.
  - Prefers native `readiness` score (Oura/Whoop), falling back transparently to sleep + HRV/RHR signals relative to the member's 7-day personal average.
- `ReadinessRingCard` component renders a crisp SVG radial ring with `tabular-nums` metrics on `/app` Home whenever the member has connected wearable readings in the last 7 days, linking directly to `/app/progress#biometrics`.
- Upgrade `WearableSummary.tsx` on `/app/progress` to incorporate the readiness ring header when readiness/recovery data exists.

## 5. Shareable Outcome Proof Milestone Card

- Pure model `app/src/lib/clientapp/milestones.ts` (+ `milestones.test.ts`):
  - Derives a truthful `MilestoneSummary | null` from logged workouts, weekly streak, strength gain %, and InBody scan deltas. Returns `null` when the member has no meaningful milestones yet.
- `MilestoneShareCard` component on `/app/progress`:
  - Renders a high-craft milestone card wearing the tenant's business name and accent with subtle "Powered by ADONIS" attribution.
  - Client-side HTML5 `<canvas>` export generates a crisp `1080x1350` PNG card for `navigator.share({ files })` (with automatic PNG download fallback).

## Verification

1. `cd app && npm test -- src/lib/theme.test.ts` (all 6 presets + Obsidian/Daylight WCAG AA contrast verified).
2. `cd app && npm test -- src/lib/wearables/readiness.test.ts` and `src/lib/clientapp/milestones.test.ts`.
3. `cd app && npm test -- src/components/clientapp/home/homeModel.test.ts` and `src/lib/wearables/model.test.ts`.
4. `cd app && npm run typecheck` and clean `rm -rf .next && npx next build`.
