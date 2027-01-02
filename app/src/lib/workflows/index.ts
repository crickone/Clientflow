import "server-only";

import { and, asc, desc, eq, gte, inArray, ne, or } from "drizzle-orm";

import { getAppBaseUrl } from "@/lib/appUrl";
import { KEEP_ON_BOOKING, KEEP_ON_REPLY, LEAD_SEQUENCE_KEYS } from "@/lib/automationModel";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { db, schema } from "@/lib/db";
import { boundTenantId, getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import { renderEmailShell, textToParagraphs } from "@/lib/email";
import { getFlowDefinition, flowForStage } from "@/lib/leadFlows/definitions";
import { dispatchDueAutomationQueue } from "@/lib/leadFlows/dispatch";
import { columnMatches, isTriggerEnabled, PENDING_STATUSES, THINKING_FLOW } from "@/lib/leadFlows/flowModel";
import { columnEntryEffect } from "@/lib/leadFlows/flowPlan";
import { placeImportedRun as placeLegacyImportedRun, type ImportedRunPlan, type ImportedRunResult } from "@/lib/leadFlows/importedRuns";
import { cancelCallRows, leadFlowStatus as legacyLeadFlowStatus, startFlow, stopFlows } from "@/lib/leadFlows/runs";
import { getLeadFlowSettingsForTenant } from "@/lib/leadFlows/settings";
import { flowTenant } from "@/lib/leadFlows/tenant";
import { onWhatsAppDeliveryFailed as legacyOnWhatsAppDeliveryFailed } from "@/lib/leadFlows/undelivered";
import { INACTIVE_ROLES, type StageRecord } from "@/lib/pipeline/roles";
import type { StageActor } from "@/lib/pipeline/ports";
import { getThemeForTenant } from "@/lib/settings";

import {
  dispatchDueWorkflowRuns,
  dryRunWorkflow,
  handleWorkflowWhatsAppDeliveryFailed,
  loadWorkflowContactContext,
  retryWorkflowRun,
  startWorkflowRun,
  stopLeadSequenceWorkflowRuns,
  stopWorkflowRunsByEntityKey,
  stopWorkflowRunsForContact,
  type DryRunTraceEntry,
  type WorkflowRunContextData,
} from "./engine";
import { emitWorkflowEvent, type WorkflowEvent } from "./events";
import {
  delayMsFromConfig,
  findNextStepAfter,
  findStepById,
  renderWorkflowTemplate,
  type WorkflowDefinition,
  type WorkflowStep,
} from "./model";
import {
  automationNow,
  captureAutomationPorts,
  createMemoryDelivery,
  getAutomationDelivery,
  liveAutomationDelivery,
  withAutomationPorts,
  type AutomationClock,
  type AutomationDeliveryAdapter,
  type AutomationPorts,
  type MemoryDeliveryRecord,
  type WhatsAppRecipient,
  type WhatsAppSendResult,
} from "./ports";
import { getWorkflowById, isHandledByWorkflow, rowToWorkflow } from "./store";
import { postOutboundWebhook } from "./webhook";

export {
  automationNow,
  createMemoryDelivery,
  dryRunWorkflow,
  getAutomationDelivery,
  liveAutomationDelivery,
  retryWorkflowRun,
  startWorkflowRun,
  withAutomationPorts,
  type AutomationClock,
  type AutomationDeliveryAdapter,
  type AutomationPorts,
  type DryRunTraceEntry,
  type ImportedRunPlan,
  type ImportedRunResult,
  type MemoryDeliveryRecord,
  type WhatsAppRecipient,
  type WhatsAppSendResult,
  type WorkflowRunContextData,
};

export const NURTURE_TRIGGER_KEY = "campaign_signup";

export type AutomationEvent =
  | {
      type: "lead.stage_changed";
      leadId: number;
      stage: StageRecord;
      actor: StageActor;
      startFlow?: boolean;
      reenter?: boolean;
      now?: number;
    }
  | {
      type: "lead.created";
      leadId: number;
      source?: string | null;
      campaign?: string | null;
      isEnquiry?: boolean;
      reopened?: boolean;
      now?: number;
    }
  | {
      type: "whatsapp.delivery_failed";
      providerMessageId: string;
      reason?: string;
    }
  | WorkflowEvent;

export type LeadStopScope =
  | "all"
  | "purchased"
  | "reply"
  | "booked"
  | "lost"
  | "no_show"
  | "thinking_only"
  | "checkout_only"
  | "keep_booking"
  | "keep_reply";

export type StopAutomationTarget =
  | { kind: "contact"; leadId?: number | null; clientId?: number | null; scope?: LeadStopScope; cancelCallRows?: boolean }
  | { kind: "entity"; entityKey: string; workflowIds?: number[] }
  | { kind: "run"; runKey: string; workflowId?: number }
  | { kind: "workflow"; workflowId: number };

export interface StopAutomationResult {
  stoppedWorkflowRuns: number;
  stoppedLegacyRuns: number;
}

export interface LeadAutomationStatus {
  flow: string | null;
  next: Array<{ channel: string; dueAt: number }>;
}

export interface LeadAutomationMessage {
  key: string;
  at: number;
  channel: string;
  subject: string | null;
  body: string;
  error: string | null;
  failed: boolean;
  automationName: string;
}

export type AppointmentNotificationGateInput =
  | { kind: "confirmation" }
  | { kind: "reminder"; candidates?: ReadonlyArray<{ entityKey: string; createdAtMs: number }> };

export interface AppointmentNotificationGateResult {
  allowLegacy: boolean;
  eligibleEntityKeys: ReadonlySet<string>;
}

function resolveTenantId(explicit?: number): number | null {
  if (explicit != null) return explicit;
  const ft = flowTenant();
  if (ft) return ft.id;
  try {
    return boundTenantId() ?? getCurrentTenant().id;
  } catch {
    return null;
  }
}

function hasMatchingActiveStageWorkflow(stage: StageRecord): boolean {
  try {
    const rows = db
      .select({ triggerConfigJson: schema.workflows.triggerConfigJson })
      .from(schema.workflows)
      .where(and(eq(schema.workflows.triggerType, "lead.stage_changed"), eq(schema.workflows.status, "active")))
      .all();
    for (const row of rows) {
      let cfg: { stageRef?: string | null } = {};
      try {
        cfg = JSON.parse(row.triggerConfigJson || "{}") as { stageRef?: string | null };
      } catch {
        cfg = {};
      }
      const ref = (cfg.stageRef ?? "").trim();
      if (ref && columnMatches(ref, stage)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function sequenceEnabled(triggerKey: string): boolean {
  const state = db
    .select({ enabled: schema.automationTriggers.enabled })
    .from(schema.automationTriggers)
    .where(eq(schema.automationTriggers.key, triggerKey))
    .get();
  return isTriggerEnabled(triggerKey, state);
}

/**
 * Synchronous unified stop across BOTH `workflow_runs` and draining legacy
 * `lead_flow_runs` / `automation_queue`. Safe inside `better-sqlite3` transactions.
 */
export function stopAutomations(
  target: StopAutomationTarget,
  reason: string,
  opts: { tenantId?: number } = {},
): StopAutomationResult {
  const run = (): StopAutomationResult => {
    let stoppedWorkflowRuns = 0;
    let stoppedLegacyRuns = 0;

    if (target.kind === "contact") {
      const scope = target.scope ?? "all";
      const leadId = target.leadId ?? null;
      const clientId = target.clientId ?? null;

      if (scope === "purchased") {
        stoppedWorkflowRuns += stopWorkflowRunsForContact({ leadId, clientId }, "stopOnPurchased", reason);
        if (leadId != null) {
          stoppedLegacyRuns += stopFlows(leadId, reason, "all");
        }
      } else if (scope === "reply") {
        stoppedWorkflowRuns += stopWorkflowRunsForContact({ leadId, clientId }, "stopOnReply", reason);
        if (leadId != null) {
          stoppedLegacyRuns += stopFlows(leadId, reason, { except: KEEP_ON_REPLY });
        }
      } else if (scope === "booked") {
        stoppedWorkflowRuns += stopWorkflowRunsForContact({ leadId, clientId }, "stopOnBooked", reason);
        if (leadId != null) {
          stoppedLegacyRuns += stopFlows(leadId, reason, { except: KEEP_ON_BOOKING });
        }
      } else if (scope === "lost") {
        stoppedWorkflowRuns += stopWorkflowRunsForContact({ leadId, clientId }, "stopOnLost", reason);
        if (leadId != null) {
          stoppedLegacyRuns += stopFlows(leadId, reason, "all");
        }
      } else if (scope === "no_show") {
        stoppedWorkflowRuns += stopWorkflowRunsForContact({ leadId, clientId }, "stopOnNoShow", reason);
        if (leadId != null) {
          stoppedLegacyRuns += stopFlows(leadId, reason, { only: KEEP_ON_BOOKING });
        }
      } else if (scope === "thinking_only") {
        if (leadId != null) {
          stoppedWorkflowRuns += stopLeadSequenceWorkflowRuns(leadId, reason, { only: [THINKING_FLOW] });
          stoppedLegacyRuns += stopFlows(leadId, reason, { only: [THINKING_FLOW] });
        }
      } else if (scope === "checkout_only") {
        if (leadId != null) {
          stoppedWorkflowRuns += stopLeadSequenceWorkflowRuns(leadId, reason, { only: ["checkout_abandoned"] });
          stoppedLegacyRuns += stopFlows(leadId, reason, { only: ["checkout_abandoned"] });
        }
      } else if (scope === "keep_booking") {
        if (leadId != null) {
          stoppedWorkflowRuns += stopLeadSequenceWorkflowRuns(leadId, reason, { except: [...KEEP_ON_BOOKING] });
          stoppedLegacyRuns += stopFlows(leadId, reason, { except: KEEP_ON_BOOKING });
        }
      } else if (scope === "keep_reply") {
        if (leadId != null) {
          stoppedWorkflowRuns += stopLeadSequenceWorkflowRuns(leadId, reason, { except: [...KEEP_ON_REPLY] });
          stoppedLegacyRuns += stopFlows(leadId, reason, { except: KEEP_ON_REPLY });
        }
      } else {
        // scope === "all"
        if (leadId != null) {
          stoppedWorkflowRuns += stopLeadSequenceWorkflowRuns(leadId, reason);
          stoppedLegacyRuns += stopFlows(leadId, reason, "all");
          if (target.cancelCallRows) cancelCallRows(leadId, reason);
        }
        if (clientId != null) {
          const now = automationNow();
          stoppedWorkflowRuns += db
            .update(schema.workflowRuns)
            .set({
              status: "stopped",
              stopReason: reason.slice(0, 200),
              currentStepId: null,
              nextRunAt: null,
              claimedAt: null,
              endedAt: now,
            })
            .where(and(eq(schema.workflowRuns.clientId, clientId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
            .run().changes;
        }
      }
      return { stoppedWorkflowRuns, stoppedLegacyRuns };
    }

    if (target.kind === "entity") {
      stoppedWorkflowRuns = stopWorkflowRunsByEntityKey(target.entityKey, reason, {
        workflowIds: target.workflowIds,
      });
      return { stoppedWorkflowRuns, stoppedLegacyRuns };
    }

    if (target.kind === "run") {
      const key = target.runKey.trim();
      if (key.startsWith("legacy_run:")) {
        const legacyId = Number(key.slice("legacy_run:".length));
        if (Number.isInteger(legacyId) && legacyId > 0) {
          const lr = db
            .select({ leadId: schema.leadFlowRuns.leadId, triggerKey: schema.leadFlowRuns.triggerKey })
            .from(schema.leadFlowRuns)
            .where(eq(schema.leadFlowRuns.id, legacyId))
            .get();
          if (lr) {
            stoppedLegacyRuns = stopFlows(lr.leadId, reason, { only: [lr.triggerKey] });
          }
        }
        return { stoppedWorkflowRuns, stoppedLegacyRuns };
      }
      const wfRunId = Number(key.startsWith("wf:") ? key.slice(3) : key);
      if (Number.isInteger(wfRunId) && wfRunId > 0) {
        const now = automationNow();
        const conds = [
          eq(schema.workflowRuns.id, wfRunId),
          inArray(schema.workflowRuns.status, ["active", "waiting"]),
        ];
        if (target.workflowId != null) conds.push(eq(schema.workflowRuns.workflowId, target.workflowId));
        stoppedWorkflowRuns = db
          .update(schema.workflowRuns)
          .set({
            status: "stopped",
            stopReason: reason.slice(0, 200),
            currentStepId: null,
            nextRunAt: null,
            claimedAt: null,
            endedAt: now,
          })
          .where(and(...conds))
          .run().changes;
      }
      return { stoppedWorkflowRuns, stoppedLegacyRuns };
    }

    // target.kind === "workflow"
    const now = automationNow();
    stoppedWorkflowRuns = db
      .update(schema.workflowRuns)
      .set({
        status: "stopped",
        stopReason: reason.slice(0, 200),
        currentStepId: null,
        nextRunAt: null,
        claimedAt: null,
        endedAt: now,
      })
      .where(and(eq(schema.workflowRuns.workflowId, target.workflowId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
      .run().changes;
    return { stoppedWorkflowRuns, stoppedLegacyRuns };
  };

  if (opts.tenantId != null && boundTenantId() !== opts.tenantId) {
    return runWithTenant(opts.tenantId, run);
  }
  return run();
}

/**
 * Single event bus for `Automation lifecycle`.
 * Captures tenantId + bound ports synchronously and runs synchronous stop preludes
 * BEFORE the first `await` so sync writers never race or lose tenant context.
 */
export async function emitAutomationEvent(
  event: AutomationEvent,
  opts: { tenantId?: number; ports?: AutomationPorts } = {},
): Promise<number[]> {
  const tenantId = resolveTenantId(opts.tenantId);
  if (tenantId == null) return [];
  const ports = opts.ports ?? captureAutomationPorts();

  const runScoped = <T>(fn: () => T): T =>
    runWithTenant(tenantId, () => (ports ? withAutomationPorts(ports, fn) : fn()));

  // 1. WhatsApp delivery receipt failure -> handle workflow steps AND draining legacy queue
  if (event.type === "whatsapp.delivery_failed") {
    try {
      const handledWf = await runScoped(() =>
        handleWorkflowWhatsAppDeliveryFailed(tenantId, event.providerMessageId, event.reason),
      );
      if (!handledWf) {
        await runScoped(() => legacyOnWhatsAppDeliveryFailed(tenantId, event.providerMessageId));
      }
    } catch (err) {
      console.error("[automations] whatsapp.delivery_failed handling failed:", err);
    }
    return [];
  }

  // 2. Stage transition -> synchronous dual-engine column-entry stop prelude, then emit workflow event
  if (event.type === "lead.stage_changed" && "actor" in event) {
    const startFlowAllowed = event.startFlow !== false;
    runScoped(() => {
      try {
        const effect = columnEntryEffect({
          actor: event.actor,
          role: event.stage.role,
          flowKey: flowForStage(event.stage),
          startFlow: startFlowAllowed,
        });
        const why =
          event.actor === "user" || event.actor === "agent"
            ? `Moved to ${event.stage.name} by a person`
            : `Moved to ${event.stage.name}`;
        if (effect.stop !== "none") stopFlows(event.leadId, why, effect.stop);
        if (effect.cancelCallRows) cancelCallRows(event.leadId, why);
        if (effect.start) startFlow(event.leadId, effect.start);

        const wfStarts = startFlowAllowed && hasMatchingActiveStageWorkflow(event.stage);
        if (event.stage.role && INACTIVE_ROLES.has(event.stage.role)) {
          stopLeadSequenceWorkflowRuns(event.leadId, why);
        } else if (event.actor === "user" || event.actor === "agent") {
          stopLeadSequenceWorkflowRuns(event.leadId, why);
        } else if (wfStarts) {
          stopLeadSequenceWorkflowRuns(event.leadId, why);
          stopFlows(event.leadId, why, "all");
        } else if (event.stage.role === "booked") {
          stopLeadSequenceWorkflowRuns(event.leadId, why, { except: [...KEEP_ON_BOOKING] });
        } else if (event.stage.role === "no_show") {
          stopLeadSequenceWorkflowRuns(event.leadId, why, { only: [...KEEP_ON_BOOKING] });
        }
      } catch (err) {
        console.error(`[automations] stage-entry prelude failed for lead #${event.leadId}:`, err);
      }
    });

    if (!startFlowAllowed) return [];
    return runScoped(() =>
      emitWorkflowEvent({
        type: "lead.stage_changed",
        leadId: event.leadId,
        stage: event.stage,
        now: event.now,
      }),
    );
  }

  // 3. Lead created -> legacy fallback only for unmigrated tenants + unified workflow event
  if (event.type === "lead.created" && event.leadId != null) {
    if (event.source === "corporate_outreach") return [];
    runScoped(() => {
      try {
        const src = event.source ?? "";
        if (!event.isEnquiry) {
          if (src === "landing") {
            startFlow(event.leadId!, NURTURE_TRIGGER_KEY, { ifNotActive: true });
            return;
          }
          if (src === "offer" || src === "checkout" || src === "voucher") return;
        }
        const enquiry =
          event.isEnquiry === true ||
          ["website", "facebook", "form"].includes(src) ||
          Boolean(event.campaign);
        if (!enquiry) return;
        if (sequenceEnabled("new_lead")) {
          startFlow(event.leadId!, "new_lead", { ifNotActive: true });
        } else if (event.campaign) {
          startFlow(event.leadId!, NURTURE_TRIGGER_KEY, { ifNotActive: true });
        }
      } catch (err) {
        console.error(`[automations] legacy lead.created fallback failed for lead #${event.leadId}:`, err);
      }
    });

    return runScoped(() =>
      emitWorkflowEvent({
        type: "lead.created",
        leadId: event.leadId,
        source: event.source,
        campaign: event.campaign,
        isEnquiry: event.isEnquiry,
        now: event.now,
      }),
    );
  }

  // 4. Abandoned checkout -> legacy fallback for unmigrated tenants + workflow event
  if (event.type === "checkout.abandoned" && event.leadId != null) {
    runScoped(() => {
      try {
        startFlow(event.leadId!, "checkout_abandoned", {
          ifNotActive: true,
          extra: {
            offerName: event.context?.offerName ?? null,
            offerLink: event.context?.offerLink ?? null,
          },
        });
      } catch (err) {
        console.error(`[automations] legacy checkout_abandoned fallback failed for lead #${event.leadId}:`, err);
      }
    });
  }

  // 5. All remaining domain workflow events
  return runScoped(() => emitWorkflowEvent(event as WorkflowEvent));
}

/**
 * Synchronous GoHighLevel mid-flow placement (safe inside per-person SQLite transactions).
 * Fixes Bug #3: stops BOTH active `workflow_runs` AND legacy `lead_flow_runs` before placing.
 */
export function placeImportedRun(
  leadId: number,
  plan: ImportedRunPlan,
  now: number = automationNow(),
): ImportedRunResult {
  stopLeadSequenceWorkflowRuns(leadId, `Placed imported flow (${plan.triggerKey})`);
  return placeLegacyImportedRun(leadId, plan, now);
}

/**
 * Single minute-tick pass draining BOTH due `workflow_runs` AND remaining legacy `automation_queue`.
 */
export async function tickAutomations(
  tenantId: number,
  opts: { now?: number; baseUrl?: string; ports?: AutomationPorts } = {},
): Promise<{ workflowRunsProcessed: number; legacyMessagesSent: number }> {
  const now = opts.now ?? automationNow();
  const baseUrl = opts.baseUrl ?? getAppBaseUrl();
  const ports = opts.ports ?? captureAutomationPorts();

  const exec = async () => {
    let legacyMessagesSent = 0;
    let workflowRunsProcessed = 0;
    try {
      legacyMessagesSent = await dispatchDueAutomationQueue(tenantId, now, baseUrl);
    } catch (err) {
      console.error(`[automations] legacy queue drain failed for tenant ${tenantId}:`, err);
    }
    try {
      workflowRunsProcessed = await dispatchDueWorkflowRuns(tenantId, now, baseUrl);
    } catch (err) {
      console.error(`[automations] workflow dispatch failed for tenant ${tenantId}:`, err);
    }
    return { workflowRunsProcessed, legacyMessagesSent };
  };

  return runWithTenant(tenantId, () => (ports ? withAutomationPorts(ports, exec) : exec()));
}

function projectUpcomingWorkflowSteps(
  wf: WorkflowDefinition,
  currentStepId: string | null,
  nextRunAt: number | null,
  emailOnly: boolean,
  maxItems = 3,
): Array<{ channel: string; dueAt: number }> {
  if (!currentStepId || nextRunAt == null) return [];
  const out: Array<{ channel: string; dueAt: number }> = [];
  let cursor = findStepById(wf.steps, currentStepId);
  let cursorDue = nextRunAt;
  let guard = 0;

  while (cursor && out.length < maxItems && guard++ < 30) {
    if (cursor.type === "delay") {
      if (cursor.config.mode === "after") {
        cursorDue += delayMsFromConfig(cursor.config.value, cursor.config.unit);
      }
      cursor = findNextStepAfter(wf.steps, cursor.id);
      continue;
    }
    if (cursor.type === "send_whatsapp") {
      out.push({ channel: emailOnly ? "email" : "whatsapp", dueAt: cursorDue });
    } else if (cursor.type === "send_email") {
      out.push({ channel: "email", dueAt: cursorDue });
    } else if (cursor.type === "send_client_chat") {
      out.push({ channel: "chat", dueAt: cursorDue });
    } else if (cursor.type === "send_client_push") {
      out.push({ channel: "push", dueAt: cursorDue });
    }
    cursor = findNextStepAfter(wf.steps, cursor.id);
  }
  return out;
}

/**
 * Unified Lead Detail automation standing (Fixes Bug #1).
 * Unions active/waiting `workflow_runs` with draining legacy `lead_flow_runs` / `automation_queue`.
 */
export function getLeadAutomationStatus(leadId: number): LeadAutomationStatus {
  const wfRuns = db
    .select({
      run: schema.workflowRuns,
      wfRow: schema.workflows,
    })
    .from(schema.workflowRuns)
    .innerJoin(schema.workflows, eq(schema.workflows.id, schema.workflowRuns.workflowId))
    .where(and(eq(schema.workflowRuns.leadId, leadId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
    .orderBy(desc(schema.workflowRuns.startedAt))
    .all();

  const legacy = legacyLeadFlowStatus(leadId);
  const next: Array<{ channel: string; dueAt: number }> = [...legacy.next];
  let primaryFlow: string | null = legacy.flow;

  for (const row of wfRuns) {
    if (!primaryFlow) primaryFlow = row.wfRow.name;
    let runCtx: WorkflowRunContextData = {};
    try {
      runCtx = JSON.parse(row.run.contextJson || "{}") as WorkflowRunContextData;
    } catch {
      runCtx = {};
    }
    const wf = rowToWorkflow(row.wfRow);
    const projected = projectUpcomingWorkflowSteps(
      wf,
      row.run.currentStepId,
      row.run.nextRunAt,
      Boolean(runCtx.whatsappFallbackToEmail),
      3,
    );
    next.push(...projected);
  }

  next.sort((a, b) => a.dueAt - b.dueAt);
  return {
    flow: primaryFlow,
    next: next.slice(0, 3),
  };
}

/**
 * Unified Lead profile automated message history (Fixes Bug #2).
 * Unions workflow-sent messages (`automation_log` keyed `workflow:<id>`) with
 * historical `automation_queue` sends/failures.
 */
export function listLeadAutomationMessages(leadId: number): LeadAutomationMessage[] {
  const out: LeadAutomationMessage[] = [];

  // 1. Historical / draining legacy queue rows
  const legacyRows = db
    .select()
    .from(schema.automationQueue)
    .where(
      and(
        eq(schema.automationQueue.leadId, leadId),
        eq(schema.automationQueue.kind, "message"),
        inArray(schema.automationQueue.status, ["sent", "failed"]),
      ),
    )
    .all();
  for (const q of legacyRows) {
    out.push({
      key: `flow-${q.id}`,
      at: (q.sentAt ?? q.dueAt).getTime(),
      channel: q.channel,
      subject: q.subject ?? null,
      body: q.body ?? "",
      error: q.error ?? null,
      failed: q.status === "failed",
      automationName: q.triggerKey,
    });
  }

  // 2. Workflow-sent messages logged under `workflow:<id>` in automation_log
  const wfLogs = db
    .select()
    .from(schema.automationLog)
    .where(
      and(
        eq(schema.automationLog.leadId, leadId),
        inArray(schema.automationLog.status, ["sent", "failed"]),
      ),
    )
    .orderBy(asc(schema.automationLog.sentAt))
    .all();
  for (const l of wfLogs) {
    if (!l.triggerKey.startsWith("workflow:")) continue;
    out.push({
      key: `wf-log-${l.id}`,
      at: l.sentAt.getTime(),
      channel: l.channel,
      subject: l.subject ?? null,
      body: l.body ?? "",
      error: l.error ?? null,
      failed: l.status === "failed",
      automationName: l.triggerName,
    });
  }

  out.sort((a, b) => a.at - b.at);
  return out;
}

/** Lead IDs currently active in either visual workflows or draining legacy lead flows. */
export function listActiveAutomatedLeadIds(): Set<number> {
  const ids = new Set<number>();
  for (const r of db
    .select({ leadId: schema.leadFlowRuns.leadId })
    .from(schema.leadFlowRuns)
    .where(eq(schema.leadFlowRuns.status, "active"))
    .all()) {
    ids.add(r.leadId);
  }
  for (const r of db
    .select({ leadId: schema.workflowRuns.leadId })
    .from(schema.workflowRuns)
    .where(inArray(schema.workflowRuns.status, ["active", "waiting"]))
    .all()) {
    if (r.leadId != null) ids.add(r.leadId);
  }
  return ids;
}

/**
 * Single gate for `Appointment notifications` so `notifications.ts` never imports
 * `workflows`, `workflowRuns`, `isHandledByWorkflow`, or `isTriggerEnabled`.
 */
export function gateAppointmentNotification(
  input: AppointmentNotificationGateInput,
): AppointmentNotificationGateResult {
  if (input.kind === "confirmation") {
    if (isHandledByWorkflow("appointment_confirmed")) {
      return { allowLegacy: false, eligibleEntityKeys: new Set() };
    }
    const row = db
      .select({ enabled: schema.automationTriggers.enabled })
      .from(schema.automationTriggers)
      .where(eq(schema.automationTriggers.key, "appointment_confirmed"))
      .get();
    return {
      allowLegacy: isTriggerEnabled("appointment_confirmed", row),
      eligibleEntityKeys: new Set(),
    };
  }

  // Reminder gate (supports pre-migration carryover appointments)
  let reminderWf: { id: number; status: string; createdAt: number } | undefined;
  try {
    reminderWf = db
      .select({
        id: schema.workflows.id,
        status: schema.workflows.status,
        createdAt: schema.workflows.createdAt,
      })
      .from(schema.workflows)
      .where(eq(schema.workflows.legacyTriggerKey, "appointment_reminder"))
      .get();
  } catch {
    reminderWf = undefined;
  }

  const candidates = input.candidates ?? [];
  if (!reminderWf) {
    const row = db
      .select({ enabled: schema.automationTriggers.enabled })
      .from(schema.automationTriggers)
      .where(eq(schema.automationTriggers.key, "appointment_reminder"))
      .get();
    const enabled = isTriggerEnabled("appointment_reminder", row);
    return {
      allowLegacy: enabled,
      eligibleEntityKeys: enabled ? new Set(candidates.map((c) => c.entityKey)) : new Set(),
    };
  }

  if (reminderWf.status !== "active") {
    return { allowLegacy: false, eligibleEntityKeys: new Set() };
  }

  const workflowHandledKeys = new Set<string>();
  try {
    const runRows = db
      .select({ contextJson: schema.workflowRuns.contextJson, entityKey: schema.workflowRuns.entityKey })
      .from(schema.workflowRuns)
      .where(eq(schema.workflowRuns.workflowId, reminderWf.id))
      .all();
    for (const r of runRows) {
      if (r.entityKey) workflowHandledKeys.add(r.entityKey);
      if (r.contextJson) {
        try {
          const parsed = JSON.parse(r.contextJson) as { appointmentId?: unknown };
          if (typeof parsed.appointmentId === "number") {
            workflowHandledKeys.add(`appointment:${parsed.appointmentId}`);
          }
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }

  const eligible = new Set<string>();
  for (const c of candidates) {
    if (workflowHandledKeys.has(c.entityKey)) continue;
    if (c.createdAtMs >= reminderWf.createdAt) continue;
    eligible.add(c.entityKey);
  }
  return {
    allowLegacy: eligible.size > 0,
    eligibleEntityKeys: eligible,
  };
}

/**
 * Operator single-step test send (absorbed from `app/api/workflows/[id]/test-send/route.ts`).
 */
export async function testSendWorkflowStep(input: {
  tenantId: number;
  workflow: WorkflowDefinition;
  step: WorkflowStep;
  leadId?: number | null;
  clientId?: number | null;
  toEmail?: string | null;
  toPhone?: string | null;
  webhookPayload?: Record<string, unknown> | null;
  previewUser?: { name?: string | null; email?: string | null };
}): Promise<
  | {
      ok: true;
      channel: "whatsapp" | "email" | "webhook";
      to?: string;
      url?: string;
      rendered?: { message?: string; subject?: string; body?: string };
      statusCode?: number | null;
      responseSnippet?: string | null;
    }
  | {
      ok: false;
      status: 400 | 502;
      channel?: "whatsapp" | "email" | "webhook";
      to?: string;
      url?: string;
      statusCode?: number | null;
      responseSnippet?: string | null;
      error: string;
    }
> {
  const { tenantId, workflow, step } = input;
  const now = automationNow();
  const leadId = typeof input.leadId === "number" ? input.leadId : null;
  const clientId = typeof input.clientId === "number" ? input.clientId : null;
  const contactType = leadId != null ? "lead" : clientId != null ? "client" : "external";
  const previewName = input.previewUser?.name?.trim() || "Alex Test";
  const previewEmail = input.previewUser?.email?.trim() || "";

  const runCtx: WorkflowRunContextData = {
    eventAt: now + 48 * 3_600_000,
    callDay: "Tomorrow",
    callTime: "10:00",
    treatment: "Consultation",
    appointmentDay: "Tomorrow",
    appointmentTime: "14:00",
    depositLine: "",
    offerName: "Sample Offer",
    offerLink: `${getAppBaseUrl()}/offers/sample`,
    amount: "€99.00",
    webhook:
      input.webhookPayload && typeof input.webhookPayload === "object"
        ? input.webhookPayload
        : workflow.lastWebhookPayload ?? null,
    manualOverride:
      leadId == null && clientId == null
        ? {
            firstName: previewName.split(/\s+/)[0] || "Alex",
            lastName: previewName.split(/\s+/).slice(1).join(" ") || "Test",
            fullName: previewName,
            email: previewEmail,
            phone: getLeadFlowSettingsForTenant(tenantId).alertWhatsAppTo || getBusinessProfileForTenant(tenantId).phone || "",
          }
        : undefined,
  };

  const { contact, evalCtx } = loadWorkflowContactContext(
    tenantId,
    { contactType, leadId, clientId },
    runCtx,
    { now, workflow, triggerEvent: workflow.triggerType },
  );
  const delivery = getAutomationDelivery();

  if (step.type === "send_whatsapp") {
    const rendered = renderWorkflowTemplate(step.config.message ?? "", evalCtx).trim();
    if (!rendered) return { ok: false, status: 400, error: "WhatsApp message is empty." };
    const targetPhone =
      (input.toPhone ?? "").trim() ||
      (getLeadFlowSettingsForTenant(tenantId).alertWhatsAppTo ?? "").trim() ||
      (getBusinessProfileForTenant(tenantId).phone ?? "").trim();
    if (!targetPhone) {
      return {
        ok: false,
        status: 400,
        error: "Enter a destination phone number or configure an alert WhatsApp number first.",
      };
    }
    if (!delivery.isWhatsAppConnected(tenantId)) {
      return { ok: false, status: 400, error: "WhatsApp is not connected for this account." };
    }
    const res = await delivery.sendWhatsApp(tenantId, { kind: "number", phone: targetPhone }, rendered);
    if (!res.ok) {
      return { ok: false, status: 502, channel: "whatsapp", to: targetPhone, error: res.error };
    }
    return { ok: true, channel: "whatsapp", to: targetPhone, rendered: { message: rendered } };
  }

  if (step.type === "send_email") {
    const subject =
      renderWorkflowTemplate(step.config.subject ?? "", evalCtx).trim() ||
      `Test from ${evalCtx.businessName || "Adonis"}`;
    const renderedBody = renderWorkflowTemplate(step.config.body ?? "", evalCtx).trim();
    if (!renderedBody) return { ok: false, status: 400, error: "Email body is empty." };
    const targetEmail = (input.toEmail ?? "").trim() || previewEmail;
    if (!targetEmail) return { ok: false, status: 400, error: "Enter a destination email address." };

    const profile = getBusinessProfileForTenant(tenantId);
    const accent = getThemeForTenant(tenantId).accent;
    const html = renderEmailShell({
      businessName: profile.businessName,
      accent,
      bodyHtml: textToParagraphs(renderedBody),
      footer: `Test preview sent by ${profile.businessName}.`,
    });
    const res = await delivery.sendEmail(tenantId, {
      to: targetEmail,
      subject: `[Test] ${subject}`,
      html,
      text: renderedBody,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        channel: "email",
        to: targetEmail,
        error: ("error" in res && typeof res.error === "string" && res.error) || "Email test send failed.",
      };
    }
    return { ok: true, channel: "email", to: targetEmail, rendered: { subject: `[Test] ${subject}`, body: renderedBody } };
  }

  if (step.type === "send_webhook") {
    const url = renderWorkflowTemplate(step.config.url ?? "", evalCtx).trim();
    if (!url) return { ok: false, status: 400, error: "Webhook URL is required." };
    let payload: unknown;
    if (step.config.payloadMode === "custom" && step.config.customBodyJson?.trim()) {
      const rendered = renderWorkflowTemplate(step.config.customBodyJson, evalCtx);
      try {
        payload = JSON.parse(rendered);
      } catch {
        payload = { raw: rendered };
      }
    } else {
      payload = {
        event: workflow.triggerType,
        test: true,
        workflowId: workflow.id,
        workflowName: workflow.name,
        timestamp: new Date(now).toISOString(),
        contact: {
          type: contact.contactType,
          leadId: contact.leadId,
          clientId: contact.clientId,
          firstName: contact.firstName,
          lastName: contact.lastName,
          fullName: contact.fullName,
          email: contact.email,
          phone: contact.phone,
          tags: contact.tags,
        },
        eventData: {
          offerName: evalCtx.offerName ?? null,
          amount: evalCtx.amount ?? null,
          treatment: evalCtx.treatment ?? null,
          webhook: runCtx.webhook ?? null,
        },
      };
    }
    const headers = (step.config.headers ?? []).map((h) => ({
      key: h.key,
      value: renderWorkflowTemplate(h.value, evalCtx),
    }));
    const res = await postOutboundWebhook({
      url,
      method: step.config.method || "POST",
      headers,
      payload,
      signingSecret: step.config.signingSecret ?? null,
      workflowDepth: 1,
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 502,
        channel: "webhook",
        url,
        statusCode: res.statusCode,
        responseSnippet: res.responseSnippet,
        error: res.error || "Webhook test send failed.",
      };
    }
    return {
      ok: true,
      channel: "webhook",
      url,
      statusCode: res.statusCode,
      responseSnippet: res.responseSnippet,
    };
  }

  return { ok: false, status: 400, error: `Test send is only supported for WhatsApp, Email, and Webhook steps.` };
}
