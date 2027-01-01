# Adonis Workflows (Automations v2) Design Spec

**Date:** 2027-01-01  
**Status:** Approved by user  
**Target:** Production Next.js 15 app (`app/src`) — unified Zapier-style visual workflow builder replacing the fixed Kahunas-style trigger catalog.

---

## 1. Goals & Product Direction

1. Replace the rigid fixed-catalog Automations UI (`/automations` and `/automations/[key]`) with a go-to-market **Visual Workflow Builder** styled in the Macro monochrome aesthetic (flat dark surfaces, crisp hairlines, `+1px` typography scale, no hover gradients).
2. Let businesses create unlimited custom automations from scratch or starter templates: select any trigger event, insert Delays, Filters, If/Else Branches (Zapier Paths style), internal CRM/messaging/task actions, and inbound/outbound Webhooks for native Zapier/Make connectivity.
3. Unify existing live automations (Optimal Health's lead sequences, appointment confirmations/reminders, client triggers, birthdays) into the exact same workflow model and visual builder with **zero dropped in-flight messages** and **zero duplicate sends**.
4. Eliminate all dead "Coming soon" triggers and unwired toggles — every trigger and action shown in the UI executes end-to-end against real Adonis tables and APIs.

---

## 2. Database Schema (Tenant SQLite + Full Parity)

Added to both `app/src/lib/db/schema.ts` and `app/src/lib/db/tenant.ts` (`ensureTenantTables`), verified by `src/lib/db/schemaParity.test.ts`:

### `workflows`
- `id`: integer primary key autoincrement
- `slug`: text nullable unique (preserves legacy URLs like `/automations/new_lead` and supports stable links)
- `legacy_trigger_key`: text nullable unique (maps migrated legacy triggers 1-to-1; prevents duplicate execution via `isHandledByWorkflow()`)
- `name`: text not null
- `description`: text not null default `""`
- `status`: text enum (`"active" | "paused" | "draft"`) not null default `"draft"`
- `trigger_type`: text not null (one of the 16 `WorkflowTriggerType` values)
- `trigger_config_json`: text not null default `"{}"`
- `steps_json`: text not null default `"[]"` (typed recursive `WorkflowStep[]` tree supporting linear steps and `branch` yes/no tracks)
- `settings_json`: text not null default `"{}"` (`WorkflowSettings`: stop rules, re-entry policy, sending hours toggle)
- `webhook_token`: text nullable unique (format `wf_<tenantId>_<32hex>` for O(1) public inbound webhook routing without a control-plane table)
- `template_id`: text nullable
- `created_at`: integer timestamp_ms not null default `(unixepoch() * 1000)`
- `updated_at`: integer timestamp_ms not null default `(unixepoch() * 1000)`

### `workflow_runs`
- `id`: integer primary key autoincrement
- `workflow_id`: integer not null references `workflows.id` on delete cascade
- `status`: text enum (`"active" | "waiting" | "finished" | "stopped" | "failed"`) not null default `"active"`
- `contact_type`: text enum (`"lead" | "client" | "external"`) not null default `"external"`
- `lead_id`: integer nullable
- `client_id`: integer nullable
- `contact_name`: text nullable
- `contact_email`: text nullable
- `contact_phone`: text nullable
- `trigger_event`: text not null
- `current_step_id`: text nullable (step id to resume at when `status = "waiting"`)
- `resume_path_json`: text nullable (JSON step-cursor stack for resuming cleanly inside nested `branch` tracks)
- `next_run_at`: integer timestamp_ms nullable (indexed for 1-minute ticker pickup)
- `context_json`: text not null default `"{}"` (immutable event payload + mutable run variables + `depth` loop guard)
- `stop_reason`: text nullable
- `error`: text nullable
- `started_at`: integer timestamp_ms not null default `(unixepoch() * 1000)`
- `ended_at`: integer timestamp_ms nullable
- Indexes: `(status, next_run_at)`, `(workflow_id, started_at)`, `(lead_id, status)`, `(client_id, status)`

### `workflow_step_logs`
- `id`: integer primary key autoincrement
- `run_id`: integer not null references `workflow_runs.id` on delete cascade
- `workflow_id`: integer not null references `workflows.id` on delete cascade
- `step_id`: text not null
- `step_type`: text not null
- `step_label`: text not null default `""`
- `status`: text enum (`"ok" | "skipped" | "waiting" | "failed" | "cancelled"`) not null
- `summary`: text not null default `""`
- `output_json`: text nullable
- `error`: text nullable
- `executed_at`: integer timestamp_ms not null default `(unixepoch() * 1000)`
- Indexes: `(run_id, executed_at)`, `(workflow_id, step_id)`

---

## 3. Trigger & Action Catalog (100% Live)

### Triggers (16)
| Group | `triggerType` | Config Filters | Event Hook Site |
|---|---|---|---|
| Leads & Pipeline | `lead.created` | `source?`, `campaignContains?` | `lib/leads.ts` (`upsertLead` on create) |
| Leads & Pipeline | `lead.stage_changed` | `stageRef?` (column ref / stageId / role) | `lib/pipeline/stage.ts` (`writeStageId`) |
| Leads & Pipeline | `lead.replied` | `channel?` (`any \| whatsapp \| email \| dm`) | `lib/pipeline/stage.ts` (`onInboundFromLead`, `onLeadEmailReply`) |
| Leads & Pipeline | `lead.call_booked` | none | `lib/leadFlows/calls.ts` (`scheduleCall`) |
| Leads & Pipeline | `lead.tag_added` | `tagSlug?` | `lib/tags.ts` / conversation tag creation + workflow `add_tag` |
| Appointments | `appointment.booked` | `therapyId?` | `lib/appointments/book.ts` (`bookAppointment`) |
| Appointments | `appointment.cancelled` | `therapyId?` | `lib/pipeline/stage.ts` (`onAppointmentStatus`) |
| Appointments | `appointment.completed` | `therapyId?` | `lib/pipeline/stage.ts` (`onAppointmentStatus`) |
| Appointments | `appointment.no_show` | `therapyId?` | `lib/pipeline/stage.ts` (`onAppointmentStatus`) |
| Sales & Offers | `offer.purchased` | `offerId?` | `lib/offers/fulfil.ts` (`fulfilCheckout`) |
| Sales & Offers | `checkout.abandoned` | `offerId?` | `lib/offers/fulfil.ts` (`recoverAbandonedCheckout`) |
| Clients & Coaching | `client.created` | none | `lib/automations.ts` (`fireTrigger("new_client_created")`) |
| Clients & Coaching | `client.checkin_submitted` | none | `lib/automations.ts` (`fireTrigger("client_check_in")`) |
| Clients & Coaching | `client.initial_qa_completed` | none | `lib/automations.ts` (`fireTrigger("initial_qa_form")`) |
| Clients & Coaching | `client.plan_assigned` | `planKind?` (`any \| workout \| nutrition`) | `lib/automations.ts` (`fireTrigger("workout_plan_added" \| "nutrition_plan_added")`) |
| Clients & Coaching | `client.birthday` | none (runs daily per matching client) | `lib/automations/scheduler.ts` (`runBirthdayForTenant`) |
| Integrations | `webhook.received` | optional `secretHeader?` | `POST /api/webhooks/workflows/[token]` |

*(17 trigger keys including both `offer.purchased` and `checkout.abandoned`.)*

### Steps & Actions (12)
1. **`delay`** — Wait `value` + `unit` (`minutes | hours | days`), OR `mode: "before_event"` (`value` + `unit` before `callAt` / `appointmentAt`, skipping if passed), optional `respectSendingHours`.
2. **`filter`** — Evaluate 1..N condition rules (`all` / `any`); if false, mark run `stopped` (`"Filter did not match"`).
3. **`branch`** — If/Else split (`match: "all" | "any"`, `conditions: ConditionRule[]`, `yesSteps: WorkflowStep[]`, `noSteps: WorkflowStep[]`). After the chosen track finishes, execution continues to the next sibling step after the branch.
4. **`send_whatsapp`** — Renders template variables (`{{first_name}}` and `[FIRST_NAME]` both supported), checks `doNotContact` & sending hours (re-schedules `nextRunAt` into window if outside hours), sends via tenant WhatsApp (`getFlowTransport()`), optional `fallbackToEmail` if no phone/WhatsApp, logs to `automation_log` so **Sent automations** stays complete.
5. **`send_email`** — Renders subject & body via branded `renderEmailShell()`, checks kill switch, `suppressions`, optional `requireMarketingConsent` + signed unsubscribe footer, logs to `automation_log`.
6. **`notify_staff`** — Creates in-app notification via `notifyUser()` (to selected user or all tenant admins) plus optional WhatsApp alert to business alert number.
7. **`move_lead_stage`** — Moves lead to target column via `writeStageId(..., "automation")` (with recursion depth propagated so chained workflows stay bounded).
8. **`create_task`** — Creates a real task via `createTaskForTenant()` with templated title, description, priority (`high | medium | low`), due offset in days, assignee, and tags.
9. **`add_tag`** — Upserts tag in `tags` and attaches to lead/client in `conversation_tags` (emits `lead.tag_added` with depth + 1).
10. **`remove_tag`** — Removes tag link from `conversation_tags`.
11. **`create_or_update_lead`** — Creates or updates a lead via `upsertLead()` using templated firstName, lastName, email, phone, therapyInterest, source, campaign, notes (ideal right after `webhook.received`).
12. **`update_lead_field`** — Updates lead `therapyInterest`, `notes` (append), or `doNotContact`.
13. **`send_webhook`** — Sends HTTP `POST` JSON to configured URL with optional custom headers and custom/auto JSON payload. Enforces SSRF guard (blocks private IPs, localhost, link-local, metadata endpoints; HTTPS required in production; 10s timeout; captures status + snippet in `workflow_step_logs`).

---

## 4. Execution Engine & Guardrails

- **Cursor-based deterministic execution:** Each step has a unique `id`. A `workflow_runs` row executes synchronously step-by-step until it hits a `delay` (sets `status = "waiting"`, `nextRunAt = dueMs`, `currentStepId = nextStepId`) or finishes (`status = "finished"`).
- **1-minute ticker:** `dispatchDueWorkflowRuns(tenantId)` is invoked in `app/src/lib/dispatch/ticker.ts` on every minute tick, picking up all `workflow_runs` where `status = "waiting"` and `nextRunAt <= now` (batch 50 per tick).
- **Stop rules (Auto-exit):** `stopMatchingWorkflowRuns(contact, event)` is called automatically when a contact replies, books an appointment, purchases an offer, unsubscribes, or is marked lost — cancelling any active/waiting run whose workflow settings enable that stop rule.
- **Re-entry policy:** `"allow"` (every event), `"restart"` (cancel existing active/waiting run of same workflow and start fresh), or `"once"` (never enroll same lead/client twice).
- **Loop guard:** `context.depth` increments across triggered side-effects (stage move / tag add / lead create) and hard-stops at `depth >= 5`.
- **Dry-run / Test run:** `POST /api/workflows/[id]/test` executes a workflow in `dryRun: true` mode against a selected lead/client (or sample webhook payload), returning the full simulated step trace without sending real emails/WhatsApps or mutating CRM data (optional "Send live test to myself" can also be triggered safely).
- **Zero-downtime migration (`migrateLegacyAutomationsIfNeeded()`):** Runs idempotently per tenant on first workflow access or boot. Converts every active `TRIGGER_CATALOG` entry (preserving Optimal Health's saved `automation_triggers` enabled state, `automation_messages`, delays, `matchInterest` -> `branch` steps, and `finishColumn` -> `delay + move_lead_stage`). Legacy `startFlow` / `fireTrigger` / `runBirthdayForTenant` / `dispatchAppointmentReminders` check `isHandledByWorkflow(key)` so migrated triggers never fire twice, while any pre-existing `automation_queue` rows finish draining normally.

---

## 5. UI & Routes

- **Routes:**
  - `/automations` — Unified Macro-style Automations index (`WorkflowsListClient.tsx`) with search, status pills (`All`, `Active`, `Paused`, `Draft`), sortable table, active toggles, duplicate/delete actions, and `+ New automation` modal (Start from scratch + 8 Starter Templates).
  - `/automations/[key]` — Accepts numeric workflow `id` OR legacy `slug` (e.g. `/automations/new_lead`), rendering the full-height **Visual Workflow Builder** (`WorkflowBuilderClient.tsx`) with **Builder / Runs / Settings** tabs, dot-grid vertical step canvas with side-by-side If/Else paths, right-hand step inspector with clickable variable chips & live message preview, and Test Run modal.
- **API routes:**
  - `GET /api/workflows` — list workflows (auto-runs idempotent legacy migration) + summary stats
  - `POST /api/workflows` — create blank or from template
  - `GET /api/workflows/[id]` — get workflow + per-step log counts + lookup options (stages, offers, therapies, staff, tags)
  - `PATCH /api/workflows/[id]` — save workflow name/trigger/steps/settings/status
  - `DELETE /api/workflows/[id]` — delete workflow
  - `POST /api/workflows/[id]/duplicate` — clone workflow
  - `GET /api/workflows/[id]/runs` — list runs + step logs for a workflow
  - `POST /api/workflows/[id]/runs/[runId]/stop` — manually stop an active/waiting run
  - `POST /api/workflows/[id]/test` — dry-run test against a real lead/client or JSON payload
  - `POST /api/webhooks/workflows/[token]` — public inbound webhook endpoint (no auth cookie required; resolves tenant via `wf_<tenantId>_<secret>`, verifies constant-time token match, triggers `webhook.received`)
- **CSS:** Dedicated `app/src/components/automations/workflows.css` following the exact Macro monochrome tokens (`--bg`, `--surface-1`, `--surface-2`, `--hairline`, `--hairline-strong`, `--text-primary/secondary/tertiary`, flat surfaces, zero hover gradients, crisp focus borders, subtle blue accent only for active state/primary indicator).
