import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { and, asc, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { controlDb } from "@/lib/db/control";
import { runWithTenant } from "@/lib/db/tenant";
import { flowTenant } from "@/lib/leadFlows/tenant";
import { getAppBaseUrl } from "@/lib/appUrl";
import { KEEP_ON_BOOKING, LEAD_SEQUENCE_KEYS } from "@/lib/automationModel";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { addClientMessage } from "@/lib/clientMessages";
import { getEntityCustomFields, saveEntityCustomFields } from "@/lib/customFields/store";
import { escapeHtml, renderEmailShell, textToParagraphs } from "@/lib/email";
import { getTenantLocaleFor } from "@/lib/locale/regionStore";
import { notifyUser } from "@/lib/notifications/notify";
import { isStopped } from "@/lib/platform/killSwitch";
import { isPushConfigured, sendToClient } from "@/lib/push";
import { getThemeForTenant, readKey, setKey } from "@/lib/settings";
import { createTaskForTenant } from "@/lib/tasks/store";
import { setLeadMarketingConsent, unsubscribeUrl } from "@/lib/leadFlows/consent";
import { resolveColumn } from "@/lib/leadFlows/flowModel";
import {
  addDays,
  fitToWindow,
  LEGACY_WHATSAPP_WINDOW,
  localParts,
  todayIn,
  weekdayOf,
  zonedTimeToUtc,
  type SendingWindow,
} from "@/lib/leadFlows/sendingWindow";
import { getLeadFlowSettingsForTenant } from "@/lib/leadFlows/settings";
import { automationNow, captureAutomationPorts, getAutomationDelivery, withAutomationPorts, type WhatsAppRecipient } from "./ports";

import {
  defaultSettingsForTrigger,
  delayMsFromConfig,
  evaluateConditions,
  findNextStepAfter,
  findStepById,
  renderWorkflowTemplate,
  STEP_CATALOG_MAP,
  type WorkflowDefinition,
  type WorkflowEvalContext,
  type WorkflowRunStatus,
  type WorkflowSettings,
  type WorkflowStep,
  type WorkflowTriggerType,
} from "./model";
import { getWorkflowById } from "./store";
import { postOutboundWebhook } from "./webhook";

export const MAX_WORKFLOW_DEPTH = 5;
const FINISH_SENTINEL = "__FINISH__";
const MAX_STEPS_PER_TICK = 40;
const STUCK_ACTIVE_LEASE_MS = 5 * 60_000;

const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const LEAD_SEQUENCE_KEY_SET = new Set<string>(LEAD_SEQUENCE_KEYS);
const TRANSACTIONAL_TRIGGERS = new Set<string>([
  "appointment.booked",
  "appointment.rescheduled",
  "appointment.cancelled",
  "appointment.completed",
  "appointment.no_show",
  "class.booked",
  "class.cancelled",
  "class.no_show",
  "offer.purchased",
  "payment.failed",
  "membership.created",
  "membership.cancelled",
  "client.created",
  "client.checkin_submitted",
  "client.initial_qa_completed",
  "client.plan_assigned",
]);

const REMINDER_STEP_TYPES = new Set<WorkflowStep["type"]>([
  "send_whatsapp",
  "send_email",
  "send_client_chat",
  "send_client_push",
  "notify_staff",
  "branch",
]);

const depthStorage = new AsyncLocalStorage<number>();

export function currentWorkflowDepth(): number {
  return depthStorage.getStore() ?? 0;
}

export function runAtWorkflowDepth<T>(depth: number, fn: () => T): T {
  return depthStorage.run(depth, fn);
}

export interface WorkflowRunContextData {
  depth?: number;
  eventAt?: number | null;
  firstAt?: number | null;
  callDay?: string | null;
  callTime?: string | null;
  treatment?: string | null;
  appointmentId?: number | null;
  appointmentDay?: string | null;
  appointmentTime?: string | null;
  depositLine?: string | null;
  rescheduled?: boolean;
  offerId?: number | null;
  offerName?: string | null;
  offerLink?: string | null;
  amount?: string | null;
  replyText?: string | null;
  replyChannel?: string | null;
  tagSlug?: string | null;
  planKind?: string | null;
  formSlug?: string | null;
  className?: string | null;
  membershipName?: string | null;
  webhook?: Record<string, unknown> | null;
  manualOverride?: Partial<WorkflowEvalContext>;
  /** Internal: set by a before_event delay so a late wake-up after eventAt skips the reminder. */
  pendingNotAfter?: { stepId: string; notAfter: number } | null;
  /** Internal: flipped true when a WhatsApp send is recipient-undeliverable; routes remaining WA steps to Email. */
  whatsappFallbackToEmail?: boolean;
  /** Internal: step IDs whose WhatsApp undeliverable fallback has already been applied (idempotency). */
  whatsappUndeliveredStepIds?: string[];
}

export interface StartRunInput {
  contactType: "lead" | "client" | "external";
  leadId?: number | null;
  clientId?: number | null;
  entityKey?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  triggerEvent: string;
  context?: WorkflowRunContextData;
  ignoreReentry?: boolean;
  ignoreEntryConditions?: boolean;
  now?: number;
}

export interface DryRunTraceEntry {
  stepId: string;
  stepType: string;
  stepLabel: string;
  status: "ok" | "skipped" | "waiting" | "failed" | "stopped";
  summary: string;
  detail?: Record<string, unknown>;
}

export interface LoadedContact {
  contactType: "lead" | "client" | "external";
  leadId: number | null;
  clientId: number | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  therapyInterest: string | null;
  leadSource: string | null;
  leadCampaign: string | null;
  leadStage: string | null;
  leadStageKey: string | null;
  leadScore: number | null;
  assignedStaffId: number | null;
  assignedStaffName: string | null;
  assignedStaffEmail: string | null;
  marketingConsent: boolean;
  doNotContact: boolean;
  tags: string[];
  custom: Record<string, string>;
}

function isTransactionalTrigger(triggerType: string): boolean {
  return TRANSACTIONAL_TRIGGERS.has(triggerType);
}

export function resolveWorkflowTimeZone(tenantId: number, settings?: WorkflowSettings): string {
  const candidate = settings?.timeZone?.trim();
  if (candidate) {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: candidate });
      return candidate;
    } catch {
      // ignore invalid IANA string
    }
  }
  return getTenantLocaleFor(tenantId).timeZone || "Europe/Dublin";
}

function resolveEffectiveSendingWindow(
  tenantId: number,
  settings: WorkflowSettings,
  channel: "whatsapp" | "email",
): { enforce: boolean; window: SendingWindow | null; tz: string } {
  const tz = resolveWorkflowTimeZone(tenantId, settings);
  const mode = settings.sendingHoursMode ?? (settings.respectSendingHours === false ? "always" : "global");
  if (mode === "always" || settings.respectSendingHours === false) {
    return { enforce: false, window: null, tz };
  }
  if (
    mode === "custom" &&
    settings.customSendingWindow &&
    Array.isArray(settings.customSendingWindow.days) &&
    settings.customSendingWindow.days.length > 0 &&
    settings.customSendingWindow.start &&
    settings.customSendingWindow.end
  ) {
    return { enforce: true, window: settings.customSendingWindow, tz };
  }
  const globalWin = getLeadFlowSettingsForTenant(tenantId).window;
  // When an email step explicitly opts into respectSendingHours and no custom global window is saved yet,
  // apply the default 09:00-21:00 window so email quiet hours actually take effect.
  const effectiveWin = globalWin ?? (channel === "email" ? LEGACY_WHATSAPP_WINDOW : null);
  return { enforce: true, window: effectiveWin, tz };
}

function formatInTz(at: number, tz: string): string {
  try {
    return new Date(at).toLocaleString("en-IE", { dateStyle: "short", timeStyle: "short", timeZone: tz });
  } catch {
    return new Date(at).toISOString();
  }
}

export function loadWorkflowContactContext(
  tenantId: number,
  ids: {
    leadId: number | null;
    clientId: number | null;
    contactType: "lead" | "client" | "external";
    contactName?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
  },
  runCtx: WorkflowRunContextData,
  opts: { now?: number; workflow?: Pick<WorkflowDefinition, "name" | "triggerType" | "settings">; runId?: number | null; triggerEvent?: string } = {},
): { contact: LoadedContact; evalCtx: WorkflowEvalContext } {
  const profile = getBusinessProfileForTenant(tenantId);
  const tz = resolveWorkflowTimeZone(tenantId, opts.workflow?.settings);
  const now = opts.now ?? automationNow();
  const lp = localParts(now, tz);
  const hh = String(Math.floor(lp.minutes / 60)).padStart(2, "0");
  const mm = String(lp.minutes % 60).padStart(2, "0");

  let firstName: string | null = null;
  let lastName: string | null = null;
  let email: string | null = ids.contactEmail ?? null;
  let phone: string | null = ids.contactPhone ?? null;
  let therapyInterest: string | null = null;
  let leadSource: string | null = null;
  let leadCampaign: string | null = null;
  let leadStage: string | null = null;
  let leadStageKey: string | null = null;
  let leadScore: number | null = null;
  let assignedStaffId: number | null = null;
  let marketingConsent = false;
  let doNotContact = false;
  const tagSet = new Set<string>();
  const custom: Record<string, string> = {};

  const loadClientRecord = (clientId: number, primary: boolean) => {
    const client = db.select().from(schema.clients).where(eq(schema.clients.id, clientId)).get();
    if (!client) return;
    if (primary || !firstName) firstName = client.firstName ?? firstName;
    if (primary || !lastName) lastName = client.lastName ?? lastName;
    if (primary || !email) email = client.email ?? email;
    if (primary || !phone) phone = client.phone ?? phone;
    const tagRows = db
      .select({ slug: schema.tags.slug, label: schema.tags.label })
      .from(schema.conversationTags)
      .innerJoin(schema.tags, eq(schema.conversationTags.tagId, schema.tags.id))
      .where(and(eq(schema.conversationTags.ownerType, "client"), eq(schema.conversationTags.ownerId, client.id)))
      .all();
    for (const t of tagRows) {
      tagSet.add(t.slug.toLowerCase());
      tagSet.add(t.label.toLowerCase());
    }
    try {
      const cfRows = getEntityCustomFields("client", client.id, { includeSensitive: false });
      for (const r of cfRows) {
        if (primary || !(r.key in custom)) custom[r.key] = r.value;
      }
    } catch {
      // fail-soft if custom_fields not populated
    }
  };

  const loadLeadRecord = (leadId: number, primary: boolean) => {
    const lead = db.select().from(schema.leads).where(eq(schema.leads.id, leadId)).get();
    if (!lead) return;
    if (primary || !firstName) firstName = lead.firstName ?? firstName;
    if (primary || !lastName) lastName = lead.lastName ?? lastName;
    if (primary || !email) email = lead.email ?? email;
    if (primary || !phone) phone = lead.phone ?? phone;
    therapyInterest = lead.therapyInterest ?? therapyInterest;
    leadSource = lead.source ?? leadSource;
    leadCampaign = lead.campaign ?? leadCampaign;
    leadScore = lead.leadScore ?? leadScore;
    assignedStaffId = lead.assignedUserId ?? assignedStaffId;
    marketingConsent = lead.marketingConsentAt != null;
    if (primary) doNotContact = Boolean(lead.doNotContact);
    if (lead.stageId != null) {
      const st = db
        .select({ name: schema.pipelineStages.name, systemKey: schema.pipelineStages.systemKey, role: schema.pipelineStages.role })
        .from(schema.pipelineStages)
        .where(eq(schema.pipelineStages.id, lead.stageId))
        .get();
      leadStage = st?.name ?? null;
      leadStageKey = st?.systemKey ?? st?.role ?? null;
    }
    const tagRows = db
      .select({ slug: schema.tags.slug, label: schema.tags.label })
      .from(schema.conversationTags)
      .innerJoin(schema.tags, eq(schema.conversationTags.tagId, schema.tags.id))
      .where(and(eq(schema.conversationTags.ownerType, "lead"), eq(schema.conversationTags.ownerId, lead.id)))
      .all();
    for (const t of tagRows) {
      tagSet.add(t.slug.toLowerCase());
      tagSet.add(t.label.toLowerCase());
    }
    try {
      const cfRows = getEntityCustomFields("lead", lead.id, { includeSensitive: false });
      for (const r of cfRows) {
        if (primary || !(r.key in custom)) custom[r.key] = r.value;
      }
    } catch {
      // fail-soft
    }
  };

  // Prefer clients record first for client-scoped runs (appointments, classes, coaching),
  // merging linked lead metadata only as non-overwriting fallback.
  if (ids.contactType === "client" && ids.clientId != null) {
    loadClientRecord(ids.clientId, true);
    if (ids.leadId != null) loadLeadRecord(ids.leadId, false);
  } else if (ids.leadId != null) {
    loadLeadRecord(ids.leadId, true);
    if (ids.clientId != null) loadClientRecord(ids.clientId, false);
  } else if (ids.clientId != null) {
    loadClientRecord(ids.clientId, true);
  }

  let assignedStaffName: string | null = null;
  let assignedStaffEmail: string | null = null;
  if (assignedStaffId != null) {
    try {
      const u = controlDb
        .select({ name: schema.users.name, email: schema.users.email })
        .from(schema.users)
        .where(eq(schema.users.id, assignedStaffId))
        .get();
      if (u) {
        assignedStaffName = u.name?.trim() || u.email;
        assignedStaffEmail = u.email;
      }
    } catch {
      // ignore control db errors in tests
    }
  }

  // Fallback to webhook fields when external contact has no lead/client yet
  if (!firstName && runCtx.webhook) {
    const wfFirst = runCtx.webhook.first_name ?? runCtx.webhook.firstName ?? runCtx.webhook.name;
    if (typeof wfFirst === "string" && wfFirst.trim()) firstName = wfFirst.trim();
  }
  if (!lastName && runCtx.webhook) {
    const wfLast = runCtx.webhook.last_name ?? runCtx.webhook.lastName;
    if (typeof wfLast === "string" && wfLast.trim()) lastName = wfLast.trim();
  }
  if (!email && runCtx.webhook && typeof runCtx.webhook.email === "string") email = runCtx.webhook.email.trim();
  if (!phone && runCtx.webhook && typeof runCtx.webhook.phone === "string") phone = runCtx.webhook.phone.trim();

  const fullName =
    [firstName, lastName].filter(Boolean).join(" ").trim() ||
    (ids.contactName ?? "").trim() ||
    email ||
    phone ||
    null;

  const tags = Array.from(tagSet);

  const contact: LoadedContact = {
    contactType: ids.contactType,
    leadId: ids.leadId,
    clientId: ids.clientId,
    firstName,
    lastName,
    fullName,
    email,
    phone,
    therapyInterest,
    leadSource,
    leadCampaign,
    leadStage,
    leadStageKey,
    leadScore,
    assignedStaffId,
    assignedStaffName,
    assignedStaffEmail,
    marketingConsent,
    doNotContact,
    tags,
    custom,
  };

  const evalCtx: WorkflowEvalContext = {
    contactType: ids.contactType,
    firstName,
    lastName,
    fullName,
    email,
    phone,
    therapyInterest,
    leadSource,
    leadCampaign,
    leadStage,
    leadStageKey,
    leadScore,
    assignedStaffId,
    assignedStaffName,
    assignedStaffEmail,
    marketingConsent,
    tags,
    custom,
    businessName: profile.businessName,
    businessPhone: profile.phone ?? "",
    businessEmail: profile.email ?? "",
    businessWebsite: profile.website ?? "",
    businessLocation: profile.location ?? "",
    bookingLink: profile.signupUrl ?? "",
    callDay: runCtx.callDay ?? null,
    callTime: runCtx.callTime ?? null,
    treatment: runCtx.treatment ?? null,
    appointmentDay: runCtx.appointmentDay ?? null,
    appointmentTime: runCtx.appointmentTime ?? null,
    depositLine: runCtx.depositLine ?? "",
    offerName: runCtx.offerName ?? null,
    offerLink: runCtx.offerLink ?? null,
    amount: runCtx.amount ?? null,
    replyText: runCtx.replyText ?? null,
    replyChannel: runCtx.replyChannel ?? null,
    tagAdded: runCtx.tagSlug ?? null,
    planKind: runCtx.planKind ?? null,
    formSlug: runCtx.formSlug ?? null,
    className: runCtx.className ?? null,
    membershipName: runCtx.membershipName ?? null,
    today: lp.date,
    dayOfWeek: WEEKDAY_NAMES[lp.weekday] ?? "monday",
    timeOfDay: `${hh}:${mm}`,
    triggerEvent: opts.triggerEvent ?? opts.workflow?.triggerType ?? null,
    workflowName: opts.workflow?.name ?? null,
    runId: opts.runId ?? null,
    webhook: runCtx.webhook ?? null,
    ...(runCtx.manualOverride ?? {}),
  };

  return { contact, evalCtx };
}

function isEmailSuppressed(email: string): boolean {
  const clean = email.trim().toLowerCase();
  if (!clean) return false;
  return Boolean(
    db
      .select({ id: schema.suppressions.id })
      .from(schema.suppressions)
      .where(sql`lower(${schema.suppressions.email}) = ${clean}`)
      .get(),
  );
}

function slugifyTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function insertStepLog(input: {
  runId: number;
  workflowId: number;
  step: Pick<WorkflowStep, "id" | "type" | "label"> | { id: string; type: string; label?: string };
  status: "ok" | "skipped" | "waiting" | "failed" | "cancelled";
  summary: string;
  output?: unknown;
  error?: string | null;
  providerMessageId?: string | null;
  now: number;
}): void {
  const catalogLabel = (STEP_CATALOG_MAP as Record<string, { label: string } | undefined>)[input.step.type]?.label;
  db.insert(schema.workflowStepLogs)
    .values({
      runId: input.runId,
      workflowId: input.workflowId,
      stepId: input.step.id,
      stepType: input.step.type,
      stepLabel: input.step.label?.trim() || catalogLabel || input.step.type,
      status: input.status,
      summary: input.summary.slice(0, 300),
      outputJson: input.output !== undefined ? JSON.stringify(input.output).slice(0, 4000) : null,
      error: input.error ? input.error.slice(0, 500) : null,
      providerMessageId: input.providerMessageId ?? null,
      executedAt: input.now,
    })
    .run();
}

function extractLegacyMsgPosition(stepId: string): number | null {
  const m = /^mig_.+_msg_(\d+)$/.exec(stepId);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) ? n : null;
}

function logAutomationMessage(input: {
  workflow: WorkflowDefinition;
  stepId: string;
  channel: string;
  subject: string | null;
  sentTo: string | null;
  body: string;
  leadId: number | null;
  clientId: number | null;
  error: string | null;
  now: number;
}): void {
  // Always key new workflow sends under `workflow:<id>` (never `legacyTriggerKey`) so
  // historical automation_log aggregation in store.ts never double-counts workflow runs.
  db.insert(schema.automationLog)
    .values({
      triggerKey: `workflow:${input.workflow.id}`,
      triggerName: input.workflow.name,
      channel: input.channel,
      subject: input.subject,
      sentTo: input.sentTo,
      status: input.error ? "failed" : "sent",
      messagePosition: extractLegacyMsgPosition(input.stepId),
      body: input.body,
      leadId: input.leadId,
      clientId: input.clientId,
      error: input.error,
      sentAt: new Date(input.now),
    })
    .run();
}

function addDaysYmdInTz(baseMs: number, offsetDays: number, tz: string): string {
  return addDays(todayIn(baseMs, tz), offsetDays);
}

function computeUntilTimeOfDay(now: number, timeOfDay: string, daysOfWeek: number[] | undefined, tz: string): number {
  const cleanTime = /^([01]\d|2[0-3]):([0-5]\d)$/.test(timeOfDay.trim()) ? timeOfDay.trim() : "09:00";
  const allowedDays = daysOfWeek && daysOfWeek.length > 0 ? daysOfWeek : [0, 1, 2, 3, 4, 5, 6];
  const baseDate = todayIn(now, tz);
  for (let i = 0; i <= 7; i++) {
    const day = addDays(baseDate, i);
    if (!allowedDays.includes(weekdayOf(day))) continue;
    const candidate = zonedTimeToUtc(day, cleanTime, tz);
    if (candidate > now) return candidate;
  }
  return now;
}

type StepOutcome =
  | {
      kind: "continue";
      summary: string;
      output?: unknown;
      status?: "ok" | "skipped" | "failed";
      error?: string | null;
      providerMessageId?: string | null;
      contextDirty?: boolean;
      mutateLeadId?: number;
      mutateContact?: { name?: string | null; email?: string | null; phone?: string | null };
      virtualMutation?: (contact: LoadedContact, evalCtx: WorkflowEvalContext) => void;
    }
  | { kind: "skip_next"; skipStep: WorkflowStep | null; summary: string }
  | { kind: "branch"; branchTaken: "yes" | "no"; firstStep: WorkflowStep | null; summary: string }
  | { kind: "wait"; nextRunAt: number; resumeStepId: string; summary: string; notAfter?: number | null }
  | { kind: "stop"; reason: string; summary: string };

function checkAppointmentCancelledOrNoShow(runCtx: WorkflowRunContextData): StepOutcome | null {
  if (runCtx.appointmentId == null) return null;
  const appt = db
    .select({ status: schema.appointments.status })
    .from(schema.appointments)
    .where(eq(schema.appointments.id, runCtx.appointmentId))
    .get();
  if (appt && (appt.status === "cancelled" || appt.status === "no_show")) {
    return { kind: "stop", reason: `Appointment ${appt.status}`, summary: `Stopped: appointment was ${appt.status}` };
  }
  return null;
}

function resolveClientIdForContact(contact: LoadedContact): number | null {
  if (contact.clientId != null) return contact.clientId;
  if (contact.leadId != null) {
    const l = db
      .select({ clientId: schema.leads.clientId })
      .from(schema.leads)
      .where(eq(schema.leads.id, contact.leadId))
      .get();
    return l?.clientId ?? null;
  }
  return null;
}

async function executeSingleStep(args: {
  tenantId: number;
  workflow: WorkflowDefinition;
  runId: number | null;
  step: WorkflowStep;
  contact: LoadedContact;
  evalCtx: WorkflowEvalContext;
  runCtx: WorkflowRunContextData;
  now: number;
  baseUrl: string;
  dryRun: boolean;
}): Promise<StepOutcome> {
  const { tenantId, workflow, runId, step, contact, evalCtx, runCtx, now, baseUrl, dryRun } = args;
  const depth = (runCtx.depth ?? 0) + 1;
  const tz = resolveWorkflowTimeZone(tenantId, workflow.settings);
  const transactional = isTransactionalTrigger(workflow.triggerType);

  switch (step.type) {
    case "delay": {
      const nextStep = findNextStepAfter(workflow.steps, step.id);
      const resumeStepId = nextStep?.id ?? FINISH_SENTINEL;

      if (step.config.mode === "until_time_of_day") {
        const dueAt = computeUntilTimeOfDay(now, step.config.timeOfDay || "09:00", step.config.daysOfWeek, tz);
        if (dueAt <= now) {
          return { kind: "continue", summary: "Target time reached, continuing immediately" };
        }
        return {
          kind: "wait",
          nextRunAt: dueAt,
          resumeStepId,
          summary: `Waiting until ${formatInTz(dueAt, tz)} (${tz})`,
        };
      }

      const deltaMs = delayMsFromConfig(step.config.value, step.config.unit);
      let dueAt: number;
      let notAfter: number | null = null;

      if (step.config.mode === "before_event") {
        const eventAt = runCtx.eventAt ?? null;
        if (eventAt == null) {
          return { kind: "continue", status: "skipped", summary: "Skipped before-event wait (no event time available)" };
        }
        if (now >= eventAt) {
          const skipStep = nextStep && REMINDER_STEP_TYPES.has(nextStep.type) ? nextStep : null;
          return {
            kind: "skip_next",
            skipStep,
            summary: skipStep
              ? "Event time already passed; skipped reminder step"
              : "Event time already passed; continuing",
          };
        }
        dueAt = eventAt - deltaMs;
        notAfter = eventAt;
        if (dueAt <= now) {
          if (step.config.skipIfPassed !== false) {
            const skipStep = nextStep && REMINDER_STEP_TYPES.has(nextStep.type) ? nextStep : null;
            return {
              kind: "skip_next",
              skipStep,
              summary: skipStep
                ? "Before-event window already passed; skipped paired reminder"
                : "Before-event time already passed; continuing",
            };
          }
          dueAt = now;
        }
      } else {
        dueAt = now + deltaMs;
      }

      const defaultRespect = step.config.mode === "before_event" ? false : true;
      const stepRespect = step.config.respectSendingHours ?? defaultRespect;
      if (stepRespect && dueAt > now) {
        const nextChan = nextStep?.type === "send_email" ? "email" : "whatsapp";
        const sh = resolveEffectiveSendingWindow(tenantId, workflow.settings, nextChan);
        if (sh.enforce) {
          dueAt = fitToWindow(dueAt, nextChan, sh.window, sh.tz);
        }
      }

      // Never schedule a before_event reminder AFTER the event itself (e.g. pushed past by sending window)
      if (step.config.mode === "before_event" && notAfter != null && dueAt >= notAfter && step.config.skipIfPassed !== false) {
        const skipStep = nextStep && REMINDER_STEP_TYPES.has(nextStep.type) ? nextStep : null;
        return {
          kind: "skip_next",
          skipStep,
          summary: skipStep
            ? "Sending window pushed reminder past event time; skipped paired reminder"
            : "Sending window pushed past event time; skipped",
        };
      }

      if (dueAt <= now) {
        return { kind: "continue", summary: "Zero delay, continuing immediately" };
      }

      return {
        kind: "wait",
        nextRunAt: dueAt,
        resumeStepId,
        notAfter,
        summary: `Waiting until ${formatInTz(dueAt, tz)}`,
      };
    }

    case "filter": {
      const pass = evaluateConditions(step.config.match, step.config.conditions, evalCtx);
      if (!pass) {
        const filterName = step.label?.trim();
        return {
          kind: "stop",
          reason: filterName ? `Stopped at filter "${filterName}" (condition not met)` : "Filter condition not met",
          summary: filterName ? `Stopped at filter "${filterName}"` : "Stopped: filter did not match",
        };
      }
      return { kind: "continue", summary: "Filter matched" };
    }

    case "branch": {
      const pass = evaluateConditions(step.config.match, step.config.conditions, evalCtx);
      const branchTaken = pass ? "yes" : "no";
      const track = pass ? step.config.yesSteps : step.config.noSteps;
      const label = pass ? step.config.yesLabel || "Yes" : step.config.noLabel || "No";
      return {
        kind: "branch",
        branchTaken,
        firstStep: track[0] ?? null,
        summary: `Took "${label}" path`,
      };
    }

    case "cancel_other_workflows": {
      if (contact.leadId == null && contact.clientId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no contact attached" };
      }
      if (dryRun) {
        return {
          kind: "continue",
          summary:
            step.config.scope === "selected"
              ? `[Test] Would stop ${step.config.workflowIds?.length ?? 0} selected workflow(s)`
              : "[Test] Would stop all other active workflows for this contact",
        };
      }
      const contactCond =
        contact.leadId != null && contact.clientId != null
          ? or(eq(schema.workflowRuns.leadId, contact.leadId), eq(schema.workflowRuns.clientId, contact.clientId))
          : contact.leadId != null
            ? eq(schema.workflowRuns.leadId, contact.leadId)
            : eq(schema.workflowRuns.clientId, contact.clientId!);

      const filters = [contactCond!, inArray(schema.workflowRuns.status, ["active", "waiting"])];
      if (runId != null) filters.push(ne(schema.workflowRuns.id, runId));
      if (step.config.scope === "selected") {
        const ids = (step.config.workflowIds ?? []).filter((n) => Number.isInteger(n) && n > 0);
        if (ids.length === 0) {
          return { kind: "continue", status: "skipped", summary: "Skipped: no target workflows selected" };
        }
        filters.push(inArray(schema.workflowRuns.workflowId, ids));
      } else {
        filters.push(ne(schema.workflowRuns.workflowId, workflow.id));
      }

      const res = db
        .update(schema.workflowRuns)
        .set({
          status: "stopped",
          stopReason: `Stopped by workflow "${workflow.name}"`.slice(0, 200),
          currentStepId: null,
          nextRunAt: null,
          claimedAt: null,
          endedAt: now,
        })
        .where(and(...filters))
        .run();

      return {
        kind: "continue",
        summary: `Stopped ${res.changes} other workflow run(s)`,
        output: { stoppedCount: res.changes },
      };
    }

    case "trigger_workflow": {
      const targetId = step.config.targetWorkflowId;
      if (!targetId || !Number.isInteger(targetId) || targetId <= 0) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no target workflow configured" };
      }
      if (depth >= MAX_WORKFLOW_DEPTH) {
        return { kind: "continue", status: "skipped", summary: "Skipped: max workflow depth reached" };
      }
      const targetWf = getWorkflowById(targetId);
      if (!targetWf) {
        return { kind: "continue", status: "failed", error: "Target workflow not found", summary: `Target workflow #${targetId} not found` };
      }
      if (targetWf.status !== "active") {
        return { kind: "continue", status: "skipped", summary: `Skipped: "${targetWf.name}" is ${targetWf.status}` };
      }
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would start workflow "${targetWf.name}"`,
          output: { targetWorkflowId: targetWf.id, targetWorkflowName: targetWf.name },
        };
      }
      const res = await runAtWorkflowDepth(depth, () =>
        startWorkflowRun(targetWf, {
          contactType: contact.contactType,
          leadId: contact.leadId,
          clientId: contact.clientId,
          contactName: contact.fullName,
          contactEmail: contact.email,
          contactPhone: contact.phone,
          triggerEvent: `workflow:${workflow.id}`,
          context: { ...runCtx, depth, pendingNotAfter: null },
          now,
        }),
      );
      if (res.skipped) {
        return {
          kind: "continue",
          status: "skipped",
          summary: `Target "${targetWf.name}" skipped: ${res.skipped}`,
          output: { targetWorkflowId: targetWf.id, skipped: res.skipped },
        };
      }
      return {
        kind: "continue",
        summary: `Started "${targetWf.name}" (run #${res.runId})`,
        output: { targetWorkflowId: targetWf.id, triggeredRunId: res.runId },
      };
    }

    case "send_whatsapp": {
      const text = renderWorkflowTemplate(step.config.message, evalCtx).trim();
      if (!text) return { kind: "continue", status: "skipped", summary: "Skipped: empty WhatsApp message" };
      if (contact.doNotContact && !transactional) {
        return { kind: "continue", status: "skipped", summary: "Skipped: contact is marked Do Not Contact" };
      }
      if (step.config.requireMarketingConsent && !contact.marketingConsent) {
        return { kind: "continue", status: "skipped", summary: "Skipped WhatsApp: contact has not consented to marketing" };
      }
      const apptStop = checkAppointmentCancelledOrNoShow(runCtx);
      if (apptStop) return apptStop;

      const respectStep = step.config.respectSendingHours ?? true;
      const sh = respectStep
        ? resolveEffectiveSendingWindow(tenantId, workflow.settings, "whatsapp")
        : { enforce: false, window: null, tz };
      const deferredTo = sh.enforce ? fitToWindow(now, "whatsapp", sh.window, sh.tz) : now;

      if (deferredTo > now && !dryRun) {
        return {
          kind: "wait",
          nextRunAt: deferredTo,
          resumeStepId: step.id,
          summary: `Deferred to sending hours (${formatInTz(deferredTo, sh.tz)})`,
        };
      }

      if (dryRun) {
        const to = contact.phone || (step.config.fallbackToEmail ? contact.email : null);
        const deferNote = deferredTo > now ? ` (would defer until ${formatInTz(deferredTo, sh.tz)})` : "";
        return {
          kind: "continue",
          summary: to
            ? `[Test] Would send WhatsApp to ${to}${deferNote}: "${text.slice(0, 90)}"`
            : "[Test] Would skip: no phone number",
          output: { to, body: text, channel: "whatsapp", deferredUntil: deferredTo > now ? deferredTo : null },
        };
      }

      const delivery = getAutomationDelivery();

      // If an earlier WhatsApp in this run was recipient-undeliverable, automatically route by email.
      if (runCtx.whatsappFallbackToEmail) {
        if (contact.email) {
          return sendEmailAction({
            tenantId,
            workflow,
            stepId: step.id,
            contact,
            subject: renderWorkflowTemplate(step.config.fallbackSubject || `Message from {{business_name}}`, evalCtx),
            body: text,
            requireMarketingConsent: Boolean(step.config.requireMarketingConsent),
            includeUnsubscribe: false,
            baseUrl,
            now,
            dryRun: false,
          });
        }
        return {
          kind: "continue",
          status: "skipped",
          summary: "Skipped WhatsApp: number marked undeliverable and no email on file",
        };
      }

      const canWhatsApp = Boolean(contact.phone) && delivery.isWhatsAppConnected(tenantId);

      if (canWhatsApp && contact.phone) {
        const recipient: WhatsAppRecipient =
          contact.contactType === "client" && contact.clientId != null
            ? { kind: "client", clientId: contact.clientId, phone: contact.phone }
            : contact.leadId != null
              ? { kind: "lead", leadId: contact.leadId, phone: contact.phone }
              : contact.clientId != null
                ? { kind: "client", clientId: contact.clientId, phone: contact.phone }
                : { kind: "number", phone: contact.phone };

        const waRes = await delivery.sendWhatsApp(tenantId, recipient, text);
        const error = waRes.ok ? null : waRes.error;
        const providerMessageId = waRes.ok ? waRes.providerMessageId : null;

        logAutomationMessage({
          workflow,
          stepId: step.id,
          channel: "whatsapp",
          subject: null,
          sentTo: contact.phone,
          body: text,
          leadId: contact.leadId,
          clientId: contact.clientId,
          error,
          now,
        });

        if (waRes.ok) {
          return {
            kind: "continue",
            summary: `Sent WhatsApp to ${contact.phone}`,
            providerMessageId,
            output: {
              channel: "whatsapp",
              to: contact.phone,
              body: text,
              providerMessageId,
              fallbackSubject: renderWorkflowTemplate(step.config.fallbackSubject || `Message from {{business_name}}`, evalCtx),
            },
          };
        }

        let contextDirty = false;
        if (waRes.undeliverable) {
          runCtx.whatsappFallbackToEmail = true;
          const handled = new Set(runCtx.whatsappUndeliveredStepIds ?? []);
          handled.add(step.id);
          runCtx.whatsappUndeliveredStepIds = [...handled];
          contextDirty = true;
          if (contact.leadId != null && runId != null) {
            await applyLeadUndeliveredMoveAndNote({
              runId,
              workflowName: workflow.name,
              leadId: contact.leadId,
              hasEmail: Boolean(contact.email),
            });
          }
        }

        // Automatic WhatsApp-to-Email fallback whenever WhatsApp fails and the contact has an email.
        if (contact.email) {
          const emailOutcome = await sendEmailAction({
            tenantId,
            workflow,
            stepId: step.id,
            contact,
            subject: renderWorkflowTemplate(step.config.fallbackSubject || `Message from {{business_name}}`, evalCtx),
            body: text,
            requireMarketingConsent: Boolean(step.config.requireMarketingConsent),
            includeUnsubscribe: false,
            baseUrl,
            now,
            dryRun: false,
          });
          if (emailOutcome.kind === "continue") {
            return {
              ...emailOutcome,
              contextDirty: contextDirty || emailOutcome.contextDirty,
              summary: `WhatsApp failed (${error}); ${emailOutcome.summary}`,
            };
          }
          return emailOutcome;
        }

        return {
          kind: "continue",
          status: "failed",
          error,
          contextDirty,
          summary: `WhatsApp failed: ${error}`,
          output: { channel: "whatsapp", to: contact.phone, body: text, undeliverable: waRes.undeliverable },
        };
      }

      // Automatic email fallback when WhatsApp is unavailable or the contact has no phone number.
      if (contact.email) {
        return sendEmailAction({
          tenantId,
          workflow,
          stepId: step.id,
          contact,
          subject: renderWorkflowTemplate(step.config.fallbackSubject || `Message from {{business_name}}`, evalCtx),
          body: text,
          requireMarketingConsent: Boolean(step.config.requireMarketingConsent),
          includeUnsubscribe: false,
          baseUrl,
          now,
          dryRun: false,
        });
      }

      const reason = !contact.phone ? "No phone number on contact" : "WhatsApp is not connected";
      return { kind: "continue", status: "skipped", summary: `Skipped WhatsApp: ${reason}` };
    }

    case "send_email": {
      const subject =
        renderWorkflowTemplate(step.config.subject, evalCtx).trim() || `Message from ${evalCtx.businessName || "us"}`;
      const body = renderWorkflowTemplate(step.config.body, evalCtx).trim();
      if (!body) return { kind: "continue", status: "skipped", summary: "Skipped: empty email body" };
      if (contact.doNotContact && !transactional) {
        return { kind: "continue", status: "skipped", summary: "Skipped: contact is marked Do Not Contact" };
      }
      const apptStop = checkAppointmentCancelledOrNoShow(runCtx);
      if (apptStop) return apptStop;

      const respectStep = Boolean(step.config.respectSendingHours);
      const sh = respectStep
        ? resolveEffectiveSendingWindow(tenantId, workflow.settings, "email")
        : { enforce: false, window: null, tz };
      const deferredTo = sh.enforce ? fitToWindow(now, "email", sh.window, sh.tz) : now;

      if (deferredTo > now && !dryRun) {
        return {
          kind: "wait",
          nextRunAt: deferredTo,
          resumeStepId: step.id,
          summary: `Deferred email to sending hours (${formatInTz(deferredTo, sh.tz)})`,
        };
      }

      return sendEmailAction({
        tenantId,
        workflow,
        stepId: step.id,
        contact,
        subject,
        body,
        requireMarketingConsent: Boolean(step.config.requireMarketingConsent),
        includeUnsubscribe: Boolean(step.config.includeUnsubscribe),
        baseUrl,
        now,
        dryRun,
        deferredUntil: deferredTo > now ? deferredTo : null,
        tz: sh.tz,
      });
    }

    case "send_client_chat": {
      const text = renderWorkflowTemplate(step.config.message, evalCtx).trim();
      if (!text) return { kind: "continue", status: "skipped", summary: "Skipped: empty client chat message" };
      const clientId = resolveClientIdForContact(contact);
      if (clientId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: contact is not linked to a client" };
      }
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would send client app chat: "${text.slice(0, 90)}"`,
          output: { channel: "chat", clientId, body: text },
        };
      }
      const msg = addClientMessage({
        clientId,
        direction: "outbound",
        channel: "manual",
        content: text,
        status: "sent",
        sentAt: new Date(now),
      });
      logAutomationMessage({
        workflow,
        stepId: step.id,
        channel: "chat",
        subject: null,
        sentTo: contact.fullName || `Client #${clientId}`,
        body: text,
        leadId: contact.leadId,
        clientId,
        error: null,
        now,
      });
      return {
        kind: "continue",
        summary: `Sent client app chat message`,
        output: { channel: "chat", clientId, messageId: msg.id, body: text },
      };
    }

    case "send_client_push": {
      const title = renderWorkflowTemplate(step.config.title, evalCtx).trim() || evalCtx.businessName || "Update";
      const body = renderWorkflowTemplate(step.config.body, evalCtx).trim();
      const url = renderWorkflowTemplate(step.config.url || "/app", evalCtx).trim() || "/app";
      if (!body) return { kind: "continue", status: "skipped", summary: "Skipped: empty push notification body" };
      const clientId = resolveClientIdForContact(contact);
      if (clientId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped push: contact is not linked to a client" };
      }
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would send mobile push "${title}": "${body.slice(0, 80)}"`,
          output: { channel: "push", clientId, title, body, url },
        };
      }
      if (!isPushConfigured()) {
        return { kind: "continue", status: "skipped", summary: "Skipped push: Web Push is not configured" };
      }
      const dedupeKey = runId != null ? `wf:${workflow.id}:${runId}:${step.id}` : undefined;
      const reached = await sendToClient(clientId, { title, body, url }, dedupeKey);
      if (reached === 0) {
        return {
          kind: "continue",
          status: "skipped",
          summary: "Skipped push: client has no registered devices",
          output: { channel: "push", clientId, title, body, url, devicesReached: 0 },
        };
      }
      logAutomationMessage({
        workflow,
        stepId: step.id,
        channel: "push",
        subject: title,
        sentTo: contact.fullName || `Client #${clientId}`,
        body,
        leadId: contact.leadId,
        clientId,
        error: null,
        now,
      });
      return {
        kind: "continue",
        summary: `Sent mobile push to ${reached} device(s)`,
        output: { channel: "push", clientId, title, body, url, devicesReached: reached },
      };
    }

    case "notify_staff": {
      const title = renderWorkflowTemplate(step.config.title, evalCtx).trim() || `Workflow: ${workflow.name}`;
      const body = renderWorkflowTemplate(step.config.body, evalCtx).trim();
      if (dryRun) {
        return { kind: "continue", summary: `[Test] Would notify staff: "${title}"`, output: { title, body } };
      }

      const href =
        contact.leadId != null
          ? `/leads/${contact.leadId}`
          : contact.clientId != null
            ? `/clients/${contact.clientId}`
            : `/automations/${workflow.id}`;
      let targetUserIds: number[] = [];
      if (step.config.userId != null) {
        const activeMember = controlDb
          .select({ userId: schema.memberships.userId })
          .from(schema.memberships)
          .innerJoin(schema.users, eq(schema.memberships.userId, schema.users.id))
          .where(
            and(
              eq(schema.memberships.tenantId, tenantId),
              eq(schema.memberships.userId, step.config.userId),
              eq(schema.memberships.isActive, true),
              eq(schema.users.isActive, true),
            ),
          )
          .get();
        if (activeMember) targetUserIds = [activeMember.userId];
      } else {
        const admins = controlDb
          .select({ userId: schema.memberships.userId })
          .from(schema.memberships)
          .innerJoin(schema.users, eq(schema.memberships.userId, schema.users.id))
          .where(
            and(
              eq(schema.memberships.tenantId, tenantId),
              eq(schema.memberships.role, "admin"),
              eq(schema.memberships.isActive, true),
              eq(schema.users.isActive, true),
            ),
          )
          .all();
        targetUserIds = admins.map((a) => a.userId);
      }

      for (const uid of targetUserIds) {
        notifyUser(uid, { kind: "lead", title, body, href, key: `wf:${workflow.id}:${step.id}:${now}:${uid}` });
      }

      let waError: string | null = null;
      if (step.config.alsoSendWhatsApp) {
        const to = getLeadFlowSettingsForTenant(tenantId).alertWhatsAppTo;
        const delivery = getAutomationDelivery();
        if (to && delivery.isWhatsAppConnected(tenantId)) {
          const waRes = await delivery.sendWhatsApp(tenantId, { kind: "number", phone: to }, `${title}\n${body}`.trim());
          if (!waRes.ok) waError = waRes.error;
        }
      }

      if (waError) {
        return {
          kind: "continue",
          status: "failed",
          error: waError,
          summary: `Notified ${targetUserIds.length} in-app, but staff WhatsApp failed: ${waError}`,
          output: { title, body, notifiedUserIds: targetUserIds, waError },
        };
      }

      return {
        kind: "continue",
        summary: `Notified ${targetUserIds.length} team member(s): ${title}`,
        output: { title, body, notifiedUserIds: targetUserIds },
      };
    }

    case "move_lead_stage": {
      if (!step.config.stageRef) return { kind: "continue", status: "skipped", summary: "No target stage configured" };
      if (contact.leadId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: run is not attached to a lead" };
      }
      const lead = db
        .select({ pipelineId: schema.leads.pipelineId, stageId: schema.leads.stageId })
        .from(schema.leads)
        .where(eq(schema.leads.id, contact.leadId))
        .get();
      if (!lead) return { kind: "continue", status: "skipped", summary: "Lead no longer exists" };
      const { listStages } = await import("@/lib/pipeline/stageRepo");
      const target = resolveColumn(step.config.stageRef, listStages(lead.pipelineId));
      if (!target) return { kind: "continue", status: "skipped", summary: `Stage not found (${step.config.stageRef})` };

      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would move lead to "${target.name}"`,
          virtualMutation: (c, ctx) => {
            c.leadStage = target.name;
            c.leadStageKey = target.systemKey ?? target.role ?? null;
            ctx.leadStage = target.name;
            ctx.leadStageKey = target.systemKey ?? target.role ?? null;
          },
        };
      }

      if (lead.stageId !== target.id) {
        const { writeStageId } = await import("@/lib/pipeline/stage");
        runAtWorkflowDepth(depth, () => {
          writeStageId(contact.leadId!, target.id, `Moved to ${target.name} by workflow "${workflow.name}"`, "automation", {
            reason: `workflow: ${workflow.name}`,
            detail: `Triggered by automation "${workflow.name}" (Move lead stage step).`,
            source: "workflow",
          });
        });
      }
      return { kind: "continue", summary: `Moved lead to "${target.name}"`, output: { stageId: target.id, stageName: target.name } };
    }

    case "assign_staff_owner": {
      if (contact.leadId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: run is not attached to a lead" };
      }
      const activeMembers = controlDb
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
        .all();
      const memberById = new Map(activeMembers.map((m) => [m.id, m]));

      let chosen: { id: number; name: string | null; email: string } | undefined;
      if (step.config.mode === "round_robin") {
        const pool = (step.config.userIds ?? []).filter((uid) => memberById.has(uid));
        if (pool.length === 0) {
          return { kind: "continue", status: "skipped", summary: "Skipped: no active staff in round-robin pool" };
        }
        const rrKey = `wf_rr_${workflow.id}_${step.id}`;
        const curIdx = Number(readKey<number>(rrKey, 0)) || 0;
        const chosenId = pool[curIdx % pool.length];
        chosen = memberById.get(chosenId);
        if (!dryRun) {
          setKey(rrKey, (curIdx + 1) % pool.length);
        }
      } else {
        if (step.config.userId == null) {
          return { kind: "continue", status: "skipped", summary: "Skipped: no staff member selected" };
        }
        chosen = memberById.get(step.config.userId);
        if (!chosen) {
          return { kind: "continue", status: "skipped", summary: "Skipped: selected staff member is inactive or missing" };
        }
      }

      if (!chosen) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no eligible staff member" };
      }
      const chosenName = chosen.name?.trim() || chosen.email;
      const chosenEmail = chosen.email;
      const chosenId = chosen.id;

      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would assign lead to ${chosenName}`,
          output: { assignedUserId: chosenId, assignedStaffName: chosenName },
          virtualMutation: (c, ctx) => {
            c.assignedStaffId = chosenId;
            c.assignedStaffName = chosenName;
            c.assignedStaffEmail = chosenEmail;
            ctx.assignedStaffId = chosenId;
            ctx.assignedStaffName = chosenName;
            ctx.assignedStaffEmail = chosenEmail;
          },
        };
      }

      db.update(schema.leads)
        .set({ assignedUserId: chosenId, updatedAt: new Date(now) })
        .where(eq(schema.leads.id, contact.leadId))
        .run();

      return {
        kind: "continue",
        summary: `Assigned lead to ${chosenName}`,
        output: { assignedUserId: chosenId, assignedStaffName: chosenName },
      };
    }

    case "create_task": {
      const title = renderWorkflowTemplate(step.config.title, evalCtx).trim() || `Follow up: ${contact.fullName || "contact"}`;
      const description = renderWorkflowTemplate(step.config.description ?? "", evalCtx).trim();
      const dueDate = step.config.dueInDays != null ? addDaysYmdInTz(now, Number(step.config.dueInDays) || 0, tz) : null;
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would create ${step.config.priority} task: "${title}"${dueDate ? ` (due ${dueDate})` : ""}`,
          output: { title, description, priority: step.config.priority, dueDate },
        };
      }
      const admin = controlDb
        .select({ userId: schema.memberships.userId, name: schema.users.name })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.memberships.userId, schema.users.id))
        .where(
          and(
            eq(schema.memberships.tenantId, tenantId),
            eq(schema.memberships.isActive, true),
            eq(schema.users.isActive, true),
          ),
        )
        .limit(1)
        .get();

      const task = createTaskForTenant({
        tenantId,
        title,
        description,
        priority: step.config.priority || "medium",
        dueDate,
        assigneeUserId: step.config.assigneeUserId ?? null,
        tags: step.config.tags ?? [],
        createdByUserId: admin?.userId ?? 0,
        createdByName: `Workflow: ${workflow.name}`,
      });
      return { kind: "continue", summary: `Created task #${task.id}: "${task.title}"`, output: { taskId: task.id } };
    }

    case "add_tag": {
      const rawTag = renderWorkflowTemplate(step.config.tag, evalCtx).trim();
      const slug = slugifyTag(rawTag);
      if (!slug) return { kind: "continue", status: "skipped", summary: "Skipped: empty tag" };
      const ownerType =
        contact.contactType === "client" && contact.clientId != null
          ? "client"
          : contact.leadId != null
            ? "lead"
            : contact.clientId != null
              ? "client"
              : null;
      const ownerId = ownerType === "client" ? contact.clientId : contact.leadId;
      if (!ownerType || ownerId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no lead or client to tag" };
      }
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would add tag "${rawTag}"`,
          virtualMutation: (c, ctx) => {
            const lower = slug.toLowerCase();
            if (!c.tags.includes(lower)) c.tags.push(lower);
            if (!c.tags.includes(rawTag.toLowerCase())) c.tags.push(rawTag.toLowerCase());
            ctx.tags = [...c.tags];
          },
        };
      }
      let tagRow = db.select().from(schema.tags).where(eq(schema.tags.slug, slug)).get();
      if (!tagRow) {
        tagRow = db.insert(schema.tags).values({ label: rawTag.slice(0, 48), slug, isCore: false }).returning().get();
      }
      const exists = db
        .select({ id: schema.conversationTags.id })
        .from(schema.conversationTags)
        .where(
          and(
            eq(schema.conversationTags.ownerType, ownerType),
            eq(schema.conversationTags.ownerId, ownerId),
            eq(schema.conversationTags.tagId, tagRow.id),
          ),
        )
        .get();
      if (!exists) {
        db.insert(schema.conversationTags)
          .values({ ownerType, ownerId, tagId: tagRow.id, addedBy: "user" })
          .run();
        const { emitWorkflowEvent } = await import("./events");
        void runAtWorkflowDepth(depth, () =>
          emitWorkflowEvent({
            type: "lead.tag_added",
            leadId: contact.leadId,
            clientId: contact.clientId,
            tagSlug: slug,
          }),
        );
      }
      return { kind: "continue", summary: `Added tag "${tagRow.label}"`, output: { tag: slug } };
    }

    case "remove_tag": {
      const slug = slugifyTag(renderWorkflowTemplate(step.config.tag, evalCtx));
      if (!slug) return { kind: "continue", status: "skipped", summary: "Skipped: empty tag" };
      const ownerType =
        contact.contactType === "client" && contact.clientId != null
          ? "client"
          : contact.leadId != null
            ? "lead"
            : contact.clientId != null
              ? "client"
              : null;
      const ownerId = ownerType === "client" ? contact.clientId : contact.leadId;
      if (!ownerType || ownerId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no lead or client" };
      }
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would remove tag "${slug}"`,
          virtualMutation: (c, ctx) => {
            c.tags = c.tags.filter((t) => t !== slug);
            ctx.tags = [...c.tags];
          },
        };
      }
      const tagRow = db.select({ id: schema.tags.id }).from(schema.tags).where(eq(schema.tags.slug, slug)).get();
      if (tagRow) {
        db.delete(schema.conversationTags)
          .where(
            and(
              eq(schema.conversationTags.ownerType, ownerType),
              eq(schema.conversationTags.ownerId, ownerId),
              eq(schema.conversationTags.tagId, tagRow.id),
            ),
          )
          .run();
      }
      return { kind: "continue", summary: `Removed tag "${slug}"`, output: { tag: slug } };
    }

    case "create_or_update_lead": {
      const firstName = renderWorkflowTemplate(step.config.firstName ?? "", evalCtx).trim() || undefined;
      const lastName = renderWorkflowTemplate(step.config.lastName ?? "", evalCtx).trim() || undefined;
      const email = renderWorkflowTemplate(step.config.email ?? "", evalCtx).trim() || undefined;
      const phone = renderWorkflowTemplate(step.config.phone ?? "", evalCtx).trim() || undefined;
      const therapyInterest = renderWorkflowTemplate(step.config.therapyInterest ?? "", evalCtx).trim() || undefined;
      const source = renderWorkflowTemplate(step.config.source ?? "webhook", evalCtx).trim() || "webhook";
      const campaign = renderWorkflowTemplate(step.config.campaign ?? "", evalCtx).trim() || undefined;
      const notes = renderWorkflowTemplate(step.config.notes ?? "", evalCtx).trim() || undefined;

      if (!firstName && !lastName && !email && !phone) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no name, email, or phone to create lead" };
      }
      if (dryRun) {
        const nextFullName = [firstName ?? contact.firstName, lastName ?? contact.lastName].filter(Boolean).join(" ").trim() || email || phone || null;
        return {
          kind: "continue",
          summary: `[Test] Would create/update lead: ${nextFullName}`,
          output: { firstName, lastName, email, phone, source, campaign, therapyInterest },
          virtualMutation: (c, ctx) => {
            if (firstName) { c.firstName = firstName; ctx.firstName = firstName; }
            if (lastName) { c.lastName = lastName; ctx.lastName = lastName; }
            if (nextFullName) { c.fullName = nextFullName; ctx.fullName = nextFullName; }
            if (email) { c.email = email; ctx.email = email; }
            if (phone) { c.phone = phone; ctx.phone = phone; }
            if (therapyInterest) { c.therapyInterest = therapyInterest; ctx.therapyInterest = therapyInterest; }
            if (source) { c.leadSource = source; ctx.leadSource = source; }
            if (campaign) { c.leadCampaign = campaign; ctx.leadCampaign = campaign; }
            c.contactType = "lead";
            ctx.contactType = "lead";
          },
        };
      }
      const { upsertLead } = await import("@/lib/leads");
      const res = runAtWorkflowDepth(depth, () =>
        upsertLead({
          source,
          firstName,
          lastName,
          email,
          phone,
          therapyInterest,
          campaign,
          notes,
          actor: "automation",
        }),
      );
      return {
        kind: "continue",
        summary: `${res.created ? "Created" : "Updated"} lead #${res.lead.id}`,
        output: { leadId: res.lead.id, created: res.created },
        mutateLeadId: res.lead.id,
        mutateContact: {
          name: [res.lead.firstName, res.lead.lastName].filter(Boolean).join(" ").trim() || res.lead.email || res.lead.phone,
          email: res.lead.email,
          phone: res.lead.phone,
        },
      };
    }

    case "update_lead_field": {
      if (contact.leadId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: run is not attached to a lead" };
      }
      const val = renderWorkflowTemplate(step.config.value, evalCtx).trim();
      const truthy = val === "true" || val === "1" || val.toLowerCase() === "yes";
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would update ${step.config.field} to "${val}"`,
          virtualMutation: (c, ctx) => {
            if (step.config.field === "therapy_interest") {
              c.therapyInterest = val;
              ctx.therapyInterest = val;
            } else if (step.config.field === "do_not_contact") {
              c.doNotContact = truthy;
            } else if (step.config.field === "source") {
              c.leadSource = val;
              ctx.leadSource = val;
            } else if (step.config.field === "campaign") {
              c.leadCampaign = val;
              ctx.leadCampaign = val;
            } else if (step.config.field === "marketing_consent") {
              c.marketingConsent = truthy;
              ctx.marketingConsent = truthy;
            }
          },
        };
      }
      const lead = db.select({ notes: schema.leads.notes }).from(schema.leads).where(eq(schema.leads.id, contact.leadId)).get();
      if (!lead) return { kind: "continue", status: "skipped", summary: "Lead not found" };

      switch (step.config.field) {
        case "therapy_interest":
          db.update(schema.leads).set({ therapyInterest: val, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
          break;
        case "do_not_contact":
          db.update(schema.leads).set({ doNotContact: truthy, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
          break;
        case "do_not_call":
          db.update(schema.leads).set({ doNotCall: truthy, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
          break;
        case "source":
          db.update(schema.leads).set({ source: val || "manual", updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
          break;
        case "campaign":
          db.update(schema.leads).set({ campaign: val || null, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
          break;
        case "marketing_consent": {
          const res = setLeadMarketingConsent(contact.leadId, truthy, "api");
          if (!res.ok) {
            return { kind: "continue", status: "skipped", summary: `Marketing consent unchanged: ${res.error}` };
          }
          break;
        }
        case "notes_append":
        default: {
          const merged = [lead.notes?.trim(), val].filter(Boolean).join("\n");
          db.update(schema.leads).set({ notes: merged, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
          break;
        }
      }
      return { kind: "continue", summary: `Updated lead ${step.config.field.replace(/_/g, " ")}`, output: { field: step.config.field, value: val } };
    }

    case "update_custom_field": {
      const fieldKey = (step.config.fieldKey ?? "").trim();
      if (!fieldKey) return { kind: "continue", status: "skipped", summary: "Skipped: no custom field specified" };
      const val = renderWorkflowTemplate(step.config.value ?? "", evalCtx).trim();
      const entityType =
        contact.contactType === "client" && contact.clientId != null
          ? ("client" as const)
          : contact.leadId != null
            ? ("lead" as const)
            : contact.clientId != null
              ? ("client" as const)
              : null;
      const entityId = entityType === "client" ? contact.clientId : contact.leadId;
      if (!entityType || entityId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no lead or client attached" };
      }
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would set custom.${fieldKey} = "${val}"`,
          output: { entityType, entityId, fieldKey, value: val },
          virtualMutation: (c, ctx) => {
            c.custom[fieldKey] = val;
            ctx.custom = { ...(ctx.custom ?? {}), [fieldKey]: val };
          },
        };
      }
      saveEntityCustomFields(entityType, entityId, [{ keyOrLabel: fieldKey, value: val }], "manual");
      return {
        kind: "continue",
        summary: `Updated custom field "${fieldKey}"`,
        output: { entityType, entityId, fieldKey, value: val },
      };
    }

    case "send_webhook": {
      const url = renderWorkflowTemplate(step.config.url, evalCtx).trim();
      if (!url) return { kind: "continue", status: "skipped", summary: "Skipped: webhook URL is empty" };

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
          workflowId: workflow.id,
          workflowName: workflow.name,
          runId,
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
            therapyInterest: contact.therapyInterest,
            source: contact.leadSource,
            campaign: contact.leadCampaign,
            stage: contact.leadStage,
            assignedStaffId: contact.assignedStaffId,
            tags: contact.tags,
            custom: contact.custom,
          },
          eventData: {
            offerName: evalCtx.offerName ?? null,
            amount: evalCtx.amount ?? null,
            treatment: evalCtx.treatment ?? null,
            appointmentDay: evalCtx.appointmentDay ?? null,
            appointmentTime: evalCtx.appointmentTime ?? null,
            depositLine: evalCtx.depositLine || null,
            replyText: evalCtx.replyText ?? null,
            replyChannel: evalCtx.replyChannel ?? null,
            formSlug: evalCtx.formSlug ?? null,
            className: evalCtx.className ?? null,
            membershipName: evalCtx.membershipName ?? null,
            webhook: runCtx.webhook ?? null,
          },
        };
      }

      if (dryRun) {
        return { kind: "continue", summary: `[Test] Would ${step.config.method || "POST"} JSON to ${url}`, output: { url, payload } };
      }

      const headers = (step.config.headers ?? []).map((h) => ({
        key: h.key,
        value: renderWorkflowTemplate(h.value, evalCtx),
      }));

      const res = await postOutboundWebhook({
        url,
        method: step.config.method,
        headers,
        payload,
        signingSecret: step.config.signingSecret ?? null,
        workflowDepth: depth,
      });
      if (!res.ok) {
        return {
          kind: "continue",
          status: "failed",
          error: res.error,
          summary: `Webhook failed: ${res.error}`,
          output: { statusCode: res.statusCode, snippet: res.responseSnippet, attempts: res.attempts },
        };
      }
      return {
        kind: "continue",
        summary: `Webhook delivered (HTTP ${res.statusCode})`,
        output: { statusCode: res.statusCode, snippet: res.responseSnippet, attempts: res.attempts },
      };
    }
  }
}

async function sendEmailAction(args: {
  tenantId: number;
  workflow: WorkflowDefinition;
  stepId: string;
  contact: LoadedContact;
  subject: string;
  body: string;
  requireMarketingConsent: boolean;
  includeUnsubscribe: boolean;
  baseUrl: string;
  now: number;
  dryRun: boolean;
  deferredUntil?: number | null;
  tz?: string;
}): Promise<StepOutcome> {
  const { tenantId, workflow, stepId, contact, subject, body, requireMarketingConsent, includeUnsubscribe, baseUrl, now, dryRun, deferredUntil, tz } = args;
  if (!contact.email) {
    return { kind: "continue", status: "skipped", summary: "Skipped email: no email address on contact" };
  }
  if (requireMarketingConsent && !contact.marketingConsent) {
    return { kind: "continue", status: "skipped", summary: "Skipped email: contact has not consented to marketing" };
  }
  if (isEmailSuppressed(contact.email)) {
    return { kind: "continue", status: "skipped", summary: "Skipped email: address is unsubscribed or suppressed" };
  }
  if (dryRun) {
    const deferNote = deferredUntil && deferredUntil > now && tz ? ` (would defer until ${formatInTz(deferredUntil, tz)})` : "";
    return {
      kind: "continue",
      summary: `[Test] Would send email to ${contact.email}${deferNote}: "${subject}"`,
      output: { channel: "email", to: contact.email, subject, body, deferredUntil: deferredUntil ?? null },
    };
  }
  if (isStopped("email")) {
    return { kind: "continue", status: "skipped", summary: "Held: platform email sending switch is paused" };
  }

  const profile = getBusinessProfileForTenant(tenantId);
  const accent = getThemeForTenant(tenantId).accent;
  let bodyHtml = textToParagraphs(body);
  let text = body;

  if (includeUnsubscribe) {
    try {
      const url = unsubscribeUrl(db, tenantId, baseUrl, {
        email: contact.email,
        firstName: contact.firstName,
        lastName: contact.lastName,
        phone: contact.phone,
      });
      bodyHtml += `<p style="margin:20px 0 0;font-size:12px;color:#9ca3af;">Don't want these emails? <a href="${escapeHtml(url)}" style="color:#9ca3af;">Unsubscribe</a>.</p>`;
      text += `\n\nUnsubscribe: ${url}`;
    } catch {
      // keep sending without failing if signing key missing in scratch env
    }
  }

  const html = renderEmailShell({
    businessName: profile.businessName,
    accent,
    bodyHtml,
    footer: `Sent by ${profile.businessName}.`,
  });

  let error: string | null = null;
  try {
    const res = await getAutomationDelivery().sendEmail(tenantId, { to: contact.email, subject, html, text });
    if (!res.ok) error = ("error" in res && typeof res.error === "string" && res.error) || "Email send failed";
  } catch (err) {
    error = err instanceof Error ? err.message : "Email send failed";
  }

  logAutomationMessage({
    workflow,
    stepId,
    channel: "email",
    subject,
    sentTo: contact.email,
    body,
    leadId: contact.leadId,
    clientId: contact.clientId,
    error,
    now,
  });

  if (error) {
    return {
      kind: "continue",
      status: "failed",
      error,
      summary: `Email failed: ${error}`,
      output: { channel: "email", to: contact.email, subject, body },
    };
  }
  return {
    kind: "continue",
    summary: `Sent email to ${contact.email}`,
    output: { channel: "email", to: contact.email, subject, body },
  };
}

async function driveRunFromStep(args: {
  tenantId: number;
  workflow: WorkflowDefinition;
  runId: number;
  startStepId: string | null;
  now: number;
  baseUrl: string;
}): Promise<void> {
  const { tenantId, workflow, runId, now, baseUrl } = args;

  let currentStepId = args.startStepId;
  let stepsExecuted = 0;

  while (currentStepId && currentStepId !== FINISH_SENTINEL && stepsExecuted < MAX_STEPS_PER_TICK) {
    const run = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, runId)).get();
    if (!run || (run.status !== "active" && run.status !== "waiting")) return;

    const step = findStepById(workflow.steps, currentStepId);
    if (!step) {
      const msg = `Step "${currentStepId}" was deleted from workflow`;
      insertStepLog({
        runId,
        workflowId: workflow.id,
        step: { id: currentStepId, type: "unknown", label: "Deleted step" },
        status: "failed",
        summary: msg,
        error: msg,
        now,
      });
      db.update(schema.workflowRuns)
        .set({ status: "failed", error: msg, currentStepId, nextRunAt: null, claimedAt: null, endedAt: now })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
      return;
    }

    if (step.disabled) {
      insertStepLog({
        runId,
        workflowId: workflow.id,
        step,
        status: "skipped",
        summary: "Skipped (step muted)",
        now,
      });
      stepsExecuted++;
      currentStepId = findNextStepAfter(workflow.steps, step.id)?.id ?? null;
      continue;
    }

    let runCtx: WorkflowRunContextData = {};
    try {
      runCtx = JSON.parse(run.contextJson || "{}") as WorkflowRunContextData;
    } catch {
      runCtx = {};
    }

    // If resumed from a before_event delay after the event already happened, skip the stale reminder
    if (runCtx.pendingNotAfter && runCtx.pendingNotAfter.stepId === step.id) {
      const notAfter = runCtx.pendingNotAfter.notAfter;
      runCtx.pendingNotAfter = null;
      db.update(schema.workflowRuns)
        .set({ contextJson: JSON.stringify(runCtx) })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
      if (now >= notAfter) {
        insertStepLog({
          runId,
          workflowId: workflow.id,
          step,
          status: "skipped",
          summary: "Skipped: event time already passed",
          now,
        });
        stepsExecuted++;
        currentStepId = findNextStepAfter(workflow.steps, step.id)?.id ?? null;
        continue;
      }
    }

    const { contact, evalCtx } = loadWorkflowContactContext(
      tenantId,
      {
        contactType: run.contactType,
        leadId: run.leadId ?? null,
        clientId: run.clientId ?? null,
        contactName: run.contactName,
        contactEmail: run.contactEmail,
        contactPhone: run.contactPhone,
      },
      runCtx,
      { now, workflow, runId, triggerEvent: run.triggerEvent },
    );

    const outcome = await executeSingleStep({
      tenantId,
      workflow,
      runId,
      step,
      contact,
      evalCtx,
      runCtx,
      now,
      baseUrl,
      dryRun: false,
    });

    stepsExecuted++;

    if (outcome.kind === "wait") {
      insertStepLog({ runId, workflowId: workflow.id, step, status: "waiting", summary: outcome.summary, now });
      if (outcome.notAfter != null) {
        runCtx.pendingNotAfter = { stepId: outcome.resumeStepId, notAfter: outcome.notAfter };
      }
      db.update(schema.workflowRuns)
        .set({
          status: "waiting",
          currentStepId: outcome.resumeStepId,
          nextRunAt: outcome.nextRunAt,
          claimedAt: null,
          contextJson: JSON.stringify(runCtx),
        })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
      return;
    }

    if (outcome.kind === "skip_next") {
      insertStepLog({ runId, workflowId: workflow.id, step, status: "skipped", summary: outcome.summary, now });
      if (outcome.skipStep) {
        insertStepLog({
          runId,
          workflowId: workflow.id,
          step: outcome.skipStep,
          status: "skipped",
          summary: "Skipped: before-event reminder window already passed",
          now,
        });
        currentStepId = findNextStepAfter(workflow.steps, outcome.skipStep.id)?.id ?? null;
      } else {
        currentStepId = findNextStepAfter(workflow.steps, step.id)?.id ?? null;
      }
      continue;
    }

    if (outcome.kind === "stop") {
      insertStepLog({ runId, workflowId: workflow.id, step, status: "skipped", summary: outcome.summary, now });
      db.update(schema.workflowRuns)
        .set({
          status: "stopped",
          stopReason: outcome.reason,
          currentStepId: null,
          nextRunAt: null,
          claimedAt: null,
          endedAt: now,
        })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
      return;
    }

    if (outcome.kind === "branch") {
      insertStepLog({ runId, workflowId: workflow.id, step, status: "ok", summary: outcome.summary, now });
      currentStepId = outcome.firstStep ? outcome.firstStep.id : (findNextStepAfter(workflow.steps, step.id)?.id ?? null);
      continue;
    }

    if (outcome.status === "failed") {
      const retryPolicy = step.retryPolicy;
      const curRetries = run.retryCount ?? 0;
      if (retryPolicy && retryPolicy.maxAttempts > 1 && curRetries + 1 < retryPolicy.maxAttempts) {
        const nextRetry = curRetries + 1;
        const backoffSec = Math.max(5, Number(retryPolicy.backoffSeconds) || 30);
        const retryAt = now + backoffSec * 1000 * Math.pow(2, curRetries);
        insertStepLog({
          runId,
          workflowId: workflow.id,
          step,
          status: "failed",
          summary: `${outcome.summary} (retry ${nextRetry}/${retryPolicy.maxAttempts - 1} scheduled)`,
          output: outcome.output,
          error: outcome.error ?? null,
          now,
        });
        db.update(schema.workflowRuns)
          .set({
            status: "waiting",
            currentStepId: step.id,
            nextRunAt: retryAt,
            retryCount: nextRetry,
            error: (outcome.error ?? outcome.summary).slice(0, 500),
            claimedAt: null,
          })
          .where(eq(schema.workflowRuns.id, runId))
          .run();
        return;
      }

      insertStepLog({
        runId,
        workflowId: workflow.id,
        step,
        status: "failed",
        summary: outcome.summary,
        output: outcome.output,
        error: outcome.error ?? null,
        now,
      });

      const errMsg = (outcome.error ?? outcome.summary).slice(0, 500);
      if ((step.onError ?? "stop") === "stop") {
        db.update(schema.workflowRuns)
          .set({
            status: "failed",
            currentStepId: step.id,
            error: errMsg,
            nextRunAt: null,
            claimedAt: null,
            endedAt: now,
          })
          .where(eq(schema.workflowRuns.id, runId))
          .run();
        return;
      }
    } else {
      insertStepLog({
        runId,
        workflowId: workflow.id,
        step,
        status: outcome.status ?? "ok",
        summary: outcome.summary,
        output: outcome.output,
        error: outcome.error ?? null,
        providerMessageId: outcome.providerMessageId ?? null,
        now,
      });
      if ((run.retryCount ?? 0) > 0) {
        db.update(schema.workflowRuns).set({ retryCount: 0, error: null }).where(eq(schema.workflowRuns.id, runId)).run();
      }
    }

    if (outcome.contextDirty) {
      db.update(schema.workflowRuns)
        .set({ contextJson: JSON.stringify(runCtx) })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
    }

    if (outcome.mutateLeadId != null) {
      db.update(schema.workflowRuns)
        .set({
          contactType: "lead",
          leadId: outcome.mutateLeadId,
          contactName: outcome.mutateContact?.name ?? run.contactName,
          contactEmail: outcome.mutateContact?.email ?? run.contactEmail,
          contactPhone: outcome.mutateContact?.phone ?? run.contactPhone,
        })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
    }

    const next = findNextStepAfter(workflow.steps, step.id);
    currentStepId = next?.id ?? null;
  }

  // If we hit MAX_STEPS_PER_TICK with more steps left, yield back to waiting instead of truncating!
  if (currentStepId && currentStepId !== FINISH_SENTINEL && stepsExecuted >= MAX_STEPS_PER_TICK) {
    db.update(schema.workflowRuns)
      .set({
        status: "waiting",
        currentStepId,
        nextRunAt: now + 1000,
        claimedAt: null,
      })
      .where(and(eq(schema.workflowRuns.id, runId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
      .run();
    return;
  }

  db.update(schema.workflowRuns)
    .set({ status: "finished", currentStepId: null, nextRunAt: null, claimedAt: null, endedAt: now })
    .where(and(eq(schema.workflowRuns.id, runId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
    .run();
}

export async function startWorkflowRun(
  workflow: WorkflowDefinition,
  input: StartRunInput,
): Promise<{ runId: number | null; skipped: string | null }> {
  const tenantId = flowTenant()?.id ?? null;
  if (!tenantId) return { runId: null, skipped: "no tenant" };
  const now = input.now ?? automationNow();
  const depth = input.context?.depth ?? currentWorkflowDepth();
  if (depth >= MAX_WORKFLOW_DEPTH) {
    return { runId: null, skipped: "max workflow recursion depth reached" };
  }

  const entityKey =
    input.entityKey?.trim() ||
    (input.context?.appointmentId != null ? `appointment:${input.context.appointmentId}` : null);

  const runCtx: WorkflowRunContextData = { ...(input.context ?? {}), depth };
  const { contact, evalCtx } = loadWorkflowContactContext(
    tenantId,
    {
      contactType: input.contactType,
      leadId: input.leadId ?? null,
      clientId: input.clientId ?? null,
      contactName: input.contactName,
      contactEmail: input.contactEmail,
      contactPhone: input.contactPhone,
    },
    runCtx,
    { now, workflow, triggerEvent: input.triggerEvent },
  );

  // Respect Do Not Contact on non-transactional lead workflows
  if (contact.doNotContact && input.contactType === "lead" && !isTransactionalTrigger(workflow.triggerType)) {
    return { runId: null, skipped: "do not contact" };
  }

  // Evaluate trigger-level entry & exclusion conditions BEFORE altering existing runs
  if (!input.ignoreEntryConditions) {
    const entry = workflow.triggerConfig.entryConditions;
    if (entry && entry.conditions.length > 0 && !evaluateConditions(entry.match, entry.conditions, evalCtx)) {
      return { runId: null, skipped: "entry conditions not met" };
    }
    const exclude = workflow.triggerConfig.excludeConditions;
    if (exclude && exclude.conditions.length > 0 && evaluateConditions(exclude.match, exclude.conditions, evalCtx)) {
      return { runId: null, skipped: "excluded by trigger filter" };
    }
  }

  // Build scope condition for re-entry: entity-scoped if entityKey present, else match leadId OR clientId
  const scopeCond = entityKey
    ? eq(schema.workflowRuns.entityKey, entityKey)
    : input.leadId != null && input.clientId != null
      ? or(eq(schema.workflowRuns.leadId, input.leadId), eq(schema.workflowRuns.clientId, input.clientId))
      : input.leadId != null
        ? eq(schema.workflowRuns.leadId, input.leadId)
        : input.clientId != null
          ? eq(schema.workflowRuns.clientId, input.clientId)
          : null;

  if (scopeCond && !input.ignoreReentry) {
    const cooldownHrs = Number(workflow.settings.reentryCooldownHours ?? 0);
    if (cooldownHrs > 0) {
      const latest = db
        .select({ startedAt: schema.workflowRuns.startedAt })
        .from(schema.workflowRuns)
        .where(and(eq(schema.workflowRuns.workflowId, workflow.id), scopeCond))
        .orderBy(desc(schema.workflowRuns.startedAt))
        .limit(1)
        .get();
      if (latest && now - latest.startedAt < cooldownHrs * 3_600_000) {
        return { runId: null, skipped: `within ${cooldownHrs}h re-entry cooldown` };
      }
    }

    if (workflow.settings.reentryPolicy === "once") {
      const prior = db
        .select({ id: schema.workflowRuns.id })
        .from(schema.workflowRuns)
        .where(and(eq(schema.workflowRuns.workflowId, workflow.id), scopeCond))
        .get();
      if (prior) return { runId: null, skipped: "already ran once for this contact" };
    } else if (workflow.settings.reentryPolicy === "skip_if_active") {
      const active = db
        .select({ id: schema.workflowRuns.id })
        .from(schema.workflowRuns)
        .where(
          and(
            eq(schema.workflowRuns.workflowId, workflow.id),
            scopeCond,
            inArray(schema.workflowRuns.status, ["active", "waiting"]),
          ),
        )
        .get();
      if (active) return { runId: null, skipped: "already active for this contact" };
    } else if (workflow.settings.reentryPolicy === "restart") {
      db.update(schema.workflowRuns)
        .set({
          status: "stopped",
          stopReason: "Restarted by new trigger",
          currentStepId: null,
          nextRunAt: null,
          claimedAt: null,
          endedAt: now,
        })
        .where(
          and(
            eq(schema.workflowRuns.workflowId, workflow.id),
            scopeCond,
            inArray(schema.workflowRuns.status, ["active", "waiting"]),
          ),
        )
        .run();
    }
  }

  // Prevent dual-engine duplicate sends: if starting a migrated lead-sequence workflow,
  // stop any active legacy lead_flow_runs for this lead.
  if (input.leadId != null && workflow.legacyTriggerKey && LEAD_SEQUENCE_KEY_SET.has(workflow.legacyTriggerKey)) {
    try {
      const { stopFlows } = await import("@/lib/leadFlows/runs");
      stopFlows(input.leadId, `Superseded by workflow "${workflow.name}"`, {
        except: KEEP_ON_BOOKING.includes(workflow.legacyTriggerKey) ? [] : KEEP_ON_BOOKING,
      });
    } catch {
      // fail-soft
    }
  }

  const firstStepId = workflow.steps[0]?.id ?? null;
  const deferFirstAt = input.context?.firstAt != null && input.context.firstAt > now ? input.context.firstAt : null;

  const initialStatus: WorkflowRunStatus = !firstStepId ? "finished" : deferFirstAt ? "waiting" : "active";

  const run = db
    .insert(schema.workflowRuns)
    .values({
      workflowId: workflow.id,
      status: initialStatus,
      contactType: input.contactType,
      leadId: input.leadId ?? null,
      clientId: input.clientId ?? null,
      entityKey,
      contactName: contact.fullName,
      contactEmail: contact.email,
      contactPhone: contact.phone,
      triggerEvent: input.triggerEvent,
      currentStepId: firstStepId,
      nextRunAt: deferFirstAt,
      claimedAt: initialStatus === "active" ? now : null,
      contextJson: JSON.stringify(runCtx),
      startedAt: now,
      endedAt: firstStepId ? null : now,
    })
    .returning()
    .get();

  if (firstStepId && !deferFirstAt) {
    try {
      await driveRunFromStep({
        tenantId,
        workflow,
        runId: run.id,
        startStepId: firstStepId,
        now,
        baseUrl: getAppBaseUrl(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Execution error";
      db.update(schema.workflowRuns)
        .set({ status: "failed", error: msg.slice(0, 500), nextRunAt: null, claimedAt: null, endedAt: now })
        .where(eq(schema.workflowRuns.id, run.id))
        .run();
    }
  }

  return { runId: run.id, skipped: null };
}

export async function dispatchDueWorkflowRuns(
  tenantId: number,
  now: number = automationNow(),
  baseUrl: string = getAppBaseUrl(),
): Promise<number> {
  return runWithTenant(tenantId, async () => {
    // 1. Reap stuck active runs whose lease expired (> 5 minutes without completing)
    const staleBefore = now - STUCK_ACTIVE_LEASE_MS;
    db.update(schema.workflowRuns)
      .set({
        status: "failed",
        error: "Run timed out while active (reaped after 5m)",
        nextRunAt: null,
        claimedAt: null,
        endedAt: now,
      })
      .where(
        and(
          eq(schema.workflowRuns.status, "active"),
          or(
            lt(schema.workflowRuns.claimedAt, staleBefore),
            and(isNull(schema.workflowRuns.claimedAt), lt(schema.workflowRuns.startedAt, staleBefore)),
          ),
        ),
      )
      .run();

    // 2. Fetch due waiting runs
    const due = db
      .select()
      .from(schema.workflowRuns)
      .where(and(eq(schema.workflowRuns.status, "waiting"), lte(schema.workflowRuns.nextRunAt, now)))
      .orderBy(asc(schema.workflowRuns.nextRunAt), asc(schema.workflowRuns.id))
      .limit(100)
      .all();

    let processed = 0;
    for (const run of due) {
      const wf = getWorkflowById(run.workflowId);
      if (!wf) {
        db.update(schema.workflowRuns)
          .set({
            status: "stopped",
            stopReason: "Workflow was deleted",
            currentStepId: null,
            nextRunAt: null,
            claimedAt: null,
            endedAt: now,
          })
          .where(and(eq(schema.workflowRuns.id, run.id), eq(schema.workflowRuns.status, "waiting")))
          .run();
        continue;
      }

      if (wf.status !== "active") {
        const policy = wf.settings.pauseInFlightPolicy ?? "hold";
        if (policy === "cancel") {
          db.update(schema.workflowRuns)
            .set({
              status: "stopped",
              stopReason: `Workflow is ${wf.status}`,
              currentStepId: null,
              nextRunAt: null,
              claimedAt: null,
              endedAt: now,
            })
            .where(and(eq(schema.workflowRuns.id, run.id), eq(schema.workflowRuns.status, "waiting")))
            .run();
        }
        // For "hold", leave waiting until workflow becomes active again.
        if (policy !== "continue") continue;
      }

      if (!run.currentStepId || run.currentStepId === FINISH_SENTINEL) {
        const doneRes = db
          .update(schema.workflowRuns)
          .set({ status: "finished", currentStepId: null, nextRunAt: null, claimedAt: null, endedAt: now })
          .where(and(eq(schema.workflowRuns.id, run.id), eq(schema.workflowRuns.status, "waiting")))
          .run();
        if (doneRes.changes === 1) processed++;
        continue;
      }

      // Atomic claim: prevents double execution under concurrent ticks
      const claimed = db
        .update(schema.workflowRuns)
        .set({ status: "active", nextRunAt: null, claimedAt: now })
        .where(and(eq(schema.workflowRuns.id, run.id), eq(schema.workflowRuns.status, "waiting")))
        .run();
      if (claimed.changes !== 1) continue;

      try {
        await driveRunFromStep({
          tenantId,
          workflow: wf,
          runId: run.id,
          startStepId: run.currentStepId,
          now,
          baseUrl,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Execution error";
        db.update(schema.workflowRuns)
          .set({ status: "failed", error: msg.slice(0, 500), nextRunAt: null, claimedAt: null, endedAt: now })
          .where(eq(schema.workflowRuns.id, run.id))
          .run();
      }
      processed++;
    }
    return processed;
  });
}

export function stopWorkflowRunById(runId: number, reason = "Stopped manually", workflowId?: number): boolean {
  const now = automationNow();
  const conds = [eq(schema.workflowRuns.id, runId), inArray(schema.workflowRuns.status, ["active", "waiting"])];
  if (workflowId != null) conds.push(eq(schema.workflowRuns.workflowId, workflowId));
  const res = db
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
    .run();
  return res.changes > 0;
}

export function stopAllRunsForWorkflow(workflowId: number, reason = "Stopped by staff"): number {
  const now = automationNow();
  const res = db
    .update(schema.workflowRuns)
    .set({
      status: "stopped",
      stopReason: reason.slice(0, 200),
      currentStepId: null,
      nextRunAt: null,
      claimedAt: null,
      endedAt: now,
    })
    .where(and(eq(schema.workflowRuns.workflowId, workflowId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
    .run();

  let total = res.changes;
  const wf = getWorkflowById(workflowId);
  if (wf?.legacyTriggerKey) {
    const legRuns = db
      .update(schema.leadFlowRuns)
      .set({ status: "stopped", stopReason: reason.slice(0, 200), endedAt: new Date(now) })
      .where(and(eq(schema.leadFlowRuns.triggerKey, wf.legacyTriggerKey), eq(schema.leadFlowRuns.status, "active")))
      .run();
    db.update(schema.automationQueue)
      .set({ status: "cancelled", error: `Stopped: ${reason}`.slice(0, 300) })
      .where(
        and(
          eq(schema.automationQueue.triggerKey, wf.legacyTriggerKey),
          inArray(schema.automationQueue.status, ["queued", "held"]),
        ),
      )
      .run();
    total += legRuns.changes;
  }
  return total;
}

export async function retryWorkflowRun(
  workflowId: number,
  runId: number,
  opts: { fromStepId?: string | null; now?: number } = {},
): Promise<{ ok: true; runId: number; status: WorkflowRunStatus } | { ok: false; error: string }> {
  const tenantId = flowTenant()?.id ?? null;
  if (!tenantId) return { ok: false, error: "No tenant context." };
  const wf = getWorkflowById(workflowId);
  if (!wf) return { ok: false, error: "Workflow not found." };
  const run = db
    .select()
    .from(schema.workflowRuns)
    .where(and(eq(schema.workflowRuns.id, runId), eq(schema.workflowRuns.workflowId, workflowId)))
    .get();
  if (!run) return { ok: false, error: "Run not found for this workflow." };
  if (run.status === "active" || run.status === "waiting") {
    return { ok: false, error: "Run is already active or waiting." };
  }

  const targetStepId = opts.fromStepId?.trim() || run.currentStepId || wf.steps[0]?.id || null;
  if (!targetStepId || !findStepById(wf.steps, targetStepId)) {
    return { ok: false, error: "Target step does not exist in workflow." };
  }

  const now = opts.now ?? automationNow();
  db.update(schema.workflowRuns)
    .set({
      status: "active",
      currentStepId: targetStepId,
      nextRunAt: null,
      stopReason: null,
      error: null,
      endedAt: null,
      claimedAt: now,
      retryCount: (run.retryCount ?? 0) + 1,
    })
    .where(eq(schema.workflowRuns.id, run.id))
    .run();

  try {
    await driveRunFromStep({
      tenantId,
      workflow: wf,
      runId: run.id,
      startStepId: targetStepId,
      now,
      baseUrl: getAppBaseUrl(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Execution error";
    db.update(schema.workflowRuns)
      .set({ status: "failed", error: msg.slice(0, 500), nextRunAt: null, claimedAt: null, endedAt: now })
      .where(eq(schema.workflowRuns.id, run.id))
      .run();
  }

  const after = db.select({ status: schema.workflowRuns.status }).from(schema.workflowRuns).where(eq(schema.workflowRuns.id, run.id)).get();
  return { ok: true, runId: run.id, status: after?.status ?? "failed" };
}

export function stopWorkflowRunsForContact(
  target: { leadId?: number | null; clientId?: number | null },
  rule: keyof Pick<WorkflowSettings, "stopOnReply" | "stopOnBooked" | "stopOnPurchased" | "stopOnLost" | "stopOnNoShow">,
  reason: string,
): number {
  const cond =
    target.leadId != null && target.clientId != null
      ? or(eq(schema.workflowRuns.leadId, target.leadId), eq(schema.workflowRuns.clientId, target.clientId))
      : target.leadId != null
        ? eq(schema.workflowRuns.leadId, target.leadId)
        : target.clientId != null
          ? eq(schema.workflowRuns.clientId, target.clientId)
          : null;
  if (!cond) return 0;

  const active = db
    .select()
    .from(schema.workflowRuns)
    .where(and(cond, inArray(schema.workflowRuns.status, ["active", "waiting"])))
    .all();

  if (active.length === 0) return 0;
  const wfIds = Array.from(new Set(active.map((r) => r.workflowId)));
  const wfRows = db.select().from(schema.workflows).where(inArray(schema.workflows.id, wfIds)).all();
  const wfMap = new Map(wfRows.map((w) => [w.id, w]));

  const now = automationNow();
  let stopped = 0;
  for (const run of active) {
    const wfRow = wfMap.get(run.workflowId);
    if (!wfRow) continue;
    let parsed: Partial<WorkflowSettings> = {};
    try {
      parsed = JSON.parse(wfRow.settingsJson || "{}") as Partial<WorkflowSettings>;
    } catch {
      parsed = {};
    }
    const merged: WorkflowSettings = {
      ...defaultSettingsForTrigger(wfRow.triggerType as WorkflowTriggerType),
      ...parsed,
    };
    if (merged[rule]) {
      db.update(schema.workflowRuns)
        .set({
          status: "stopped",
          stopReason: reason.slice(0, 200),
          currentStepId: null,
          nextRunAt: null,
          claimedAt: null,
          endedAt: now,
        })
        .where(eq(schema.workflowRuns.id, run.id))
        .run();
      stopped++;
    }
  }
  return stopped;
}

/**
 * Stops active/waiting workflow runs attached to a specific entity (e.g. `"appointment:42"`).
 * Also matches legacy runs lacking `entity_key` whose `contextJson.appointmentId` matches.
 */
export function stopWorkflowRunsByEntityKey(
  entityKey: string,
  reason: string,
  opts: { workflowIds?: number[] } = {},
): number {
  const key = entityKey.trim();
  if (!key) return 0;
  const now = automationNow();

  const filters = [eq(schema.workflowRuns.entityKey, key), inArray(schema.workflowRuns.status, ["active", "waiting"])];
  if (opts.workflowIds?.length) {
    filters.push(inArray(schema.workflowRuns.workflowId, opts.workflowIds));
  }
  let stopped = db
    .update(schema.workflowRuns)
    .set({
      status: "stopped",
      stopReason: reason.slice(0, 200),
      currentStepId: null,
      nextRunAt: null,
      claimedAt: null,
      endedAt: now,
    })
    .where(and(...filters))
    .run().changes;

  // Back-compat fallback for pre-entityKey appointment runs stored in contextJson
  const apptMatch = /^appointment:(\d+)$/.exec(key);
  if (apptMatch) {
    const apptId = Number(apptMatch[1]);
    const fallbackFilters = [
      isNull(schema.workflowRuns.entityKey),
      inArray(schema.workflowRuns.status, ["active", "waiting"]),
    ];
    if (opts.workflowIds?.length) {
      fallbackFilters.push(inArray(schema.workflowRuns.workflowId, opts.workflowIds));
    }
    const candidates = db
      .select({ id: schema.workflowRuns.id, contextJson: schema.workflowRuns.contextJson })
      .from(schema.workflowRuns)
      .where(and(...fallbackFilters))
      .all();

    for (const c of candidates) {
      try {
        const ctx = JSON.parse(c.contextJson || "{}") as WorkflowRunContextData;
        if (ctx.appointmentId === apptId) {
          const r = db
            .update(schema.workflowRuns)
            .set({
              status: "stopped",
              stopReason: reason.slice(0, 200),
              currentStepId: null,
              nextRunAt: null,
              claimedAt: null,
              endedAt: now,
            })
            .where(eq(schema.workflowRuns.id, c.id))
            .run();
          stopped += r.changes;
        }
      } catch {
        // ignore invalid json
      }
    }
  }

  return stopped;
}

/**
 * Stops active/waiting lead-sequence workflow runs for a lead (mirroring legacy `stopFlows`).
 * Supports filtering by legacy trigger keys (`only` / `except`) and excluding specific `workflowIds`.
 */
export function stopLeadSequenceWorkflowRuns(
  leadId: number,
  reason: string,
  opts: { only?: string[]; except?: string[]; exceptWorkflowIds?: number[] } = {},
): number {
  const active = db
    .select({ id: schema.workflowRuns.id, workflowId: schema.workflowRuns.workflowId })
    .from(schema.workflowRuns)
    .where(and(eq(schema.workflowRuns.leadId, leadId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
    .all();

  if (active.length === 0) return 0;
  const wfIds = Array.from(new Set(active.map((r) => r.workflowId)));
  const wfRows = db
    .select({
      id: schema.workflows.id,
      legacyTriggerKey: schema.workflows.legacyTriggerKey,
      triggerType: schema.workflows.triggerType,
    })
    .from(schema.workflows)
    .where(inArray(schema.workflows.id, wfIds))
    .all();
  const wfMap = new Map(wfRows.map((w) => [w.id, w]));

  const onlySet = opts.only ? new Set(opts.only) : null;
  const exceptSet = opts.except ? new Set(opts.except) : null;
  const exceptWfIds = opts.exceptWorkflowIds ? new Set(opts.exceptWorkflowIds) : null;

  const toStopIds: number[] = [];
  for (const r of active) {
    if (exceptWfIds?.has(r.workflowId)) continue;
    const wf = wfMap.get(r.workflowId);
    if (!wf) continue;
    const isLeadSeq =
      (wf.legacyTriggerKey != null && LEAD_SEQUENCE_KEY_SET.has(wf.legacyTriggerKey)) ||
      wf.triggerType.startsWith("lead.") ||
      wf.triggerType === "checkout.abandoned";
    if (!isLeadSeq) continue;

    if (onlySet) {
      const matchedLegacy = wf.legacyTriggerKey != null && onlySet.has(wf.legacyTriggerKey);
      const matchedCheckout = onlySet.has("checkout_abandoned") && wf.triggerType === "checkout.abandoned";
      if (!matchedLegacy && !matchedCheckout) continue;
    }
    if (exceptSet) {
      if (wf.legacyTriggerKey != null && exceptSet.has(wf.legacyTriggerKey)) continue;
      if (exceptSet.has("lead_call_booked") && wf.triggerType === "lead.call_booked") continue;
    }
    toStopIds.push(r.id);
  }

  if (toStopIds.length === 0) return 0;
  const now = automationNow();
  const res = db
    .update(schema.workflowRuns)
    .set({
      status: "stopped",
      stopReason: reason.slice(0, 200),
      currentStepId: null,
      nextRunAt: null,
      claimedAt: null,
      endedAt: now,
    })
    .where(inArray(schema.workflowRuns.id, toStopIds))
    .run();
  return res.changes;
}

export async function dryRunWorkflow(
  workflow: WorkflowDefinition,
  input: {
    leadId?: number | null;
    clientId?: number | null;
    webhookPayload?: Record<string, unknown> | null;
  },
): Promise<{ trace: DryRunTraceEntry[]; contactName: string | null; entryBlockedReason: string | null }> {
  const tenantId = flowTenant()?.id ?? null;
  if (!tenantId) return { trace: [], contactName: null, entryBlockedReason: null };

  const now = Date.now();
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
    webhook: input.webhookPayload ?? null,
  };

  const contactType = input.leadId != null ? "lead" : input.clientId != null ? "client" : "external";
  const { contact, evalCtx } = loadWorkflowContactContext(
    tenantId,
    { contactType, leadId: input.leadId ?? null, clientId: input.clientId ?? null },
    runCtx,
    { now, workflow, triggerEvent: workflow.triggerType },
  );

  let entryBlockedReason: string | null = null;
  const entry = workflow.triggerConfig.entryConditions;
  if (entry && entry.conditions.length > 0 && !evaluateConditions(entry.match, entry.conditions, evalCtx)) {
    entryBlockedReason = "Trigger entry conditions did not match this contact";
  }
  const exclude = workflow.triggerConfig.excludeConditions;
  if (!entryBlockedReason && exclude && exclude.conditions.length > 0 && evaluateConditions(exclude.match, exclude.conditions, evalCtx)) {
    entryBlockedReason = "Contact matched trigger exclusion filter";
  }

  const trace: DryRunTraceEntry[] = [];
  let currentStepId: string | null = workflow.steps[0]?.id ?? null;
  let guard = 0;

  while (currentStepId && currentStepId !== FINISH_SENTINEL && guard < MAX_STEPS_PER_TICK) {
    const step = findStepById(workflow.steps, currentStepId);
    if (!step) break;
    guard++;

    const stepLabel = step.label?.trim() || STEP_CATALOG_MAP[step.type]?.label || step.type;
    if (step.disabled) {
      trace.push({ stepId: step.id, stepType: step.type, stepLabel, status: "skipped", summary: "[Muted] Step is disabled" });
      currentStepId = findNextStepAfter(workflow.steps, step.id)?.id ?? null;
      continue;
    }

    const outcome = await executeSingleStep({
      tenantId,
      workflow,
      runId: null,
      step,
      contact,
      evalCtx,
      runCtx,
      now,
      baseUrl: getAppBaseUrl(),
      dryRun: true,
    });

    if (outcome.kind === "wait") {
      trace.push({ stepId: step.id, stepType: step.type, stepLabel, status: "waiting", summary: outcome.summary });
      currentStepId = outcome.resumeStepId;
      continue;
    }
    if (outcome.kind === "skip_next") {
      trace.push({ stepId: step.id, stepType: step.type, stepLabel, status: "skipped", summary: outcome.summary });
      if (outcome.skipStep) {
        const skipLabel = outcome.skipStep.label?.trim() || STEP_CATALOG_MAP[outcome.skipStep.type]?.label || outcome.skipStep.type;
        trace.push({
          stepId: outcome.skipStep.id,
          stepType: outcome.skipStep.type,
          stepLabel: skipLabel,
          status: "skipped",
          summary: "Skipped: before-event reminder window already passed",
        });
        currentStepId = findNextStepAfter(workflow.steps, outcome.skipStep.id)?.id ?? null;
      } else {
        currentStepId = findNextStepAfter(workflow.steps, step.id)?.id ?? null;
      }
      continue;
    }
    if (outcome.kind === "stop") {
      trace.push({ stepId: step.id, stepType: step.type, stepLabel, status: "stopped", summary: outcome.summary });
      break;
    }
    if (outcome.kind === "branch") {
      trace.push({ stepId: step.id, stepType: step.type, stepLabel, status: "ok", summary: outcome.summary });
      currentStepId = outcome.firstStep ? outcome.firstStep.id : (findNextStepAfter(workflow.steps, step.id)?.id ?? null);
      continue;
    }

    if (outcome.virtualMutation) {
      outcome.virtualMutation(contact, evalCtx);
    }

    trace.push({
      stepId: step.id,
      stepType: step.type,
      stepLabel,
      status: outcome.status ?? "ok",
      summary: outcome.summary,
      detail: outcome.output && typeof outcome.output === "object" ? (outcome.output as Record<string, unknown>) : undefined,
    });
    currentStepId = findNextStepAfter(workflow.steps, step.id)?.id ?? null;
  }

  return { trace, contactName: contact.fullName, entryBlockedReason };
}

async function applyLeadUndeliveredMoveAndNote(input: {
  runId: number;
  workflowName: string;
  leadId: number;
  hasEmail: boolean;
}): Promise<boolean> {
  // Only move to "undelivered" on the run's first WhatsApp step (mirrors legacy undelivered.ts).
  const priorWa = db
    .select({ id: schema.workflowStepLogs.id })
    .from(schema.workflowStepLogs)
    .where(and(eq(schema.workflowStepLogs.runId, input.runId), eq(schema.workflowStepLogs.stepType, "send_whatsapp")))
    .limit(2)
    .all();
  if (priorWa.length > 1) return false;

  const lead = db
    .select({ id: schema.leads.id, pipelineId: schema.leads.pipelineId, stageId: schema.leads.stageId })
    .from(schema.leads)
    .where(eq(schema.leads.id, input.leadId))
    .get();
  if (!lead) return false;

  const { moveLead } = await import("@/lib/pipeline");
  const moved = moveLead(
    lead.id,
    { systemKey: "undelivered" },
    {
      actor: "automation",
      startFlow: false,
      note: `Lead moved to Message undelivered: the first WhatsApp of ${input.workflowName} was not delivered`,
      reason: "first WhatsApp undelivered",
      source: "workflow_undelivered",
    },
  );

  const { addMessage } = await import("@/lib/leads");
  addMessage({
    leadId: lead.id,
    direction: "note",
    channel: "system",
    content: input.hasEmail
      ? `The first WhatsApp of the ${input.workflowName} automation could not be delivered. Falling back to email.`
      : `The first WhatsApp of the ${input.workflowName} automation could not be delivered, and there is no email address on file.`,
  });
  return moved.moved;
}

/**
 * Handle an asynchronous WhatsApp delivery failure webhook for any workflow step
 * (leads and clients). Runs for "active", "waiting", AND "finished" runs (so
 * 1-step transactional workflows like appointment confirmations still fall back
 * to Email on a late webhook), skipping only "stopped" runs.
 */
export async function handleWorkflowWhatsAppDeliveryFailed(
  tenantId: number,
  providerMessageId: string,
  reason = "WhatsApp reported the message as failed.",
): Promise<boolean> {
  const capturedPorts = captureAutomationPorts();
  const runBody = async (): Promise<boolean> => {
    const log = db
      .select()
      .from(schema.workflowStepLogs)
      .where(eq(schema.workflowStepLogs.providerMessageId, providerMessageId))
      .get();
    if (!log) return false;

    const run = db.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, log.runId)).get();
    if (!run || run.status === "stopped") return false;

    const workflow = getWorkflowById(run.workflowId);
    if (!workflow) return false;

    let runCtx: WorkflowRunContextData = {};
    try {
      runCtx = JSON.parse(run.contextJson || "{}") as WorkflowRunContextData;
    } catch {
      runCtx = {};
    }

    const handled = new Set(runCtx.whatsappUndeliveredStepIds ?? []);
    if (handled.has(log.stepId)) return true; // idempotent against repeat webhooks

    let output: { body?: string; fallbackSubject?: string } = {};
    try {
      output = log.outputJson ? (JSON.parse(log.outputJson) as { body?: string; fallbackSubject?: string }) : {};
    } catch {
      output = {};
    }

    const now = automationNow();
    const { contact, evalCtx } = loadWorkflowContactContext(
      tenantId,
      {
        contactType: run.contactType,
        leadId: run.leadId ?? null,
        clientId: run.clientId ?? null,
        contactName: run.contactName,
        contactEmail: run.contactEmail,
        contactPhone: run.contactPhone,
      },
      runCtx,
      { now, workflow, runId: run.id, triggerEvent: run.triggerEvent },
    );

    const bodyText = (output.body ?? "").trim();
    const fallbackSubject =
      (output.fallbackSubject ?? "").trim() || `Message from ${evalCtx.businessName || "us"}`;

    if (contact.email && bodyText) {
      await sendEmailAction({
        tenantId,
        workflow,
        stepId: log.stepId,
        contact,
        subject: fallbackSubject,
        body: bodyText,
        requireMarketingConsent: false,
        includeUnsubscribe: false,
        baseUrl: getAppBaseUrl(),
        now,
        dryRun: false,
      });
    }

    if (contact.leadId != null) {
      await applyLeadUndeliveredMoveAndNote({
        runId: run.id,
        workflowName: workflow.name,
        leadId: contact.leadId,
        hasEmail: Boolean(contact.email),
      });
    }

    // Stamp idempotency marker LAST so a transient crash before fallback retries safely.
    handled.add(log.stepId);
    runCtx.whatsappFallbackToEmail = true;
    runCtx.whatsappUndeliveredStepIds = [...handled];
    db.update(schema.workflowRuns)
      .set({ contextJson: JSON.stringify(runCtx) })
      .where(eq(schema.workflowRuns.id, run.id))
      .run();
    db.update(schema.workflowStepLogs)
      .set({ status: "failed", error: `Undelivered: ${reason}`.slice(0, 500) })
      .where(eq(schema.workflowStepLogs.id, log.id))
      .run();
    return true;
  };

  return runWithTenant(tenantId, () =>
    capturedPorts ? withAutomationPorts(capturedPorts, runBody) : runBody(),
  );
}
