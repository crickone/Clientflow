# Adonis AI Agent — Phase D: Custom Plain-English Routines & Frontier Interactive Workspace

**Date:** 2026-12-03
**Status:** Approved by user, implementing

## Goal

Give studio owners two final capabilities that close the gap against any AI assistant on earth:
1. **Custom Plain-English Routines:** Any admin can describe recurring studio jobs in plain English on a schedule (daily, weekdays, weekly, or monthly in Irish local time), run them on demand, and receive full Adonis tool-backed briefings + 1-click approval cards in a persisted Adonis thread (plus optional admin push/WhatsApp alert).
2. **Frontier Interactive Workspace in `/adonis` Chat:** Turn Adonis replies from static text into live, interactive studio workspaces — sortable/filterable/CSV-exportable data tables automatically on every markdown table, plus inline monochrome SVG charts (bar & line), KPI metric strips, Before/After diff cards, and interactive checklists via safe, validated `adonis-widget` blocks.

## Architecture

### Pillar 1 — Custom Plain-English Routines
- **`app/src/lib/adonis/customRoutinesModel.ts` (+ `.test.ts`):** Pure model, schedule due calculator (Irish time `Europe/Dublin`), local dedupe key (`YYYY-MM-DD` / `YYYY-MM`), validation, normalization, and 4 studio starter templates.
- **`app/src/lib/adonis/customRoutinesStore.ts`:** Per-tenant persistence in `settings` (`adonis_custom_routines_v1`, max 12 routines), CRUD, and atomic pre-run claim (`claimCustomRoutineRun`) to prevent double-fires across minute ticks.
- **`app/src/lib/adonis/customRoutinesRunner.ts` (+ `.test.ts`):**
  - Executes the routine prompt through the real `resolveChatAgent` + `composeAgentSystem` + `runAgentTurn` (`agentKey: "custom_routine"`).
  - Hard safety invariant: write tools are NEVER auto-executed; any proposed writes are saved as `pending.actions` (`status: "awaiting"`) in a real `agent_conversations` thread for the routine's owner admin.
  - Sends an admin notification (`notify({ kind: "adonis", ... })`) deep-linking straight to `/adonis?c=<conversationId>` when enabled, and optionally dispatches a short WhatsApp summary to the owner's configured brief number.
  - Wired into `app/src/lib/dispatch/ticker.ts` (`dispatchDueCustomRoutines`).
- **API & UI:**
  - `GET / POST / PATCH / DELETE /api/adonis/custom-routines`
  - `POST /api/adonis/custom-routines/[id]/run` (admin-only "Run now")
  - `RoutinesPanel.tsx`: monochrome "Custom routines" section with starter templates, schedule picker, Pause/Active toggle, Run now, Open last run link (`/adonis?c=<id>`), and Delete.
  - Deep-link support for `/adonis?c=<convId>` in `app/adonis/page.tsx`, `AdonisView.tsx`, and `AdonisChat.tsx`.

### Pillar 2 — Frontier Interactive Workspace
- **`app/src/components/adonis/chat/tableModel.ts` (+ `.test.ts`) & `InteractiveTable.tsx`:**
  - Upgrades every markdown table in `AnswerDocument.tsx` (`>= 2` rows) with clickable column sorting (numeric/currency/percent/text aware), quick search filtering (`>= 6` rows), Copy, and 1-click CSV download.
- **`app/src/components/adonis/chat/widgetModel.ts` (+ `.test.ts`) & `WorkspaceWidget.tsx`:**
  - Extends `markdown.ts` fenced code blocks to preserve optional `lang` (backwards-compatible when omitted) and `closed` state during streaming.
  - Parses validated ```` ```adonis-widget ```` JSON into 4 pure-React / inline-SVG interactive components:
    1. `metrics` — 2-4 KPI tiles with value, optional delta badge, and caption.
    2. `chart` — crisp monochrome SVG bar or line chart with interactive hover tooltips and CSV download.
    3. `diff` — side-by-side Before / After comparison card.
    4. `checklist` — interactive owner action checklist with progress counter.
  - Zero raw HTML injection, zero external chart packages, graceful streaming state, and clean `speechModel.ts` stripping (already strips all fenced code blocks).
  - Disciplined guidance added to `orchestrator.ts` so Adonis uses widgets only when visual clarity improves decisions.

## Guardrails
- Zero emojis anywhere in UI, code, docs, tests, or commit messages.
- Every AI call metered (`meteredGuard.test.ts` + `modelLiterals.test.ts`).
- `SAFETY_RAILS` untouched; write tools remain strictly approval-gated in custom routines.
- `emphasisBudget.app.test.ts` and `dohertyFeedback.test.ts` strictly clean.
