import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  appointments,
  automationLog,
  automationQueue,
  clientMessages,
  clients,
  leads,
  therapies,
} from "@/lib/db/schema";
import {
  APPOINTMENT_TRIGGER_KEYS,
  LEAD_SEQUENCE_KEYS,
  TRIGGER_LABELS,
  type MessageInput,
} from "@/lib/automationModel";
import { getTrigger } from "@/lib/automations";
import { parseAppointmentTherapyIds } from "@/lib/appointments/lifecycle";
import { formatAppointmentDay } from "@/lib/appointments/notificationsModel";
import {
  describeMessageLabel,
  matchClientMessageBody,
  normalizePhoneDigits,
  parseAppointmentIdFromLogSubject,
  resolveLogRowMessageIndex,
  resolveQueueRowMessageIndex,
  summarizeHistory,
  type AutomationHistoryEntry,
  type AutomationHistoryResponse,
  type AutomationHistoryStatus,
  type AutomationMessageBucket,
} from "./historyModel";

const LEAD_SEQUENCE_SET = new Set<string>(LEAD_SEQUENCE_KEYS);
const DEFAULT_LIMIT = 200;
const SQLITE_CHUNK = 400;

function queryInChunks<T>(ids: number[], fetchChunk: (chunk: number[]) => T[]): T[] {
  if (ids.length === 0) return [];
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += SQLITE_CHUNK) {
    out.push(...fetchChunk(ids.slice(i, i + SQLITE_CHUNK)));
  }
  return out;
}

function normalizeStatus(raw: string | null | undefined): AutomationHistoryStatus {
  if (raw === "queued" || raw === "sent" || raw === "failed" || raw === "cancelled" || raw === "held") {
    return raw;
  }
  return "sent";
}

function buildLeadFlowHistory(triggerKey: string, editorMessages: MessageInput[]): AutomationHistoryEntry[] {
  const rows = db
    .select()
    .from(automationQueue)
    .where(and(eq(automationQueue.triggerKey, triggerKey), eq(automationQueue.kind, "message")))
    .orderBy(desc(automationQueue.sentAt), desc(automationQueue.dueAt), desc(automationQueue.id))
    .all();

  if (rows.length === 0) return [];

  const leadIds = [...new Set(rows.map((r) => r.leadId).filter((id): id is number => id != null))];
  const leadMap = new Map(
    queryInChunks(leadIds, (chunk) =>
      db
        .select({
          id: leads.id,
          firstName: leads.firstName,
          lastName: leads.lastName,
          email: leads.email,
          phone: leads.phone,
          therapyInterest: leads.therapyInterest,
        })
        .from(leads)
        .where(inArray(leads.id, chunk))
        .all(),
    ).map((l) => [l.id, l]),
  );

  const entries: AutomationHistoryEntry[] = rows.map((r) => {
    const lead = r.leadId != null ? leadMap.get(r.leadId) : undefined;
    const msgIdx = resolveQueueRowMessageIndex(
      {
        messagePosition: r.messagePosition,
        step: r.step,
        channel: r.channel,
        subject: r.subject,
      },
      editorMessages,
      lead?.therapyInterest,
    );
    const fullName = [lead?.firstName, lead?.lastName].filter(Boolean).join(" ").trim();
    const contact = r.sendTo || lead?.phone || lead?.email || null;
    const sentAt = r.sentAt ? r.sentAt.getTime() : null;
    const dueAt = r.dueAt.getTime();
    const status = normalizeStatus(r.status);
    const timestamp = sentAt ?? dueAt;

    return {
      id: `q:${r.id}`,
      triggerKey,
      messageIndex: msgIdx,
      messageLabel:
        msgIdx != null
          ? describeMessageLabel(triggerKey, msgIdx, editorMessages[msgIdx])
          : "Automated message",
      recipientName: fullName || contact || "Unknown lead",
      recipientContact: contact,
      recipientHref: lead ? `/leads/${lead.id}` : null,
      runHref: r.runId != null ? `/automations/${triggerKey}/runs/${r.runId}` : null,
      channel: r.channel,
      status,
      subject: r.subject ?? null,
      body: r.body || null,
      error: r.error ?? null,
      timestamp,
      dueAt,
      sentAt,
      meta: lead?.therapyInterest?.trim() ? `Interest: ${lead.therapyInterest.trim()}` : null,
    };
  });

  entries.sort((a, b) => b.timestamp - a.timestamp);
  return entries;
}

function buildLogHistory(triggerKey: string, editorMessages: MessageInput[]): AutomationHistoryEntry[] {
  const rows = db
    .select()
    .from(automationLog)
    .where(eq(automationLog.triggerKey, triggerKey))
    .orderBy(desc(automationLog.sentAt), desc(automationLog.id))
    .all();

  if (rows.length === 0) return [];

  const isApptTrigger = APPOINTMENT_TRIGGER_KEYS.has(triggerKey);

  // 1. Resolve referenced appointments for appointment triggers (gives exact client + treatment + time).
  const apptIdByRowId = new Map<number, number>();
  const apptIds = new Set<number>();
  if (isApptTrigger) {
    for (const r of rows) {
      const apptId = parseAppointmentIdFromLogSubject(r.subject);
      if (apptId != null) {
        apptIdByRowId.set(r.id, apptId);
        apptIds.add(apptId);
      }
    }
  }

  const apptRows = queryInChunks([...apptIds], (chunk) =>
    db
      .select({
        id: appointments.id,
        clientId: appointments.clientId,
        date: appointments.date,
        startTime: appointments.startTime,
        therapyIds: appointments.therapyIds,
      })
      .from(appointments)
      .where(inArray(appointments.id, chunk))
      .all(),
  );
  const apptMap = new Map(apptRows.map((a) => [a.id, a]));

  const therapyIds = new Set<number>();
  for (const a of apptRows) {
    for (const tid of parseAppointmentTherapyIds(a.therapyIds)) therapyIds.add(tid);
  }
  const therapyMap = new Map(
    queryInChunks([...therapyIds], (chunk) =>
      db
        .select({ id: therapies.id, name: therapies.name })
        .from(therapies)
        .where(inArray(therapies.id, chunk))
        .all(),
    ).map((t) => [t.id, t.name]),
  );

  // 2. Collect all directly linked clientIds + fallback contact matching against clients.
  const directClientIds = new Set<number>();
  for (const r of rows) {
    if (r.clientId != null) directClientIds.add(r.clientId);
  }
  for (const a of apptRows) directClientIds.add(a.clientId);

  const needsContactFallback = rows.some((r) => {
    const apptId = apptIdByRowId.get(r.id);
    const appt = apptId != null ? apptMap.get(apptId) : undefined;
    return r.clientId == null && !appt && Boolean(r.sentTo);
  });

  const clientRows = needsContactFallback
    ? db
        .select({
          id: clients.id,
          firstName: clients.firstName,
          lastName: clients.lastName,
          email: clients.email,
          phone: clients.phone,
        })
        .from(clients)
        .all()
    : queryInChunks([...directClientIds], (chunk) =>
        db
          .select({
            id: clients.id,
            firstName: clients.firstName,
            lastName: clients.lastName,
            email: clients.email,
            phone: clients.phone,
          })
          .from(clients)
          .where(inArray(clients.id, chunk))
          .all(),
      );

  const clientById = new Map(clientRows.map((c) => [c.id, c]));
  const clientByEmail = new Map<string, (typeof clientRows)[number]>();
  const clientByPhone = new Map<string, (typeof clientRows)[number]>();
  for (const c of clientRows) {
    if (c.email?.trim()) clientByEmail.set(c.email.trim().toLowerCase(), c);
    const norm = normalizePhoneDigits(c.phone);
    if (norm) clientByPhone.set(norm, c);
  }

  // 3. For legacy WhatsApp rows missing `body`, look up outbound WhatsApp messages in client_messages.
  const legacyWaClientIds = new Set<number>();
  const resolvedClientByRowId = new Map<number, (typeof clientRows)[number] | undefined>();
  for (const r of rows) {
    const apptId = apptIdByRowId.get(r.id);
    const appt = apptId != null ? apptMap.get(apptId) : undefined;
    const cid = r.clientId ?? appt?.clientId ?? null;
    let client = cid != null ? clientById.get(cid) : undefined;
    if (!client && r.sentTo?.trim()) {
      const target = r.sentTo.trim();
      client = target.includes("@")
        ? clientByEmail.get(target.toLowerCase())
        : clientByPhone.get(normalizePhoneDigits(target));
    }
    resolvedClientByRowId.set(r.id, client);
    if (!r.body && r.channel === "whatsapp" && client) {
      legacyWaClientIds.add(client.id);
    }
  }

  const clientWaMessages = new Map<number, { sentAtMs: number; content: string }[]>();
  if (legacyWaClientIds.size > 0) {
    const msgs = queryInChunks([...legacyWaClientIds], (chunk) =>
      db
        .select({
          clientId: clientMessages.clientId,
          content: clientMessages.content,
          sentAt: clientMessages.sentAt,
          createdAt: clientMessages.createdAt,
        })
        .from(clientMessages)
        .where(
          and(
            inArray(clientMessages.clientId, chunk),
            eq(clientMessages.direction, "outbound"),
            eq(clientMessages.channel, "whatsapp"),
          ),
        )
        .all(),
    );
    for (const m of msgs) {
      const ms = (m.sentAt ?? m.createdAt).getTime();
      const list = clientWaMessages.get(m.clientId) ?? [];
      list.push({ sentAtMs: ms, content: m.content });
      clientWaMessages.set(m.clientId, list);
    }
  }

  return rows.map((r) => {
    const msgIdx = resolveLogRowMessageIndex(
      triggerKey,
      {
        messagePosition: r.messagePosition,
        triggerName: r.triggerName,
        channel: r.channel,
        subject: r.subject,
      },
      editorMessages,
    );
    const apptId = apptIdByRowId.get(r.id);
    const appt = apptId != null ? apptMap.get(apptId) : undefined;
    const client = resolvedClientByRowId.get(r.id);
    const fullName = [client?.firstName, client?.lastName].filter(Boolean).join(" ").trim();
    const sentAtMs = r.sentAt.getTime();

    let body = r.body ?? null;
    if (!body && r.channel === "whatsapp" && client) {
      body = matchClientMessageBody(sentAtMs, clientWaMessages.get(client.id) ?? []);
    }

    let meta: string | null = null;
    if (appt) {
      const treatmentNames = parseAppointmentTherapyIds(appt.therapyIds)
        .map((tid) => therapyMap.get(tid))
        .filter((n): n is string => Boolean(n))
        .join(" + ");
      const when = `${formatAppointmentDay(appt.date)} at ${appt.startTime}`;
      meta = treatmentNames ? `${treatmentNames} · ${when}` : when;
    }

    // For appointment triggers, r.subject is the dedupe key ("24h reminder — Mon 4 Jan at 10:10 (#123)").
    // Only display subject as an email subject when channel is email and not solely a raw dedupe tag.
    const cleanSubject = isApptTrigger
      ? r.subject?.replace(/\s*\(#\d+\)\s*$/, "") ?? null
      : r.subject ?? null;

    return {
      id: `log:${r.id}`,
      triggerKey,
      messageIndex: msgIdx,
      messageLabel: describeMessageLabel(triggerKey, msgIdx, editorMessages[msgIdx]),
      recipientName: fullName || r.sentTo || "Unknown client",
      recipientContact: r.sentTo || client?.phone || client?.email || null,
      recipientHref: client ? `/clients/${client.id}` : null,
      runHref: null,
      channel: r.channel,
      status: normalizeStatus(r.status),
      subject: cleanSubject,
      body,
      error: r.error ?? null,
      timestamp: sentAtMs,
      dueAt: null,
      sentAt: sentAtMs,
      meta,
    };
  });
}

function loadAllTriggerEntries(triggerKey: string, editorMessages: MessageInput[]): AutomationHistoryEntry[] {
  if (LEAD_SEQUENCE_SET.has(triggerKey)) {
    return buildLeadFlowHistory(triggerKey, editorMessages);
  }
  return buildLogHistory(triggerKey, editorMessages);
}

/**
 * Lightweight count breakdown for the TriggerEditor page header and every
 * MessageCard header ("History · 14") without serialising full message bodies.
 */
export function getTriggerHistoryCounts(triggerKey: string): {
  total: number;
  byMessage: Record<number, number>;
} {
  const trigger = getTrigger(triggerKey);
  if (!trigger) return { total: 0, byMessage: {} };
  const entries = loadAllTriggerEntries(triggerKey, trigger.messages);
  const byMessage: Record<number, number> = {};
  for (const e of entries) {
    if (e.messageIndex != null) {
      byMessage[e.messageIndex] = (byMessage[e.messageIndex] ?? 0) + 1;
    }
  }
  return { total: entries.length, byMessage };
}

/**
 * Full message delivery history for an automation trigger, optionally scoped
 * to one message card (`messageIndex`, 0-based).
 */
export function getAutomationHistory(
  triggerKey: string,
  opts: {
    messageIndex?: number | null;
    status?: AutomationHistoryStatus | "all";
    query?: string;
    limit?: number;
  } = {},
): AutomationHistoryResponse | null {
  const trigger = getTrigger(triggerKey);
  if (!trigger) return null;

  const allEntries = loadAllTriggerEntries(triggerKey, trigger.messages);

  // Per-message bucket counts across all statuses for the drawer step switcher.
  const countByIdx = new Map<number, number>();
  for (const e of allEntries) {
    if (e.messageIndex != null) {
      countByIdx.set(e.messageIndex, (countByIdx.get(e.messageIndex) ?? 0) + 1);
    }
  }
  const messages: AutomationMessageBucket[] = trigger.messages.map((m, idx) => ({
    index: idx,
    label: describeMessageLabel(triggerKey, idx, m),
    channel: m.channel,
    count: countByIdx.get(idx) ?? 0,
  }));

  // Scope to a single message card if requested.
  const scoped =
    opts.messageIndex != null
      ? allEntries.filter((e) => e.messageIndex === opts.messageIndex)
      : allEntries;

  const summary = summarizeHistory(scoped);

  // Apply status + search filter.
  const statusFilter = opts.status && opts.status !== "all" ? opts.status : null;
  const q = (opts.query ?? "").trim().toLowerCase();
  const filtered = scoped.filter((e) => {
    if (statusFilter && e.status !== statusFilter) return false;
    if (!q) return true;
    return (
      e.recipientName.toLowerCase().includes(q) ||
      (e.recipientContact ?? "").toLowerCase().includes(q) ||
      (e.subject ?? "").toLowerCase().includes(q) ||
      (e.body ?? "").toLowerCase().includes(q) ||
      (e.meta ?? "").toLowerCase().includes(q) ||
      (e.error ?? "").toLowerCase().includes(q)
    );
  });

  const limit = Math.max(1, Math.min(500, opts.limit ?? DEFAULT_LIMIT));
  const entries = filtered.slice(0, limit);

  return {
    triggerKey,
    triggerLabel: TRIGGER_LABELS[triggerKey] ?? trigger.label,
    messageIndex: opts.messageIndex ?? null,
    messages,
    summary,
    entries,
    truncated: filtered.length > entries.length,
    totalMatching: filtered.length,
  };
}
