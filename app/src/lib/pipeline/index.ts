import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { recordActivity } from "@/lib/activity";
import { activeClientIds, activityCutoff } from "@/lib/clientVisits";
import { db, schema } from "@/lib/db";
import { boundTenantId, getCurrentTenant, getTenantDbById, openTenantDb, runWithTenant, type TenantDb } from "@/lib/db/tenant";
import { GHL_LEAD_SOURCE } from "@/lib/ghlImport/mapping";
import { KEEP_ON_REPLY } from "@/lib/automationModel";
import { alertHotLead } from "@/lib/leadFlows/alerts";
import { isPositiveReply } from "@/lib/leadFlows/flowPlan";
import { beginThinkingReplyCheck, queueThinkingNurtureMove, takeReplyCheck } from "@/lib/leadFlows/replies";
import { stopFlows } from "@/lib/leadFlows/runs";
import { purchaseCount } from "@/lib/money/purchases";
import { EMAIL_MAX_AGE_MS } from "@/lib/notifications/model";
import { listTenants } from "@/lib/tenants";
import { emitAutomationEvent, stopAutomations } from "@/lib/workflows";
import { notifyCrmStageOnConn } from "./crmStage";
import { isFollowUpKey, type FollowUpKey } from "./followUpColumns";
import type {
  AutomationStageAdapter,
  CrmMilestoneRole,
  CrmStageAdapter,
  LeadReply,
  PipelineActivityAdapter,
  PipelineActivityEvent,
  PipelineDb,
  PipelinePorts,
  PipelineRecord,
  StageActor,
} from "./ports";
import {
  DEFAULT_STAGES,
  ROLE_TO_LEGACY_KEY,
  reopensOnRepeatEnquiry,
  resolveEntryStage,
  shouldAdvance,
  type StageRecord,
  type StageRole,
} from "./roles";

export type {
  AutomationStageAdapter,
  CrmMilestoneRole,
  CrmStageAdapter,
  LeadReply,
  PipelineActivityAdapter,
  PipelineActivityEvent,
  PipelineDb,
  PipelinePorts,
  PipelineRecord,
  StageActor,
} from "./ports";
export type { StageRecord, StageRole } from "./roles";

export type StageTarget =
  | number
  | { stageId: number }
  | { role: StageRole }
  | { systemKey: FollowUpKey }
  | { name: string }
  | { entry: true };

export type AutomationMode = "full" | "stop_only" | "none";

export interface StageWriteOptions {
  /** false: enter the column without starting its flow (Schedule a call starts its own). */
  startFlow?: boolean;
  /** Treat a write to the column the lead is already in as entering it again (Log a call). */
  reenter?: boolean;
  /** Short machine/human reason tag stored in activity_log.meta for the Activity & AI log. */
  reason?: string | null;
  /** Detailed reasoning / context (e.g. reply snippet, AI score factors, appointment info). */
  detail?: string | null;
  /** Explicit provenance tag when an AI subsystem triggered a move. */
  source?: string | null;
  /** Explicit automation policy override (defaults to startFlow === false ? "stop_only" : "full"). */
  automations?: AutomationMode;
  /** Optional custom activity message. */
  note?: string;
  /** Optional backdated timestamp (ms) for lead_stage_events.at and Meta crmStage. */
  at?: number;
  /** Default true. Set false when caller writes a batch summary instead. */
  logActivity?: boolean;
  /** Default true. Set false on historical imports so updated_at stays untouched. */
  touchUpdatedAt?: boolean;
}

export interface PlaceLeadOptions {
  /** Target board; falls back to default pipeline when missing/unknown. Default: lead's current board. */
  pipelineId?: number | null;
  /** When target role/key is absent on the board, fall back to the board's entry stage. */
  fallbackToEntry?: boolean;
  /** Keep the lead's prior stageId if present (used by addToPipeline). */
  restorePreviousStage?: boolean;
  /** Default "move". When "noop", a lead already on the board (inboxOnly === false) is left untouched. */
  ifAlreadyOnBoard?: "noop" | "move";
  actor?: StageActor;
  /** Optional backdated timestamp (ms) for lead_stage_events.at and Meta crmStage. */
  at?: number;
  /** Default "none" for quiet initial/import placement; "stop_only" for voucher moves; "full" for follow-up columns. */
  automations?: AutomationMode;
  /** Default false for initial/bulk import; true for explicit card moves. */
  logActivity?: boolean;
  /** Default true. Set false on historical GHL imports so updated_at does not trigger rescoring. */
  touchUpdatedAt?: boolean;
  /** Optional co-written lead fields in the same atomic UPDATE. */
  patch?: Partial<typeof schema.leads.$inferInsert>;
  note?: string;
  reason?: string | null;
  detail?: string | null;
  source?: string | null;
}

export type TransitionSkipReason =
  | "lead_not_found"
  | "inbox_only"
  | "stage_not_found"
  | "not_advancing"
  | "already_in_stage"
  | "already_on_board"
  | "not_reopenable"
  | "awaiting_triage"
  | "no_linked_lead";

export type TransitionResult =
  | {
      moved: true;
      leadId: number;
      pipelineId: number;
      fromStage: StageRecord | null;
      toStage: StageRecord;
      reentered: boolean;
      statusReset?: boolean;
    }
  | {
      moved: false;
      reason: TransitionSkipReason;
      statusReset?: boolean;
    };

export const HOT_SCORE = 70;

export function hotReasonFromScore(
  score: number,
  nextStep: string | null | undefined,
  source?: string | null,
): string | null {
  if (score < HOT_SCORE) return null;
  if (source === "checkout") return "didn't finish paying";
  return nextStep === "book" ? "ready to book or pay" : nextStep === "call" ? "keen to talk" : "showing intent";
}

/**
 * The lead columns a stage write sets: stage_id, plus the frozen
 * pipeline_stage text from the stage's role (legacy key) so not-yet-migrated
 * readers keep working.
 */
export function stageColumns(
  stageId: number,
  stage: StageRecord | undefined,
): { stageId: number; pipelineStage?: typeof schema.leads.$inferInsert.pipelineStage } {
  const legacy = stage?.role ? ROLE_TO_LEGACY_KEY[stage.role] : undefined;
  return {
    stageId,
    ...(legacy ? { pipelineStage: legacy as typeof schema.leads.$inferInsert.pipelineStage } : {}),
  };
}

const PIPELINE_SELECT = {
  id: schema.pipelines.id,
  name: schema.pipelines.name,
  campaignId: schema.pipelines.campaignId,
  isDefault: schema.pipelines.isDefault,
} as const;

const STAGE_SELECT = {
  id: schema.pipelineStages.id,
  pipelineId: schema.pipelineStages.pipelineId,
  name: schema.pipelineStages.name,
  colour: schema.pipelineStages.colour,
  position: schema.pipelineStages.position,
  role: schema.pipelineStages.role,
  systemKey: schema.pipelineStages.systemKey,
} as const;

function normalizeStages(
  rows: Array<{
    id: number;
    pipelineId: number;
    name: string;
    colour: string;
    position: number;
    role: string | null;
    systemKey: string | null;
  }>,
): StageRecord[] {
  return rows.map((r) => ({
    ...r,
    role: r.role as StageRole | null,
    systemKey: isFollowUpKey(r.systemKey) ? r.systemKey : null,
  }));
}

function defaultPipelineOf(rows: PipelineRecord[]): number {
  const flagged = rows.find((p) => p.isDefault);
  if (flagged) return flagged.id;
  if (rows.length > 0) return rows[0].id;
  return 1;
}

function safeCurrentTenantId(): number | null {
  try {
    return boundTenantId() ?? getCurrentTenant().id;
  } catch {
    return null;
  }
}

function appendStageEvent(
  conn: PipelineDb,
  ev: {
    leadId: number;
    pipelineId: number;
    fromStageId: number | null;
    toStageId: number;
    actor: StageActor;
    at?: number;
  },
): void {
  if (ev.fromStageId === ev.toStageId) return;
  try {
    conn
      .insert(schema.leadStageEvents)
      .values({
        leadId: ev.leadId,
        pipelineId: ev.pipelineId,
        fromStageId: ev.fromStageId,
        toStageId: ev.toStageId,
        actor: ev.actor,
        ...(ev.at != null ? { at: new Date(ev.at) } : {}),
      })
      .run();
  } catch (err) {
    console.error("[recorder:stage_history] could not record stage event", err);
  }
}

function runScoped<T>(tenantId: number | null, fn: () => T): T {
  if (tenantId != null && boundTenantId() !== tenantId) {
    return runWithTenant(tenantId, fn);
  }
  return fn();
}

const defaultCrmStageAdapter: CrmStageAdapter = {
  notifyLead({ conn, tenantId, leadId, stage, at }) {
    if (!stage || tenantId == null) return;
    notifyCrmStageOnConn(conn as unknown as TenantDb, tenantId, leadId, stage, at);
  },
  notifyClientMilestone({ conn, tenantId, clientId, role, forLeadId, at }) {
    if (tenantId == null) return;
    try {
      const directIds = conn
        .select({ id: schema.leads.id })
        .from(schema.leads)
        .where(and(eq(schema.leads.clientId, clientId), eq(schema.leads.source, "facebook")))
        .all()
        .map((r) => r.id);
      const refIds = conn
        .select({ id: schema.leads.id })
        .from(schema.leads)
        .innerJoin(schema.leadSourceRefs, eq(schema.leadSourceRefs.leadId, schema.leads.id))
        .where(and(eq(schema.leads.clientId, clientId), eq(schema.leadSourceRefs.source, "facebook")))
        .all()
        .map((r) => r.id);
      const ids = new Set([...directIds, ...refIds]);
      if (forLeadId) ids.add(forLeadId);
      for (const id of ids) {
        notifyCrmStageOnConn(conn as unknown as TenantDb, tenantId, id, { role }, at);
      }
    } catch (err) {
      console.error(`[pipeline] conversion-lead events for client #${clientId} not queued:`, err);
    }
  },
};

const defaultAutomationAdapter: AutomationStageAdapter = {
  onStageEntered({ tenantId, leadId, toStage, actor, startFlow, reenter }) {
    void emitAutomationEvent(
      {
        type: "lead.stage_changed",
        leadId,
        stage: toStage,
        actor,
        startFlow,
        reenter,
      },
      { tenantId: tenantId ?? undefined },
    );
  },
  stopLeadSequences({ tenantId, leadId, reason, scope }) {
    stopAutomations(
      { kind: "contact", leadId, scope },
      reason,
      { tenantId: tenantId ?? undefined },
    );
  },
  onLeadReplied({ tenantId, leadId, inThinkingStage, reply }) {
    return runScoped(tenantId, () => {
      let awaitingTriage = false;
      try {
        awaitingTriage = beginThinkingReplyCheck(leadId, inThinkingStage, reply);
      } catch (err) {
        console.error(`[pipeline] reply check for lead #${leadId} not started:`, err);
      }
      if (!awaitingTriage) {
        try {
          stopFlows(leadId, "replied", { except: KEEP_ON_REPLY });
        } catch (err) {
          console.error(`[pipeline] could not stop follow-ups for lead #${leadId}:`, err);
        }
      }
      void emitAutomationEvent(
        {
          type: "lead.replied",
          leadId,
          channel: reply?.channel ?? "whatsapp",
          context: { replyText: reply?.text ?? "", replyChannel: reply?.channel ?? "whatsapp" },
        },
        { tenantId: tenantId ?? undefined },
      );
      return { awaitingTriage };
    });
  },
  takeThinkingReplyCheck({ leadId, messageId, messageOwner }) {
    return takeReplyCheck(leadId, messageId, messageOwner);
  },
  queueThinkingNurtureMove(leadId) {
    queueThinkingNurtureMove(leadId);
  },
  alertHotLead(leadId, replyText) {
    alertHotLead(leadId, replyText);
  },
};

const defaultActivityAdapter: PipelineActivityAdapter = {
  record(ev) {
    try {
      const meta: Record<string, unknown> = {
        leadId: ev.leadId,
        ...(ev.clientId != null ? { clientId: ev.clientId } : {}),
        ...(ev.pipelineId != null ? { pipelineId: ev.pipelineId } : {}),
        ...(ev.fromStageId !== undefined ? { fromStageId: ev.fromStageId } : {}),
        ...(ev.fromStageName !== undefined ? { fromStageName: ev.fromStageName } : {}),
        ...(ev.toStageId !== undefined ? { toStageId: ev.toStageId } : {}),
        ...(ev.toStageName !== undefined ? { toStageName: ev.toStageName } : {}),
        actor: ev.actor,
        ...(ev.source ? { source: ev.source } : {}),
        ...(ev.reason ? { reason: ev.reason } : {}),
        ...(ev.detail ? { detail: ev.detail } : {}),
      };
      recordActivity(
        {
          type: ev.type,
          message: ev.message,
          actor: ev.actor,
          leadId: ev.leadId,
          clientId: ev.clientId ?? null,
          meta,
          at: ev.at,
        },
        ev.conn,
      );
    } catch (err) {
      console.error("[pipeline] activity log write failed:", err);
    }
  },
};

const EMAIL_FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface PipelineModule {
  // 1. Canonical stage transitions
  moveLead(leadId: number, target: StageTarget, opts?: StageWriteOptions & { actor?: StageActor }): TransitionResult;
  advanceLead(leadId: number, role: StageRole, opts?: { reason?: string | null; detail?: string | null; source?: string | null; at?: number }): TransitionResult;
  placeLead(leadId: number, target?: StageTarget, opts?: PlaceLeadOptions): TransitionResult;
  reopenLead(leadId: number, note: string, opts?: { actor?: StageActor; at?: number }): boolean;
  /** Compatibility entry points routed straight through the unified transition kernel. */
  writeStageId(leadId: number, stageId: number, note: string, actor?: StageActor, opts?: StageWriteOptions): void;
  setStageToId(leadId: number, stageId: number, actor?: StageActor, opts?: StageWriteOptions): void;
  advanceStage(leadId: number, role: StageRole, reason?: string, extra?: { detail?: string | null; source?: string | null }): boolean;

  // 2. Domain event hooks
  onInboundFromLead(leadId: number, reply?: LeadReply): void;
  onInboundFromClient(clientId: number, reply?: LeadReply): boolean;
  onLeadEmailReply(tenantId: number, fromEmail: string | null, at: Date | null, snippet: string | null): void;
  onLeadReplyTriaged(
    leadId: number,
    messageId: number,
    triage: { category: string; priority?: string | null },
    messageOwner?: "lead" | "client",
  ): void;
  resolveThinkingReply(leadId: number, text: string, positive: boolean): void;
  onLeadScored(leadId: number, score: number, nextStep: string | null | undefined, detail?: string | null): void;
  onAppointmentBooked(clientId: number, status: string): void;
  /** Slim pipeline hook: Appointment lifecycle owns appointment.* workflow events. */
  onAppointmentStatus(clientId: number, status: "completed" | "no_show" | "cancelled", detail?: string | null): void;
  onPaymentRecorded(clientId: number, forLeadId?: number): void;

  // 3. Daily 90-day lapse and reactivation sweep
  recomputeLapsed(): { lapsed: number; reactivated: number };

  // 4. Board & stage reads
  currentStageRecord(leadId: number): StageRecord | null;
  listStages(pipelineId?: number): StageRecord[];
  listAllStages(): StageRecord[];
  resolveStageIdByRole(role: StageRole, pipelineId?: number): number | null;
  stageIdsByRole(role: StageRole): number[];
  resolveEntryStageId(pipelineId?: number): number | null;
  entryStageIds(): number[];
  listPipelines(): PipelineRecord[];
  getPipeline(id: number): PipelineRecord | null;
  defaultPipelineId(): number;
  pipelineForCampaign(campaignId: number): PipelineRecord | null;
  leadPipelineId(leadId: number): number | null;
  leadIdForClient(clientId: number): number | null;

  // 5. Board & stage edits
  createPipeline(input: { name: string; campaignId?: number | null }): PipelineRecord;
  renamePipeline(id: number, name: string): void;
  deletePipeline(id: number, opts?: { actor?: StageActor }): { moved: number };
  createStage(input: { name: string; colour: string; role: StageRole | null; pipelineId?: number }): void;
  updateStage(id: number, patch: { name?: string; colour?: string; role?: StageRole | null }): void;
  reorderStages(orderedIds: number[]): void;
  deleteStageWithMove(id: number, moveToId: number, opts?: { actor?: StageActor }): { moved: number };
}

export function pipelineWith(overrides: PipelinePorts = {}): PipelineModule {
  const resolveDb = (): PipelineDb =>
    typeof overrides.db === "function" ? overrides.db() : (overrides.db ?? (db as unknown as PipelineDb));
  const resolveTenantId = (): number | null => {
    if (typeof overrides.tenantId === "function") return overrides.tenantId();
    if (overrides.tenantId !== undefined) return overrides.tenantId;
    return safeCurrentTenantId();
  };
  const clock = overrides.clock ?? Date.now;
  const crmStage = overrides.crmStage ?? defaultCrmStageAdapter;
  const automation = overrides.automation ?? defaultAutomationAdapter;
  const activity = overrides.activity ?? defaultActivityAdapter;

  function enqueueEffect(fn: () => void, localQueue?: Array<() => void>): void {
    const targetQueue = localQueue ?? overrides.deferEffects;
    if (targetQueue) {
      targetQueue.push(fn);
      return;
    }
    try {
      fn();
    } catch (err) {
      console.error("[pipeline] post-commit effect failed:", err);
    }
  }

  function listPipelinesOn(conn: PipelineDb): PipelineRecord[] {
    return conn.select(PIPELINE_SELECT).from(schema.pipelines).orderBy(asc(schema.pipelines.id)).all();
  }

  function defaultPipelineIdOn(conn: PipelineDb): number {
    return defaultPipelineOf(listPipelinesOn(conn));
  }

  function listStagesOn(conn: PipelineDb, pipelineId?: number): StageRecord[] {
    const pid = pipelineId ?? defaultPipelineIdOn(conn);
    return normalizeStages(
      conn
        .select(STAGE_SELECT)
        .from(schema.pipelineStages)
        .where(eq(schema.pipelineStages.pipelineId, pid))
        .orderBy(asc(schema.pipelineStages.position))
        .all(),
    );
  }

  function listAllStagesOn(conn: PipelineDb): StageRecord[] {
    return normalizeStages(
      conn
        .select(STAGE_SELECT)
        .from(schema.pipelineStages)
        .orderBy(asc(schema.pipelineStages.pipelineId), asc(schema.pipelineStages.position))
        .all(),
    );
  }

  function resolveStageIdByRoleOn(conn: PipelineDb, role: StageRole, pipelineId?: number): number | null {
    const pid = pipelineId ?? defaultPipelineIdOn(conn);
    const row = conn
      .select({ id: schema.pipelineStages.id })
      .from(schema.pipelineStages)
      .where(and(eq(schema.pipelineStages.pipelineId, pid), eq(schema.pipelineStages.role, role)))
      .get();
    return row?.id ?? null;
  }

  function stageIdsByRoleOn(conn: PipelineDb, role: StageRole): number[] {
    return conn
      .select({ id: schema.pipelineStages.id })
      .from(schema.pipelineStages)
      .where(eq(schema.pipelineStages.role, role))
      .all()
      .map((r) => r.id);
  }

  function resolveEntryStageIdOn(conn: PipelineDb, pipelineId?: number): number | null {
    return resolveEntryStage(listStagesOn(conn, pipelineId))?.id ?? null;
  }

  function leadPipelineIdOn(conn: PipelineDb, leadId: number): number | null {
    const row = conn
      .select({ pipelineId: schema.leads.pipelineId })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    return row?.pipelineId ?? null;
  }

  function resolveTargetStage(stages: StageRecord[], target: StageTarget): StageRecord | null {
    if (typeof target === "number") {
      return stages.find((s) => s.id === target) ?? null;
    }
    if ("stageId" in target) {
      return stages.find((s) => s.id === target.stageId) ?? null;
    }
    if ("role" in target) {
      return stages.find((s) => s.role === target.role) ?? null;
    }
    if ("systemKey" in target) {
      return stages.find((s) => s.systemKey === target.systemKey) ?? null;
    }
    if ("name" in target) {
      const needle = target.name.trim().toLowerCase();
      return stages.find((s) => s.name.trim().toLowerCase() === needle) ?? null;
    }
    return resolveEntryStage(stages);
  }

  function defaultNote(actor: StageActor, stageName: string, reason?: string | null): string {
    if (actor === "agent") return `Adonis AI moved lead to ${stageName}${reason ? `: ${reason}` : ""}`;
    if (actor === "automation") return `Lead moved to ${stageName}${reason ? `: ${reason}` : " (automation)"}`;
    if (actor === "system") return `Lead moved to ${stageName}${reason ? `: ${reason}` : " (system)"}`;
    return `Lead set to ${stageName} (manual)`;
  }

  function currentStageRecordOn(conn: PipelineDb, leadId: number): StageRecord | null {
    const row = conn
      .select({ stageId: schema.leads.stageId, pipelineId: schema.leads.pipelineId })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    if (!row) return null;
    const stages = listStagesOn(conn, row.pipelineId);
    if (row.stageId == null) {
      const entryId = resolveEntryStage(stages)?.id ?? null;
      return stages.find((s) => s.id === entryId) ?? null;
    }
    return stages.find((s) => s.id === row.stageId) ?? null;
  }

  /**
   * Single private write kernel for all lead stage mutations.
   * Enforces stageColumns dual-write, lead_stage_events, Activity log,
   * Automation lifecycle handoff, and Meta crmStage notifications.
   */
  function applyStageTransition(
    conn: PipelineDb,
    input: {
      leadId: number;
      targetStage: StageRecord;
      targetPipelineId: number;
      fromStageId: number | null;
      fromStage: StageRecord | null;
      clientId: number | null;
      wasInboxOnly: boolean;
      actor: StageActor;
      automationMode: AutomationMode;
      reenter: boolean;
      logActivity: boolean;
      note: string;
      reason?: string | null;
      detail?: string | null;
      source?: string | null;
      at?: number;
      touchUpdatedAt: boolean;
      patch?: Partial<typeof schema.leads.$inferInsert>;
      localEffectQueue?: Array<() => void>;
    },
  ): TransitionResult {
    const nowMs = input.at ?? clock();
    const finalInboxOnly = input.patch?.inboxOnly === true;
    const stageChanged = input.fromStageId !== input.targetStage.id || (input.wasInboxOnly && !finalInboxOnly);

    const updateSet: Partial<typeof schema.leads.$inferInsert> = {
      ...(input.patch ?? {}),
      pipelineId: input.targetPipelineId,
      ...stageColumns(input.targetStage.id, input.targetStage),
      ...(input.touchUpdatedAt ? { updatedAt: new Date(nowMs) } : {}),
    };

    conn.update(schema.leads).set(updateSet).where(eq(schema.leads.id, input.leadId)).run();

    if (!finalInboxOnly) {
      appendStageEvent(conn, {
        leadId: input.leadId,
        pipelineId: input.targetPipelineId,
        fromStageId: input.fromStageId,
        toStageId: input.targetStage.id,
        actor: input.actor,
        at: input.at,
      });
    }

    if (input.logActivity) {
      activity.record({
        conn,
        type: "pipeline.stage",
        message: input.note,
        actor: input.actor,
        leadId: input.leadId,
        clientId: input.clientId,
        pipelineId: input.targetPipelineId,
        fromStageId: input.wasInboxOnly ? null : input.fromStageId,
        fromStageName: input.fromStage?.name ?? null,
        toStageId: input.targetStage.id,
        toStageName: input.targetStage.name,
        reason: input.reason ?? null,
        detail: input.detail ?? null,
        source: input.source ?? null,
        at: input.at,
      });
    }

    const tid = resolveTenantId();

    if (stageChanged || input.reenter) {
      if (input.automationMode === "full") {
        enqueueEffect(
          () =>
            automation.onStageEntered({
              tenantId: tid,
              leadId: input.leadId,
              fromStage: input.fromStage,
              toStage: input.targetStage,
              actor: input.actor,
              startFlow: true,
              reenter: input.reenter,
              reason: input.reason ?? null,
            }),
          input.localEffectQueue,
        );
      } else if (input.automationMode === "stop_only") {
        enqueueEffect(
          () =>
            automation.onStageEntered({
              tenantId: tid,
              leadId: input.leadId,
              fromStage: input.fromStage,
              toStage: input.targetStage,
              actor: input.actor,
              startFlow: false,
              reenter: input.reenter,
              reason: input.reason ?? null,
            }),
          input.localEffectQueue,
        );
      }
    }

    if (stageChanged && !finalInboxOnly) {
      enqueueEffect(
        () =>
          crmStage.notifyLead({
            conn: resolveDb(),
            tenantId: tid,
            leadId: input.leadId,
            stage: input.targetStage,
            at: input.at,
          }),
        input.localEffectQueue,
      );
    }

    return {
      moved: true,
      leadId: input.leadId,
      pipelineId: input.targetPipelineId,
      fromStage: input.fromStage,
      toStage: input.targetStage,
      reentered: !stageChanged && input.reenter,
    };
  }

  function moveLead(
    leadId: number,
    target: StageTarget,
    opts: StageWriteOptions & { actor?: StageActor } = {},
  ): TransitionResult {
    const conn = resolveDb();
    const before = conn
      .select({
        stageId: schema.leads.stageId,
        pipelineId: schema.leads.pipelineId,
        inboxOnly: schema.leads.inboxOnly,
        clientId: schema.leads.clientId,
      })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    if (!before) return { moved: false, reason: "lead_not_found" };
    if (before.inboxOnly) return { moved: false, reason: "inbox_only" };

    const allStages = listStagesOn(conn, before.pipelineId);
    const toStage = resolveTargetStage(allStages, target);
    if (!toStage) return { moved: false, reason: "stage_not_found" };
    const fromStage = before.stageId != null ? allStages.find((s) => s.id === before.stageId) ?? null : null;

    const actor = opts.actor ?? "user";
    const automationMode: AutomationMode =
      opts.automations ?? (opts.startFlow === false ? "stop_only" : "full");
    const note = opts.note ?? defaultNote(actor, toStage.name, opts.reason);

    return applyStageTransition(conn, {
      leadId,
      targetStage: toStage,
      targetPipelineId: before.pipelineId,
      fromStageId: before.stageId ?? null,
      fromStage,
      clientId: before.clientId ?? null,
      wasInboxOnly: false,
      actor,
      automationMode,
      reenter: opts.reenter === true,
      logActivity: opts.logActivity !== false,
      note,
      reason: opts.reason,
      detail: opts.detail,
      source: opts.source,
      at: opts.at,
      touchUpdatedAt: opts.touchUpdatedAt !== false,
    });
  }

  function writeStageId(
    leadId: number,
    stageId: number,
    note: string,
    actor: StageActor = "system",
    opts: StageWriteOptions = {},
  ): void {
    const conn = resolveDb();
    const before = conn
      .select({
        stageId: schema.leads.stageId,
        pipelineId: schema.leads.pipelineId,
        inboxOnly: schema.leads.inboxOnly,
        clientId: schema.leads.clientId,
      })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    if (!before || before.inboxOnly) return;

    const allStages = listStagesOn(conn, before.pipelineId);
    const toStage = allStages.find((s) => s.id === stageId);
    const fromStage = before.stageId != null ? allStages.find((s) => s.id === before.stageId) ?? null : null;
    if (!toStage) {
      // Preserve existing writeStageId tolerance when stageId is outside loaded list
      conn
        .update(schema.leads)
        .set({ ...stageColumns(stageId, undefined), updatedAt: new Date(opts.at ?? clock()) })
        .where(eq(schema.leads.id, leadId))
        .run();
      appendStageEvent(conn, {
        leadId,
        pipelineId: before.pipelineId,
        fromStageId: before.stageId ?? null,
        toStageId: stageId,
        actor,
        at: opts.at,
      });
      if (opts.logActivity !== false) {
        activity.record({
          conn,
          type: "pipeline.stage",
          message: note,
          actor,
          leadId,
          clientId: before.clientId ?? null,
          pipelineId: before.pipelineId,
          fromStageId: before.stageId ?? null,
          fromStageName: fromStage?.name ?? null,
          toStageId: stageId,
          toStageName: null,
          reason: opts.reason ?? null,
          detail: opts.detail ?? null,
          source: opts.source ?? null,
          at: opts.at,
        });
      }
      return;
    }

    applyStageTransition(conn, {
      leadId,
      targetStage: toStage,
      targetPipelineId: before.pipelineId,
      fromStageId: before.stageId ?? null,
      fromStage,
      clientId: before.clientId ?? null,
      wasInboxOnly: false,
      actor,
      automationMode: opts.automations ?? (opts.startFlow === false ? "stop_only" : "full"),
      reenter: opts.reenter === true,
      logActivity: opts.logActivity !== false,
      note,
      reason: opts.reason,
      detail: opts.detail,
      source: opts.source,
      at: opts.at,
      touchUpdatedAt: opts.touchUpdatedAt !== false,
    });
  }

  function setStageToId(
    leadId: number,
    stageId: number,
    actor: StageActor = "user",
    opts: StageWriteOptions = {},
  ): void {
    moveLead(leadId, stageId, { ...opts, actor });
  }

  function advanceLead(
    leadId: number,
    role: StageRole,
    opts: { reason?: string | null; detail?: string | null; source?: string | null; at?: number } = {},
  ): TransitionResult {
    const conn = resolveDb();
    const row = conn
      .select({
        stageId: schema.leads.stageId,
        pipelineId: schema.leads.pipelineId,
        inboxOnly: schema.leads.inboxOnly,
        clientId: schema.leads.clientId,
      })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    if (!row) return { moved: false, reason: "lead_not_found" };
    if (row.inboxOnly) return { moved: false, reason: "inbox_only" };

    const stages = listStagesOn(conn, row.pipelineId);
    const cur =
      row.stageId == null
        ? resolveEntryStage(stages)
        : (stages.find((s) => s.id === row.stageId) ?? null);
    if (!cur) return { moved: false, reason: "stage_not_found" };

    const candidate = stages.find((s) => s.role === role) ?? null;
    if (!candidate) return { moved: false, reason: "stage_not_found" };
    if (!shouldAdvance(cur, candidate)) return { moved: false, reason: "not_advancing" };

    const note = `Lead moved to ${candidate.name}${opts.reason ? `: ${opts.reason}` : ""}`;
    const res = applyStageTransition(conn, {
      leadId,
      targetStage: candidate,
      targetPipelineId: row.pipelineId,
      fromStageId: row.stageId ?? null,
      fromStage: cur,
      clientId: row.clientId ?? null,
      wasInboxOnly: false,
      actor: "automation",
      automationMode: "full",
      reenter: false,
      logActivity: true,
      note,
      reason: opts.reason ?? null,
      detail: opts.detail ?? null,
      source: opts.source ?? null,
      at: opts.at,
      touchUpdatedAt: true,
      patch: role === "engaged" ? { hotReason: opts.reason ?? null } : undefined,
    });
    return res;
  }

  function advanceStage(
    leadId: number,
    role: StageRole,
    reason?: string,
    extra?: { detail?: string | null; source?: string | null },
  ): boolean {
    return advanceLead(leadId, role, {
      reason: reason ?? null,
      detail: extra?.detail ?? null,
      source: extra?.source ?? null,
    }).moved;
  }

  function placeLead(
    leadId: number,
    target?: StageTarget,
    opts: PlaceLeadOptions = {},
  ): TransitionResult {
    const conn = resolveDb();
    const cur = conn
      .select({
        id: schema.leads.id,
        pipelineId: schema.leads.pipelineId,
        stageId: schema.leads.stageId,
        inboxOnly: schema.leads.inboxOnly,
        clientId: schema.leads.clientId,
      })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    if (!cur) return { moved: false, reason: "lead_not_found" };
    if (opts.ifAlreadyOnBoard === "noop" && !cur.inboxOnly) {
      return { moved: false, reason: "already_on_board" };
    }

    const desiredPid = opts.pipelineId ?? cur.pipelineId;
    const existsPipe = conn
      .select({ id: schema.pipelines.id })
      .from(schema.pipelines)
      .where(eq(schema.pipelines.id, desiredPid))
      .get();
    const pipelineId = existsPipe ? desiredPid : defaultPipelineIdOn(conn);
    const stages = listStagesOn(conn, pipelineId);

    let toStage: StageRecord | null = null;
    if (opts.restorePreviousStage && cur.stageId != null && pipelineId === cur.pipelineId) {
      toStage = stages.find((s) => s.id === cur.stageId) ?? null;
    }
    if (!toStage && target !== undefined) {
      toStage = resolveTargetStage(stages, target);
    }
    if (!toStage && (target === undefined || opts.fallbackToEntry || opts.restorePreviousStage)) {
      toStage = resolveEntryStage(stages);
    }
    if (!toStage) return { moved: false, reason: "stage_not_found" };

    const fromStages = cur.pipelineId === pipelineId ? stages : listStagesOn(conn, cur.pipelineId);
    const fromStage = cur.stageId != null ? fromStages.find((s) => s.id === cur.stageId) ?? null : null;
    const actor = opts.actor ?? "system";
    const note = opts.note ?? defaultNote(actor, toStage.name, opts.reason);

    return applyStageTransition(conn, {
      leadId,
      targetStage: toStage,
      targetPipelineId: pipelineId,
      fromStageId: cur.stageId ?? null,
      fromStage,
      clientId: cur.clientId ?? null,
      wasInboxOnly: cur.inboxOnly,
      actor,
      automationMode: opts.automations ?? "none",
      reenter: false,
      logActivity: opts.logActivity === true,
      note,
      reason: opts.reason,
      detail: opts.detail,
      source: opts.source,
      at: opts.at,
      touchUpdatedAt: opts.touchUpdatedAt !== false,
      patch: {
        ...(opts.patch ?? {}),
        inboxOnly: false,
      },
    });
  }

  function reopenLead(
    leadId: number,
    note: string,
    opts: { actor?: StageActor; at?: number } = {},
  ): boolean {
    const conn = resolveDb();
    const row = conn
      .select({ status: schema.leads.status, clientId: schema.leads.clientId, pipelineId: schema.leads.pipelineId })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    if (!row) return false;

    let reopened = false;
    const cur = currentStageRecordOn(conn, leadId);
    if (cur && reopensOnRepeatEnquiry(cur)) {
      const entryId = resolveEntryStageIdOn(conn, row.pipelineId);
      if (entryId != null && entryId !== cur.id) {
        writeStageId(leadId, entryId, note, opts.actor ?? "system", {
          at: opts.at,
          automations: "full",
        });
        reopened = true;
      }
    }

    if (row.status === "lost") {
      conn
        .update(schema.leads)
        .set({ status: "new", updatedAt: new Date(opts.at ?? clock()) })
        .where(eq(schema.leads.id, leadId))
        .run();
      if (!reopened) {
        activity.record({
          conn,
          type: "pipeline.stage",
          message: note,
          actor: opts.actor ?? "system",
          leadId,
          clientId: row.clientId ?? null,
          pipelineId: row.pipelineId,
          at: opts.at,
        });
      }
      reopened = true;
    }

    return reopened;
  }

  function leadIdForClient(clientId: number): number | null {
    const row = resolveDb()
      .select({ id: schema.leads.id })
      .from(schema.leads)
      .where(eq(schema.leads.clientId, clientId))
      .get();
    return row?.id ?? null;
  }

  function onInboundFromLead(leadId: number, reply?: LeadReply): void {
    const conn = resolveDb();
    const inThinkingStage = currentStageRecordOn(conn, leadId)?.systemKey === "thinking";
    const { awaitingTriage } = automation.onLeadReplied({
      tenantId: resolveTenantId(),
      leadId,
      inThinkingStage,
      reply,
    });
    if (awaitingTriage) return;

    const replySnippet = reply?.text?.trim()
      ? `Inbound ${reply.channel || "message"}: "${reply.text.trim().slice(0, 220)}"`
      : reply?.channel
        ? `Inbound reply via ${reply.channel}`
        : null;
    if (advanceStage(leadId, "engaged", "replied", { detail: replySnippet, source: "inbound_reply" })) {
      automation.alertHotLead(leadId, reply?.text ?? null);
    }
  }

  function resolveThinkingReply(leadId: number, text: string, positive: boolean): void {
    const conn = resolveDb();
    if (currentStageRecordOn(conn, leadId)?.systemKey !== "thinking") return;
    if (positive) {
      automation.stopLeadSequences({
        tenantId: resolveTenantId(),
        leadId,
        reason: "Replied: wants to book or talk",
        scope: "all",
      });
      const snippet = text?.trim()
        ? `Inbox AI triaged reply as positive (wants to book or talk): "${text.trim().slice(0, 220)}"`
        : "Inbox AI triaged reply as positive (wants to book or talk)";
      if (advanceStage(leadId, "engaged", "replied", { detail: snippet, source: "ai_inbox_triage" })) {
        automation.alertHotLead(leadId, text || null);
      }
      return;
    }
    automation.stopLeadSequences({
      tenantId: resolveTenantId(),
      leadId,
      reason: "Replied: deferred to nurture",
      scope: "thinking_only",
    });
    automation.queueThinkingNurtureMove(leadId);
  }

  function onLeadReplyTriaged(
    leadId: number,
    messageId: number,
    triage: { category: string; priority?: string | null },
    messageOwner: "lead" | "client" = "lead",
  ): void {
    const check = automation.takeThinkingReplyCheck({ leadId, messageId, messageOwner });
    if (!check) return;
    resolveThinkingReply(leadId, check.text, isPositiveReply(triage));
  }

  function onLeadEmailReply(
    tenantId: number,
    fromEmail: string | null,
    at: Date | null,
    snippet: string | null,
  ): void {
    const email = (fromEmail ?? "").trim().toLowerCase();
    if (!email || !at) return;
    const age = clock() - at.getTime();
    if (age > EMAIL_MAX_AGE_MS || age < -EMAIL_FUTURE_SKEW_MS) return;
    runWithTenant(tenantId, () => {
      const scoped = pipelineWith({ ...overrides, db: db as unknown as PipelineDb, tenantId });
      const rows = db
        .select({ id: schema.leads.id })
        .from(schema.leads)
        .where(sql`lower(${schema.leads.email}) = ${email}`)
        .all();
      for (const r of rows) {
        try {
          scoped.onInboundFromLead(r.id, { text: snippet ?? "", channel: "email" });
        } catch (err) {
          console.error(`[pipeline] email reply for lead #${r.id} not handled:`, err);
        }
      }
    });
  }

  function onInboundFromClient(clientId: number, reply?: LeadReply): boolean {
    const leadId = leadIdForClient(clientId);
    if (!leadId) return false;
    onInboundFromLead(leadId, reply);
    return true;
  }

  function onLeadScored(
    leadId: number,
    score: number,
    nextStep: string | null | undefined,
    detail?: string | null,
  ): void {
    const conn = resolveDb();
    const source =
      conn.select({ source: schema.leads.source }).from(schema.leads).where(eq(schema.leads.id, leadId)).get()?.source ??
      null;
    const reason = hotReasonFromScore(score, nextStep, source);
    if (!reason) return;
    if (currentStageRecordOn(conn, leadId)?.systemKey) return;
    const fullDetail =
      detail ||
      `AI lead score reached ${score}/100 (threshold ${HOT_SCORE}). Signal: ${reason}${nextStep ? `. Suggested next step: ${nextStep}.` : "."}`;
    advanceStage(leadId, "engaged", reason, { detail: fullDetail, source: "ai_lead_score" });
  }

  function onAppointmentBooked(clientId: number, status: string): void {
    const leadId = leadIdForClient(clientId);
    if (leadId) {
      advanceStage(leadId, "booked", "appointment booked");
      if (status === "completed") advanceStage(leadId, "attended", "appointment completed");
      else if (status === "no_show") advanceStage(leadId, "no_show", "marked no-show");
    }
    const conn = resolveDb();
    const tid = resolveTenantId();
    crmStage.notifyClientMilestone({ conn, tenantId: tid, clientId, role: "booked" });
    if (status === "completed") {
      crmStage.notifyClientMilestone({ conn, tenantId: tid, clientId, role: "attended" });
    }
  }

  function onAppointmentStatus(
    clientId: number,
    status: "completed" | "no_show" | "cancelled",
    detail?: string | null,
  ): void {
    if (status !== "completed" && status !== "no_show") return;
    const leadId = leadIdForClient(clientId);
    if (leadId) {
      advanceStage(
        leadId,
        status === "completed" ? "attended" : "no_show",
        status === "completed" ? "appointment completed" : "appointment no-show",
        { detail: detail ?? null },
      );
    }
    if (status === "completed") {
      crmStage.notifyClientMilestone({
        conn: resolveDb(),
        tenantId: resolveTenantId(),
        clientId,
        role: "attended",
      });
    }
  }

  function onPaymentRecorded(clientId: number, forLeadId?: number): void {
    const conn = resolveDb();
    const leadId = forLeadId ?? leadIdForClient(clientId);
    const paid = purchaseCount(clientId, conn);
    if (leadId) {
      if (paid >= 2) advanceStage(leadId, "repeat", `repeat purchase (#${paid})`);
      else if (paid >= 1) advanceStage(leadId, "won", "payment recorded");
      automation.stopLeadSequences({
        tenantId: resolveTenantId(),
        leadId,
        reason: "Payment recorded",
        scope: "purchased",
      });
    }
    const tid = resolveTenantId();
    if (paid >= 1) crmStage.notifyClientMilestone({ conn, tenantId: tid, clientId, role: "won", forLeadId });
    if (paid >= 2) crmStage.notifyClientMilestone({ conn, tenantId: tid, clientId, role: "repeat", forLeadId });
  }

  function importedSince(conn: PipelineDb, leadId: number, cutoffMs: number): boolean {
    const row = conn
      .select({ at: schema.ghlImportPeople.importedAt })
      .from(schema.ghlImportPeople)
      .where(eq(schema.ghlImportPeople.leadId, leadId))
      .orderBy(desc(schema.ghlImportPeople.id))
      .get();
    return !!row && row.at.getTime() >= cutoffMs;
  }

  function recomputeLapsed(): { lapsed: number; reactivated: number } {
    const conn = resolveDb();
    const nowMs = clock();
    const cutoff = activityCutoff(nowMs);
    const { cutoffMs } = cutoff;
    const active = activeClientIds(cutoff, conn as unknown as TenantDb);
    let lapsed = 0;
    let reactivated = 0;

    const customerStageIds = [...stageIdsByRoleOn(conn, "won"), ...stageIdsByRoleOn(conn, "repeat")];
    const lapsedIds = stageIdsByRoleOn(conn, "lapsed");

    const customers = customerStageIds.length
      ? conn
          .select({ id: schema.leads.id, clientId: schema.leads.clientId, source: schema.leads.source })
          .from(schema.leads)
          .where(inArray(schema.leads.stageId, customerStageIds))
          .all()
      : [];
    for (const l of customers) {
      if (l.clientId == null) continue;
      if (l.source === GHL_LEAD_SOURCE && importedSince(conn, l.id, cutoffMs)) continue;
      if (!active.has(l.clientId)) {
        const res = moveLead(l.id, { role: "lapsed" }, {
          actor: "system",
          automations: "full",
          note: "Lead lapsed (auto)",
          reason: "no activity in 90 days",
          source: "lapse_sweep",
          at: nowMs,
        });
        if (res.moved) lapsed++;
      }
    }

    const lapsedLeads = lapsedIds.length
      ? conn
          .select({ id: schema.leads.id, clientId: schema.leads.clientId })
          .from(schema.leads)
          .where(inArray(schema.leads.stageId, lapsedIds))
          .all()
      : [];
    for (const l of lapsedLeads) {
      if (l.clientId == null) continue;
      if (active.has(l.clientId)) {
        const targetRole: StageRole = purchaseCount(l.clientId, conn) >= 2 ? "repeat" : "won";
        const res = moveLead(l.id, { role: targetRole }, {
          actor: "system",
          automations: "stop_only",
          note: "Lead re-activated (auto)",
          reason: "client became active again",
          source: "lapse_sweep",
          at: nowMs,
        });
        if (res.moved) reactivated++;
      }
    }

    return { lapsed, reactivated };
  }

  function createPipeline(input: { name: string; campaignId?: number | null }): PipelineRecord {
    const conn = resolveDb();
    const name = input.name.trim() || "Pipeline";
    return conn.transaction((tx) => {
      const row = tx
        .insert(schema.pipelines)
        .values({ name, campaignId: input.campaignId ?? null, isDefault: false })
        .returning(PIPELINE_SELECT)
        .get();

      const sourceId = defaultPipelineOf(
        tx
          .select(PIPELINE_SELECT)
          .from(schema.pipelines)
          .orderBy(asc(schema.pipelines.id))
          .all()
          .filter((p) => p.id !== row.id),
      );
      const source = tx
        .select({
          name: schema.pipelineStages.name,
          colour: schema.pipelineStages.colour,
          position: schema.pipelineStages.position,
          role: schema.pipelineStages.role,
          systemKey: schema.pipelineStages.systemKey,
        })
        .from(schema.pipelineStages)
        .where(eq(schema.pipelineStages.pipelineId, sourceId))
        .orderBy(asc(schema.pipelineStages.position))
        .all();
      const template = source.length > 0 ? source : DEFAULT_STAGES;

      for (const s of template) {
        tx.insert(schema.pipelineStages)
          .values({
            pipelineId: row.id,
            name: s.name,
            colour: s.colour,
            position: s.position,
            role: s.role,
            systemKey: "systemKey" in s ? (s.systemKey ?? null) : null,
          })
          .run();
      }
      return row;
    });
  }

  function renamePipeline(id: number, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    resolveDb().update(schema.pipelines).set({ name: trimmed }).where(eq(schema.pipelines.id, id)).run();
  }

  function deletePipeline(id: number, opts: { actor?: StageActor } = {}): { moved: number } {
    const conn = resolveDb();
    const actor = opts.actor ?? "user";
    const postCommitEffects: Array<() => void> = [];

    const moved = conn.transaction((tx) => {
      const txConn = tx as unknown as PipelineDb;
      const target = txConn.select(PIPELINE_SELECT).from(schema.pipelines).where(eq(schema.pipelines.id, id)).get();
      if (!target) throw new Error("Pipeline not found.");
      if (target.isDefault) throw new Error("The main pipeline can't be deleted.");

      const mainId = defaultPipelineOf(listPipelinesOn(txConn));
      const mainStages = listStagesOn(txConn, mainId);
      const firstMain = mainStages[0] ?? null;
      const sourceStages = listStagesOn(txConn, id);
      const sourceStageById = new Map(sourceStages.map((s) => [s.id, s]));

      const leadsToMove = txConn
        .select({
          id: schema.leads.id,
          stageId: schema.leads.stageId,
          inboxOnly: schema.leads.inboxOnly,
          clientId: schema.leads.clientId,
        })
        .from(schema.leads)
        .where(eq(schema.leads.pipelineId, id))
        .all();

      let count = 0;
      for (const lead of leadsToMove) {
        const fromStage = lead.stageId != null ? sourceStageById.get(lead.stageId) ?? null : null;
        const destStage =
          (fromStage?.role && mainStages.find((m) => m.role === fromStage.role)) ||
          (fromStage?.systemKey && mainStages.find((m) => m.systemKey === fromStage.systemKey)) ||
          firstMain;

        if (destStage) {
          applyStageTransition(txConn, {
            leadId: lead.id,
            targetStage: destStage,
            targetPipelineId: mainId,
            fromStageId: lead.stageId ?? null,
            fromStage,
            clientId: lead.clientId ?? null,
            wasInboxOnly: lead.inboxOnly,
            actor,
            automationMode: lead.inboxOnly ? "none" : "stop_only",
            reenter: false,
            logActivity: !lead.inboxOnly,
            note: `Pipeline "${target.name}" deleted: moved to ${destStage.name}`,
            reason: "pipeline deleted",
            source: "pipeline_delete",
            touchUpdatedAt: true,
            patch: { inboxOnly: lead.inboxOnly },
            localEffectQueue: postCommitEffects,
          });
          count++;
        } else {
          txConn
            .update(schema.leads)
            .set({ pipelineId: mainId, stageId: null })
            .where(eq(schema.leads.id, lead.id))
            .run();
          count++;
        }
      }

      if (sourceStages.length > 0) {
        const orphanIds = sourceStages.map((x) => x.id);
        if (firstMain) {
          txConn
            .update(schema.leads)
            .set(stageColumns(firstMain.id, firstMain))
            .where(inArray(schema.leads.stageId, orphanIds))
            .run();
        }
        txConn.delete(schema.pipelineStages).where(eq(schema.pipelineStages.pipelineId, id)).run();
      }
      txConn.delete(schema.pipelines).where(eq(schema.pipelines.id, id)).run();
      return count;
    });

    for (const fx of postCommitEffects) {
      enqueueEffect(fx);
    }
    return { moved };
  }

  function createStage(input: { name: string; colour: string; role: StageRole | null; pipelineId?: number }): void {
    const conn = resolveDb();
    const pipelineId = input.pipelineId ?? defaultPipelineIdOn(conn);
    const maxPos = conn
      .select({ p: schema.pipelineStages.position })
      .from(schema.pipelineStages)
      .where(eq(schema.pipelineStages.pipelineId, pipelineId))
      .orderBy(asc(schema.pipelineStages.position))
      .all();
    const position = (maxPos.length ? Math.max(...maxPos.map((r) => r.p)) : -1) + 1;
    conn
      .insert(schema.pipelineStages)
      .values({ pipelineId, name: input.name, colour: input.colour, position, role: input.role })
      .run();
  }

  function updateStage(id: number, patch: { name?: string; colour?: string; role?: StageRole | null }): void {
    resolveDb().update(schema.pipelineStages).set(patch).where(eq(schema.pipelineStages.id, id)).run();
  }

  function reorderStages(orderedIds: number[]): void {
    resolveDb().transaction((tx) => {
      orderedIds.forEach((id, i) => {
        tx.update(schema.pipelineStages).set({ position: i }).where(eq(schema.pipelineStages.id, id)).run();
      });
    });
  }

  function deleteStageWithMove(
    id: number,
    moveToId: number,
    opts: { actor?: StageActor } = {},
  ): { moved: number } {
    const conn = resolveDb();
    const actor = opts.actor ?? "user";
    const postCommitEffects: Array<() => void> = [];

    const moved = conn.transaction((tx) => {
      const txConn = tx as unknown as PipelineDb;
      const fromRow = txConn.select(STAGE_SELECT).from(schema.pipelineStages).where(eq(schema.pipelineStages.id, id)).get();
      const targetRow = txConn.select(STAGE_SELECT).from(schema.pipelineStages).where(eq(schema.pipelineStages.id, moveToId)).get();
      const fromStage = fromRow ? normalizeStages([fromRow])[0] : null;
      const toStage = targetRow ? normalizeStages([targetRow])[0] : null;

      const leadsInStage = txConn
        .select({
          id: schema.leads.id,
          pipelineId: schema.leads.pipelineId,
          inboxOnly: schema.leads.inboxOnly,
          clientId: schema.leads.clientId,
        })
        .from(schema.leads)
        .where(eq(schema.leads.stageId, id))
        .all();

      for (const lead of leadsInStage) {
        if (toStage) {
          applyStageTransition(txConn, {
            leadId: lead.id,
            targetStage: toStage,
            targetPipelineId: toStage.pipelineId ?? lead.pipelineId,
            fromStageId: id,
            fromStage,
            clientId: lead.clientId ?? null,
            wasInboxOnly: lead.inboxOnly,
            actor,
            automationMode: "none",
            reenter: false,
            logActivity: !lead.inboxOnly,
            note: `Stage "${fromStage?.name ?? id}" deleted: moved to ${toStage.name}`,
            reason: "stage deleted",
            source: "stage_delete",
            touchUpdatedAt: true,
            patch: { inboxOnly: lead.inboxOnly },
            localEffectQueue: postCommitEffects,
          });
        } else {
          txConn
            .update(schema.leads)
            .set({ stageId: moveToId })
            .where(eq(schema.leads.id, lead.id))
            .run();
          appendStageEvent(txConn, {
            leadId: lead.id,
            pipelineId: lead.pipelineId,
            fromStageId: id,
            toStageId: moveToId,
            actor,
          });
        }
      }

      txConn.delete(schema.pipelineStages).where(eq(schema.pipelineStages.id, id)).run();
      return leadsInStage.length;
    });

    for (const fx of postCommitEffects) {
      enqueueEffect(fx);
    }
    return { moved };
  }

  return {
    moveLead,
    advanceLead,
    placeLead,
    reopenLead,
    writeStageId,
    setStageToId,
    advanceStage,
    onInboundFromLead,
    onInboundFromClient,
    onLeadEmailReply,
    onLeadReplyTriaged,
    resolveThinkingReply,
    onLeadScored,
    onAppointmentBooked,
    onAppointmentStatus,
    onPaymentRecorded,
    recomputeLapsed,
    currentStageRecord: (leadId) => currentStageRecordOn(resolveDb(), leadId),
    listStages: (pipelineId) => listStagesOn(resolveDb(), pipelineId),
    listAllStages: () => listAllStagesOn(resolveDb()),
    resolveStageIdByRole: (role, pipelineId) => resolveStageIdByRoleOn(resolveDb(), role, pipelineId),
    stageIdsByRole: (role) => stageIdsByRoleOn(resolveDb(), role),
    resolveEntryStageId: (pipelineId) => resolveEntryStageIdOn(resolveDb(), pipelineId),
    entryStageIds: () => {
      const conn = resolveDb();
      return listPipelinesOn(conn)
        .map((p) => resolveEntryStageIdOn(conn, p.id))
        .filter((id): id is number => id != null);
    },
    listPipelines: () => listPipelinesOn(resolveDb()),
    getPipeline: (id) =>
      resolveDb().select(PIPELINE_SELECT).from(schema.pipelines).where(eq(schema.pipelines.id, id)).get() ?? null,
    defaultPipelineId: () => defaultPipelineIdOn(resolveDb()),
    pipelineForCampaign: (campaignId) =>
      resolveDb()
        .select(PIPELINE_SELECT)
        .from(schema.pipelines)
        .where(eq(schema.pipelines.campaignId, campaignId))
        .get() ?? null,
    leadPipelineId: (leadId) => leadPipelineIdOn(resolveDb(), leadId),
    leadIdForClient,
    createPipeline,
    renamePipeline,
    deletePipeline,
    createStage,
    updateStage,
    reorderStages,
    deleteStageWithMove,
  };
}

export function pipelineForTenant(
  tenantId: number,
  overrides: Omit<PipelinePorts, "db" | "tenantId"> = {},
): PipelineModule {
  return pipelineWith({
    ...overrides,
    db: () => getTenantDbById(tenantId) as unknown as PipelineDb,
    tenantId,
  });
}

export function recomputeLapsedAllTenants(
  overrides: Omit<PipelinePorts, "db" | "tenantId"> = {},
): { tenants: number; lapsed: number; reactivated: number } {
  const tenants = listTenants();
  let lapsed = 0;
  let reactivated = 0;
  for (const tenant of tenants) {
    const conn = openTenantDb(tenant.slug);
    const r = runWithTenant(tenant.id, () =>
      pipelineWith({ ...overrides, db: conn as unknown as PipelineDb, tenantId: tenant.id }).recomputeLapsed(),
    );
    lapsed += r.lapsed;
    reactivated += r.reactivated;
  }
  return { tenants: tenants.length, lapsed, reactivated };
}

export const pipeline = pipelineWith();

export const {
  moveLead,
  advanceLead,
  placeLead,
  reopenLead,
  writeStageId,
  setStageToId,
  advanceStage,
  onInboundFromLead,
  onInboundFromClient,
  onLeadEmailReply,
  onLeadReplyTriaged,
  resolveThinkingReply,
  onLeadScored,
  onAppointmentBooked,
  onAppointmentStatus,
  onPaymentRecorded,
  recomputeLapsed,
  currentStageRecord,
  listStages,
  listAllStages,
  resolveStageIdByRole,
  stageIdsByRole,
  resolveEntryStageId,
  entryStageIds,
  listPipelines,
  getPipeline,
  defaultPipelineId,
  pipelineForCampaign,
  leadPipelineId,
  leadIdForClient,
  createPipeline,
  renamePipeline,
  deletePipeline,
  createStage,
  updateStage,
  reorderStages,
  deleteStageWithMove,
} = pipeline;

export const reopenLostLead = reopenLead;
