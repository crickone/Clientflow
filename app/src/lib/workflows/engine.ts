import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { controlDb } from "@/lib/db/control";
import { runWithTenant } from "@/lib/db/tenant";
import { flowTenant } from "@/lib/leadFlows/tenant";
import { getAppBaseUrl } from "@/lib/appUrl";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { escapeHtml, renderEmailShell, textToParagraphs } from "@/lib/email";
import { notifyUser } from "@/lib/notifications/notify";
import { isStopped } from "@/lib/platform/killSwitch";
import { getThemeForTenant } from "@/lib/settings";
import { createTaskForTenant } from "@/lib/tasks/store";
import { unsubscribeUrl } from "@/lib/leadFlows/consent";
import { resolveColumn } from "@/lib/leadFlows/flowModel";
import { fitToWindow } from "@/lib/leadFlows/sendingWindow";
import { getLeadFlowSettingsForTenant } from "@/lib/leadFlows/settings";
import { getFlowTransport } from "@/lib/leadFlows/transport";
import { sendReply } from "@/lib/chat";
import { flowNow } from "@/lib/leadFlows/clock";

import {
  delayMsFromConfig,
  evaluateConditions,
  findNextStepAfter,
  findStepById,
  renderWorkflowTemplate,
  STEP_CATALOG_MAP,
  type WorkflowDefinition,
  type WorkflowEvalContext,
  type WorkflowSettings,
  type WorkflowStep,
} from "./model";
import { getWorkflowById } from "./store";
import { postOutboundWebhook } from "./webhook";

export const MAX_WORKFLOW_DEPTH = 5;
const FINISH_SENTINEL = "__FINISH__";
const MAX_STEPS_PER_TICK = 40;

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
  callDay?: string | null;
  callTime?: string | null;
  treatment?: string | null;
  appointmentId?: number | null;
  appointmentDay?: string | null;
  appointmentTime?: string | null;
  depositLine?: string | null;
  offerId?: number | null;
  offerName?: string | null;
  offerLink?: string | null;
  amount?: string | null;
  replyText?: string | null;
  replyChannel?: string | null;
  tagSlug?: string | null;
  planKind?: string | null;
  webhook?: Record<string, unknown> | null;
  manualOverride?: Partial<WorkflowEvalContext>;
}

export interface StartRunInput {
  contactType: "lead" | "client" | "external";
  leadId?: number | null;
  clientId?: number | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  triggerEvent: string;
  context?: WorkflowRunContextData;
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

interface LoadedContact {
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
  marketingConsent: boolean;
  doNotContact: boolean;
  tags: string[];
}

function loadContact(
  tenantId: number,
  ids: { leadId: number | null; clientId: number | null; contactType: "lead" | "client" | "external"; contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null },
  runCtx: WorkflowRunContextData,
): { contact: LoadedContact; evalCtx: WorkflowEvalContext } {
  const profile = getBusinessProfileForTenant(tenantId);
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
  let marketingConsent = false;
  let doNotContact = false;
  let tags: string[] = [];

  if (ids.leadId != null) {
    const lead = db.select().from(schema.leads).where(eq(schema.leads.id, ids.leadId)).get();
    if (lead) {
      firstName = lead.firstName ?? null;
      lastName = lead.lastName ?? null;
      email = lead.email ?? email;
      phone = lead.phone ?? phone;
      therapyInterest = lead.therapyInterest ?? null;
      leadSource = lead.source ?? null;
      leadCampaign = lead.campaign ?? null;
      leadScore = lead.leadScore ?? null;
      marketingConsent = lead.marketingConsentAt != null;
      doNotContact = Boolean(lead.doNotContact);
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
      tags = tagRows.flatMap((t) => [t.slug.toLowerCase(), t.label.toLowerCase()]);
    }
  } else if (ids.clientId != null) {
    const client = db.select().from(schema.clients).where(eq(schema.clients.id, ids.clientId)).get();
    if (client) {
      firstName = client.firstName ?? null;
      lastName = client.lastName ?? null;
      email = client.email ?? email;
      phone = client.phone ?? phone;
      const tagRows = db
        .select({ slug: schema.tags.slug, label: schema.tags.label })
        .from(schema.conversationTags)
        .innerJoin(schema.tags, eq(schema.conversationTags.tagId, schema.tags.id))
        .where(and(eq(schema.conversationTags.ownerType, "client"), eq(schema.conversationTags.ownerId, client.id)))
        .all();
      tags = tagRows.flatMap((t) => [t.slug.toLowerCase(), t.label.toLowerCase()]);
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
    marketingConsent,
    doNotContact,
    tags,
  };

  const evalCtx: WorkflowEvalContext = {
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
    marketingConsent,
    tags,
    businessName: profile.businessName,
    businessPhone: profile.phone ?? "",
    callDay: runCtx.callDay ?? null,
    callTime: runCtx.callTime ?? null,
    treatment: runCtx.treatment ?? null,
    appointmentDay: runCtx.appointmentDay ?? null,
    appointmentTime: runCtx.appointmentTime ?? null,
    depositLine: runCtx.depositLine ?? null,
    offerName: runCtx.offerName ?? null,
    offerLink: runCtx.offerLink ?? null,
    amount: runCtx.amount ?? null,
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
  step: WorkflowStep;
  status: "ok" | "skipped" | "waiting" | "failed" | "cancelled";
  summary: string;
  output?: unknown;
  error?: string | null;
  now: number;
}): void {
  db.insert(schema.workflowStepLogs)
    .values({
      runId: input.runId,
      workflowId: input.workflowId,
      stepId: input.step.id,
      stepType: input.step.type,
      stepLabel: input.step.label?.trim() || STEP_CATALOG_MAP[input.step.type]?.label || input.step.type,
      status: input.status,
      summary: input.summary.slice(0, 300),
      outputJson: input.output !== undefined ? JSON.stringify(input.output).slice(0, 2000) : null,
      error: input.error ? input.error.slice(0, 500) : null,
      executedAt: input.now,
    })
    .run();
}

function logAutomationMessage(input: {
  workflow: WorkflowDefinition;
  channel: string;
  subject: string | null;
  sentTo: string | null;
  body: string;
  leadId: number | null;
  clientId: number | null;
  error: string | null;
  now: number;
}): void {
  db.insert(schema.automationLog)
    .values({
      triggerKey: input.workflow.legacyTriggerKey ?? `workflow:${input.workflow.id}`,
      triggerName: input.workflow.name,
      channel: input.channel,
      subject: input.subject,
      sentTo: input.sentTo,
      status: input.error ? "failed" : "sent",
      messagePosition: null,
      body: input.body,
      leadId: input.leadId,
      clientId: input.clientId,
      error: input.error,
      sentAt: new Date(input.now),
    })
    .run();
}

function addDaysYmd(baseMs: number, offsetDays: number): string {
  const d = new Date(baseMs + offsetDays * 86_400_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

type StepOutcome =
  | { kind: "continue"; summary: string; output?: unknown; status?: "ok" | "skipped" | "failed"; error?: string | null; mutateLeadId?: number; mutateContact?: { name?: string | null; email?: string | null; phone?: string | null } }
  | { kind: "branch"; branchTaken: "yes" | "no"; firstStep: WorkflowStep | null; summary: string }
  | { kind: "wait"; nextRunAt: number; resumeStepId: string; summary: string }
  | { kind: "stop"; reason: string; summary: string };

async function executeSingleStep(args: {
  tenantId: number;
  workflow: WorkflowDefinition;
  step: WorkflowStep;
  contact: LoadedContact;
  evalCtx: WorkflowEvalContext;
  runCtx: WorkflowRunContextData;
  now: number;
  baseUrl: string;
  dryRun: boolean;
}): Promise<StepOutcome> {
  const { tenantId, workflow, step, contact, evalCtx, runCtx, now, baseUrl, dryRun } = args;
  const depth = (runCtx.depth ?? 0) + 1;

  switch (step.type) {
    case "delay": {
      const nextStep = findNextStepAfter(workflow.steps, step.id);
      const resumeStepId = nextStep?.id ?? FINISH_SENTINEL;
      const deltaMs = delayMsFromConfig(step.config.value, step.config.unit);
      let dueAt: number;

      if (step.config.mode === "before_event") {
        const eventAt = runCtx.eventAt ?? null;
        if (eventAt == null) {
          return { kind: "continue", status: "skipped", summary: "Skipped before-event wait (no event time available)" };
        }
        dueAt = eventAt - deltaMs;
        if (dueAt <= now) {
          if (step.config.skipIfPassed !== false) {
            return { kind: "continue", status: "skipped", summary: "Before-event time already passed; continuing" };
          }
          dueAt = now;
        }
      } else {
        dueAt = now + deltaMs;
      }

      if (step.config.respectSendingHours && workflow.settings.respectSendingHours && dueAt > now) {
        const window = getLeadFlowSettingsForTenant(tenantId).window;
        dueAt = fitToWindow(dueAt, "whatsapp", window);
      }

      if (dueAt <= now) {
        return { kind: "continue", summary: "Zero delay, continuing immediately" };
      }

      return {
        kind: "wait",
        nextRunAt: dueAt,
        resumeStepId,
        summary: `Waiting until ${new Date(dueAt).toLocaleString("en-IE", { dateStyle: "short", timeStyle: "short" })}`,
      };
    }

    case "filter": {
      const pass = evaluateConditions(step.config.match, step.config.conditions, evalCtx);
      if (!pass) {
        return { kind: "stop", reason: "Filter condition not met", summary: "Stopped: filter did not match" };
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

    case "send_whatsapp": {
      const text = renderWorkflowTemplate(step.config.message, evalCtx).trim();
      if (!text) return { kind: "continue", status: "skipped", summary: "Skipped: empty WhatsApp message" };
      if (contact.doNotContact) {
        return { kind: "continue", status: "skipped", summary: "Skipped: contact is marked Do Not Contact" };
      }
      // If this is an appointment reminder/confirmation, cancel cleanly if the appointment was cancelled
      if (runCtx.appointmentId != null) {
        const appt = db
          .select({ status: schema.appointments.status })
          .from(schema.appointments)
          .where(eq(schema.appointments.id, runCtx.appointmentId))
          .get();
        if (appt && (appt.status === "cancelled" || appt.status === "no_show")) {
          return { kind: "stop", reason: `Appointment ${appt.status}`, summary: `Stopped: appointment was ${appt.status}` };
        }
      }

      const respectHours = (step.config.respectSendingHours ?? true) && workflow.settings.respectSendingHours;
      if (respectHours && !dryRun) {
        const window = getLeadFlowSettingsForTenant(tenantId).window;
        const allowed = fitToWindow(now, "whatsapp", window);
        if (allowed > now) {
          return {
            kind: "wait",
            nextRunAt: allowed,
            resumeStepId: step.id,
            summary: `Deferred to sending hours (${new Date(allowed).toLocaleString("en-IE", { dateStyle: "short", timeStyle: "short" })})`,
          };
        }
      }

      if (dryRun) {
        const to = contact.phone || (step.config.fallbackToEmail ? contact.email : null);
        return {
          kind: "continue",
          summary: to ? `[Test] Would send WhatsApp to ${to}: "${text.slice(0, 90)}"` : "[Test] Would skip: no phone number",
          output: { to, text },
        };
      }

      const transport = getFlowTransport();
      const canWhatsApp = Boolean(contact.phone) && transport.whatsAppConnected();

      if (canWhatsApp) {
        let error: string | null = null;
        try {
          if (contact.leadId != null) {
            await transport.sendWhatsAppToLead(contact.leadId, text);
          } else if (contact.clientId != null) {
            await sendReply({ to: { type: "client", id: contact.clientId }, on: "whatsapp", text, by: "automation" });
          } else if (contact.phone) {
            await transport.sendWhatsAppToNumber(contact.phone, text);
          }
        } catch (err) {
          error = err instanceof Error ? err.message : "WhatsApp send failed";
        }
        logAutomationMessage({
          workflow,
          channel: "whatsapp",
          subject: null,
          sentTo: contact.phone,
          body: text,
          leadId: contact.leadId,
          clientId: contact.clientId,
          error,
          now,
        });
        if (!error) {
          return { kind: "continue", summary: `Sent WhatsApp to ${contact.phone}` };
        }
        if (!step.config.fallbackToEmail || !contact.email) {
          return { kind: "continue", status: "failed", error, summary: `WhatsApp failed: ${error}` };
        }
      }

      if (step.config.fallbackToEmail && contact.email) {
        return sendEmailAction({
          tenantId,
          workflow,
          contact,
          subject: renderWorkflowTemplate(step.config.fallbackSubject || `Message from {{business_name}}`, evalCtx),
          body: text,
          requireMarketingConsent: false,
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
      const subject = renderWorkflowTemplate(step.config.subject, evalCtx).trim() || `Message from ${evalCtx.businessName || "us"}`;
      const body = renderWorkflowTemplate(step.config.body, evalCtx).trim();
      if (!body) return { kind: "continue", status: "skipped", summary: "Skipped: empty email body" };
      if (contact.doNotContact) {
        return { kind: "continue", status: "skipped", summary: "Skipped: contact is marked Do Not Contact" };
      }
      return sendEmailAction({
        tenantId,
        workflow,
        contact,
        subject,
        body,
        requireMarketingConsent: Boolean(step.config.requireMarketingConsent),
        includeUnsubscribe: Boolean(step.config.includeUnsubscribe),
        baseUrl,
        now,
        dryRun,
      });
    }

    case "notify_staff": {
      const title = renderWorkflowTemplate(step.config.title, evalCtx).trim() || `Workflow: ${workflow.name}`;
      const body = renderWorkflowTemplate(step.config.body, evalCtx).trim();
      if (dryRun) {
        return { kind: "continue", summary: `[Test] Would notify staff: "${title}"`, output: { title, body } };
      }

      const href = contact.leadId != null ? `/leads/${contact.leadId}` : contact.clientId != null ? `/clients/${contact.clientId}` : `/automations/${workflow.id}`;
      let targetUserIds: number[] = [];
      if (step.config.userId != null) {
        targetUserIds = [step.config.userId];
      } else {
        const admins = controlDb
          .select({ userId: schema.memberships.userId })
          .from(schema.memberships)
          .where(and(eq(schema.memberships.tenantId, tenantId), eq(schema.memberships.role, "admin")))
          .all();
        targetUserIds = admins.map((a) => a.userId);
      }

      for (const uid of targetUserIds) {
        notifyUser(uid, { kind: "lead", title, body, href, key: `wf:${workflow.id}:${step.id}:${now}:${uid}` });
      }

      if (step.config.alsoSendWhatsApp) {
        const to = getLeadFlowSettingsForTenant(tenantId).alertWhatsAppTo;
        const transport = getFlowTransport();
        if (to && transport.whatsAppConnected()) {
          await transport.sendWhatsAppToNumber(to, `${title}\n${body}`.trim()).catch(() => undefined);
        }
      }

      return { kind: "continue", summary: `Notified ${targetUserIds.length || 1} team member(s): ${title}` };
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
        return { kind: "continue", summary: `[Test] Would move lead to "${target.name}"` };
      }

      if (lead.stageId !== target.id) {
        const { writeStageId } = await import("@/lib/pipeline/stage");
        runAtWorkflowDepth(depth, () => {
          writeStageId(contact.leadId!, target.id, `Moved to ${target.name} by workflow "${workflow.name}"`, "automation");
        });
      }
      return { kind: "continue", summary: `Moved lead to "${target.name}"` };
    }

    case "create_task": {
      const title = renderWorkflowTemplate(step.config.title, evalCtx).trim() || `Follow up: ${contact.fullName || "contact"}`;
      const description = renderWorkflowTemplate(step.config.description ?? "", evalCtx).trim();
      const dueDate = step.config.dueInDays != null ? addDaysYmd(now, Number(step.config.dueInDays) || 0) : null;
      if (dryRun) {
        return {
          kind: "continue",
          summary: `[Test] Would create ${step.config.priority} task: "${title}"${dueDate ? ` (due ${dueDate})` : ""}`,
        };
      }
      const admin = controlDb
        .select({ userId: schema.memberships.userId, name: schema.users.name })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.memberships.userId, schema.users.id))
        .where(eq(schema.memberships.tenantId, tenantId))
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
      const ownerType = contact.leadId != null ? "lead" : contact.clientId != null ? "client" : null;
      const ownerId = contact.leadId ?? contact.clientId;
      if (!ownerType || ownerId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no lead or client to tag" };
      }
      if (dryRun) {
        return { kind: "continue", summary: `[Test] Would add tag "${rawTag}"` };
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
        // Emit lead.tag_added at depth+1 for chained tag workflows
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
      return { kind: "continue", summary: `Added tag "${tagRow.label}"` };
    }

    case "remove_tag": {
      const slug = slugifyTag(renderWorkflowTemplate(step.config.tag, evalCtx));
      if (!slug) return { kind: "continue", status: "skipped", summary: "Skipped: empty tag" };
      const ownerType = contact.leadId != null ? "lead" : contact.clientId != null ? "client" : null;
      const ownerId = contact.leadId ?? contact.clientId;
      if (!ownerType || ownerId == null) {
        return { kind: "continue", status: "skipped", summary: "Skipped: no lead or client" };
      }
      if (dryRun) {
        return { kind: "continue", summary: `[Test] Would remove tag "${slug}"` };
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
      return { kind: "continue", summary: `Removed tag "${slug}"` };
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
        return {
          kind: "continue",
          summary: `[Test] Would create/update lead: ${[firstName, lastName].filter(Boolean).join(" ") || email || phone}`,
          output: { firstName, lastName, email, phone, source },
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
      if (dryRun) {
        return { kind: "continue", summary: `[Test] Would update ${step.config.field} to "${val}"` };
      }
      const lead = db.select({ notes: schema.leads.notes }).from(schema.leads).where(eq(schema.leads.id, contact.leadId)).get();
      if (!lead) return { kind: "continue", status: "skipped", summary: "Lead not found" };
      if (step.config.field === "therapy_interest") {
        db.update(schema.leads).set({ therapyInterest: val, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
      } else if (step.config.field === "do_not_contact") {
        const flag = val === "true" || val === "1" || val.toLowerCase() === "yes";
        db.update(schema.leads).set({ doNotContact: flag, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
      } else {
        const merged = [lead.notes?.trim(), val].filter(Boolean).join("\n");
        db.update(schema.leads).set({ notes: merged, updatedAt: new Date(now) }).where(eq(schema.leads.id, contact.leadId)).run();
      }
      return { kind: "continue", summary: `Updated lead ${step.config.field.replace(/_/g, " ")}` };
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
            tags: contact.tags,
          },
          eventData: {
            offerName: evalCtx.offerName ?? null,
            amount: evalCtx.amount ?? null,
            treatment: evalCtx.treatment ?? null,
            appointmentDay: evalCtx.appointmentDay ?? null,
            appointmentTime: evalCtx.appointmentTime ?? null,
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

      const res = await postOutboundWebhook({ url, method: step.config.method, headers, payload });
      if (!res.ok) {
        return {
          kind: "continue",
          status: "failed",
          error: res.error,
          summary: `Webhook failed: ${res.error}`,
          output: { statusCode: res.statusCode, snippet: res.responseSnippet },
        };
      }
      return {
        kind: "continue",
        summary: `Webhook delivered (HTTP ${res.statusCode})`,
        output: { statusCode: res.statusCode, snippet: res.responseSnippet },
      };
    }
  }
}

async function sendEmailAction(args: {
  tenantId: number;
  workflow: WorkflowDefinition;
  contact: LoadedContact;
  subject: string;
  body: string;
  requireMarketingConsent: boolean;
  includeUnsubscribe: boolean;
  baseUrl: string;
  now: number;
  dryRun: boolean;
}): Promise<StepOutcome> {
  const { tenantId, workflow, contact, subject, body, requireMarketingConsent, includeUnsubscribe, baseUrl, now, dryRun } = args;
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
    return { kind: "continue", summary: `[Test] Would send email to ${contact.email}: "${subject}"`, output: { to: contact.email, subject, body } };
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
    const res = await getFlowTransport().sendEmail(tenantId, { to: contact.email, subject, html, text });
    if (!res.ok) error = ("error" in res && typeof res.error === "string" && res.error) || "Email send failed";
  } catch (err) {
    error = err instanceof Error ? err.message : "Email send failed";
  }

  logAutomationMessage({
    workflow,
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
    return { kind: "continue", status: "failed", error, summary: `Email failed: ${error}` };
  }
  return { kind: "continue", summary: `Sent email to ${contact.email}` };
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
      db.update(schema.workflowRuns)
        .set({ status: "finished", currentStepId: null, nextRunAt: null, endedAt: now })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
      return;
    }

    let runCtx: WorkflowRunContextData = {};
    try {
      runCtx = JSON.parse(run.contextJson || "{}") as WorkflowRunContextData;
    } catch {
      runCtx = {};
    }

    const { contact, evalCtx } = loadContact(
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
    );

    const outcome = await executeSingleStep({
      tenantId,
      workflow,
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
      db.update(schema.workflowRuns)
        .set({
          status: "waiting",
          currentStepId: outcome.resumeStepId,
          nextRunAt: outcome.nextRunAt,
        })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
      return;
    }

    if (outcome.kind === "stop") {
      insertStepLog({ runId, workflowId: workflow.id, step, status: "skipped", summary: outcome.summary, now });
      db.update(schema.workflowRuns)
        .set({ status: "stopped", stopReason: outcome.reason, currentStepId: null, nextRunAt: null, endedAt: now })
        .where(eq(schema.workflowRuns.id, runId))
        .run();
      return;
    }

    if (outcome.kind === "branch") {
      insertStepLog({ runId, workflowId: workflow.id, step, status: "ok", summary: outcome.summary, now });
      currentStepId = outcome.firstStep ? outcome.firstStep.id : (findNextStepAfter(workflow.steps, step.id)?.id ?? null);
      continue;
    }

    insertStepLog({
      runId,
      workflowId: workflow.id,
      step,
      status: outcome.status ?? "ok",
      summary: outcome.summary,
      output: outcome.output,
      error: outcome.error ?? null,
      now,
    });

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

  db.update(schema.workflowRuns)
    .set({ status: "finished", currentStepId: null, nextRunAt: null, endedAt: now })
    .where(and(eq(schema.workflowRuns.id, runId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
    .run();
}

export async function startWorkflowRun(
  workflow: WorkflowDefinition,
  input: StartRunInput,
): Promise<{ runId: number | null; skipped: string | null }> {
  const tenantId = flowTenant()?.id ?? null;
  if (!tenantId) return { runId: null, skipped: "no tenant" };
  const now = input.now ?? flowNow();
  const depth = input.context?.depth ?? currentWorkflowDepth();
  if (depth >= MAX_WORKFLOW_DEPTH) {
    return { runId: null, skipped: "max workflow recursion depth reached" };
  }

  // Enforce re-entry policy for lead/client contacts
  const contactCond =
    input.leadId != null
      ? eq(schema.workflowRuns.leadId, input.leadId)
      : input.clientId != null
        ? eq(schema.workflowRuns.clientId, input.clientId)
        : null;

  if (contactCond) {
    if (workflow.settings.reentryPolicy === "once") {
      const prior = db
        .select({ id: schema.workflowRuns.id })
        .from(schema.workflowRuns)
        .where(and(eq(schema.workflowRuns.workflowId, workflow.id), contactCond))
        .get();
      if (prior) return { runId: null, skipped: "already ran once for this contact" };
    } else if (workflow.settings.reentryPolicy === "restart") {
      db.update(schema.workflowRuns)
        .set({ status: "stopped", stopReason: "Restarted by new trigger", currentStepId: null, nextRunAt: null, endedAt: now })
        .where(
          and(
            eq(schema.workflowRuns.workflowId, workflow.id),
            contactCond,
            inArray(schema.workflowRuns.status, ["active", "waiting"]),
          ),
        )
        .run();
    }
  }

  const runCtx: WorkflowRunContextData = { ...(input.context ?? {}), depth };
  const { contact } = loadContact(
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
  );

  // Respect Do Not Contact on lead workflows
  if (contact.doNotContact && input.contactType === "lead") {
    return { runId: null, skipped: "do not contact" };
  }

  const firstStepId = workflow.steps[0]?.id ?? null;
  const run = db
    .insert(schema.workflowRuns)
    .values({
      workflowId: workflow.id,
      status: firstStepId ? "active" : "finished",
      contactType: input.contactType,
      leadId: input.leadId ?? null,
      clientId: input.clientId ?? null,
      contactName: contact.fullName,
      contactEmail: contact.email,
      contactPhone: contact.phone,
      triggerEvent: input.triggerEvent,
      currentStepId: firstStepId,
      nextRunAt: null,
      contextJson: JSON.stringify(runCtx),
      startedAt: now,
      endedAt: firstStepId ? null : now,
    })
    .returning()
    .get();

  if (firstStepId) {
    await driveRunFromStep({
      tenantId,
      workflow,
      runId: run.id,
      startStepId: firstStepId,
      now,
      baseUrl: getAppBaseUrl(),
    });
  }

  return { runId: run.id, skipped: null };
}

export async function dispatchDueWorkflowRuns(
  tenantId: number,
  now: number = flowNow(),
  baseUrl: string = getAppBaseUrl(),
): Promise<number> {
  return runWithTenant(tenantId, async () => {
    const due = db
      .select()
      .from(schema.workflowRuns)
      .where(and(eq(schema.workflowRuns.status, "waiting"), lte(schema.workflowRuns.nextRunAt, now)))
      .orderBy(asc(schema.workflowRuns.nextRunAt), asc(schema.workflowRuns.id))
      .limit(50)
      .all();

    let processed = 0;
    for (const run of due) {
      const wf = getWorkflowById(run.workflowId);
      if (!wf) {
        db.update(schema.workflowRuns)
          .set({ status: "stopped", stopReason: "Workflow was deleted", currentStepId: null, nextRunAt: null, endedAt: now })
          .where(eq(schema.workflowRuns.id, run.id))
          .run();
        continue;
      }

      if (!run.currentStepId || run.currentStepId === FINISH_SENTINEL) {
        db.update(schema.workflowRuns)
          .set({ status: "finished", currentStepId: null, nextRunAt: null, endedAt: now })
          .where(eq(schema.workflowRuns.id, run.id))
          .run();
        processed++;
        continue;
      }

      db.update(schema.workflowRuns)
        .set({ status: "active", nextRunAt: null })
        .where(eq(schema.workflowRuns.id, run.id))
        .run();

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
          .set({ status: "failed", error: msg.slice(0, 500), currentStepId: null, nextRunAt: null, endedAt: now })
          .where(eq(schema.workflowRuns.id, run.id))
          .run();
      }
      processed++;
    }
    return processed;
  });
}

export function stopWorkflowRunById(runId: number, reason = "Stopped manually"): boolean {
  const now = flowNow();
  const res = db
    .update(schema.workflowRuns)
    .set({ status: "stopped", stopReason: reason.slice(0, 200), currentStepId: null, nextRunAt: null, endedAt: now })
    .where(and(eq(schema.workflowRuns.id, runId), inArray(schema.workflowRuns.status, ["active", "waiting"])))
    .run();
  return res.changes > 0;
}

export function stopWorkflowRunsForContact(
  target: { leadId?: number | null; clientId?: number | null },
  rule: keyof Pick<WorkflowSettings, "stopOnReply" | "stopOnBooked" | "stopOnPurchased" | "stopOnLost" | "stopOnNoShow">,
  reason: string,
): number {
  const cond =
    target.leadId != null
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

  const now = flowNow();
  let stopped = 0;
  for (const run of active) {
    const wfRow = wfMap.get(run.workflowId);
    if (!wfRow) continue;
    let settings: Partial<WorkflowSettings> = {};
    try {
      settings = JSON.parse(wfRow.settingsJson || "{}") as Partial<WorkflowSettings>;
    } catch {
      settings = {};
    }
    if (settings[rule]) {
      db.update(schema.workflowRuns)
        .set({ status: "stopped", stopReason: reason.slice(0, 200), currentStepId: null, nextRunAt: null, endedAt: now })
        .where(eq(schema.workflowRuns.id, run.id))
        .run();
      stopped++;
    }
  }
  return stopped;
}

export async function dryRunWorkflow(
  workflow: WorkflowDefinition,
  input: {
    leadId?: number | null;
    clientId?: number | null;
    webhookPayload?: Record<string, unknown> | null;
  },
): Promise<{ trace: DryRunTraceEntry[]; contactName: string | null }> {
  const tenantId = flowTenant()?.id ?? null;
  if (!tenantId) return { trace: [], contactName: null };

  const now = Date.now();
  const runCtx: WorkflowRunContextData = {
    eventAt: now + 48 * 3_600_000,
    callDay: "Tomorrow",
    callTime: "10:00",
    treatment: "Consultation",
    appointmentDay: "Tomorrow",
    appointmentTime: "14:00",
    offerName: "Sample Offer",
    offerLink: `${getAppBaseUrl()}/offers/sample`,
    amount: "€99.00",
    webhook: input.webhookPayload ?? null,
  };

  const contactType = input.leadId != null ? "lead" : input.clientId != null ? "client" : "external";
  const { contact, evalCtx } = loadContact(
    tenantId,
    { contactType, leadId: input.leadId ?? null, clientId: input.clientId ?? null },
    runCtx,
  );

  const trace: DryRunTraceEntry[] = [];
  let currentStepId: string | null = workflow.steps[0]?.id ?? null;
  let guard = 0;

  while (currentStepId && currentStepId !== FINISH_SENTINEL && guard < MAX_STEPS_PER_TICK) {
    const step = findStepById(workflow.steps, currentStepId);
    if (!step) break;
    guard++;

    const outcome = await executeSingleStep({
      tenantId,
      workflow,
      step,
      contact,
      evalCtx,
      runCtx,
      now,
      baseUrl: getAppBaseUrl(),
      dryRun: true,
    });

    const stepLabel = step.label?.trim() || STEP_CATALOG_MAP[step.type]?.label || step.type;
    if (outcome.kind === "wait") {
      trace.push({ stepId: step.id, stepType: step.type, stepLabel, status: "waiting", summary: outcome.summary });
      currentStepId = outcome.resumeStepId;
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

  return { trace, contactName: contact.fullName };
}
