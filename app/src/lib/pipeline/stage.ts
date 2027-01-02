import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { logActivity } from "@/lib/queries";
import { listStages, resolveStageIdByRole, resolveEntryStageId } from "./stageRepo";
import { leadPipelineId } from "./pipelineRepo";
import { recordStageEvent, type StageActor } from "./stageEvents";
import { KEEP_ON_BOOKING, KEEP_ON_REPLY } from "@/lib/automationModel";
import { alertHotLead } from "@/lib/leadFlows/alerts";
import { applyColumnEntry } from "@/lib/leadFlows/columnEntry";
import { columnMatches, THINKING_FLOW } from "@/lib/leadFlows/flowModel";
import { zonedTimeToUtc } from "@/lib/leadFlows/sendingWindow";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import {
  stopLeadSequenceWorkflowRuns,
  stopWorkflowRunsByEntityKey,
  stopWorkflowRunsForContact,
} from "@/lib/workflows/engine";
import { stopFlows } from "@/lib/leadFlows/runs";
import { runWithTenant } from "@/lib/db/tenant";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { depositStatusOf, sumDirectAppointmentPayments } from "@/lib/appointments/depositBalance";
import { formatAppointmentDay, formatDepositLine } from "@/lib/appointments/notificationsModel";
import { purchaseCount } from "@/lib/money/purchases";
import { EMAIL_MAX_AGE_MS } from "@/lib/notifications/model";
import { isPositiveReply } from "@/lib/leadFlows/flowPlan";
import { beginThinkingReplyCheck, queueThinkingNurtureMove, takeReplyCheck } from "@/lib/leadFlows/replies";
import { notifyCrmStage, notifyCrmStageForClient } from "./crmStage";
import { INACTIVE_ROLES, reopensOnRepeatEnquiry, shouldAdvance, ROLE_TO_LEGACY_KEY, type StageRecord, type StageRole } from "./roles";

export type { StageRole } from "./roles";

/**
 * The lead's current stage record (id/position/role), or null if the lead is
 * missing. `leads.stage_id` has no DB default and nothing outside this task
 * populates it at insert time, so a lead that has never been explicitly
 * placed yet (freshly created, or pre-dating this feature and not yet
 * touched) reads back with `stage_id IS NULL` — falling back to the tenant's
 * entry stage there (rather than returning null) keeps that lead's EXISTENCE
 * distinguishable from a genuinely missing lead for legacy existence-checks
 * (tools.sales.ts's `currentStage(...) === null`), and lets the auto-advance
 * engine actually move brand-new leads forward instead of silently no-oping
 * on every hook until some other write happens to set stage_id first.
 */
export function currentStageRecord(leadId: number): StageRecord | null {
  const row = db.select({ stageId: schema.leads.stageId, pipelineId: schema.leads.pipelineId }).from(schema.leads).where(eq(schema.leads.id, leadId)).get();
  if (!row) return null;
  // The lead's OWN board: the same stage name has a different id on every
  // pipeline, so resolving against the default board would move a campaign
  // lead onto a board it is not on.
  const stages = listStages(row.pipelineId);
  if (row.stageId == null) {
    const entryId = resolveEntryStageId(row.pipelineId);
    return stages.find((s) => s.id === entryId) ?? null;
  }
  return stages.find((s) => s.id === row.stageId) ?? null;
}

export interface StageWriteOptions {
  /** false: enter the column without starting its flow (Schedule a call starts its own). */
  startFlow?: boolean;
  /** Treat a write to the column the lead is already in as entering it again (Log a call). */
  reenter?: boolean;
  /** Short machine/human reason tag stored in activity_log.meta for the Activity & AI log. */
  reason?: string | null;
  /** Detailed reasoning / context (e.g. reply snippet, AI score factors, appointment info). */
  detail?: string | null;
  /** Explicit provenance tag when an AI subsystem (e.g. "ai_lead_score", "inbox_triage") triggered an automation move. */
  source?: string | null;
}

/**
 * The lead columns a stage write sets: stage_id, plus the frozen
 * pipeline_stage text from the stage's role (legacy key) so not-yet-migrated
 * readers keep working. Nothing else: the Lost column does not set
 * leads.status. writeStageId uses it, and so does a lead placed straight
 * into a column (lib/leads, a lead-list import), so both write a column the
 * same way.
 */
export function stageColumns(stageId: number, stage: StageRecord | undefined): { stageId: number; pipelineStage?: typeof schema.leads.$inferInsert.pipelineStage } {
  const legacy = stage?.role ? ROLE_TO_LEGACY_KEY[stage.role] : undefined;
  return { stageId, ...(legacy ? { pipelineStage: legacy as typeof schema.leads.$inferInsert.pipelineStage } : {}) };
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

/**
 * Canonical writer: set a lead's stage_id + dual-write the frozen pipeline_stage
 * text (stageColumns). Logs an activity row.
 */
export function writeStageId(leadId: number, stageId: number, note: string, actor: StageActor = "system", opts: StageWriteOptions = {}): void {
  const before = db
    .select({ stageId: schema.leads.stageId, pipelineId: schema.leads.pipelineId, inboxOnly: schema.leads.inboxOnly })
    .from(schema.leads)
    .where(eq(schema.leads.id, leadId))
    .get();
  // An Inbox-only conversation is on no board: nothing moves it (lib/leads addToPipeline puts it on one).
  if (before?.inboxOnly) return;
  const pipelineId = leadPipelineId(leadId);
  const allStages = pipelineId == null ? [] : listStages(pipelineId);
  const fromStage = before?.stageId != null ? allStages.find((s) => s.id === before.stageId) : undefined;
  const stage = allStages.find((s) => s.id === stageId);
  db.update(schema.leads)
    .set({ ...stageColumns(stageId, stage), updatedAt: new Date() })
    .where(eq(schema.leads.id, leadId))
    .run();
  if (before) {
    recordStageEvent(db, { leadId, pipelineId: before.pipelineId, fromStageId: before.stageId ?? null, toStageId: stageId, actor });
  }
  // Lead follow-up flows (lib/leadFlows/columnEntry.ts): entering a column
  // can stop the flows a lead is in and start that column's own. A sale or a
  // write-off stops them all. Fail-soft: the move stands.
  if (stage && (before?.stageId !== stageId || opts.reenter)) {
    try {
      applyColumnEntry(leadId, stage, actor, { startFlow: opts.startFlow });
    } catch (err) {
      console.error(`[pipeline] follow-up flows for lead #${leadId} not updated:`, err);
    }
    // Mirror columnEntryEffect for unified workflow runs so moving a lead across
    // columns never leaves concurrent lead-sequence workflows spamming in parallel.
    const wfStarts = opts.startFlow !== false && hasMatchingActiveStageWorkflow(stage);
    const why = actor === "user" || actor === "agent" ? `Moved to ${stage.name} by a person` : `Moved to ${stage.name}`;
    try {
      if (stage.role && INACTIVE_ROLES.has(stage.role)) {
        stopLeadSequenceWorkflowRuns(leadId, why);
      } else if (actor === "user" || actor === "agent") {
        stopLeadSequenceWorkflowRuns(leadId, why);
      } else if (wfStarts) {
        stopLeadSequenceWorkflowRuns(leadId, why);
        // Prevent dual-engine duplicate sends when a column workflow takes over.
        stopFlows(leadId, why, "all");
      } else if (stage.role === "booked") {
        stopLeadSequenceWorkflowRuns(leadId, why, { except: [...KEEP_ON_BOOKING] });
      } else if (stage.role === "no_show") {
        stopLeadSequenceWorkflowRuns(leadId, why, { only: [...KEEP_ON_BOOKING] });
      }
    } catch (err) {
      console.error(`[workflows] column entry stop failed for lead #${leadId}:`, err);
    }
    if (opts.startFlow !== false) {
      void emitWorkflowEvent({
        type: "lead.stage_changed",
        leadId,
        stage,
      });
    }
  }
  // A Facebook lead-ads lead entering any column: Meta is told, by its own
  // lead id, so lead ads learn which leads become customers (conversion
  // leads, ./crmStage.ts), once per lead and stage within 30 days. Never breaks the move.
  if (stage && before?.stageId !== stageId) notifyCrmStage(leadId, stage);
  void logActivity("pipeline.stage", note, {
    leadId,
    pipelineId: before?.pipelineId ?? pipelineId ?? null,
    fromStageId: before?.stageId ?? null,
    fromStageName: fromStage?.name ?? null,
    toStageId: stageId,
    toStageName: stage?.name ?? null,
    actor,
    ...(opts.source ? { source: opts.source } : {}),
    ...(opts.reason ? { reason: opts.reason } : {}),
    ...(opts.detail ? { detail: opts.detail } : {}),
  });
}

/**
 * Forward-only auto-advance to the tenant's stage tagged `role`. No-ops if the
 * lead is missing, the tenant has no stage for that role, or `shouldAdvance`
 * says no (lost frozen / lapsed pull-out / forward-only-by-position).
 */
export function advanceStage(
  leadId: number,
  role: StageRole,
  reason?: string,
  extra?: { detail?: string | null; source?: string | null },
): boolean {
  const cur = currentStageRecord(leadId);
  if (!cur) return false;
  if (db.select({ v: schema.leads.inboxOnly }).from(schema.leads).where(eq(schema.leads.id, leadId)).get()?.v) return false;
  const pipelineId = leadPipelineId(leadId) ?? undefined;
  const targetId = resolveStageIdByRole(role, pipelineId);
  if (targetId == null) return false; // this board doesn't use that role → automation off
  const stages = listStages(pipelineId);
  const candidate = stages.find((s) => s.id === targetId);
  if (!candidate) return false;
  if (!shouldAdvance(cur, candidate)) return false;
  writeStageId(
    leadId,
    candidate.id,
    `Lead moved to ${candidate.name}${reason ? `: ${reason}` : ""}`,
    "automation",
    {
      reason: reason ?? null,
      detail: extra?.detail ?? null,
      source: extra?.source ?? null,
    },
  );
  // The engaged ("Hot lead") stage says why the card is there.
  if (role === "engaged") db.update(schema.leads).set({ hotReason: reason ?? null }).where(eq(schema.leads.id, leadId)).run();
  return true;
}

/**
 * A lead showing intent to buy goes to the Hot lead stage, for either of two
 * reasons: they replied to us, or their score (lib/leadScore.ts) is 70 or
 * more. "Hot" on the board then means one thing, intent shown, whatever the
 * signal. Forward-only like every automatic move: a lead already booked,
 * attended or bought stays where it is.
 */
export const HOT_SCORE = 70;

export function hotReasonFromScore(score: number, nextStep: string | null | undefined, source?: string | null): string | null {
  if (score < HOT_SCORE) return null;
  // A lead made from an unfinished checkout didn't ask for anything: it
  // started paying for an offer and stopped. Say that, not "asked to book".
  if (source === "checkout") return "didn't finish paying";
  // The score's "book" bucket is "asked to book, start or pay", so the label
  // claims no more than that.
  return nextStep === "book" ? "ready to book or pay" : nextStep === "call" ? "keen to talk" : "showing intent";
}

/**
 * Bring a written-off lead back onto the board, at its own board's entry
 * stage. Called when the person themselves enquires again.
 *
 * Deliberately not `advanceStage`, which treats a `lost` stage as frozen so
 * no passive event can resurrect a dead lead; `reopensOnRepeatEnquiry` in
 * ./roles.ts carries that reasoning and decides which roles qualify.
 *
 * The legacy `leads.status` is reset alongside the stage. A lead can still be
 * marked lost that way from the leads list, and a reopen that left the status
 * reading "lost" would only half-reopen it.
 *
 * Nurture is NOT restarted here. Whatever was queued for this lead was
 * cancelled when they were written off, and what a reopened lead should be
 * sent is a copy decision the operator has not made.
 *
 * Returns true when something actually changed.
 */
export function reopenLostLead(leadId: number, note: string): boolean {
  const row = db
    .select({ status: schema.leads.status })
    .from(schema.leads)
    .where(eq(schema.leads.id, leadId))
    .get();
  if (!row) return false;

  let reopened = false;

  const cur = currentStageRecord(leadId);
  if (cur && reopensOnRepeatEnquiry(cur)) {
    const pipelineId = leadPipelineId(leadId) ?? undefined;
    const entryId = resolveEntryStageId(pipelineId);
    // An entry stage that IS the lost stage (a one-column board, say) would
    // make this a no-op write and a misleading activity line.
    if (entryId != null && entryId !== cur.id) {
      writeStageId(leadId, entryId, note, "system");
      reopened = true;
    }
  }

  if (row.status === "lost") {
    db.update(schema.leads).set({ status: "new", updatedAt: new Date() }).where(eq(schema.leads.id, leadId)).run();
    if (!reopened) void logActivity("pipeline.stage", note, { leadId });
    reopened = true;
  }

  return reopened;
}

/** Operator override — set ANY stage by id (drag / picker / agent), bypassing forward-only. */
export function setStageToId(leadId: number, stageId: number, actor: StageActor = "user", opts: StageWriteOptions = {}): void {
  const exists = db.select({ id: schema.leads.id, pipelineId: schema.leads.pipelineId }).from(schema.leads).where(eq(schema.leads.id, leadId)).get();
  if (!exists) return;
  // A stage from another board is refused, not silently applied: the lead
  // would then show in no column of the board it is on.
  const stage = listStages(exists.pipelineId).find((s) => s.id === stageId);
  if (!stage) return;
  const note =
    actor === "agent"
      ? `Adonis AI moved lead to ${stage.name}${opts.reason ? `: ${opts.reason}` : ""}`
      : actor === "automation"
        ? `Lead moved to ${stage.name}${opts.reason ? `: ${opts.reason}` : " (automation)"}`
        : actor === "system"
          ? `Lead moved to ${stage.name}${opts.reason ? `: ${opts.reason}` : " (system)"}`
          : `Lead set to ${stage.name} (manual)`;
  writeStageId(leadId, stageId, note, actor, opts);
}

export function leadIdForClient(clientId: number): number | null {
  const row = db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.clientId, clientId)).get();
  return row?.id ?? null;
}

// ── Event hooks (signatures UNCHANGED — call sites in appointments/packages/whatsapp untouched) ──
/** What a lead said, when the caller has it (for the hot-lead alert and the Thinking about it check). */
export interface LeadReply {
  text: string;
  messageId?: number;
  /** Which table messageId is in: a lead's reply can be stored on its client (lib/messaging/conversationOwner). Default "lead". */
  messageOwner?: "lead" | "client";
  channel?: string;
}

export function onInboundFromLead(leadId: number, reply?: LeadReply): void {
  // In Thinking about it (flow on), the reply is read by the inbox triage
  // before anything moves (lib/leadFlows/replies.ts). Even when deferred for
  // triage, still emit `lead.replied` so workflow listeners fire and active
  // `lead_thinking` workflow runs stop immediately.
  let awaitingThinkingTriage = false;
  try {
    awaitingThinkingTriage = beginThinkingReplyCheck(leadId, currentStageRecord(leadId)?.systemKey === "thinking", reply);
  } catch (err) {
    console.error(`[pipeline] reply check for lead #${leadId} not started:`, err);
  }
  if (!awaitingThinkingTriage) {
    // They replied: a person takes it from here, so the automatic nudges stop
    // (a booked call's confirmation and reminder carry on).
    try {
      stopFlows(leadId, "replied", { except: KEEP_ON_REPLY });
    } catch (err) {
      console.error(`[pipeline] could not stop follow-ups for lead #${leadId}:`, err);
    }
  }
  void emitWorkflowEvent({
    type: "lead.replied",
    leadId,
    channel: reply?.channel ?? "whatsapp",
    context: { replyText: reply?.text ?? "", replyChannel: reply?.channel ?? "whatsapp" },
  });
  if (awaitingThinkingTriage) return;
  // Hot now, and only now: the assignee and the alert number are told.
  const replySnippet = reply?.text?.trim()
    ? `Inbound ${reply.channel || "message"}: "${reply.text.trim().slice(0, 220)}"`
    : reply?.channel
      ? `Inbound reply via ${reply.channel}`
      : null;
  if (advanceStage(leadId, "engaged", "replied", { detail: replySnippet, source: "inbound_reply" })) {
    alertHotLead(leadId, reply?.text ?? null);
  }
}

/** The inbox triage has read a lead's message: settles a waiting Thinking about it reply check. */
export function onLeadReplyTriaged(
  leadId: number,
  messageId: number,
  triage: { category: string; priority?: string | null },
  /** Which table messageId is in (the lead's reply may be stored on its client). */
  messageOwner: "lead" | "client" = "lead",
): void {
  const check = takeReplyCheck(leadId, messageId, messageOwner);
  if (!check) return;
  resolveThinkingReply(leadId, check.text, isPositiveReply(triage));
}

/**
 * Act on a Thinking about it reply: a yes (wants to book or talk) makes a
 * hot lead and alerts; anything else moves them to Long-term nurture in 7
 * days. Nothing happens if they are no longer in the column.
 */
export function resolveThinkingReply(leadId: number, text: string, positive: boolean): void {
  if (currentStageRecord(leadId)?.systemKey !== "thinking") return;
  if (positive) {
    stopFlows(leadId, "replied: wants to book or talk", "all");
    try {
      stopLeadSequenceWorkflowRuns(leadId, "Replied: wants to book or talk", { only: [THINKING_FLOW] });
    } catch (err) {
      console.error(`[workflows] could not stop thinking runs for lead #${leadId}:`, err);
    }
    const snippet = text?.trim()
      ? `Inbox AI triaged reply as positive (wants to book or talk): "${text.trim().slice(0, 220)}"`
      : "Inbox AI triaged reply as positive (wants to book or talk)";
    if (advanceStage(leadId, "engaged", "replied", { detail: snippet, source: "ai_inbox_triage" })) {
      alertHotLead(leadId, text || null);
    }
    return;
  }
  try {
    stopLeadSequenceWorkflowRuns(leadId, "Replied: deferred to nurture", { only: [THINKING_FLOW] });
  } catch (err) {
    console.error(`[workflows] could not stop thinking runs for lead #${leadId}:`, err);
  }
  queueThinkingNurtureMove(leadId);
}

/** A message dated further ahead than this is not treated as a reply (same bound as notifications/model.ts emailNotifies). */
const EMAIL_FUTURE_SKEW_MS = 5 * 60 * 1000;

/**
 * An email arrived from a lead's address (Gmail or IMAP sync): a reply like
 * any other, when it is recent (a first sync of old mail changes nothing).
 * Explicit tenant: the mail sync runs with no request.
 */
export function onLeadEmailReply(tenantId: number, fromEmail: string | null, at: Date | null, snippet: string | null): void {
  const email = (fromEmail ?? "").trim().toLowerCase();
  if (!email || !at) return;
  const age = Date.now() - at.getTime();
  // Too old (a first sync of old mail) or dated in the future (a bad clock
  // or a forged date): same bounds as notifications/model.ts emailNotifies.
  if (age > EMAIL_MAX_AGE_MS || age < -EMAIL_FUTURE_SKEW_MS) return;
  runWithTenant(tenantId, () => {
    const rows = db.select({ id: schema.leads.id }).from(schema.leads).where(sql`lower(${schema.leads.email}) = ${email}`).all();
    for (const r of rows) {
      try {
        onInboundFromLead(r.id, { text: snippet ?? "", channel: "email" });
      } catch (err) {
        console.error(`[pipeline] email reply for lead #${r.id} not handled:`, err);
      }
    }
  });
}
/**
 * A client replied. The lead linked to that client is treated exactly like a
 * lead replying: its flows stop and it becomes a Hot lead. `reply` carries the
 * text for the alert; pass `messageId` only when it is a LEAD message (a
 * client message id means nothing to the Thinking about it reply check).
 * Returns true when a lead is linked to the client (so the reply was handled).
 */
export function onInboundFromClient(clientId: number, reply?: LeadReply): boolean {
  const leadId = leadIdForClient(clientId);
  if (!leadId) return false;
  onInboundFromLead(leadId, reply);
  return true;
}
/** A fresh lead score: 70 or more moves the lead to Hot lead (forward-only). */
export function onLeadScored(
  leadId: number,
  score: number,
  nextStep: string | null | undefined,
  detail?: string | null,
): void {
  const source = db.select({ source: schema.leads.source }).from(schema.leads).where(eq(schema.leads.id, leadId)).get()?.source ?? null;
  const reason = hotReasonFromScore(score, nextStep, source);
  if (!reason) return;
  // A lead a person or a flow put in a follow-up column (No answer, Thinking
  // about it, ...) stays there while its flow runs: only a reply or a
  // booking pulls it out, never a score.
  if (currentStageRecord(leadId)?.systemKey) return;
  const fullDetail =
    detail ||
    `AI lead score reached ${score}/100 (threshold ${HOT_SCORE}). Signal: ${reason}${nextStep ? `. Suggested next step: ${nextStep}.` : "."}`;
  advanceStage(leadId, "engaged", reason, { detail: fullDetail, source: "ai_lead_score" });
}
// A booking or payment also tells Meta about every lead-ads lead linked to
// the client (notifyCrmStageForClient), even when no card moves: a lead in
// Lost or a custom column that books still booked. Once per lead and stage within 30 days.
export function onAppointmentBooked(clientId: number, status: string): void {
  const leadId = leadIdForClient(clientId);
  if (leadId) {
    advanceStage(leadId, "booked", "appointment booked");
    if (status === "completed") advanceStage(leadId, "attended", "appointment completed");
    else if (status === "no_show") advanceStage(leadId, "no_show", "marked no-show");
  }
  notifyCrmStageForClient(clientId, "booked");
  if (status === "completed") notifyCrmStageForClient(clientId, "attended");
}
export function onAppointmentStatus(appointmentId: number, status: string): void {
  if (status !== "completed" && status !== "no_show" && status !== "cancelled") return;
  const appt = db
    .select({
      clientId: schema.appointments.clientId,
      date: schema.appointments.date,
      startTime: schema.appointments.startTime,
      therapyIds: schema.appointments.therapyIds,
      totalPriceEur: schema.appointments.totalPriceEur,
    })
    .from(schema.appointments)
    .where(eq(schema.appointments.id, appointmentId))
    .get();
  if (!appt) return;
  if (status === "cancelled" || status === "no_show") {
    try {
      stopWorkflowRunsByEntityKey(`appointment:${appointmentId}`, `Appointment ${status}`);
    } catch (err) {
      console.error(`[workflows] stop by entityKey failed for appointment #${appointmentId}:`, err);
    }
  }
  const leadId = leadIdForClient(appt.clientId);
  if (status === "completed" || status === "no_show") {
    if (leadId) {
      advanceStage(
        leadId,
        status === "completed" ? "attended" : "no_show",
        status === "completed" ? "appointment completed" : "appointment no-show",
        { detail: `${appt.date} at ${appt.startTime}` },
      );
    }
    if (status === "completed") notifyCrmStageForClient(appt.clientId, "attended");
  }
  let therapyIds: number[] = [];
  try {
    const parsed = JSON.parse(appt.therapyIds || "[]");
    if (Array.isArray(parsed)) therapyIds = parsed.map(Number).filter(Number.isFinite);
  } catch {
    therapyIds = [];
  }
  let treatment = "";
  try {
    if (therapyIds.length > 0) {
      treatment = db
        .select({ name: schema.therapies.name })
        .from(schema.therapies)
        .where(inArray(schema.therapies.id, therapyIds))
        .all()
        .map((t) => t.name)
        .join(" + ");
    }
  } catch {
    treatment = "";
  }
  let depositLine = "";
  try {
    const paidRows = db
      .select({
        amountEur: schema.payments.amountEur,
        paymentMethod: schema.payments.paymentMethod,
        packageId: schema.payments.packageId,
      })
      .from(schema.payments)
      .where(eq(schema.payments.appointmentId, appointmentId))
      .all();
    const paidEur = sumDirectAppointmentPayments(paidRows);
    const deposit = depositStatusOf({
      status,
      totalPriceEur: appt.totalPriceEur ?? 0,
      paidEur,
    });
    depositLine = deposit.isPartial ? formatDepositLine(deposit.paidEur, deposit.totalEur) : "";
  } catch {
    depositLine = "";
  }
  const tz = getTenantLocale().timeZone;
  const eventAt =
    /^\d{4}-\d{2}-\d{2}$/.test(appt.date) && /^\d{2}:\d{2}$/.test(appt.startTime)
      ? zonedTimeToUtc(appt.date, appt.startTime, tz)
      : NaN;
  const eventType =
    status === "completed"
      ? "appointment.completed"
      : status === "no_show"
        ? "appointment.no_show"
        : "appointment.cancelled";
  void emitWorkflowEvent({
    type: eventType,
    clientId: appt.clientId,
    leadId,
    therapyIds,
    entityKey: `appointment:${appointmentId}`,
    context: {
      appointmentId,
      eventAt: Number.isFinite(eventAt) ? eventAt : null,
      treatment: treatment || "Appointment",
      appointmentDay: formatAppointmentDay(appt.date),
      appointmentTime: appt.startTime,
      depositLine,
    },
  });
}
/** leadId: the card to move when the caller knows it (an online purchase); else the client's first lead. */
export function onPaymentRecorded(clientId: number, forLeadId?: number): void {
  const leadId = forLeadId ?? leadIdForClient(clientId);
  // Purchases, not payment rows: a sale part-paid by a voucher is one purchase (lib/money/purchases.ts).
  const paid = purchaseCount(clientId);
  if (leadId) {
    if (paid >= 2) advanceStage(leadId, "repeat", `repeat purchase (#${paid})`);
    else if (paid >= 1) advanceStage(leadId, "won", "payment recorded");
    stopWorkflowRunsForContact({ leadId }, "stopOnPurchased", "Payment recorded");
  }
  if (paid >= 1) notifyCrmStageForClient(clientId, "won", forLeadId);
  if (paid >= 2) notifyCrmStageForClient(clientId, "repeat", forLeadId);
}
