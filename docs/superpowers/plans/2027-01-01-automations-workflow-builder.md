# Adonis Workflows (Automations v2) Implementation Plan

> **For agentic workers:** Execute task-by-task with verification after each milestone. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a unified Zapier-style vertical visual workflow builder and execution engine (`workflows`, `workflow_runs`, `workflow_step_logs`) replacing the fixed Automations catalog, with real triggers, If/Else branches, delays, CRM/Task/Messaging actions, inbound/outbound Webhooks, and zero-downtime migration of Optimal Health's existing automations.

**Architecture:** Pure domain model + templates (`lib/workflows/model.ts`, `templates.ts`), tenant SQLite schema with full `tenant.ts` parity (`schemaParity.test.ts`), idempotent legacy migration bridge (`lib/workflows/migrateLegacy.ts`), deterministic step-tree execution engine + SSRF-safe webhook runner + minute-ticker resume (`lib/workflows/engine.ts`, `events.ts`, `webhook.ts`), REST + public webhook API routes, and Macro-styled Automations list + vertical visual builder UI (`components/automations/`).

**Tech Stack:** Next.js 15 App Router, TypeScript, Drizzle ORM + better-sqlite3 per-tenant DBs, Node `node:test` / `tsx` tests, CSS variables matching `adsHub.css` / `tasks.css`.

## Global Constraints
- Keep `schema.ts` and `tenant.ts` in 100% parity (verified by `npm test -- src/lib/db/schemaParity.test.ts`).
- Zero duplicate sends and zero dropped in-flight `automation_queue` sends for migrated tenants.
- Never break existing `leadFlows` / `automations` / `appointments` tests on unmigrated scratch DBs.
- Match Macro monochrome aesthetic: flat dark surfaces, no hover gradients, crisp hairlines, `+1px` typography scale, sortable table headers.
- SSRF guard on all outbound webhooks (block private/loopback/link-local/metadata ranges, 10s timeout).
- Loop guard max depth = 5 on chained workflow triggers.

---

### Task 1: Schema, Tenant Bootstrap & Workflow Domain Model

**Files:**
- Modify: `app/src/lib/db/schema.ts` (add `workflows`, `workflowRuns`, `workflowStepLogs`)
- Modify: `app/src/lib/db/tenant.ts` (add matching DDL + indexes in `ensureTenantTables`)
- Create: `app/src/lib/workflows/model.ts` (types, trigger catalog, step catalog, variable catalog, condition evaluator, template interpolator, step tree traversal/cursor helpers, validator)
- Create: `app/src/lib/workflows/templates.ts` (8 go-to-market starter templates)
- Test: `app/src/lib/workflows/model.test.ts`

- [ ] Add Drizzle table definitions to `app/src/lib/db/schema.ts` and exact matching `CREATE TABLE IF NOT EXISTS` + indexes to `app/src/lib/db/tenant.ts`.
- [ ] Run `npm test -- src/lib/db/schemaParity.test.ts` to verify exact schema parity.
- [ ] Implement `model.ts` (all 17 triggers, 13 step types, recursive step cursor helpers for linear + branch yes/no execution, condition evaluator, `{{var}}` + `[VAR]` interpolation, validation) and `templates.ts`.
- [ ] Write and run `npm test -- src/lib/workflows/model.test.ts` verifying condition matching, branching cursor progression, template rendering, and validation.

---

### Task 2: Workflow Store, Inbound/Outbound Webhook Security & Legacy Migration

**Files:**
- Create: `app/src/lib/workflows/webhook.ts` (SSRF-safe `postOutboundWebhook`, inbound token generator & constant-time verifier `wf_<tenantId>_<hex>`)
- Create: `app/src/lib/workflows/store.ts` (CRUD, duplicate, stats, step counts, runs & step logs listing, `isHandledByWorkflow`, lookup options loader for stages/offers/therapies/staff/tags)
- Create: `app/src/lib/workflows/migrateLegacy.ts` (idempotent conversion of `automation_triggers` + `automation_messages` + `flowDefaults` into unified `workflows`, mapping `matchInterest` into `branch` steps and `finishColumn` into `delay` + `move_lead_stage`)
- Test: `app/src/lib/workflows/migrateLegacy.test.ts`

- [ ] Implement SSRF-safe webhook sender (DNS + IP check blocking `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`, `0.0.0.0`, localhost, 10s AbortController timeout) and token parser.
- [ ] Implement `store.ts` CRUD and `migrateLegacy.ts` one-time idempotent migration.
- [ ] Write and run `npm test -- src/lib/workflows/migrateLegacy.test.ts` verifying legacy Optimal Health triggers migrate cleanly without duplicates and preserve enabled states, messages, delays, interest branches, and finish moves.

---

### Task 3: Workflow Execution Engine, Event Bus & App Lifecycle Hooks

**Files:**
- Create: `app/src/lib/workflows/engine.ts` (`startWorkflowRun`, `resumeWorkflowRun`, `dispatchDueWorkflowRuns`, `stopWorkflowRunsForContact`, `dryRunWorkflow`)
- Create: `app/src/lib/workflows/events.ts` (`emitWorkflowEvent` with recursion depth tracking + automatic stop-rule matching)
- Modify: `app/src/lib/dispatch/ticker.ts` (call `dispatchDueWorkflowRuns(tenantId)` every minute)
- Modify: `app/src/lib/leads.ts` (`upsertLead` emits `lead.created`)
- Modify: `app/src/lib/pipeline/stage.ts` (`writeStageId` emits `lead.stage_changed`; `onInboundFromLead` / `onLeadEmailReply` emits `lead.replied` & stops runs; `onAppointmentBooked` / `onAppointmentStatus` emits appointment events & stops runs; `onPaymentRecorded` stops runs)
- Modify: `app/src/lib/leadFlows/columnEntry.ts` & `runs.ts` (check `isHandledByWorkflow` so migrated flows never double-fire)
- Modify: `app/src/lib/leadFlows/calls.ts` (emit `lead.call_booked`)
- Modify: `app/src/lib/appointments/book.ts` & `notifications.ts` (emit `appointment.booked` and guard legacy appointment reminder/confirmation when handled by workflow)
- Modify: `app/src/lib/offers/fulfil.ts` (emit `offer.purchased` and `checkout.abandoned`)
- Modify: `app/src/lib/automations.ts` & `app/src/lib/automations/scheduler.ts` (bridge `fireTrigger` and `runBirthdayForTenant` into `emitWorkflowEvent` + `isHandledByWorkflow` guard)
- Test: `app/src/lib/workflows/engine.test.ts`

- [ ] Implement `engine.ts` executing all 13 step types (including delays, before-event delays, sending-hours deferral, filter stop, If/Else branch tracks, WhatsApp with email fallback, branded email with suppression & consent checks, staff notify, stage move, task creation, tag add/remove, create/update lead, update field, outbound webhook) + dry-run mode.
- [ ] Implement `events.ts` and wire all event hook sites cleanly with `isHandledByWorkflow` guards so legacy tests stay 100% green and live migrated tenants never double-fire.
- [ ] Write and run `npm test -- src/lib/workflows/engine.test.ts` verifying linear execution, delays + resume, If/Else branching, stop-on-reply, re-entry policies (`once`, `restart`, `allow`), loop depth guard, create_task, move_lead_stage, add_tag, dry-run, and webhook SSRF rejection.
- [ ] Run existing `leadFlows` & `automations` & `pipeline` tests to prove zero regressions.

---

### Task 4: Workflow REST APIs & Public Inbound Webhook Endpoint

**Files:**
- Create: `app/src/app/api/workflows/route.ts` (`GET`, `POST`)
- Create: `app/src/app/api/workflows/[id]/route.ts` (`GET`, `PATCH`, `DELETE`)
- Create: `app/src/app/api/workflows/[id]/duplicate/route.ts` (`POST`)
- Create: `app/src/app/api/workflows/[id]/runs/route.ts` (`GET`)
- Create: `app/src/app/api/workflows/[id]/runs/[runId]/stop/route.ts` (`POST`)
- Create: `app/src/app/api/workflows/[id]/test/route.ts` (`POST`)
- Create: `app/src/app/api/webhooks/workflows/[token]/route.ts` (`POST` public inbound webhook)

- [ ] Implement all authenticated `/api/workflows/*` endpoints using `requireUser()` + admin/staff permission checks matching existing routes.
- [ ] Implement public `POST /api/webhooks/workflows/[token]` with constant-time token validation, JSON/form body parsing, optional header secret check, and immediate workflow run trigger returning `{ ok: true, runId }`.

---

### Task 5: Macro-Style Automations List & Visual Vertical Step Builder UI

**Files:**
- Create: `app/src/components/automations/workflows.css`
- Create: `app/src/components/automations/WorkflowsListClient.tsx` (sortable table, status filter pills, search, quick Active/Paused toggle, Duplicate/Delete menu, `+ New automation` modal with Start from scratch + 8 Starter Templates)
- Create: `app/src/components/automations/StepPickerPopover.tsx` (clean categorized Add Step modal/popover: Flow Control, Messaging, CRM & Ops, Integrations)
- Create: `app/src/components/automations/StepInspector.tsx` (right-hand inspector panel for Trigger & every step type, clickable Variable chips, live WhatsApp/Email preview, copyable Inbound Webhook URL + curl example, Condition builder for Filter & If/Else)
- Create: `app/src/components/automations/WorkflowCanvas.tsx` (dot-grid vertical chain with Trigger card, `+` inserters, crisp step cards with run badges and reorder/duplicate/delete controls, side-by-side Yes/No Branch paths)
- Create: `app/src/components/automations/WorkflowRunsPanel.tsx` (Runs tab with status filter pills, expandable step-by-step execution timeline, and Stop Run button)
- Create: `app/src/components/automations/WorkflowTestModal.tsx` (Test Run modal: pick a real lead/client or paste sample JSON payload, execute dry run, inspect every simulated step)
- Create: `app/src/components/automations/WorkflowBuilderClient.tsx` (full-height builder shell with topbar, inline title edit, Builder/Runs/Settings tabs, Save/Active toggle, keyboard `Cmd+S`, dirty indicator)
- Modify: `app/src/app/(app)/automations/page.tsx` (render `WorkflowsListClient` with unified workflows)
- Modify: `app/src/app/(app)/automations/[key]/page.tsx` (resolve numeric id OR legacy slug and render `WorkflowBuilderClient`)

- [ ] Build `workflows.css` in crisp Macro monochrome styling (`+1px` typography, flat surfaces, subtle dot-grid canvas, clean hairlines, zero hover gradients).
- [ ] Build `WorkflowsListClient.tsx` and wire `/automations/page.tsx`.
- [ ] Build `WorkflowCanvas.tsx`, `StepPickerPopover.tsx`, `StepInspector.tsx`, `WorkflowRunsPanel.tsx`, `WorkflowTestModal.tsx`, and `WorkflowBuilderClient.tsx`, and wire `/automations/[key]/page.tsx`.

---

### Task 6: Verification, Build, Commit & Deploy

- [ ] Run `npx tsc --noEmit` in `app/`.
- [ ] Run all new and related tests: `schemaParity.test.ts`, `model.test.ts`, `migrateLegacy.test.ts`, `engine.test.ts`, `leadFlows/*.test.ts`, `automations/*.test.ts`.
- [ ] Run `npm run build` in `app/` to confirm production build passes cleanly.
- [ ] Commit only our workflow files cleanly on `main`, push to `origin main`, deploy with `railway up --ci`, and verify `https://app.adonisagent.ie/api/health` returns `200`.
