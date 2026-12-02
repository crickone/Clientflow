# Stage 2C — Biometric Consumer AI in `/app` & Member Retention Engine

Date: 2026-12-02
Status: Approved (Track 2, Phase 3)

## Goal

Turn the member PWA (`/app`) into an intelligent daily wellness & booking companion powered by each member's real wearables, InBody scans, bookings, and prepaid credits — while giving operators automated Outcome Proof Reports and predictive churn interception.

## 1. Biometric Recovery & Next-Best-Action Engine

- **Pure model (`app/src/lib/clientapp/biometricCoach.ts` + `biometricCoach.test.ts`):**
  - Combines `ReadinessSnapshot`, latest InBody scan delta, active prepaid `packages` (remaining sessions & expiry date), and next booked session to produce up to 2 concrete, non-medical **Member Recommendations**:
    - Low readiness (`score < 60`) -> suggests a recovery/mobility session (using an active package credit if held, or linking to `/app/timetable`).
    - Peak readiness (`score >= 80`) -> encourages hitting today's strength or conditioning plan.
    - Expiring or low package credits (`remaining <= 2` or `daysToExpiry <= 14`) -> helpful reminder so prepaid sessions never go unused.
  - Every generated recommendation message passes `checkClinicalGuardrail` with zero clinical/medical claims.
- **Member Home UI (`app/src/components/clientapp/BiometricActionsCard.tsx`):**
  - Mounted cleanly on `/app` Home (`app/src/app/app/page.tsx`) directly beneath `ReadinessRingCard` whenever actionable biometric or credit cues exist.

## 2. 24/7 Safe Self-Service Client Concierge

- **Pure intent router & deterministic responder (`app/src/lib/clientapp/conciergeModel.ts` + `conciergeModel.test.ts`):**
  - Strictly scoped to the authenticated member's own context (`clientId` only; zero cross-client access).
  - First passes the member's message through `checkClinicalGuardrail`: any medical red flag or clinical advice question immediately returns a calm hand-off directing them to their coach/GP or emergency services.
  - Handles core operational questions deterministically with real live data and 1-tap deep links:
    - Package & credit balances (`sessions remaining`, `expiry`)
    - Active membership status & next billing date
    - Upcoming class / appointment schedule & reschedule link (`/app/timetable`)
    - Wearable readiness & latest InBody progress summary (`/app/progress`)
    - Receipts & tax/insurance claims (`/app/receipts`)
- **API & UI:**
  - `POST /api/app/concierge` (`app/src/app/api/app/concierge/route.ts`) guarded via `getCurrentClient()`.
  - `/app/concierge` page + `ClientConciergeView.tsx` interactive chat UI + quick-prompt chips, linked cleanly from `/app/profile` and `/app` Home.

## 3. Automated Outcome Proof Reports & Predictive Churn Interception

- **Pure engine (`app/src/lib/retention/outcomeAndChurn.ts` + `outcomeAndChurn.test.ts`):**
  - `buildOutcomeProofReport(input)`: Correlates attended sessions + logged workouts against InBody skeletal muscle / body fat deltas and wearable HRV / resting-HR / sleep trends over a rolling window, generating an honest, verifiable proof card & summary bullets.
  - `scoreMemberChurnRisk(input)`: Explainable 0–100 churn score (`low | medium | high`) combining attendance recency, drop-off vs prior 30-day baseline, missed/no-show count, and unused expiring package credits, paired with concrete operator intervention suggestions.

## Verification

1. `npm test -- src/lib/clientapp/biometricCoach.test.ts`
2. `npm test -- src/lib/clientapp/conciergeModel.test.ts`
3. `npm test -- src/lib/retention/outcomeAndChurn.test.ts`
4. `npm run typecheck` and clean `rm -rf .next && npx next build`.
