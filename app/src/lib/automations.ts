import "server-only";
import { isTriggerEnabled } from "@/lib/leadFlows/flowModel";

import { and, asc, desc, eq, inArray, like, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { automationLog, automationMessages, automationTriggers, clients, leads } from "@/lib/db/schema";
import {
  ACTIVE_TRIGGER_KEYS,
  applyShortcodes,
  DEFAULT_MESSAGES,
  isMessageLive,
  TRIGGER_CATALOG,
  TRIGGER_LABELS,
  type Channel,
  type IntervalUnit,
  type MessageInput,
  type TriggerInput,
  type TriggerStatus,
} from "@/lib/automationModel";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getTheme } from "@/lib/settings";
import { renderEmailShell, sendEmail, textToParagraphs } from "@/lib/email";
import { flowFinish, flowStartColumn } from "@/lib/leadFlows/definitions";
import { CALL_BOOKED_FLOW, LEAD_FLOW_KEY_SET, columnRefFor, flowDefaults, hasFinishStep, isColumnRef, isColumnStartedFlow } from "@/lib/leadFlows/flowModel";
import { defaultMessagesFor } from "@/lib/leadFlows/presets";
import { releaseHeldImportRows } from "@/lib/leadFlows/importedRuns";
import { flowTenant } from "@/lib/leadFlows/tenant";
import { listStages } from "@/lib/pipeline/stageRepo";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { isHandledByWorkflow } from "@/lib/workflows/store";
import { normalizePhone } from "@/lib/whatsapp/phone";

const VALID_KEYS = new Set(TRIGGER_CATALOG.map((t) => t.key));

export interface TriggerListRow {
  key: string;
  label: string;
  description: string;
  status: TriggerStatus;
  enabled: boolean;
  messageCount: number;
}

/** Merge the fixed catalog with saved state (enabled + message counts). */
export function listTriggers(): TriggerListRow[] {
  const states = db.select().from(automationTriggers).all();
  const stateByKey = new Map(states.map((s) => [s.key, s]));
  const counts = new Map<string, number>();
  for (const m of db.select({ triggerKey: automationMessages.triggerKey }).from(automationMessages).all()) {
    counts.set(m.triggerKey, (counts.get(m.triggerKey) ?? 0) + 1);
  }
  return TRIGGER_CATALOG.map((t) => ({
    key: t.key,
    label: t.label,
    description: t.description,
    status: t.status,
    enabled: isTriggerEnabled(t.key, stateByKey.get(t.key)),
    messageCount: counts.get(t.key) ?? 0,
  }));
}

/** The flow settings the editor offers for a lead flow. */
export interface FlowEditorInfo {
  /** "Starts when a lead enters" is offered. */
  columnStarted: boolean;
  /** "If they have not replied by the end, move them to" is offered. */
  finishable: boolean;
  /** Call booked: later messages are counted back from the call. */
  beforeCall: boolean;
  /** The main board's columns, as column references. */
  columns: { ref: string; name: string }[];
}

export interface TriggerDetail extends TriggerInput {
  label: string;
  description: string;
  status: TriggerStatus;
  /** Lead flows only. */
  flow: FlowEditorInfo | null;
  /** This business's starter wording (its preset, else the neutral default), for "Use the default wording". */
  defaults: MessageInput[];
}

export function getTrigger(key: string): TriggerDetail | null {
  const def = TRIGGER_CATALOG.find((t) => t.key === key);
  if (!def) return null;
  const state = db.select().from(automationTriggers).where(eq(automationTriggers.key, key)).get();
  const messages = db
    .select()
    .from(automationMessages)
    .where(eq(automationMessages.triggerKey, key))
    .orderBy(asc(automationMessages.position))
    .all();
  const defaults = defaultMessagesFor(key, flowTenant()?.slug);
  // No message configured yet → offer the ready-made starter messages.
  const mapped =
    messages.length > 0
      ? messages.map((m) => ({
          id: m.id,
          channel: m.channel as Channel,
          subject: m.subject,
          template: m.template ?? "",
          attachmentFilename: m.attachmentFilename,
          attachmentOriginal: m.attachmentOriginal,
          delayValue: m.delayValue,
          delayUnit: m.delayUnit as IntervalUnit,
          matchInterest: m.matchInterest ?? null,
        }))
      : defaults.map((m) => ({ ...m }));
  const isFlow = LEAD_FLOW_KEY_SET.has(key);
  const finish = isFlow ? flowFinish(key, state) : null;
  const fd = flowDefaults(key);
  return {
    key,
    label: def.label,
    description: def.description,
    status: def.status,
    enabled: isTriggerEnabled(key, state),
    externalEnabled: state?.externalEnabled ?? false,
    messages: mapped,
    startColumn: isFlow ? (flowStartColumn(key, state) ?? "") : null,
    finishColumn: isFlow ? (finish?.column ?? "") : null,
    finishAfterValue: state?.finishAfterValue ?? fd.finishAfter?.value ?? 7,
    finishAfterUnit: (state?.finishAfterUnit as IntervalUnit | null | undefined) ?? fd.finishAfter?.unit ?? "days",
    flow: isFlow
      ? {
          columnStarted: isColumnStartedFlow(key),
          finishable: hasFinishStep(key),
          beforeCall: key === CALL_BOOKED_FLOW,
          columns: listStages().map((s) => ({ ref: columnRefFor(s), name: s.name })),
        }
      : null,
    defaults,
  };
}

function upsertTriggerState(key: string, patch: { enabled?: boolean; externalEnabled?: boolean }) {
  const existing = db.select().from(automationTriggers).where(eq(automationTriggers.key, key)).get();
  if (existing) {
    db.update(automationTriggers)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(automationTriggers.key, key))
      .run();
  } else {
    db.insert(automationTriggers)
      .values({ key, enabled: patch.enabled ?? false, externalEnabled: patch.externalEnabled ?? false })
      .run();
  }
}

export function setTriggerEnabled(key: string, enabled: boolean) {
  if (!VALID_KEYS.has(key)) return;
  // Coming-soon triggers can only ever be OFF — fireTrigger() already guards
  // on ACTIVE_TRIGGER_KEYS so this can't cause a real send either way, but
  // persisting `enabled: true` for one would still be a lie sitting in the
  // DB (Theme D1). Turning one off is always allowed.
  const persisted = enabled && ACTIVE_TRIGGER_KEYS.has(key);
  upsertTriggerState(key, { enabled: persisted });
  // An imported run waiting for this flow carries on, past steps skipped.
  if (persisted && LEAD_FLOW_KEY_SET.has(key)) releaseHeldImportRows(key);
}

/** A column reference to store: "" = none, a valid ref, else null (the default). */
function storedRef(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = v.trim();
  if (t === "") return "";
  return isColumnRef(t) ? t : null;
}

/** The flow columns of automation_triggers for a save (empty for a trigger that is not a lead flow). */
function flowColumns(input: TriggerInput) {
  if (!LEAD_FLOW_KEY_SET.has(input.key)) return {};
  const finishable = hasFinishStep(input.key);
  return {
    startColumn: isColumnStartedFlow(input.key) ? storedRef(input.startColumn) : null,
    finishColumn: finishable ? storedRef(input.finishColumn) : null,
    finishAfterValue: finishable && input.finishAfterValue != null ? Math.max(0, Math.min(1000, Math.round(input.finishAfterValue))) : null,
    finishAfterUnit: finishable && input.finishAfterUnit ? input.finishAfterUnit : null,
  };
}

export function saveTrigger(input: TriggerInput) {
  if (!VALID_KEYS.has(input.key)) return;
  const enabled = input.enabled && ACTIVE_TRIGGER_KEYS.has(input.key); // see setTriggerEnabled's comment
  db.transaction((tx) => {
    const existing = tx.select().from(automationTriggers).where(eq(automationTriggers.key, input.key)).get();
    if (existing) {
      tx.update(automationTriggers)
        .set({ enabled, externalEnabled: input.externalEnabled, ...flowColumns(input), updatedAt: new Date() })
        .where(eq(automationTriggers.key, input.key))
        .run();
    } else {
      tx.insert(automationTriggers)
        .values({ key: input.key, enabled, externalEnabled: input.externalEnabled, ...flowColumns(input) })
        .run();
    }
    tx.delete(automationMessages).where(eq(automationMessages.triggerKey, input.key)).run();
    input.messages.forEach((m: MessageInput, i) => {
      tx.insert(automationMessages)
        .values({
          triggerKey: input.key,
          position: i,
          channel: m.channel,
          subject: m.subject,
          template: m.template,
          attachmentFilename: m.attachmentFilename,
          attachmentOriginal: m.attachmentOriginal,
          delayValue: m.delayValue,
          delayUnit: m.delayUnit,
          matchInterest: m.matchInterest?.trim() || null,
        })
        .run();
    });
  });
  if (enabled && LEAD_FLOW_KEY_SET.has(input.key)) releaseHeldImportRows(input.key);
}

export interface SentRow {
  id: number;
  triggerKey: string;
  triggerName: string;
  channel: string;
  subject: string | null;
  sentTo: string | null;
  recipientName: string | null;
  status: string;
  body: string | null;
  error: string | null;
  leadId: number | null;
  clientId: number | null;
  sentAt: number;
}

export interface ListSentOptions {
  limit?: number;
  offset?: number;
  channel?: string | null;
  status?: string | null;
  q?: string | null;
}

export interface SentSummaryCounts {
  total: number;
  matchingTotal: number;
  channels: {
    all: number;
    whatsapp: number;
    email: number;
    chat: number;
    push: number;
  };
  statuses: {
    all: number;
    sent: number;
    failed: number;
  };
  hasChat: boolean;
  hasPush: boolean;
}

function phoneVariants(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  const out = new Set<string>();
  if (trimmed) out.add(trimmed);
  const digits = normalizePhone(trimmed);
  if (digits) {
    out.add(digits);
    out.add(`+${digits}`);
    if (digits.startsWith("353") && digits.length > 3) {
      out.add(`0${digits.slice(3)}`);
    }
  }
  return Array.from(out);
}

function buildSentSearchFilter(q?: string | null) {
  const trimmed = q?.trim();
  if (!trimmed) return null;
  const pattern = `%${trimmed}%`;
  const clauses = [
    like(automationLog.triggerName, pattern),
    like(automationLog.triggerKey, pattern),
    like(automationLog.subject, pattern),
    like(automationLog.sentTo, pattern),
    like(automationLog.body, pattern),
    like(automationLog.error, pattern),
  ];

  // Also match by client or lead name so searching "Sarah" finds all rows sent to Sarah's email/phone.
  if (trimmed.length >= 2) {
    const clientNameExpr = sql<string>`trim(coalesce(${clients.firstName}, '') || ' ' || coalesce(${clients.lastName}, ''))`;
    const leadNameExpr = sql<string>`trim(coalesce(${leads.firstName}, '') || ' ' || coalesce(${leads.lastName}, ''))`;

    const matchedClients = db
      .select({ id: clients.id, email: clients.email, phone: clients.phone })
      .from(clients)
      .where(like(clientNameExpr, pattern))
      .limit(150)
      .all();

    const matchedLeads = db
      .select({ id: leads.id, email: leads.email, phone: leads.phone })
      .from(leads)
      .where(like(leadNameExpr, pattern))
      .limit(150)
      .all();

    const clientIds = matchedClients.map((c) => c.id);
    const leadIds = matchedLeads.map((l) => l.id);
    const emails = new Set<string>();
    const phones = new Set<string>();

    for (const c of matchedClients) {
      if (c.email?.trim()) emails.add(c.email.trim().toLowerCase());
      for (const v of phoneVariants(c.phone)) phones.add(v);
    }
    for (const l of matchedLeads) {
      if (l.email?.trim()) emails.add(l.email.trim().toLowerCase());
      for (const v of phoneVariants(l.phone)) phones.add(v);
    }

    if (clientIds.length > 0) clauses.push(inArray(automationLog.clientId, clientIds));
    if (leadIds.length > 0) clauses.push(inArray(automationLog.leadId, leadIds));
    if (emails.size > 0) {
      clauses.push(inArray(sql<string>`lower(trim(coalesce(${automationLog.sentTo}, '')))`, Array.from(emails)));
    }
    if (phones.size > 0) {
      clauses.push(inArray(automationLog.sentTo, Array.from(phones)));
    }
  }

  return or(...clauses);
}

interface RecipientContactHit {
  name: string;
  clientId: number | null;
  leadId: number | null;
}

function loadRecipientLookup() {
  const clientById = new Map<number, RecipientContactHit>();
  const clientByEmail = new Map<string, RecipientContactHit>();
  const clientByPhone = new Map<string, RecipientContactHit>();
  const leadById = new Map<number, RecipientContactHit>();
  const leadByEmail = new Map<string, RecipientContactHit>();
  const leadByPhone = new Map<string, RecipientContactHit>();

  const clientRows = db
    .select({
      id: clients.id,
      firstName: clients.firstName,
      lastName: clients.lastName,
      email: clients.email,
      phone: clients.phone,
    })
    .from(clients)
    .all();

  for (const c of clientRows) {
    const name = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
    if (!name) continue;
    const hit: RecipientContactHit = { name, clientId: c.id, leadId: null };
    clientById.set(c.id, hit);
    if (c.email?.trim()) clientByEmail.set(c.email.trim().toLowerCase(), hit);
    const digits = normalizePhone(c.phone);
    if (digits) clientByPhone.set(digits, hit);
  }

  const leadRows = db
    .select({
      id: leads.id,
      firstName: leads.firstName,
      lastName: leads.lastName,
      email: leads.email,
      phone: leads.phone,
      clientId: leads.clientId,
    })
    .from(leads)
    .all();

  for (const l of leadRows) {
    const name = [l.firstName, l.lastName].filter(Boolean).join(" ").trim();
    if (!name) continue;
    const hit: RecipientContactHit = {
      name,
      clientId: l.clientId ?? null,
      leadId: l.id,
    };
    leadById.set(l.id, hit);
    if (l.email?.trim() && !leadByEmail.has(l.email.trim().toLowerCase())) {
      leadByEmail.set(l.email.trim().toLowerCase(), hit);
    }
    const digits = normalizePhone(l.phone);
    if (digits && !leadByPhone.has(digits)) {
      leadByPhone.set(digits, hit);
    }
  }

  return function resolve(row: {
    clientId: number | null;
    leadId: number | null;
    sentTo: string | null;
  }): RecipientContactHit | null {
    if (row.clientId != null) {
      const byClient = clientById.get(row.clientId);
      if (byClient) return byClient;
    }
    if (row.leadId != null) {
      const byLead = leadById.get(row.leadId);
      if (byLead) return byLead;
    }
    const raw = row.sentTo?.trim();
    if (!raw) return null;
    if (raw.includes("@")) {
      const lower = raw.toLowerCase();
      return clientByEmail.get(lower) ?? leadByEmail.get(lower) ?? null;
    }
    const digits = normalizePhone(raw);
    if (digits) {
      return clientByPhone.get(digits) ?? leadByPhone.get(digits) ?? null;
    }
    return null;
  };
}

/** Faceted full-table counts for /automations/sent (channel + status pills across all rows, not just the loaded slice). */
export function getSentSummaryCounts(opts?: {
  channel?: string | null;
  status?: string | null;
  q?: string | null;
}): SentSummaryCounts {
  const searchFilter = buildSentSearchFilter(opts?.q);
  const channelExpr = sql<string>`lower(coalesce(${automationLog.channel}, ''))`;
  const statusExpr = sql<string>`lower(coalesce(${automationLog.status}, ''))`;

  const base = db
    .select({
      channel: channelExpr,
      status: statusExpr,
      cnt: sql<number>`count(*)`,
    })
    .from(automationLog);

  const rows = (searchFilter ? base.where(searchFilter) : base)
    .groupBy(channelExpr, statusExpr)
    .all();

  const activeChannel = opts?.channel?.trim().toLowerCase() || "all";
  const activeStatus = opts?.status?.trim().toLowerCase() || "all";
  const channels = { all: 0, whatsapp: 0, email: 0, chat: 0, push: 0 };
  const statuses = { all: 0, sent: 0, failed: 0 };
  let total = 0;
  let matchingTotal = 0;
  let hasChat = false;
  let hasPush = false;

  for (const r of rows) {
    const n = Number(r.cnt) || 0;
    if (n <= 0) continue;
    const ch =
      r.channel === "client_chat"
        ? "chat"
        : r.channel === "client_push"
          ? "push"
          : r.channel;
    const st = r.status === "failed" ? "failed" : "sent";
    total += n;
    if (ch === "chat") hasChat = true;
    if (ch === "push") hasPush = true;

    const statusMatches = activeStatus === "all" || activeStatus === st;
    const channelMatches = activeChannel === "all" || activeChannel === ch;

    if (statusMatches) {
      channels.all += n;
      if (ch === "whatsapp") channels.whatsapp += n;
      else if (ch === "email") channels.email += n;
      else if (ch === "chat") channels.chat += n;
      else if (ch === "push") channels.push += n;
    }
    if (channelMatches) {
      statuses.all += n;
      if (st === "failed") statuses.failed += n;
      else statuses.sent += n;
    }
    if (statusMatches && channelMatches) {
      matchingTotal += n;
    }
  }

  return { total, matchingTotal, channels, statuses, hasChat, hasPush };
}

/** Sent-automation log with pagination, channel/status/text filtering, and full delivery details. */
export function listSent(opts?: ListSentOptions): SentRow[] {
  const limit = Math.max(1, Math.min(1000, Math.round(opts?.limit ?? 250)));
  const offset = Math.max(0, Math.round(opts?.offset ?? 0));
  const filters = [];
  const channel = opts?.channel?.trim().toLowerCase();
  if (channel && channel !== "all") {
    if (channel === "chat") {
      filters.push(sql`lower(coalesce(${automationLog.channel}, '')) in ('chat', 'client_chat')`);
    } else if (channel === "push") {
      filters.push(sql`lower(coalesce(${automationLog.channel}, '')) in ('push', 'client_push')`);
    } else {
      filters.push(sql`lower(coalesce(${automationLog.channel}, '')) = ${channel}`);
    }
  }
  const status = opts?.status?.trim().toLowerCase();
  if (status && status !== "all") {
    if (status === "failed") {
      filters.push(sql`lower(coalesce(${automationLog.status}, '')) = 'failed'`);
    } else if (status === "sent") {
      filters.push(sql`lower(coalesce(${automationLog.status}, '')) != 'failed'`);
    } else {
      filters.push(sql`lower(coalesce(${automationLog.status}, '')) = ${status}`);
    }
  }
  const searchFilter = buildSentSearchFilter(opts?.q);
  if (searchFilter) filters.push(searchFilter);

  const base = db.select().from(automationLog);
  const query = filters.length > 0 ? base.where(and(...filters)) : base;
  const rows = query
    .orderBy(desc(automationLog.sentAt), desc(automationLog.id))
    .limit(limit)
    .offset(offset)
    .all();

  if (rows.length === 0) return [];
  const resolveRecipient = loadRecipientLookup();

  return rows.map((r) => {
    const hit = resolveRecipient({
      clientId: r.clientId ?? null,
      leadId: r.leadId ?? null,
      sentTo: r.sentTo ?? null,
    });
    return {
      id: r.id,
      triggerKey: r.triggerKey,
      triggerName: r.triggerName || TRIGGER_LABELS[r.triggerKey] || r.triggerKey,
      channel: r.channel,
      subject: r.subject,
      sentTo: r.sentTo,
      recipientName: hit?.name ?? null,
      status: r.status,
      body: r.body ?? null,
      error: r.error ?? null,
      leadId: r.leadId ?? hit?.leadId ?? null,
      clientId: r.clientId ?? hit?.clientId ?? null,
      sentAt: r.sentAt.getTime(),
    };
  });
}

// ── Sending engine (email channel) ──────────────────────────────────────────

/**
 * Fire an automation trigger for a client. v1 delivers the EMAIL-channel
 * messages with no delay, personalising short-codes and logging each send.
 * Never throws — a failed automation must not break the action that called it.
 * (Push/chat channels and delayed messages need the client-app + scheduler and
 * are skipped for now.)
 *
 * Only dispatches ACTIVE_TRIGGER_KEYS (automationModel.ts) — the other 6
 * catalog entries are "coming_soon": configurable in the UI, but nothing
 * calls fireTrigger() for them, and even if something did, this guard stops
 * it from silently doing anything (improvement-plan-2026-08.md Theme D1).
 */
export async function fireTrigger(triggerKey: string, clientId: number): Promise<void> {
  try {
    if (!VALID_KEYS.has(triggerKey)) return;
    if (!ACTIVE_TRIGGER_KEYS.has(triggerKey)) return;

    if (triggerKey === "new_client_created") {
      await emitWorkflowEvent({ type: "client.created", clientId });
    } else if (triggerKey === "client_check_in") {
      await emitWorkflowEvent({ type: "client.checkin_submitted", clientId });
    } else if (triggerKey === "initial_qa_form") {
      await emitWorkflowEvent({ type: "client.initial_qa_completed", clientId });
    } else if (triggerKey === "workout_plan_added") {
      await emitWorkflowEvent({ type: "client.plan_assigned", clientId, planKind: "workout", context: { planKind: "workout" } });
    } else if (triggerKey === "nutrition_plan_added") {
      await emitWorkflowEvent({ type: "client.plan_assigned", clientId, planKind: "nutrition", context: { planKind: "nutrition" } });
    }
    if (isHandledByWorkflow(triggerKey)) return;

    const state = db.select().from(automationTriggers).where(eq(automationTriggers.key, triggerKey)).get();
    if (!state?.enabled) return;

    // Configured messages, or the ready-made default if none saved.
    const saved = db
      .select()
      .from(automationMessages)
      .where(eq(automationMessages.triggerKey, triggerKey))
      .orderBy(asc(automationMessages.position))
      .all();
    const messages: (Pick<MessageInput, "channel" | "subject" | "template" | "delayValue"> & { position: number })[] =
      saved.length > 0
        ? saved.map((m, idx) => ({ position: m.position ?? idx, channel: m.channel as Channel, subject: m.subject, template: m.template ?? "", delayValue: m.delayValue }))
        : (DEFAULT_MESSAGES[triggerKey] ?? []).map((m, idx) => ({ position: idx, channel: m.channel, subject: m.subject, template: m.template, delayValue: m.delayValue }));

    const emailMessages = messages.filter((m) => isMessageLive(m) && m.template.trim());
    if (emailMessages.length === 0) return;

    const client = db
      .select({ firstName: clients.firstName, lastName: clients.lastName, email: clients.email })
      .from(clients)
      .where(eq(clients.id, clientId))
      .get();
    if (!client?.email) return; // no address to send to

    const businessName = getBusinessProfile().businessName;
    const accent = getTheme().accent;
    const label = TRIGGER_LABELS[triggerKey] ?? triggerKey;
    const vars = { firstName: client.firstName, lastName: client.lastName, businessName };

    for (const m of emailMessages) {
      const subject = applyShortcodes((m.subject ?? "").trim() || `A message from ${businessName}`, vars);
      const bodyText = applyShortcodes(m.template, vars);
      const html = renderEmailShell({
        businessName,
        accent,
        bodyHtml: textToParagraphs(bodyText),
        footer: `Sent by ${businessName}.`,
      });
      const res = await sendEmail({ to: client.email, subject, html, text: bodyText });
      db.insert(automationLog)
        .values({
          triggerKey,
          triggerName: label,
          channel: "email",
          subject,
          sentTo: client.email,
          status: res.ok ? "sent" : "failed",
          messagePosition: m.position,
          body: bodyText,
          clientId,
          error: res.ok ? null : ("error" in res && typeof res.error === "string" ? res.error : "Send failed."),
          sentAt: new Date(),
        })
        .run();
    }
  } catch {
    // swallow — never break the calling action
  }
}
