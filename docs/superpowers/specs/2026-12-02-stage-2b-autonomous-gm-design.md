# Stage 2B — Closed-Loop Autonomous GM

Date: 2026-12-02
Status: Approved (Track 2, Phase 2)

## Goal

Turn Adonis from a chat assistant that waits for prompts into a safe, closed-loop General Manager with graduated autonomy tiers, deterministic clinical guardrails, daily 07:30 morning brief delivery, live voice booking tools, and capacity-coupled Meta Ads + slot-fill optimization.

## 1. Graduated Autonomy Policy Engine & `adonis_map` Graduation

- **Pure engine (`app/src/lib/adonis/autonomyPolicy.ts` + `autonomyPolicy.test.ts`):**
  - Tiers per domain (`inbox_replies`, `slot_fill_outreach`, `ad_budget_shift`, `voice_booking`, `morning_brief`):
    - `"shadow"` — logs what Adonis would execute without sending or queuing action noise.
    - `"approve"` (default) — queues an approval card in the cockpit.
    - `"autopilot"` — executes automatically only if confidence >= category threshold, monetary/budget delta <= daily caps, and zero clinical-claim guardrails trip.
  - **Deterministic Clinical Guardrail (`checkClinicalGuardrail`):** Blocks auto-send on any outbound message mentioning diagnosis, medical cures, prescriptions, or emergency/clinical red flags (pregnancy complications, chest pain, acute severe injury, self-harm), forcing `"held"` for human review.
- **Per-tenant persistence (`app/src/lib/adonis/autonomyStore.ts`):** Reads/writes policy under tenant settings key `adonis_autonomy_policy`.
- **Graduate `adonis_map`:** Remove `defaultRollout: "none"` in `app/src/lib/features.ts` so every business gets Adonis's connected business map by default; update `app/src/lib/features.test.ts`.

## 2. Scheduled 07:30 Morning Operations Brief Delivery

- **Pure schedule & digest builder (`app/src/lib/adonis/morningBriefModel.ts` + `morningBriefModel.test.ts`):**
  - `isMorningBriefDue({ nowMs, timeZone, sendTimeHm, lastSentDate })` — returns today's ISO date when local clock >= `sendTimeHm` (default `"07:30"`) and not yet sent today.
  - `formatMorningBriefMessage(snapshot)` — concise, plain-text WhatsApp digest (zero emojis) summarizing unread enquiries, pending Adonis approvals, today's bookings vs open slots, weekly revenue, and a deep link to `/adonis`.
- **Dispatcher (`app/src/lib/adonis/morningBriefDelivery.ts`):**
  - Runs per tenant inside `app/src/lib/dispatch/ticker.ts` (no-op unless tenant has enabled Morning Brief delivery and configured an owner WhatsApp number), sends via `sendWhatsAppText`, and writes `morning_brief_last_sent` idempotently.

## 3. Full-Duplex Live Voice Booking Closer

- **Server tool handler (`app/src/app/api/voice/tools/route.ts` + `app/src/lib/voice/liveBooking.ts` + `liveBooking.test.ts`):**
  - Handles real-time ElevenLabs Conversational AI tool calls during live inbound/outbound calls:
    - `check_availability`: Queries live `offer(dayPlan(date), ...)` and returns spoken-friendly open times.
    - `book_appointment`: Books via `bookAppointment({ ..., enforceGrid: true, override: false })` so voice bookings obey exact room/machine/rota rules, updates pipeline stage, and returns confirmation details.
  - Fail-closed tenant resolution via `resolveProviderCall(conversation_id)` + constant-time shared secret verification (`ELEVENLABS_TOOL_SECRET` / `ELEVENLABS_WEBHOOK_SECRET`). Added to `PUBLIC_API_PREFIXES` in `middleware.ts`.

## 4. Closed-Loop Meta Ads + Capacity Slot-Fill Optimizer

- **Pure optimizer (`app/src/lib/ads/closedLoopModel.ts` + `closedLoopModel.test.ts`):**
  - Combines room/class capacity utilization (`bookedSlots / totalSlots`), ad set CPA/ROAS & spend, and `AutonomyPolicy` caps to emit ranked recommendations:
    - `scale_ad_budget` when rooms are under-utilized (< 65%) and CPA/ROAS is healthy, clamped strictly to `dailyAdShiftCapPct` & `dailyAdShiftCapCents`.
    - `trim_ad_budget` when rooms are nearly sold out (>= 90% utilization) or CPA breaches ceiling with zero conversions.
    - `slot_fill_outreach` when near-term open slots (>= 2 in next 48h) can be filled from warm bundle holders / recent clients.
  - Every action is tagged with its exact autonomy verdict (`shadow | approve | autopilot | held`) via `evaluateAutonomy`.

## Verification

1. `npm test -- src/lib/features.test.ts`
2. `npm test -- src/lib/adonis/autonomyPolicy.test.ts`
3. `npm test -- src/lib/adonis/morningBriefModel.test.ts`
4. `npm test -- src/lib/voice/liveBooking.test.ts`
5. `npm test -- src/lib/ads/closedLoopModel.test.ts`
6. `npm run typecheck` and clean `rm -rf .next && npx next build`.
