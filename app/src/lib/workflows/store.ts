import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { controlDb } from "@/lib/db/control";
import { flowTenant } from "@/lib/leadFlows/tenant";
import type { WorkflowRow, WorkflowRunRow, WorkflowStepLogRow } from "@/lib/db/schema";

import {
  cloneStepWithFreshIds,
  countSteps,
  defaultSettingsForTrigger,
  type WorkflowDefinition,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "./model";
import { WORKFLOW_TEMPLATES } from "./templates";
import { generateWebhookToken } from "./webhook";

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
  return {
    id: row.id,
    slug: row.slug ?? null,
    legacyTriggerKey: row.legacyTriggerKey ?? null,
    name: row.name,
    description: row.description ?? "",
    status: (row.status as WorkflowStatus) || "draft",
    triggerType,
    triggerConfig: safeParseJson<WorkflowTriggerConfig>(row.triggerConfigJson, {}),
    steps: safeParseJson<WorkflowStep[]>(row.stepsJson, []),
    settings: { ...defaults, ...parsedSettings },
    webhookToken: row.webhookToken ?? null,
    templateId: row.templateId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface WorkflowListItem extends WorkflowDefinition {
  stepCount: number;
  totalRuns: number;
  activeRuns: number;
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
      lastRunAt: sql<number | null>`max(${schema.workflowRuns.startedAt})`,
    })
    .from(schema.workflowRuns)
    .groupBy(schema.workflowRuns.workflowId)
    .all();

  const byId = new Map(runStats.map((r) => [r.workflowId, r]));

  // Also include legacy automation_log counts for migrated workflows so Optimal Health sees historical counts.
  const legacyCounts = db
    .select({
      triggerKey: schema.automationLog.triggerKey,
      cnt: sql<number>`count(*)`,
      lastSentAt: sql<number | null>`max(${schema.automationLog.sentAt})`,
    })
    .from(schema.automationLog)
    .groupBy(schema.automationLog.triggerKey)
    .all();
  const byLegacy = new Map(legacyCounts.map((r) => [r.triggerKey, r]));

  return rows.map((row) => {
    const wf = rowToWorkflow(row);
    const st = byId.get(row.id);
    const leg = row.legacyTriggerKey ? byLegacy.get(row.legacyTriggerKey) : undefined;
    const totalRuns = Number(st?.total ?? 0) + (Number(st?.total ?? 0) === 0 ? Number(leg?.cnt ?? 0) : 0);
    const lastRunAt =
      Math.max(Number(st?.lastRunAt ?? 0), Number(leg?.lastSentAt ?? 0)) || null;
    return {
      ...wf,
      stepCount: countSteps(wf.steps),
      totalRuns,
      activeRuns: Number(st?.active ?? 0),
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

export interface CreateWorkflowInput {
  name?: string;
  description?: string;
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

  let webhookToken: string | null = null;
  if (triggerType === "webhook.received") {
    const tid = flowTenant()?.id ?? null;
    if (tid) webhookToken = generateWebhookToken(tid);
  }

  const inserted = db
    .insert(schema.workflows)
    .values({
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
  const nextSettings: WorkflowSettings = {
    ...existing.settings,
    ...(patch.settings ?? {}),
  };

  let webhookToken = existing.webhookToken;
  if (nextTriggerType === "webhook.received" && (!webhookToken || patch.regenerateWebhookToken)) {
    const tid = flowTenant()?.id ?? null;
    if (tid) webhookToken = generateWebhookToken(tid);
  }

  const updated = db
    .update(schema.workflows)
    .set({
      name: patch.name !== undefined ? patch.name.trim().slice(0, 140) || existing.name : existing.name,
      description: patch.description !== undefined ? patch.description.trim().slice(0, 500) : existing.description,
      status: patch.status ?? existing.status,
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

  return updated ? rowToWorkflow(updated) : null;
}

export function deleteWorkflow(id: number): boolean {
  const res = db.delete(schema.workflows).where(eq(schema.workflows.id, id)).run();
  return res.changes > 0;
}

export function duplicateWorkflow(id: number): WorkflowDefinition | null {
  const src = getWorkflowById(id);
  if (!src) return null;
  return createWorkflow({
    name: `${src.name} (copy)`,
    description: src.description,
    triggerType: src.triggerType,
    triggerConfig: { ...src.triggerConfig },
    steps: src.steps.map(cloneStepWithFreshIds),
    settings: { ...src.settings },
    status: "draft",
    templateId: src.templateId,
  });
}

export function getWorkflowStepCounts(workflowId: number): Record<string, { ok: number; waiting: number; failed: number; total: number }> {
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
  return out;
}

export interface WorkflowRunWithLogs extends WorkflowRunRow {
  logs: WorkflowStepLogRow[];
}

export function listWorkflowRuns(workflowId: number, status?: string, limit = 60): WorkflowRunWithLogs[] {
  const cond =
    status && status !== "all"
      ? and(eq(schema.workflowRuns.workflowId, workflowId), eq(schema.workflowRuns.status, status as WorkflowRunRow["status"]))
      : eq(schema.workflowRuns.workflowId, workflowId);

  const runs = db
    .select()
    .from(schema.workflowRuns)
    .where(cond)
    .orderBy(desc(schema.workflowRuns.startedAt))
    .limit(limit)
    .all();

  if (runs.length === 0) return [];
  const runIds = runs.map((r) => r.id);
  const allLogs = db
    .select()
    .from(schema.workflowStepLogs)
    .where(inArray(schema.workflowStepLogs.runId, runIds))
    .orderBy(asc(schema.workflowStepLogs.executedAt), asc(schema.workflowStepLogs.id))
    .all();

  const byRun = new Map<number, WorkflowStepLogRow[]>();
  for (const l of allLogs) {
    const arr = byRun.get(l.runId) ?? [];
    arr.push(l);
    byRun.set(l.runId, arr);
  }

  return runs.map((r) => ({ ...r, logs: byRun.get(r.id) ?? [] }));
}

export interface WorkflowBuilderLookups {
  stages: { ref: string; id: number; name: string; pipelineName: string; role: string | null; systemKey: string | null }[];
  offers: { id: number; title: string }[];
  therapies: { id: number; name: string }[];
  staff: { id: number; name: string; email: string }[];
  tags: { slug: string; label: string }[];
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
    ref: s.systemKey ? `key:${s.systemKey}` : s.role ? `role:${s.role}` : `id:${s.id}`,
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
    .where(eq(schema.memberships.tenantId, tenantId))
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
    .limit(20)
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
    .limit(20)
    .all();

  const sampleClients = clientRows.map((c) => ({
    id: c.id,
    name: [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || c.email || `Client #${c.id}`,
    email: c.email ?? null,
    phone: c.phone ?? null,
  }));

  return { stages, offers, therapies, staff, tags, sampleLeads, sampleClients };
}
