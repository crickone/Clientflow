import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { controlDb } from "@/lib/db/control";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { listCustomFields } from "@/lib/customFields/store";
import { LEGACY_WHATSAPP_WINDOW } from "@/lib/leadFlows/sendingWindow";
import { getLeadFlowSettingsForTenant } from "@/lib/leadFlows/settings";
import { flowTenant } from "@/lib/leadFlows/tenant";
import { getTenantLocaleFor } from "@/lib/locale/regionStore";
import { readKey, setKey } from "@/lib/settings";
import type { WorkflowRow, WorkflowRunRow, WorkflowStepLogRow } from "@/lib/db/schema";

import {
  cloneStepWithFreshIds,
  countSteps,
  defaultSettingsForTrigger,
  redactWorkflowSecrets,
  type WorkflowDefinition,
  type WorkflowFolder,
  type WorkflowSendingWindow,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "./model";
import { WORKFLOW_TEMPLATES } from "./templates";
import { generateWebhookToken } from "./webhook";

export { redactWorkflowSecrets };

export const WORKFLOWS_MIGRATED_KEY = "workflows_migrated_at";

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function rowToWorkflow(row: WorkflowRow): WorkflowDefinition {
  const triggerType = row.triggerType as WorkflowTriggerType;
  const defaults = defaultSettingsForTrigger(triggerType);
  const parsedSettings = safeParseJson<Partial<WorkflowSettings>>(row.settingsJson, {});
  const lastWebhookPayload = safeParseJson<Record<string, unknown> | null>(row.lastWebhookPayloadJson, null);
  return {
    id: row.id,
    slug: row.slug ?? null,
    legacyTriggerKey: row.legacyTriggerKey ?? null,
    folderId: row.folderId ?? null,
    name: row.name,
    description: row.description ?? "",
    status: (row.status as WorkflowStatus) || "draft",
    triggerType,
    triggerConfig: safeParseJson<WorkflowTriggerConfig>(row.triggerConfigJson, {}),
    steps: safeParseJson<WorkflowStep[]>(row.stepsJson, []),
    settings: { ...defaults, ...parsedSettings },
    webhookToken: row.webhookToken ?? null,
    templateId: row.templateId ?? null,
    lastWebhookPayload,
    lastWebhookAt: row.lastWebhookAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface WorkflowListItem extends WorkflowDefinition {
  stepCount: number;
  totalRuns: number;
  activeRuns: number;
  failedRuns: number;
  lastRunAt: number | null;
}

export function listWorkflows(): WorkflowListItem[] {
  const rows = db
    .select()
    .from(schema.workflows)
    .orderBy(desc(schema.workflows.updatedAt), asc(schema.workflows.id))
    .all();

  const runStats = db
    .select({
      workflowId: schema.workflowRuns.workflowId,
      total: sql<number>`count(*)`,
      active: sql<number>`sum(case when ${schema.workflowRuns.status} in ('active', 'waiting') then 1 else 0 end)`,
      failed: sql<number>`sum(case when ${schema.workflowRuns.status} = 'failed' then 1 else 0 end)`,
      lastRunAt: sql<number | null>`max(${schema.workflowRuns.startedAt})`,
    })
    .from(schema.workflowRuns)
    .groupBy(schema.workflowRuns.workflowId)
    .all();

  const byId = new Map(runStats.map((r) => [r.workflowId, r]));

  // Include legacy lead_flow_runs + automation_log counts (new workflow engine writes under
  // triggerKey = "workflow:<id>", so legacyTriggerKey rows never double-count workflow_runs).
  const legacyRunStats = db
    .select({
      triggerKey: schema.leadFlowRuns.triggerKey,
      total: sql<number>`count(*)`,
      active: sql<number>`sum(case when ${schema.leadFlowRuns.status} = 'active' then 1 else 0 end)`,
      lastStartedAt: sql<number | null>`max(${schema.leadFlowRuns.startedAt})`,
    })
    .from(schema.leadFlowRuns)
    .groupBy(schema.leadFlowRuns.triggerKey)
    .all();
  const byLegacyRuns = new Map(legacyRunStats.map((r) => [r.triggerKey, r]));

  const legacyLogStats = db
    .select({
      triggerKey: schema.automationLog.triggerKey,
      cnt: sql<number>`count(*)`,
      failed: sql<number>`sum(case when ${schema.automationLog.status} = 'failed' then 1 else 0 end)`,
      lastSentAt: sql<number | null>`max(${schema.automationLog.sentAt})`,
    })
    .from(schema.automationLog)
    .groupBy(schema.automationLog.triggerKey)
    .all();
  const byLegacyLogs = new Map(legacyLogStats.map((r) => [r.triggerKey, r]));

  return rows.map((row) => {
    const wf = rowToWorkflow(row);
    const st = byId.get(row.id);
    const legRun = row.legacyTriggerKey ? byLegacyRuns.get(row.legacyTriggerKey) : undefined;
    const legLog = row.legacyTriggerKey ? byLegacyLogs.get(row.legacyTriggerKey) : undefined;
    const legCount = legRun ? Number(legRun.total ?? 0) : Number(legLog?.cnt ?? 0);
    const totalRuns = Number(st?.total ?? 0) + legCount;
    const activeRuns = Number(st?.active ?? 0) + Number(legRun?.active ?? 0);
    const failedRuns = Number(st?.failed ?? 0) + (!legRun ? Number(legLog?.failed ?? 0) : 0);
    const lastRunAt =
      Math.max(
        Number(st?.lastRunAt ?? 0),
        Number(legRun?.lastStartedAt ?? 0),
        Number(legLog?.lastSentAt ?? 0),
      ) || null;
    return {
      ...wf,
      stepCount: countSteps(wf.steps),
      totalRuns,
      activeRuns,
      failedRuns,
      lastRunAt,
    };
  });
}

export function getWorkflowById(id: number): WorkflowDefinition | null {
  const row = db.select().from(schema.workflows).where(eq(schema.workflows.id, id)).get();
  return row ? rowToWorkflow(row) : null;
}

export function getWorkflowBySlugOrId(keyOrId: string): WorkflowDefinition | null {
  const trimmed = keyOrId.trim();
  if (/^\d+$/.test(trimmed)) {
    const byId = getWorkflowById(Number(trimmed));
    if (byId) return byId;
  }
  const bySlug = db.select().from(schema.workflows).where(eq(schema.workflows.slug, trimmed)).get();
  if (bySlug) return rowToWorkflow(bySlug);
  const byLegacy = db.select().from(schema.workflows).where(eq(schema.workflows.legacyTriggerKey, trimmed)).get();
  return byLegacy ? rowToWorkflow(byLegacy) : null;
}

/**
 * True when a legacy catalog trigger has been migrated into the unified
 * `workflows` table so legacy callers (startFlow / fireTrigger / birthday /
 * appointment reminders) defer to the workflow engine and never double-fire.
 */
export function isHandledByWorkflow(legacyKey: string): boolean {
  try {
    const row = db
      .select({ id: schema.workflows.id })
      .from(schema.workflows)
      .where(eq(schema.workflows.legacyTriggerKey, legacyKey))
      .get();
    return Boolean(row);
  } catch {
    return false;
  }
}

export function recordWorkflowWebhookCapture(
  workflowId: number,
  payload: Record<string, unknown>,
  now = Date.now(),
): void {
  const json = JSON.stringify(payload).slice(0, 32_768);
  db.update(schema.workflows)
    .set({ lastWebhookPayloadJson: json, lastWebhookAt: now })
    .where(eq(schema.workflows.id, workflowId))
    .run();
}

function syncLegacyTriggerEnabled(legacyKey: string, enabled: boolean): void {
  try {
    const now = new Date();
    db.insert(schema.automationTriggers)
      .values({ key: legacyKey, enabled, externalEnabled: false, updatedAt: now })
      .onConflictDoUpdate({
        target: schema.automationTriggers.key,
        set: { enabled, updatedAt: now },
      })
      .run();
  } catch {
    // fail-soft
  }
}

export interface CreateWorkflowInput {
  name?: string;
  description?: string;
  folderId?: number | null;
  triggerType?: WorkflowTriggerType;
  triggerConfig?: WorkflowTriggerConfig;
  steps?: WorkflowStep[];
  settings?: Partial<WorkflowSettings>;
  status?: WorkflowStatus;
  templateId?: string | null;
}

export function createWorkflow(input: CreateWorkflowInput = {}): WorkflowDefinition {
  const now = Date.now();
  const tpl = input.templateId ? WORKFLOW_TEMPLATES.find((t) => t.id === input.templateId) : undefined;
  const triggerType: WorkflowTriggerType = input.triggerType ?? tpl?.triggerType ?? "lead.created";
  const name = (input.name ?? tpl?.name ?? "Untitled automation").trim().slice(0, 140) || "Untitled automation";
  const description = (input.description ?? tpl?.description ?? "").trim().slice(0, 500);
  const triggerConfig: WorkflowTriggerConfig = input.triggerConfig ?? tpl?.triggerConfig ?? {};
  const steps: WorkflowStep[] = input.steps ?? (tpl ? tpl.steps.map(cloneStepWithFreshIds) : []);
  const settings: WorkflowSettings = {
    ...defaultSettingsForTrigger(triggerType),
    ...(tpl?.settings ?? {}),
    ...(input.settings ?? {}),
  };
  const status: WorkflowStatus = input.status ?? "draft";

  let validFolderId: number | null = null;
  if (typeof input.folderId === "number") {
    const exists = db
      .select({ id: schema.workflowFolders.id })
      .from(schema.workflowFolders)
      .where(eq(schema.workflowFolders.id, input.folderId))
      .get();
    if (exists) validFolderId = exists.id;
  }

  let webhookToken: string | null = null;
  if (triggerType === "webhook.received") {
    const tid = flowTenant()?.id ?? null;
    if (tid) webhookToken = generateWebhookToken(tid);
  }

  const inserted = db
    .insert(schema.workflows)
    .values({
      folderId: validFolderId,
      name,
      description,
      status,
      triggerType,
      triggerConfigJson: JSON.stringify(triggerConfig),
      stepsJson: JSON.stringify(steps),
      settingsJson: JSON.stringify(settings),
      webhookToken,
      templateId: tpl?.id ?? input.templateId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();

  return rowToWorkflow(inserted);
}

export interface UpdateWorkflowInput {
  name?: string;
  description?: string;
  folderId?: number | null;
  status?: WorkflowStatus;
  triggerType?: WorkflowTriggerType;
  triggerConfig?: WorkflowTriggerConfig;
  steps?: WorkflowStep[];
  settings?: Partial<WorkflowSettings>;
  regenerateWebhookToken?: boolean;
}

export function updateWorkflow(id: number, patch: UpdateWorkflowInput): WorkflowDefinition | null {
  const existing = getWorkflowById(id);
  if (!existing) return null;

  const nextTriggerType = patch.triggerType ?? existing.triggerType;
  const nextStatus = patch.status ?? existing.status;
  const nextSettings: WorkflowSettings = {
    ...existing.settings,
    ...(patch.settings ?? {}),
  };

  let nextFolderId = existing.folderId;
  if (patch.folderId !== undefined) {
    if (patch.folderId == null) {
      nextFolderId = null;
    } else {
      const exists = db
        .select({ id: schema.workflowFolders.id })
        .from(schema.workflowFolders)
        .where(eq(schema.workflowFolders.id, patch.folderId))
        .get();
      nextFolderId = exists ? exists.id : null;
    }
  }

  let webhookToken = existing.webhookToken;
  if (nextTriggerType === "webhook.received" && (!webhookToken || patch.regenerateWebhookToken)) {
    const tid = flowTenant()?.id ?? null;
    if (tid) webhookToken = generateWebhookToken(tid);
  }

  const updated = db
    .update(schema.workflows)
    .set({
      folderId: nextFolderId,
      name: patch.name !== undefined ? patch.name.trim().slice(0, 140) || existing.name : existing.name,
      description: patch.description !== undefined ? patch.description.trim().slice(0, 500) : existing.description,
      status: nextStatus,
      triggerType: nextTriggerType,
      triggerConfigJson: JSON.stringify(patch.triggerConfig ?? existing.triggerConfig),
      stepsJson: JSON.stringify(patch.steps ?? existing.steps),
      settingsJson: JSON.stringify(nextSettings),
      webhookToken,
      updatedAt: Date.now(),
    })
    .where(eq(schema.workflows.id, id))
    .returning()
    .get();

  if (updated && existing.legacyTriggerKey && patch.status !== undefined) {
    syncLegacyTriggerEnabled(existing.legacyTriggerKey, nextStatus === "active");
    if (existing.status !== "active" && nextStatus === "active") {
      try {
        // Release legacy automation_queue rows held while this migrated workflow was paused
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { releaseHeldImportRows } = require("@/lib/leadFlows/importedRuns") as typeof import("@/lib/leadFlows/importedRuns");
        releaseHeldImportRows(existing.legacyTriggerKey);
      } catch {
        // fail-soft
      }
    }
  }

  return updated ? rowToWorkflow(updated) : null;
}

export function deleteWorkflow(id: number): boolean {
  const existing = getWorkflowById(id);
  if (!existing) return false;

  // Ensure migration flag is persisted before deleting so deleting all workflows never re-seeds legacy triggers
  if (readKey<number | null>(WORKFLOWS_MIGRATED_KEY, null) == null) {
    setKey(WORKFLOWS_MIGRATED_KEY, Date.now());
  }

  if (existing.legacyTriggerKey) {
    syncLegacyTriggerEnabled(existing.legacyTriggerKey, false);
  }

  const res = db.delete(schema.workflows).where(eq(schema.workflows.id, id)).run();
  return res.changes > 0;
}

export function duplicateWorkflow(id: number): WorkflowDefinition | null {
  const src = getWorkflowById(id);
  if (!src) return null;
  return createWorkflow({
    name: `${src.name} (copy)`,
    description: src.description,
    folderId: src.folderId,
    triggerType: src.triggerType,
    triggerConfig: { ...src.triggerConfig },
    steps: src.steps.map(cloneStepWithFreshIds),
    settings: { ...src.settings },
    status: "draft",
    templateId: src.templateId,
  });
}

// ── Folders CRUD ─────────────────────────────────────────────────────────────

export function listWorkflowFolders(): WorkflowFolder[] {
  const rows = db
    .select()
    .from(schema.workflowFolders)
    .orderBy(asc(schema.workflowFolders.position), asc(schema.workflowFolders.name))
    .all();

  const counts = db
    .select({
      folderId: schema.workflows.folderId,
      cnt: sql<number>`count(*)`,
    })
    .from(schema.workflows)
    .groupBy(schema.workflows.folderId)
    .all();
  const byId = new Map(counts.filter((c) => c.folderId != null).map((c) => [c.folderId!, Number(c.cnt ?? 0)]));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    color: r.color ?? null,
    position: r.position,
    workflowCount: byId.get(r.id) ?? 0,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export function createWorkflowFolder(input: { name: string; color?: string | null }): WorkflowFolder {
  const now = Date.now();
  const maxPos = db
    .select({ m: sql<number | null>`max(${schema.workflowFolders.position})` })
    .from(schema.workflowFolders)
    .get()?.m;
  const row = db
    .insert(schema.workflowFolders)
    .values({
      name: input.name.trim().slice(0, 80) || "Untitled folder",
      color: input.color?.trim() || null,
      position: (maxPos ?? -1) + 1,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  return {
    id: row.id,
    name: row.name,
    color: row.color ?? null,
    position: row.position,
    workflowCount: 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function updateWorkflowFolder(
  id: number,
  patch: { name?: string; color?: string | null; position?: number },
): WorkflowFolder | null {
  const existing = db.select().from(schema.workflowFolders).where(eq(schema.workflowFolders.id, id)).get();
  if (!existing) return null;
  const updated = db
    .update(schema.workflowFolders)
    .set({
      name: patch.name !== undefined ? patch.name.trim().slice(0, 80) || existing.name : existing.name,
      color: patch.color !== undefined ? patch.color?.trim() || null : existing.color,
      position: patch.position !== undefined ? patch.position : existing.position,
      updatedAt: Date.now(),
    })
    .where(eq(schema.workflowFolders.id, id))
    .returning()
    .get();
  if (!updated) return null;
  const cnt = db
    .select({ cnt: sql<number>`count(*)` })
    .from(schema.workflows)
    .where(eq(schema.workflows.folderId, updated.id))
    .get()?.cnt;
  return {
    id: updated.id,
    name: updated.name,
    color: updated.color ?? null,
    position: updated.position,
    workflowCount: Number(cnt ?? 0),
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
  };
}

export function deleteWorkflowFolder(id: number): boolean {
  db.update(schema.workflows).set({ folderId: null }).where(eq(schema.workflows.folderId, id)).run();
  const res = db.delete(schema.workflowFolders).where(eq(schema.workflowFolders.id, id)).run();
  return res.changes > 0;
}

export function duplicateWorkflowFolder(id: number): {
  folder: WorkflowFolder;
  workflows: WorkflowListItem[];
} | null {
  const src = db.select().from(schema.workflowFolders).where(eq(schema.workflowFolders.id, id)).get();
  if (!src) return null;

  const existingNames = new Set(
    db
      .select({ name: schema.workflowFolders.name })
      .from(schema.workflowFolders)
      .all()
      .map((r) => r.name.toLowerCase()),
  );
  const baseName = src.name.replace(/\s*\(copy(?:\s+\d+)?\)\s*$/i, "").trim() || src.name;
  let nextName = `${baseName} (copy)`.slice(0, 80);
  for (let n = 2; existingNames.has(nextName.toLowerCase()) && n < 100; n++) {
    nextName = `${baseName} (copy ${n})`.slice(0, 80);
  }

  const now = Date.now();
  const tid = flowTenant()?.id ?? null;

  return db.transaction((tx) => {
    const maxPos = tx
      .select({ m: sql<number | null>`max(${schema.workflowFolders.position})` })
      .from(schema.workflowFolders)
      .get()?.m;

    const newFolderRow = tx
      .insert(schema.workflowFolders)
      .values({
        name: nextName,
        color: src.color ?? null,
        position: (maxPos ?? -1) + 1,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();

    const srcWorkflowRows = tx
      .select()
      .from(schema.workflows)
      .where(eq(schema.workflows.folderId, id))
      .orderBy(asc(schema.workflows.id))
      .all();

    const createdItems: WorkflowListItem[] = [];
    for (const row of srcWorkflowRows) {
      const wf = rowToWorkflow(row);
      const clonedSteps = wf.steps.map(cloneStepWithFreshIds);
      const webhookToken =
        wf.triggerType === "webhook.received" && tid ? generateWebhookToken(tid) : null;

      const inserted = tx
        .insert(schema.workflows)
        .values({
          folderId: newFolderRow.id,
          name: wf.name,
          description: wf.description,
          status: "draft",
          triggerType: wf.triggerType,
          triggerConfigJson: JSON.stringify({ ...wf.triggerConfig }),
          stepsJson: JSON.stringify(clonedSteps),
          settingsJson: JSON.stringify({ ...wf.settings }),
          webhookToken,
          templateId: wf.templateId,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();

      const createdWf = rowToWorkflow(inserted);
      createdItems.push({
        ...createdWf,
        stepCount: countSteps(createdWf.steps),
        totalRuns: 0,
        activeRuns: 0,
        failedRuns: 0,
        lastRunAt: null,
      });
    }

    const folder: WorkflowFolder = {
      id: newFolderRow.id,
      name: newFolderRow.name,
      color: newFolderRow.color ?? null,
      position: newFolderRow.position,
      workflowCount: createdItems.length,
      createdAt: newFolderRow.createdAt,
      updatedAt: newFolderRow.updatedAt,
    };

    return { folder, workflows: createdItems };
  });
}

/**
 * One-time starter grouping: when a tenant has migrated legacy automations and
 * zero folders yet, organises them into 3 tidy folders (Lead follow-ups,
 * Appointments, Clients & coaching) so the hub starts clean. Never runs again
 * once any folder exists or if workflows are already filed.
 */
export function ensureStarterWorkflowFolders(): void {
  const existingFolder = db.select({ id: schema.workflowFolders.id }).from(schema.workflowFolders).limit(1).get();
  if (existingFolder) return;

  const unfiledLegacy = db
    .select({
      id: schema.workflows.id,
      triggerType: schema.workflows.triggerType,
      legacyTriggerKey: schema.workflows.legacyTriggerKey,
    })
    .from(schema.workflows)
    .all()
    .filter((w) => w.legacyTriggerKey != null);
  if (unfiledLegacy.length === 0) return;

  const now = Date.now();
  db.transaction((tx) => {
    const fLeads = tx
      .insert(schema.workflowFolders)
      .values({ name: "Lead follow-ups", color: "#3b82f6", position: 0, createdAt: now, updatedAt: now })
      .returning({ id: schema.workflowFolders.id })
      .get().id;
    const fAppts = tx
      .insert(schema.workflowFolders)
      .values({ name: "Appointments", color: "#22c55e", position: 1, createdAt: now, updatedAt: now })
      .returning({ id: schema.workflowFolders.id })
      .get().id;
    const fClients = tx
      .insert(schema.workflowFolders)
      .values({ name: "Clients & coaching", color: "#a855f7", position: 2, createdAt: now, updatedAt: now })
      .returning({ id: schema.workflowFolders.id })
      .get().id;

    for (const w of unfiledLegacy) {
      let folderId = fLeads;
      if (w.triggerType.startsWith("appointment.")) folderId = fAppts;
      else if (w.triggerType.startsWith("client.")) folderId = fClients;
      tx.update(schema.workflows).set({ folderId }).where(eq(schema.workflows.id, w.id)).run();
    }
  });
}

export function getWorkflowStepCounts(
  workflowId: number,
): Record<string, { ok: number; waiting: number; failed: number; total: number }> {
  const wf = getWorkflowById(workflowId);
  const rows = db
    .select({
      stepId: schema.workflowStepLogs.stepId,
      status: schema.workflowStepLogs.status,
      cnt: sql<number>`count(*)`,
    })
    .from(schema.workflowStepLogs)
    .where(eq(schema.workflowStepLogs.workflowId, workflowId))
    .groupBy(schema.workflowStepLogs.stepId, schema.workflowStepLogs.status)
    .all();

  const out: Record<string, { ok: number; waiting: number; failed: number; total: number }> = {};
  for (const r of rows) {
    const entry = out[r.stepId] ?? { ok: 0, waiting: 0, failed: 0, total: 0 };
    const c = Number(r.cnt ?? 0);
    if (r.status === "ok") entry.ok += c;
    else if (r.status === "waiting") entry.waiting += c;
    else if (r.status === "failed") entry.failed += c;
    entry.total += c;
    out[r.stepId] = entry;
  }

  // Merge historical automation_log counts onto migrated step cards (mig_<key>_msg_<pos>)
  if (wf?.legacyTriggerKey) {
    const legRows = db
      .select({
        pos: schema.automationLog.messagePosition,
        status: schema.automationLog.status,
        cnt: sql<number>`count(*)`,
      })
      .from(schema.automationLog)
      .where(eq(schema.automationLog.triggerKey, wf.legacyTriggerKey))
      .groupBy(schema.automationLog.messagePosition, schema.automationLog.status)
      .all();

    for (const r of legRows) {
      if (r.pos == null) continue;
      const stepId = `mig_${wf.legacyTriggerKey}_msg_${r.pos}`;
      const entry = out[stepId] ?? { ok: 0, waiting: 0, failed: 0, total: 0 };
      const c = Number(r.cnt ?? 0);
      if (r.status === "sent") entry.ok += c;
      else if (r.status === "failed") entry.failed += c;
      entry.total += c;
      out[stepId] = entry;
    }
  }

  return out;
}

export interface UnifiedWorkflowStepLog {
  id: string;
  stepId: string;
  stepType: string;
  stepLabel: string;
  status: string;
  summary: string;
  body?: string | null;
  outputJson?: Record<string, unknown> | null;
  error: string | null;
  executedAt: number;
}

export interface WorkflowRunWithLogs {
  id: number;
  runKey: string;
  source: "workflow" | "legacy_run" | "legacy_log";
  workflowId: number;
  status: "active" | "waiting" | "finished" | "stopped" | "failed";
  contactType: "lead" | "client" | "external";
  leadId: number | null;
  clientId: number | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  triggerEvent: string;
  currentStepId: string | null;
  nextRunAt: number | null;
  stopReason: string | null;
  error: string | null;
  retryCount?: number;
  entityKey?: string | null;
  startedAt: number;
  endedAt: number | null;
  logs: UnifiedWorkflowStepLog[];
}

export interface ListWorkflowRunsOptions {
  status?: string;
  q?: string;
  stepId?: string;
  offset?: number;
  limit?: number;
}

export function listWorkflowRunsPaged(
  workflowId: number,
  opts: ListWorkflowRunsOptions = {},
): { runs: WorkflowRunWithLogs[]; total: number; hasMore: boolean } {
  const wf = getWorkflowById(workflowId);
  if (!wf) return { runs: [], total: 0, hasMore: false };

  const status = opts.status ?? "all";
  const q = (opts.q ?? "").trim().toLowerCase();
  const stepIdFilter = (opts.stepId ?? "").trim();
  const offset = Math.max(0, Number(opts.offset) || 0);
  const limit = Math.max(1, Math.min(200, Number(opts.limit) || 80));
  const fetchCap = Math.min(500, offset + limit + (q || stepIdFilter ? 200 : 50));

  const cond =
    status && status !== "all"
      ? and(eq(schema.workflowRuns.workflowId, workflowId), eq(schema.workflowRuns.status, status as WorkflowRunRow["status"]))
      : eq(schema.workflowRuns.workflowId, workflowId);

  const runs = db
    .select()
    .from(schema.workflowRuns)
    .where(cond)
    .orderBy(desc(schema.workflowRuns.startedAt))
    .limit(fetchCap)
    .all();

  const byRun = new Map<number, WorkflowStepLogRow[]>();
  if (runs.length > 0) {
    const runIds = runs.map((r) => r.id);
    const allLogs = db
      .select()
      .from(schema.workflowStepLogs)
      .where(inArray(schema.workflowStepLogs.runId, runIds))
      .orderBy(asc(schema.workflowStepLogs.executedAt), asc(schema.workflowStepLogs.id))
      .all();

    for (const l of allLogs) {
      const arr = byRun.get(l.runId) ?? [];
      arr.push(l);
      byRun.set(l.runId, arr);
    }
  }

  const unified: WorkflowRunWithLogs[] = runs.map((r) => ({
    id: r.id,
    runKey: `wf:${r.id}`,
    source: "workflow",
    workflowId: r.workflowId,
    status: r.status,
    contactType: r.contactType,
    leadId: r.leadId ?? null,
    clientId: r.clientId ?? null,
    contactName: r.contactName ?? null,
    contactEmail: r.contactEmail ?? null,
    contactPhone: r.contactPhone ?? null,
    triggerEvent: r.triggerEvent,
    currentStepId: r.currentStepId ?? null,
    nextRunAt: r.nextRunAt ?? null,
    stopReason: r.stopReason ?? null,
    error: r.error ?? null,
    retryCount: r.retryCount ?? 0,
    entityKey: r.entityKey ?? null,
    startedAt: r.startedAt,
    endedAt: r.endedAt ?? null,
    logs: (byRun.get(r.id) ?? []).map((l) => {
      const parsedOut = safeParseJson<Record<string, unknown> | null>(l.outputJson, null);
      const body =
        parsedOut && typeof parsedOut.body === "string"
          ? parsedOut.body
          : parsedOut && typeof parsedOut.text === "string"
            ? parsedOut.text
            : null;
      return {
        id: `wflog:${l.id}`,
        stepId: l.stepId,
        stepType: l.stepType,
        stepLabel: l.stepLabel,
        status: l.status,
        summary: l.summary,
        body,
        outputJson: parsedOut,
        error: l.error ?? null,
        executedAt: l.executedAt,
      };
    }),
  }));

  // Also include historical lead_flow_runs + automation_queue + automation_log for migrated triggers
  if (wf.legacyTriggerKey) {
    const legKey = wf.legacyTriggerKey;

    const legacyRuns = db
      .select()
      .from(schema.leadFlowRuns)
      .where(eq(schema.leadFlowRuns.triggerKey, legKey))
      .orderBy(desc(schema.leadFlowRuns.startedAt))
      .limit(fetchCap)
      .all();

    const legacyRunLeadIds = Array.from(new Set(legacyRuns.map((r) => r.leadId)));
    const legLeadMap = new Map<number, { name: string | null; email: string | null; phone: string | null }>();
    if (legacyRunLeadIds.length > 0) {
      for (const l of db
        .select({
          id: schema.leads.id,
          firstName: schema.leads.firstName,
          lastName: schema.leads.lastName,
          email: schema.leads.email,
          phone: schema.leads.phone,
        })
        .from(schema.leads)
        .where(inArray(schema.leads.id, legacyRunLeadIds))
        .all()) {
        legLeadMap.set(l.id, {
          name: [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || null,
          email: l.email ?? null,
          phone: l.phone ?? null,
        });
      }
    }

    const queueByRunId = new Map<number, (typeof schema.automationQueue.$inferSelect)[]>();
    if (legacyRuns.length > 0) {
      const qRows = db
        .select()
        .from(schema.automationQueue)
        .where(inArray(schema.automationQueue.runId, legacyRuns.map((r) => r.id)))
        .orderBy(asc(schema.automationQueue.dueAt), asc(schema.automationQueue.id))
        .all();
      for (const q of qRows) {
        if (q.runId == null) continue;
        const arr = queueByRunId.get(q.runId) ?? [];
        arr.push(q);
        queueByRunId.set(q.runId, arr);
      }
    }

    const coveredLeadIds = new Set<number>();
    for (const lr of legacyRuns) {
      coveredLeadIds.add(lr.leadId);
      const qItems = queueByRunId.get(lr.id) ?? [];
      const nextQueued = qItems.find((q) => q.status === "queued" || q.status === "held");
      const mappedStatus: WorkflowRunWithLogs["status"] =
        lr.status === "active"
          ? nextQueued
            ? "waiting"
            : "active"
          : lr.status === "stopped"
            ? "stopped"
            : "finished";

      if (status && status !== "all") {
        if (status === "active" && mappedStatus !== "active" && mappedStatus !== "waiting") continue;
        else if (status !== "active" && mappedStatus !== status) continue;
      }

      const person = legLeadMap.get(lr.leadId);
      unified.push({
        id: lr.id,
        runKey: `legacy_run:${lr.id}`,
        source: "legacy_run",
        workflowId,
        status: mappedStatus,
        contactType: "lead",
        leadId: lr.leadId,
        clientId: null,
        contactName: person?.name ?? null,
        contactEmail: person?.email ?? null,
        contactPhone: person?.phone ?? null,
        triggerEvent: wf.triggerType,
        currentStepId: nextQueued
          ? nextQueued.messagePosition != null
            ? `mig_${legKey}_msg_${nextQueued.messagePosition}`
            : null
          : null,
        nextRunAt: nextQueued ? nextQueued.dueAt.getTime() : null,
        stopReason: lr.stopReason ?? null,
        error: null,
        startedAt: lr.startedAt.getTime(),
        endedAt: lr.endedAt ? lr.endedAt.getTime() : null,
        logs: qItems.map((q) => ({
          id: `legacy_q:${q.id}`,
          stepId: q.messagePosition != null ? `mig_${legKey}_msg_${q.messagePosition}` : `q_${q.id}`,
          stepType: q.kind === "move" ? "move_lead_stage" : q.channel === "whatsapp" ? "send_whatsapp" : "send_email",
          stepLabel:
            q.kind === "move"
              ? "Move lead stage"
              : q.channel === "whatsapp"
                ? `WhatsApp${q.step != null ? ` #${q.step + 1}` : ""}`
                : `Email${q.step != null ? ` #${q.step + 1}` : ""}`,
          status:
            q.status === "sent"
              ? "ok"
              : q.status === "queued" || q.status === "held"
                ? "waiting"
                : q.status === "failed"
                  ? "failed"
                  : "cancelled",
          summary:
            q.kind === "move"
              ? q.body
              : q.status === "queued" || q.status === "held"
                ? `Scheduled for ${q.dueAt.toLocaleString("en-IE", { dateStyle: "short", timeStyle: "short" })}${q.sendTo ? ` (${q.sendTo})` : ""}`
                : `${q.channel === "whatsapp" ? "WhatsApp" : "Email"}${q.sendTo ? ` to ${q.sendTo}` : ""}${q.subject ? `: ${q.subject}` : ""}`,
          body: q.kind === "message" ? q.body : null,
          outputJson: null,
          error: q.error ?? null,
          executedAt: (q.sentAt ?? q.dueAt).getTime(),
        })),
      });
    }

    // Historical automation_log rows (only genuine legacy rows under legacyTriggerKey)
    const logRows = db
      .select()
      .from(schema.automationLog)
      .where(eq(schema.automationLog.triggerKey, legKey))
      .orderBy(desc(schema.automationLog.sentAt))
      .limit(fetchCap * 3)
      .all();

    const groupedLogs = new Map<string, (typeof logRows)[number][]>();
    const missingLeadIds = new Set<number>();
    const missingClientIds = new Set<number>();

    for (const row of logRows) {
      if (row.leadId != null && coveredLeadIds.has(row.leadId)) continue;
      const gKey =
        row.leadId != null
          ? `lead:${row.leadId}`
          : row.clientId != null
            ? `client:${row.clientId}`
            : `to:${(row.sentTo ?? "").trim().toLowerCase() || row.id}`;
      const arr = groupedLogs.get(gKey) ?? [];
      arr.push(row);
      groupedLogs.set(gKey, arr);
      if (row.leadId != null) missingLeadIds.add(row.leadId);
      if (row.clientId != null) missingClientIds.add(row.clientId);
    }

    const extraLeads = new Map<number, { name: string | null; email: string | null; phone: string | null }>();
    if (missingLeadIds.size > 0) {
      for (const l of db
        .select({
          id: schema.leads.id,
          firstName: schema.leads.firstName,
          lastName: schema.leads.lastName,
          email: schema.leads.email,
          phone: schema.leads.phone,
        })
        .from(schema.leads)
        .where(inArray(schema.leads.id, Array.from(missingLeadIds)))
        .all()) {
        extraLeads.set(l.id, {
          name: [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || null,
          email: l.email ?? null,
          phone: l.phone ?? null,
        });
      }
    }

    const extraClients = new Map<number, { name: string | null; email: string | null; phone: string | null }>();
    if (missingClientIds.size > 0) {
      for (const c of db
        .select({
          id: schema.clients.id,
          firstName: schema.clients.firstName,
          lastName: schema.clients.lastName,
          email: schema.clients.email,
          phone: schema.clients.phone,
        })
        .from(schema.clients)
        .where(inArray(schema.clients.id, Array.from(missingClientIds)))
        .all()) {
        extraClients.set(c.id, {
          name: [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || null,
          email: c.email ?? null,
          phone: c.phone ?? null,
        });
      }
    }

    for (const [gKey, entries] of groupedLogs.entries()) {
      entries.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
      const first = entries[0];
      const last = entries[entries.length - 1];
      const allFailed = entries.every((e) => e.status === "failed");
      const mappedStatus: WorkflowRunWithLogs["status"] = allFailed ? "failed" : "finished";
      if (status && status !== "all" && mappedStatus !== status) continue;

      const leadInfo = first.leadId != null ? extraLeads.get(first.leadId) : undefined;
      const clientInfo = first.clientId != null ? extraClients.get(first.clientId) : undefined;
      const contactInfo = clientInfo ?? leadInfo;

      unified.push({
        id: first.id,
        runKey: `legacy_log:${gKey}:${first.id}`,
        source: "legacy_log",
        workflowId,
        status: mappedStatus,
        contactType: first.clientId != null ? "client" : first.leadId != null ? "lead" : "external",
        leadId: first.leadId ?? null,
        clientId: first.clientId ?? null,
        contactName: contactInfo?.name ?? first.sentTo ?? null,
        contactEmail: contactInfo?.email ?? (first.channel === "email" ? first.sentTo : null),
        contactPhone: contactInfo?.phone ?? (first.channel === "whatsapp" ? first.sentTo : null),
        triggerEvent: wf.triggerType,
        currentStepId: null,
        nextRunAt: null,
        stopReason: null,
        error: allFailed ? last.error ?? "Delivery failed" : null,
        startedAt: first.sentAt.getTime(),
        endedAt: last.sentAt.getTime(),
        logs: entries.map((e, idx) => ({
          id: `legacy_log:${e.id}`,
          stepId: e.messagePosition != null ? `mig_${legKey}_msg_${e.messagePosition}` : `log_${e.id}`,
          stepType: e.channel === "whatsapp" ? "send_whatsapp" : "send_email",
          stepLabel: `${e.channel === "whatsapp" ? "WhatsApp" : "Email"} #${(e.messagePosition ?? idx) + 1}`,
          status: e.status === "sent" ? "ok" : "failed",
          summary: `${e.channel === "whatsapp" ? "Sent WhatsApp" : "Sent email"}${e.sentTo ? ` to ${e.sentTo}` : ""}${e.subject ? ` · ${e.subject}` : ""}`,
          body: e.body ?? null,
          outputJson: null,
          error: e.error ?? null,
          executedAt: e.sentAt.getTime(),
        })),
      });
    }
  }

  let filtered = unified;
  if (stepIdFilter) {
    filtered = filtered.filter(
      (r) => r.currentStepId === stepIdFilter || r.logs.some((l) => l.stepId === stepIdFilter),
    );
  }
  if (q) {
    filtered = filtered.filter((r) => {
      if (r.contactName?.toLowerCase().includes(q)) return true;
      if (r.contactEmail?.toLowerCase().includes(q)) return true;
      if (r.contactPhone?.toLowerCase().includes(q)) return true;
      if (r.error?.toLowerCase().includes(q)) return true;
      if (r.stopReason?.toLowerCase().includes(q)) return true;
      return r.logs.some(
        (l) =>
          l.summary.toLowerCase().includes(q) ||
          (l.error?.toLowerCase().includes(q) ?? false) ||
          (l.body?.toLowerCase().includes(q) ?? false),
      );
    });
  }

  filtered.sort((a, b) => b.startedAt - a.startedAt);
  const total = filtered.length;
  const page = filtered.slice(offset, offset + limit);
  return { runs: page, total, hasMore: offset + page.length < total };
}

export function listWorkflowRuns(workflowId: number, status?: string, limit = 100): WorkflowRunWithLogs[] {
  return listWorkflowRunsPaged(workflowId, { status, limit }).runs;
}

export interface WorkflowBuilderLookups {
  folders: WorkflowFolder[];
  stages: { ref: string; id: number; name: string; pipelineName: string; role: string | null; systemKey: string | null }[];
  offers: { id: number; title: string }[];
  therapies: { id: number; name: string }[];
  staff: { id: number; name: string; email: string }[];
  tags: { slug: string; label: string }[];
  customFields: { id: number; key: string; label: string; sensitive: boolean }[];
  workflows: { id: number; name: string; status: WorkflowStatus; triggerType: WorkflowTriggerType }[];
  forms: { id: number; title: string; shareSlug: string | null }[];
  businessPhone: string;
  defaultSendingWindow: WorkflowSendingWindow;
  timeZone: string;
  sampleLeads: { id: number; name: string; email: string | null; phone: string | null }[];
  sampleClients: { id: number; name: string; email: string | null; phone: string | null }[];
}

export function getWorkflowBuilderLookups(tenantId: number): WorkflowBuilderLookups {
  const pipelineRows = db.select({ id: schema.pipelines.id, name: schema.pipelines.name }).from(schema.pipelines).all();
  const pipelineById = new Map(pipelineRows.map((p) => [p.id, p.name]));
  const stageRows = db
    .select()
    .from(schema.pipelineStages)
    .orderBy(asc(schema.pipelineStages.pipelineId), asc(schema.pipelineStages.position))
    .all();

  const stages = stageRows.map((s) => ({
    ref: s.systemKey ? `key:${s.systemKey}` : s.role ? `role:${s.role}` : `stage:${s.id}`,
    id: s.id,
    name: s.name,
    pipelineName: pipelineById.get(s.pipelineId) ?? "Main pipeline",
    role: s.role ?? null,
    systemKey: s.systemKey ?? null,
  }));

  const offers = db
    .select({ id: schema.offers.id, title: schema.offers.title })
    .from(schema.offers)
    .orderBy(desc(schema.offers.id))
    .limit(80)
    .all();

  const therapies = db
    .select({ id: schema.therapies.id, name: schema.therapies.name })
    .from(schema.therapies)
    .where(eq(schema.therapies.isActive, true))
    .orderBy(asc(schema.therapies.name))
    .all();

  const staffRows = controlDb
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.memberships.userId, schema.users.id))
    .where(
      and(
        eq(schema.memberships.tenantId, tenantId),
        eq(schema.memberships.isActive, true),
        eq(schema.users.isActive, true),
      ),
    )
    .orderBy(asc(schema.users.name))
    .all();

  const staff = staffRows.map((u) => ({
    id: u.id,
    name: u.name?.trim() || u.email,
    email: u.email,
  }));

  const tags = db
    .select({ slug: schema.tags.slug, label: schema.tags.label })
    .from(schema.tags)
    .orderBy(asc(schema.tags.label))
    .limit(100)
    .all();

  let customFields: { id: number; key: string; label: string; sensitive: boolean }[] = [];
  try {
    customFields = listCustomFields({ includeArchived: false }).map((f) => ({
      id: f.id,
      key: f.key,
      label: f.label,
      sensitive: Boolean(f.sensitive),
    }));
  } catch {
    customFields = [];
  }

  const wfRows = db
    .select({
      id: schema.workflows.id,
      name: schema.workflows.name,
      status: schema.workflows.status,
      triggerType: schema.workflows.triggerType,
    })
    .from(schema.workflows)
    .orderBy(asc(schema.workflows.name))
    .all();
  const workflows = wfRows.map((w) => ({
    id: w.id,
    name: w.name,
    status: w.status as WorkflowStatus,
    triggerType: w.triggerType as WorkflowTriggerType,
  }));

  let forms: { id: number; title: string; shareSlug: string | null }[] = [];
  try {
    forms = db
      .select({ id: schema.forms.id, title: schema.forms.title, shareSlug: schema.forms.shareSlug })
      .from(schema.forms)
      .where(eq(schema.forms.status, true))
      .orderBy(asc(schema.forms.title))
      .limit(50)
      .all();
  } catch {
    forms = [];
  }

  const profile = getBusinessProfileForTenant(tenantId);
  const businessPhone = profile.phone ?? "";
  const defaultSendingWindow = getLeadFlowSettingsForTenant(tenantId).window ?? LEGACY_WHATSAPP_WINDOW;
  const timeZone = getTenantLocaleFor(tenantId).timeZone || "Europe/Dublin";

  const leadRows = db
    .select({
      id: schema.leads.id,
      firstName: schema.leads.firstName,
      lastName: schema.leads.lastName,
      email: schema.leads.email,
      phone: schema.leads.phone,
    })
    .from(schema.leads)
    .where(eq(schema.leads.inboxOnly, false))
    .orderBy(desc(schema.leads.id))
    .limit(50)
    .all();

  const sampleLeads = leadRows.map((l) => ({
    id: l.id,
    name: [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || l.email || l.phone || `Lead #${l.id}`,
    email: l.email ?? null,
    phone: l.phone ?? null,
  }));

  const clientRows = db
    .select({
      id: schema.clients.id,
      firstName: schema.clients.firstName,
      lastName: schema.clients.lastName,
      email: schema.clients.email,
      phone: schema.clients.phone,
    })
    .from(schema.clients)
    .orderBy(desc(schema.clients.id))
    .limit(50)
    .all();

  const sampleClients = clientRows.map((c) => ({
    id: c.id,
    name: [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || c.email || `Client #${c.id}`,
    email: c.email ?? null,
    phone: c.phone ?? null,
  }));

  const folders = listWorkflowFolders();
  return {
    folders,
    stages,
    offers,
    therapies,
    staff,
    tags,
    customFields,
    workflows,
    forms,
    businessPhone,
    defaultSendingWindow,
    timeZone,
    sampleLeads,
    sampleClients,
  };
}
