import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import {
  appointments,
  automationLog,
  automationMessages,
  automationTriggers,
  clients,
  therapies,
  workflowRuns,
  workflows,
} from "@/lib/db/schema";
import {
  applyShortcodes,
  DEFAULT_MESSAGES,
  type Channel,
} from "@/lib/automationModel";
import { isTriggerEnabled } from "@/lib/automations/nurture";
import { isHandledByWorkflow } from "@/lib/workflows/store";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getTheme } from "@/lib/settings";
import { renderEmailShell, sendEmail, textToParagraphs } from "@/lib/email";
import { sendReply } from "@/lib/chat";
import { addDays, dateKey } from "@/lib/trainingProgress";
import { appointmentDepositStatus, parseAppointmentTherapyIds } from "./lifecycle";
import {
  appointmentLogSubject,
  appointmentReminderDue,
  formatAppointmentDay,
  formatDepositLine,
  isFutureAppointment,
  type ReminderKind,
} from "./notificationsModel";

/**
 * Delivery adapter at the Appointment notifications seam.
 * Production uses Whapi WhatsApp + SMTP/Resend; tests inject an in-memory adapter.
 */
export interface AppointmentNotificationTransport {
  sendWhatsApp(args: { clientId: number; phone: string; text: string }): Promise<void>;
  sendEmail(args: { to: string; subject: string; html: string; text: string }): Promise<{ ok: boolean }>;
}

const defaultNotificationTransport: AppointmentNotificationTransport = {
  async sendWhatsApp({ clientId, text }) {
    await sendReply({
      to: { type: "client", id: clientId },
      on: "whatsapp",
      text,
      by: "automation",
    });
  },
  async sendEmail(args) {
    return sendEmail(args);
  },
};

function triggerIsEnabled(key: "appointment_confirmed" | "appointment_reminder"): boolean {
  const row = db
    .select({ enabled: automationTriggers.enabled })
    .from(automationTriggers)
    .where(eq(automationTriggers.key, key))
    .get();
  return isTriggerEnabled(key, row);
}

function alreadyLogged(triggerKey: string, subject: string): boolean {
  const row = db
    .select({ id: automationLog.id })
    .from(automationLog)
    .where(and(eq(automationLog.triggerKey, triggerKey), eq(automationLog.subject, subject)))
    .limit(1)
    .get();
  return Boolean(row);
}

function logDelivery(args: {
  triggerKey: string;
  triggerName: string;
  channel: Channel;
  subject: string;
  sentTo: string;
  status: "sent" | "failed";
  messagePosition: number;
  body: string;
  clientId: number;
  error?: string | null;
}) {
  db.insert(automationLog)
    .values({
      triggerKey: args.triggerKey,
      triggerName: args.triggerName,
      channel: args.channel,
      subject: args.subject,
      sentTo: args.sentTo,
      status: args.status,
      messagePosition: args.messagePosition,
      body: args.body,
      clientId: args.clientId,
      error: args.error ?? null,
    })
    .run();
}

function templateFor(
  triggerKey: "appointment_confirmed" | "appointment_reminder",
  reminderKind?: ReminderKind,
): { subject: string | null; body: string } {
  const saved = db
    .select()
    .from(automationMessages)
    .where(eq(automationMessages.triggerKey, triggerKey))
    .orderBy(asc(automationMessages.position))
    .all();

  if (saved.length > 0) {
    if (triggerKey === "appointment_reminder" && reminderKind === "2h" && saved.length >= 2) {
      const m = saved[1]!;
      if (m.template?.trim()) return { subject: m.subject, body: m.template };
    }
    const first = saved[0]!;
    if (first.template?.trim()) return { subject: first.subject, body: first.template };
  }

  const defaults = DEFAULT_MESSAGES[triggerKey] ?? [];
  if (triggerKey === "appointment_reminder" && reminderKind === "2h" && defaults.length >= 2) {
    return { subject: defaults[1]!.subject, body: defaults[1]!.template };
  }
  const firstDefault = defaults[0];
  return {
    subject: firstDefault?.subject ?? null,
    body: firstDefault?.template ?? "",
  };
}

function loadAppointmentDetails(appointmentId: number) {
  const appt = db.select().from(appointments).where(eq(appointments.id, appointmentId)).get();
  if (!appt) return null;
  const client = db.select().from(clients).where(eq(clients.id, appt.clientId)).get();
  if (!client) return null;

  const tIds = parseAppointmentTherapyIds(appt.therapyIds);
  const therapyRows = tIds.length
    ? db.select({ id: therapies.id, name: therapies.name }).from(therapies).where(inArray(therapies.id, tIds)).all()
    : [];
  const treatmentName = therapyRows.map((t) => t.name).join(" + ") || "appointment";

  const deposit = appointmentDepositStatus({
    id: appt.id,
    status: appt.status,
    totalPriceEur: appt.totalPriceEur ?? 0,
  });
  const depositLine = deposit.isPartial
    ? formatDepositLine(deposit.paidEur, deposit.totalEur)
    : "";

  return { appt, client, treatmentName, depositLine };
}

function buildNotificationVars(
  details: NonNullable<ReturnType<typeof loadAppointmentDetails>>,
  profile: { businessName: string; phone: string },
) {
  const { appt, client, treatmentName, depositLine } = details;
  return {
    firstName: client.firstName,
    lastName: client.lastName,
    businessName: profile.businessName,
    businessPhone: profile.phone,
    treatment: treatmentName,
    appointmentDay: formatAppointmentDay(appt.date),
    appointmentTime: appt.startTime,
    depositLine,
  };
}

async function deliverToClient(
  args: {
    clientId: number;
    clientEmail: string | null;
    clientPhone: string | null;
    subject: string;
    body: string;
    logSubject: string;
    triggerKey: string;
    triggerName: string;
    messagePosition: number;
  },
  transport: AppointmentNotificationTransport,
): Promise<boolean> {
  // 1. Prefer WhatsApp when the client has a phone number and WhatsApp is connected.
  if (args.clientPhone?.trim()) {
    try {
      await transport.sendWhatsApp({
        clientId: args.clientId,
        phone: args.clientPhone.trim(),
        text: args.body,
      });
      logDelivery({
        triggerKey: args.triggerKey,
        triggerName: args.triggerName,
        channel: "whatsapp",
        subject: args.logSubject,
        sentTo: args.clientPhone.trim(),
        status: "sent",
        messagePosition: args.messagePosition,
        body: args.body,
        clientId: args.clientId,
      });
      return true;
    } catch {
      // WhatsApp unavailable or not connected — fall back to email below.
    }
  }

  // 2. Email fallback when client has an email address.
  if (args.clientEmail?.trim()) {
    try {
      const profile = getBusinessProfile();
      const theme = getTheme();
      const html = renderEmailShell({
        businessName: profile.businessName,
        accent: theme.accent,
        heading: args.subject,
        bodyHtml: textToParagraphs(args.body),
      });
      const res = await transport.sendEmail({
        to: args.clientEmail.trim(),
        subject: args.subject,
        html,
        text: args.body,
      });
      logDelivery({
        triggerKey: args.triggerKey,
        triggerName: args.triggerName,
        channel: "email",
        subject: args.logSubject,
        sentTo: args.clientEmail.trim(),
        status: res.ok ? "sent" : "failed",
        messagePosition: args.messagePosition,
        body: args.body,
        clientId: args.clientId,
        error: res.ok ? null : "Email delivery failed.",
      });
      return res.ok;
    } catch (err) {
      logDelivery({
        triggerKey: args.triggerKey,
        triggerName: args.triggerName,
        channel: "email",
        subject: args.logSubject,
        sentTo: args.clientEmail.trim(),
        status: "failed",
        messagePosition: args.messagePosition,
        body: args.body,
        clientId: args.clientId,
        error: err instanceof Error ? err.message.slice(0, 300) : "Email delivery failed.",
      });
      return false;
    }
  }

  return false;
}

/**
 * Send an immediate booking or reschedule confirmation for a 1-to-1 appointment
 * (WhatsApp first, falling back to Email), including the 12-hour cancellation
 * policy and any deposit balance line. Fail-soft: never throws to callers.
 */
export async function sendAppointmentConfirmation(
  appointmentId: number,
  opts: {
    rescheduled?: boolean;
    nowMs?: number;
    transport?: AppointmentNotificationTransport;
  } = {},
): Promise<boolean> {
  try {
    if (isHandledByWorkflow("appointment_confirmed")) return false;
    if (!triggerIsEnabled("appointment_confirmed")) return false;
    const details = loadAppointmentDetails(appointmentId);
    if (!details) return false;
    const { appt, client } = details;
    if (appt.status === "cancelled" || appt.status === "completed" || appt.status === "no_show") {
      return false;
    }
    const nowMs = opts.nowMs ?? Date.now();
    if (!isFutureAppointment(appt.date, appt.startTime, nowMs)) return false;

    const kind = opts.rescheduled ? "reschedule" : "confirm";
    const logSubject = appointmentLogSubject(kind, appt.id, appt.date, appt.startTime);
    if (alreadyLogged("appointment_confirmed", logSubject)) return false;

    const profile = getBusinessProfile();
    const tpl = templateFor("appointment_confirmed");
    const vars = buildNotificationVars(details, profile);

    let body = applyShortcodes(tpl.body, vars).trim();
    if (opts.rescheduled && !body.toLowerCase().includes("rescheduled")) {
      body = `Updated booking: ${body}`;
    }
    const emailSubject = applyShortcodes(
      tpl.subject ||
        (opts.rescheduled
          ? "Your [TREATMENT] appointment has been rescheduled — [APPOINTMENT_DAY] at [APPOINTMENT_TIME]"
          : "Your [TREATMENT] appointment is confirmed — [APPOINTMENT_DAY] at [APPOINTMENT_TIME]"),
      vars,
    );

    return await deliverToClient(
      {
        clientId: client.id,
        clientEmail: client.email,
        clientPhone: client.phone,
        subject: emailSubject,
        body,
        logSubject,
        triggerKey: "appointment_confirmed",
        triggerName: opts.rescheduled ? "Appointment rescheduled" : "Appointment confirmation",
        messagePosition: 0,
      },
      opts.transport ?? defaultNotificationTransport,
    );
  } catch (err) {
    console.error(`[appointments] confirmation failed for #${appointmentId}:`, err);
    return false;
  }
}

/**
 * 1-minute ticker pass for 1-to-1 appointment reminders (24h and 2h before).
 * Strictly deduplicated per (appointmentId, date, startTime, kind) so clients
 * never receive duplicates and rescheduled appointments get fresh reminders.
 */
export async function dispatchAppointmentReminders(
  tenantId: number,
  nowMs = Date.now(),
  opts: { transport?: AppointmentNotificationTransport } = {},
): Promise<number> {
  return runWithTenant(tenantId, async () => {
    let reminderWf: { id: number; status: string; createdAt: number } | undefined;
    try {
      reminderWf = db
        .select({ id: workflows.id, status: workflows.status, createdAt: workflows.createdAt })
        .from(workflows)
        .where(eq(workflows.legacyTriggerKey, "appointment_reminder"))
        .get();
    } catch {
      reminderWf = undefined;
    }

    if (reminderWf) {
      if (reminderWf.status !== "active") return 0;
    } else if (!triggerIsEnabled("appointment_reminder")) {
      return 0;
    }

    const today = dateKey(nowMs);
    const dates = [today, addDays(today, 1), addDays(today, 2)];
    const upcoming = db
      .select({
        id: appointments.id,
        date: appointments.date,
        startTime: appointments.startTime,
        createdAt: appointments.createdAt,
      })
      .from(appointments)
      .where(
        and(
          inArray(appointments.status, ["scheduled", "confirmed"]),
          inArray(appointments.date, dates),
        ),
      )
      .all();

    // When appointment_reminder is migrated to Workflows, keep serving future
    // appointments created BEFORE the workflow existed that have no matching
    // workflow_runs row so pre-migration bookings are never stranded.
    let workflowHandledApptIds: Set<number> | null = null;
    if (reminderWf) {
      workflowHandledApptIds = new Set<number>();
      try {
        const runRows = db
          .select({ contextJson: workflowRuns.contextJson, entityKey: workflowRuns.entityKey })
          .from(workflowRuns)
          .where(eq(workflowRuns.workflowId, reminderWf.id))
          .all();
        for (const r of runRows) {
          if (r.entityKey?.startsWith("appointment:")) {
            const idFromKey = Number(r.entityKey.slice("appointment:".length));
            if (Number.isInteger(idFromKey) && idFromKey > 0) {
              workflowHandledApptIds.add(idFromKey);
            }
          }
          try {
            const parsed = JSON.parse(r.contextJson || "{}") as { appointmentId?: unknown };
            if (typeof parsed.appointmentId === "number") {
              workflowHandledApptIds.add(parsed.appointmentId);
            }
          } catch {
            // ignore malformed context JSON
          }
        }
      } catch {
        // fail-soft
      }
    }

    let sent = 0;
    const profile = getBusinessProfile();
    const transport = opts.transport ?? defaultNotificationTransport;

    for (const row of upcoming) {
      if (reminderWf) {
        const createdMs = row.createdAt instanceof Date ? row.createdAt.getTime() : Number(row.createdAt ?? 0);
        if (createdMs >= reminderWf.createdAt) continue;
        if (workflowHandledApptIds?.has(row.id)) continue;
      }
      const kind = appointmentReminderDue(row.date, row.startTime, nowMs);
      if (!kind) continue;
      const logSubject = appointmentLogSubject(kind, row.id, row.date, row.startTime);
      if (alreadyLogged("appointment_reminder", logSubject)) continue;

      const details = loadAppointmentDetails(row.id);
      if (!details) continue;
      const { client } = details;
      const tpl = templateFor("appointment_reminder", kind);
      const vars = buildNotificationVars(details, profile);
      const body = applyShortcodes(tpl.body, vars).trim();
      const emailSubject = applyShortcodes(
        tpl.subject ||
          (kind === "24h"
            ? "Reminder: [TREATMENT] tomorrow at [APPOINTMENT_TIME]"
            : "See you soon: [TREATMENT] today at [APPOINTMENT_TIME]"),
        vars,
      );

      const ok = await deliverToClient(
        {
          clientId: client.id,
          clientEmail: client.email,
          clientPhone: client.phone,
          subject: emailSubject,
          body,
          logSubject,
          triggerKey: "appointment_reminder",
          triggerName: kind === "24h" ? "Appointment reminder (24h)" : "Appointment reminder (2h)",
          messagePosition: kind === "2h" ? 1 : 0,
        },
        transport,
      );
      if (ok) sent++;
    }
    return sent;
  });
}
