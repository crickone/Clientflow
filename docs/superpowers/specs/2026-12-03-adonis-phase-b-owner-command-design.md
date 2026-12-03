# Adonis Phase B — Owner Command Anywhere Design

**Date:** 2026-12-03
**Status:** Approved by user — ready for implementation
**Scope:** Screen-Aware Entity Copilot, Hands-Free Voice Polish (Auto-Send + Read Aloud), and Mobile Push-to-Approve Alerts (Staff PWA + Web Push). Dedicated platform-wide Adonis WhatsApp number intentionally deferred until a dedicated AdonisAgent number/SIM is provisioned (never routed through customer WhatsApp).

---

## 1. Live Screen-Aware Entity Copilot

- **Route Entity Parser (`app/src/lib/adonis/pageContext.ts`):**
  - Recognizes `/clients/:id`, `/leads/:id`, `/appointments/:id`, `/campaigns/:id`, and `/marketing/ads/:id`.
  - Exports `parseEntityRoute(pathname)` returning `{ entityType, entityId } | null`.
- **Server Entity Resolver (`app/src/lib/adonis/entityContext.ts` + `GET /api/adonis/context?path=...`):**
  - Auth-gated via `guard("user")`, strictly scoped to `getCurrentTenant().id`.
  - Resolves live tenant DB state for the active record:
    - `client`: name, phone/email presence, active packages + remaining sessions, churn risk band/signals (`computeClientChurnMap`), last & next visit, open `adonis_actions` items for that client.
    - `lead`: name, stage, source, recent message snippet, open `adonis_actions` items for that lead.
    - `appointment`: client name, date/time, therapies, status, payment method/package link, price.
    - `campaign`: name, status, dates, asset counts, lead count.
    - `ad_campaign`: name, status, objective, daily budget, recorded spend/leads/sales.
  - Returns `{ chipLabel, subtitle, suggestions, promptContext }` (`promptContext` bounded to <= 1,500 chars).
- **Invisible Prompt Injection (`context.ts`, `conversation.ts`, `/api/agents/[key]/conversations/[id]/route.ts`, `CopilotDrawer.tsx`, `AdonisChat.tsx`):**
  - `POST /api/agents/[key]/conversations/[id]` accepts optional `screenContext?: string` on `{ type: "message" }`.
  - `composeAgentSystem(tenantId, key, { screenContext })` appends `=== CURRENT SCREEN CONTEXT ===` strictly BEFORE `SAFETY_RAILS` so it can never weaken safety or tenant isolation, and never clutters the user's visible message bubble.
  - `CopilotDrawer` displays the exact record chip & subtitle and updates its 3 quick-action chips to name that exact record.

---

## 2. Hands-Free Voice Polish

- **Pure speech text cleaner (`app/src/components/adonis/chat/speechModel.ts`):**
  - Strips `<followups>` blocks, code fences, markdown formatting, and bare URLs into crisp natural spoken sentences.
- **Voice Auto-Send (`Composer.tsx`):**
  - Optional toggle (off by default, stored in `localStorage` under `adonis_voice_autosend_v1`). When enabled, finishing a Whisper recording sends immediately without requiring a second click.
- **Read Replies Aloud (`AdonisChat.tsx`):**
  - Optional speaker toggle in chat top bar (off by default, stored in `localStorage` under `adonis_voice_readaloud_v1`) using native `window.speechSynthesis` (zero external cost, instant Stop speaking button, cancelled cleanly on unmount or new send).

---

## 3. Mobile Push-to-Approve Alerts

- **Notification Kind (`app/src/lib/notifications/model.ts`):**
  - Adds `"adonis"` to `NOTIFICATION_KINDS` (`adminOnly = true`, label `"Adonis Action Queue"`).
- **Zero-Spam Bundled Push (`proactiveModel.ts` + `proactiveEngine.ts`):**
  - Pure `buildProactivePushAlert(createdActions)` bundles newly spotted `held` or high-priority `pending` actions into at most ONE push per scan, linking directly to `/adonis?tab=queue&focus=<topId>` (or `/adonis?tab=queue`).
  - Delivered via existing `notify({ kind: "adonis", ... })` -> `sendStaffPush` on registered admin devices.
- **Deep-Link Focus & Alerts Shortcut (`app/adonis/page.tsx`, `AdonisView.tsx`, `ActionQueuePanel.tsx`):**
  - Reading `?tab=queue&focus=<id>` scrolls smoothly to and highlights that exact card for 1-thumb mobile approval.
  - Quiet **"Phone alerts"** link in the Action Queue header points admins straight to notification preferences (`/settings` / notifications bell) to turn on device push.
