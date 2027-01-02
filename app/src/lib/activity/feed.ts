import "server-only";

import { desc, isNotNull, ne, or } from "drizzle-orm";

import { db, schema } from "@/lib/db";

export type ActivityCategory =
  | "pipeline"
  | "ai"
  | "automation"
  | "messages"
  | "sales"
  | "system";

export type ActivityActor = "ai" | "automation" | "staff" | "system";
export type ActivityTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface ActivityLogEntry {
  id: string;
  at: number;
  category: ActivityCategory;
  actor: ActivityActor;
  eventType: string;
  eventLabel: string;
  summary: string;
  reasoning: string | null;
  fromStage: string | null;
  toStage: string | null;
  personName: string | null;
  personHref: string | null;
  relatedHref: string | null;
  relatedLabel: string | null;
  statusBadge: string | null;
  statusTone: ActivityTone;
  confidence: number | null;
  guardrails: string[];
  previewText: string | null;
}

export interface ActivityFeedCounts {
  total: number;
  matchingTotal: number;
  categories: {
    all: number;
    pipeline: number;
    ai: number;
    automation: number;
    messages: number;
    sales: number;
    system: number;
  };
  actors: {
    all: number;
    ai: number;
    automation: number;
    staff: number;
    system: number;
  };
}

export interface ActivityFeedResult {
  entries: ActivityLogEntry[];
  hasMore: boolean;
  counts: ActivityFeedCounts;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const ADONIS_DOMAIN_LABELS: Record<string, string> = {
  inbox_replies: "Inbox AI",
  slot_fill_outreach: "Slot fill AI",
  lead_rescue: "Lead rescue AI",
  churn_recovery: "Churn recovery AI",
  review_replies: "Review AI",
  ad_budget_shift: "Ad guard AI",
};

const ADONIS_STATUS_MAP: Record<string, { label: string; tone: ActivityTone }> = {
  auto_executed: { label: "Auto-run", tone: "success" },
  approved: { label: "Approved", tone: "success" },
  edited_approved: { label: "Edited & run", tone: "success" },
  pending: { label: "Awaiting review", tone: "info" },
  held: { label: "Held by guardrail", tone: "warning" },
  shadow: { label: "Shadow mode", tone: "neutral" },
  dismissed: { label: "Dismissed", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

const WORKFLOW_TRIGGER_LABELS: Record<string, string> = {
  "lead.created": "new lead arrived",
  "lead.stage_changed": "lead moved to a new stage",
  "lead.replied": "lead replied",
  "lead.call_booked": "call was booked",
  "lead.tagged": "lead tag changed",
  "appointment.booked": "appointment was booked",
  "appointment.completed": "appointment was completed",
  "appointment.no_show": "appointment was marked no-show",
  "appointment.cancelled": "appointment was cancelled",
  "client.created": "new client was created",
  "client.birthday": "client birthday",
  "client.checkin_submitted": "client submitted a check-in",
  "client.qa_submitted": "client completed Q&A form",
  "client.plan_assigned": "plan was assigned",
  "checkout.abandoned": "checkout was abandoned",
  "payment.received": "payment was received",
  "payment.failed": "payment failed",
  "membership.started": "membership started",
  "membership.cancelled": "membership cancelled",
  "class.booked": "class was booked",
  "class.cancelled": "class booking was cancelled",
  "class.no_show": "class marked no-show",
  "voucher.purchased": "gift voucher was purchased",
  "form.submitted": "form was submitted",
  "webhook.received": "inbound webhook received",
  manual: "manual enrolment",
};

const WORKFLOW_STATUS_MAP: Record<string, { label: string; tone: ActivityTone }> = {
  active: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "info" },
  finished: { label: "Finished", tone: "success" },
  stopped: { label: "Stopped", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

function mapStageActor(raw: string | null | undefined): ActivityActor {
  if (raw === "agent" || raw === "ai") return "ai";
  if (raw === "user" || raw === "staff") return "staff";
  if (raw === "automation") return "automation";
  return "system";
}

function inferPipelineReasonAndActor(
  message: string,
  meta: Record<string, unknown>,
  matchedStageActor: string | null,
): { actor: ActivityActor; reasoning: string | null; isAi: boolean } {
  const source = typeof meta.source === "string" ? meta.source : null;
  const metaDetail = typeof meta.detail === "string" && meta.detail.trim() ? meta.detail.trim() : null;
  const metaReason = typeof meta.reason === "string" && meta.reason.trim() ? meta.reason.trim() : null;
  const metaActor = typeof meta.actor === "string" ? meta.actor : matchedStageActor;

  const isAiScore =
    source === "ai_lead_score" ||
    /ready to book or pay|keen to talk|showing intent|didn't finish paying/i.test(message);
  const isAiTriage = source === "ai_inbox_triage";
  const isAiAgent = metaActor === "agent" || /^Adonis AI moved/i.test(message);
  const isManual = /\(manual\)/i.test(message) || metaActor === "user";

  if (isAiAgent) {
    return {
      actor: "ai",
      isAi: true,
      reasoning:
        metaDetail ||
        metaReason ||
        "Adonis AI updated this lead's pipeline stage via the sales agent tool.",
    };
  }
  if (isAiScore) {
    const colonIdx = message.indexOf(":");
    const extracted = colonIdx !== -1 ? message.slice(colonIdx + 1).trim() : null;
    return {
      actor: "ai",
      isAi: true,
      reasoning:
        metaDetail ||
        `AI lead scoring reached the Hot threshold (>= 70/100)${extracted ? `: ${extracted}` : ""}.`,
    };
  }
  if (isAiTriage) {
    return {
      actor: "ai",
      isAi: true,
      reasoning: metaDetail || "Inbox AI triaged the lead's reply as positive buying intent.",
    };
  }
  if (isManual) {
    return {
      actor: "staff",
      isAi: false,
      reasoning: metaDetail || "Moved manually by a team member on the pipeline board.",
    };
  }
  if (/ended with no reply/i.test(message)) {
    const colonIdx = message.indexOf(":");
    const extracted = colonIdx !== -1 ? message.slice(colonIdx + 1).trim() : message;
    return {
      actor: "automation",
      isAi: false,
      reasoning:
        metaDetail ||
        `${extracted}. When a follow-up flow finishes without a reply, the lead automatically advances to nurture.`,
    };
  }
  if (/:\s*replied\b/i.test(message)) {
    return {
      actor: "automation",
      isAi: false,
      reasoning:
        metaDetail ||
        "The lead sent a reply, so automated follow-ups paused and the lead moved to Hot lead.",
    };
  }
  if (/by workflow/i.test(message) || source === "workflow") {
    return {
      actor: "automation",
      isAi: false,
      reasoning: metaDetail || message,
    };
  }
  if (/not delivered/i.test(message)) {
    return {
      actor: "automation",
      isAi: false,
      reasoning: metaDetail || message,
    };
  }
  if (/refunded/i.test(message)) {
    return {
      actor: "system",
      isAi: false,
      reasoning: metaDetail || "Order was refunded, so the lead was moved automatically.",
    };
  }
  if (/enquired again/i.test(message)) {
    return {
      actor: "system",
      isAi: false,
      reasoning: metaDetail || "Repeat enquiry reopened this lead in the entry column.",
    };
  }
  const colonIdx = message.indexOf(":");
  const fallbackReason = colonIdx !== -1 ? message.slice(colonIdx + 1).trim() : null;
  return {
    actor: mapStageActor(metaActor),
    isAi: false,
    reasoning: metaDetail || metaReason || fallbackReason,
  };
}

function classifyActivityLogRow(type: string, message: string, meta: Record<string, unknown>): {
  category: ActivityCategory;
  actor: ActivityActor;
  eventLabel: string;
  reasoning: string | null;
} {
  const metaDetail = typeof meta.detail === "string" && meta.detail.trim() ? meta.detail.trim() : null;
  const t = type.toLowerCase();

  if (t === "ai.lead_score") {
    return {
      category: "ai",
      actor: "ai",
      eventLabel: "AI lead score",
      reasoning: metaDetail,
    };
  }
  if (t.startsWith("whatsapp.") || t.startsWith("messenger.") || t.startsWith("instagram.") || t.startsWith("email.") || t.startsWith("sms.")) {
    const isInbound = t.endsWith(".inbound");
    const channel = t.split(".")[0] ?? "message";
    const label =
      channel === "whatsapp"
        ? isInbound
          ? "WhatsApp in"
          : "WhatsApp out"
        : channel === "messenger"
          ? "Messenger"
          : channel === "instagram"
            ? "Instagram"
            : channel === "email"
              ? "Email"
              : "Message";
    return {
      category: "messages",
      actor: isInbound ? "system" : "staff",
      eventLabel: label,
      reasoning: metaDetail,
    };
  }
  if (t.startsWith("appointment.")) {
    const isAuto = t.includes("auto_");
    return {
      category: "sales",
      actor: isAuto ? "system" : "staff",
      eventLabel: isAuto ? "Auto-completed" : t.includes("confirm") ? "Booking confirmed" : "Booking",
      reasoning: isAuto
        ? metaDetail || "Appointment end time passed, so the system marked it completed automatically."
        : metaDetail,
    };
  }
  if (
    t === "offer_sale" ||
    t === "offer_refund" ||
    t === "offer_checkout_abandoned" ||
    t.startsWith("voucher.") ||
    t.startsWith("receipt.") ||
    t.startsWith("payment.") ||
    t.startsWith("membership.")
  ) {
    const label =
      t === "receipt.emailed"
        ? "Receipt sent"
        : t === "offer_sale"
          ? "Online sale"
          : t === "offer_refund"
            ? "Refund"
            : t === "offer_checkout_abandoned"
              ? "Abandoned checkout"
              : t.startsWith("voucher.")
                ? "Gift voucher"
                : "Payment";
    return {
      category: "sales",
      actor: t === "receipt.emailed" || t === "offer_checkout_abandoned" ? "automation" : "system",
      eventLabel: label,
      reasoning: metaDetail,
    };
  }
  if (t === "lead.new" || t === "lead.merged" || t === "lead.reenquiry" || t === "leads.import") {
    return {
      category: "pipeline",
      actor: t === "leads.import" ? "staff" : "system",
      eventLabel:
        t === "lead.new"
          ? "New lead"
          : t === "lead.merged"
            ? "Lead merged"
            : t === "lead.reenquiry"
              ? "Re-enquiry"
              : "Lead import",
      reasoning:
        metaDetail ||
        (t === "lead.merged" ? "Matched an existing contact and merged duplicate lead records." : null),
    };
  }
  if (t === "client.new" || t === "client.app_invite") {
    return {
      category: "system",
      actor: "staff",
      eventLabel: t === "client.new" ? "New client" : "Client app invite",
      reasoning: metaDetail,
    };
  }
  if (t.startsWith("ads.")) {
    return {
      category: "system",
      actor: "staff",
      eventLabel: "Ads",
      reasoning: metaDetail,
    };
  }
  if (t.startsWith("automation.") || t.startsWith("workflow.")) {
    return {
      category: "automation",
      actor: "automation",
      eventLabel: "Automation",
      reasoning: metaDetail,
    };
  }
  return {
    category: "system",
    actor: /\b(auto|system)\b/i.test(message) ? "system" : "staff",
    eventLabel: type.replace(/[._]/g, " "),
    reasoning: metaDetail,
  };
}

export function listActivityFeed(opts?: {
  category?: string | null;
  actor?: string | null;
  q?: string | null;
  limit?: number;
}): ActivityFeedResult {
  const limit = Math.max(1, Math.min(500, Math.round(opts?.limit ?? 120)));
  const activeCategory = (opts?.category?.trim().toLowerCase() || "all") as "all" | ActivityCategory;
  const activeActor = (opts?.actor?.trim().toLowerCase() || "all") as "all" | ActivityActor;
  const q = opts?.q?.trim().toLowerCase() || "";

  // Load lookup tables once (fast single queries in SQLite).
  const stageNameById = new Map<number, string>();
  try {
    for (const s of db
      .select({ id: schema.pipelineStages.id, name: schema.pipelineStages.name })
      .from(schema.pipelineStages)
      .all()) {
      stageNameById.set(s.id, s.name);
    }
  } catch {
    /* ignore */
  }

  const leadInfoById = new Map<number, { name: string; clientId: number | null }>();
  try {
    for (const l of db
      .select({
        id: schema.leads.id,
        firstName: schema.leads.firstName,
        lastName: schema.leads.lastName,
        email: schema.leads.email,
        phone: schema.leads.phone,
        clientId: schema.leads.clientId,
      })
      .from(schema.leads)
      .all()) {
      const name = [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || l.email || l.phone || `Lead #${l.id}`;
      leadInfoById.set(l.id, { name, clientId: l.clientId ?? null });
    }
  } catch {
    /* ignore */
  }

  const clientNameById = new Map<number, string>();
  try {
    for (const c of db
      .select({
        id: schema.clients.id,
        firstName: schema.clients.firstName,
        lastName: schema.clients.lastName,
        email: schema.clients.email,
      })
      .from(schema.clients)
      .all()) {
      const name = [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || c.email || `Client #${c.id}`;
      clientNameById.set(c.id, name);
    }
  } catch {
    /* ignore */
  }

  // Recent stage events for enriching historical activity_log rows with From -> To + actor
  const stageEvents = db
    .select()
    .from(schema.leadStageEvents)
    .where(or(isNotNull(schema.leadStageEvents.fromStageId), ne(schema.leadStageEvents.actor, "system")))
    .orderBy(desc(schema.leadStageEvents.at), desc(schema.leadStageEvents.id))
    .limit(600)
    .all();

  const stageEventsByLead = new Map<number, typeof stageEvents>();
  for (const ev of stageEvents) {
    const arr = stageEventsByLead.get(ev.leadId);
    if (arr) arr.push(ev);
    else stageEventsByLead.set(ev.leadId, [ev]);
  }
  const pairedStageEventIds = new Set<number>();

  const entries: ActivityLogEntry[] = [];

  // 1. activity_log (pipeline moves, lead scoring, messages, bookings, sales, etc.)
  const actRows = db
    .select()
    .from(schema.activityLog)
    .orderBy(desc(schema.activityLog.createdAt), desc(schema.activityLog.id))
    .limit(1200)
    .all();

  for (const row of actRows) {
    const at = row.createdAt.getTime();
    const meta = safeJson<Record<string, unknown>>(row.meta, {});
    const leadId = typeof meta.leadId === "number" ? meta.leadId : null;
    const clientId = typeof meta.clientId === "number" ? meta.clientId : null;

    let personName: string | null = null;
    let personHref: string | null = null;
    if (leadId != null) {
      const l = leadInfoById.get(leadId);
      personName = l?.name ?? `Lead #${leadId}`;
      personHref = `/leads/${leadId}`;
    } else if (clientId != null) {
      personName = clientNameById.get(clientId) ?? `Client #${clientId}`;
      personHref = `/clients/${clientId}`;
    }

    if (row.type === "pipeline.stage") {
      // Pair with closest lead_stage_events row within +-6s so historical logs show From -> To & exact actor
      let matchedEv: (typeof stageEvents)[number] | null = null;
      if (leadId != null) {
        const candidates = stageEventsByLead.get(leadId) ?? [];
        for (const ev of candidates) {
          if (pairedStageEventIds.has(ev.id)) continue;
          if (Math.abs(ev.at.getTime() - at) <= 6_000) {
            matchedEv = ev;
            pairedStageEventIds.add(ev.id);
            break;
          }
        }
      }

      const fromStage =
        (typeof meta.fromStageName === "string" && meta.fromStageName) ||
        (typeof meta.fromStageId === "number" ? stageNameById.get(meta.fromStageId) ?? null : null) ||
        (matchedEv?.fromStageId != null ? stageNameById.get(matchedEv.fromStageId) ?? null : null);
      const toStage =
        (typeof meta.toStageName === "string" && meta.toStageName) ||
        (typeof meta.toStageId === "number" ? stageNameById.get(meta.toStageId) ?? null : null) ||
        (matchedEv ? stageNameById.get(matchedEv.toStageId) ?? null : null);

      const { actor, reasoning } = inferPipelineReasonAndActor(
        row.message,
        meta,
        matchedEv?.actor ?? null,
      );

      entries.push({
        id: `act:${row.id}`,
        at,
        category: "pipeline",
        actor,
        eventType: row.type,
        eventLabel: "Pipeline move",
        summary: row.message,
        reasoning,
        fromStage,
        toStage,
        personName,
        personHref,
        relatedHref: personHref,
        relatedLabel: personHref ? "Open lead" : null,
        statusBadge: toStage,
        statusTone:
          toStage && /hot|won|booked|repeat/i.test(toStage)
            ? "success"
            : toStage && /lost|no.?show|lapsed/i.test(toStage)
              ? "danger"
              : "neutral",
        confidence: null,
        guardrails: [],
        previewText: null,
      });
      continue;
    }

    const info = classifyActivityLogRow(row.type, row.message, meta);
    entries.push({
      id: `act:${row.id}`,
      at,
      category: info.category,
      actor: info.actor,
      eventType: row.type,
      eventLabel: info.eventLabel,
      summary: row.message,
      reasoning: info.reasoning,
      fromStage: null,
      toStage: null,
      personName,
      personHref,
      relatedHref: personHref,
      relatedLabel: personHref ? (leadId != null ? "Open lead" : "Open client") : null,
      statusBadge:
        row.type === "ai.lead_score" && typeof meta.score === "number" ? `${meta.score}/100` : null,
      statusTone:
        row.type === "ai.lead_score" && typeof meta.score === "number"
          ? meta.score >= 70
            ? "success"
            : meta.score >= 40
              ? "info"
              : "neutral"
          : "neutral",
      confidence: null,
      guardrails: [],
      previewText: null,
    });
  }

  // 2. Unpaired lead_stage_events (moves recorded directly via stageRepo / lapse / lead creation)
  for (const ev of stageEvents) {
    if (pairedStageEventIds.has(ev.id)) continue;
    const fromStage = ev.fromStageId != null ? stageNameById.get(ev.fromStageId) ?? null : null;
    const toStage = stageNameById.get(ev.toStageId) ?? `Stage #${ev.toStageId}`;
    const lead = leadInfoById.get(ev.leadId);
    const actor = mapStageActor(ev.actor);
    const summary = fromStage
      ? `Moved from ${fromStage} to ${toStage}`
      : `Placed in ${toStage}`;
    const reasoning =
      actor === "ai"
        ? "Moved by Adonis AI."
        : actor === "staff"
          ? fromStage
            ? "Moved manually by a team member."
            : "Added to the pipeline by a team member."
          : actor === "automation"
            ? "Moved automatically by a lead follow-up rule."
            : "Updated automatically by the system.";

    entries.push({
      id: `stage:${ev.id}`,
      at: ev.at.getTime(),
      category: "pipeline",
      actor,
      eventType: "lead_stage_event",
      eventLabel: "Pipeline move",
      summary,
      reasoning,
      fromStage,
      toStage,
      personName: lead?.name ?? `Lead #${ev.leadId}`,
      personHref: `/leads/${ev.leadId}`,
      relatedHref: `/leads/${ev.leadId}`,
      relatedLabel: "Open lead",
      statusBadge: toStage,
      statusTone: /hot|won|booked|repeat/i.test(toStage)
        ? "success"
        : /lost|no.?show|lapsed/i.test(toStage)
          ? "danger"
          : "neutral",
      confidence: null,
      guardrails: [],
      previewText: null,
    });
  }

  // 3. adonis_actions (Proactive AI operator decisions with full rationale & guardrails)
  try {
    const aiRows = db
      .select()
      .from(schema.adonisActions)
      .orderBy(desc(schema.adonisActions.createdAt), desc(schema.adonisActions.id))
      .limit(450)
      .all();

    for (const a of aiRows) {
      const at = a.executedAt ?? a.decidedAt ?? a.createdAt;
      const st = ADONIS_STATUS_MAP[a.status] ?? { label: a.status, tone: "neutral" as ActivityTone };
      const guardrails = safeJson<string[]>(a.guardrailReasonsJson, []).filter((g) => typeof g === "string" && g.trim());
      const numTargetId = Number(a.targetId);
      const validId = Number.isInteger(numTargetId) && numTargetId > 0;
      const personHref =
        a.targetType === "lead" && validId
          ? `/leads/${numTargetId}`
          : a.targetType === "client" && validId
            ? `/clients/${numTargetId}`
            : null;
      const rationaleParts = [a.rationale?.trim()].filter(Boolean) as string[];
      if (a.verifiedReason) rationaleParts.push(`Verified outcome: ${a.verifiedReason}`);
      if (a.outcomeError) rationaleParts.push(`Error: ${a.outcomeError}`);

      entries.push({
        id: `adonis:${a.id}`,
        at,
        category: "ai",
        actor: "ai",
        eventType: `adonis.${a.domain}`,
        eventLabel: ADONIS_DOMAIN_LABELS[a.domain] ?? "Adonis AI",
        summary: a.title,
        reasoning: rationaleParts.join(" · ") || null,
        fromStage: null,
        toStage: null,
        personName: a.targetLabel || null,
        personHref,
        relatedHref: `/adonis?tab=queue&focus=${a.id}`,
        relatedLabel: "Open in Adonis",
        statusBadge: st.label,
        statusTone: st.tone,
        confidence: Number.isFinite(a.confidence) ? Math.round(a.confidence * 100) : null,
        guardrails,
        previewText: (a.editedText || a.previewText || "").trim() || null,
      });
    }
  } catch {
    /* adonis_actions unavailable in minimal fixtures */
  }

  // 4. workflow_runs (Visual workflow engine executions & stop reasons)
  try {
    const wfById = new Map<number, { name: string; slug: string | null }>();
    for (const w of db
      .select({ id: schema.workflows.id, name: schema.workflows.name, slug: schema.workflows.slug })
      .from(schema.workflows)
      .all()) {
      wfById.set(w.id, { name: w.name, slug: w.slug ?? null });
    }
    const runs = db
      .select()
      .from(schema.workflowRuns)
      .orderBy(desc(schema.workflowRuns.startedAt), desc(schema.workflowRuns.id))
      .limit(200)
      .all();

    // Grab the latest step log per run so stopped/failed runs explain the exact step (e.g. filter name)
    const lastStepByRun = new Map<number, { stepType: string; stepLabel: string | null; summary: string | null }>();
    if (runs.length > 0) {
      for (const sl of db
        .select({
          runId: schema.workflowStepLogs.runId,
          stepType: schema.workflowStepLogs.stepType,
          stepLabel: schema.workflowStepLogs.stepLabel,
          summary: schema.workflowStepLogs.summary,
        })
        .from(schema.workflowStepLogs)
        .orderBy(desc(schema.workflowStepLogs.id))
        .limit(600)
        .all()) {
        if (!lastStepByRun.has(sl.runId)) {
          lastStepByRun.set(sl.runId, {
            stepType: sl.stepType,
            stepLabel: sl.stepLabel ?? null,
            summary: sl.summary ?? null,
          });
        }
      }
    }

    for (const r of runs) {
      const wf = wfById.get(r.workflowId);
      const wfName = wf?.name ?? `Automation #${r.workflowId}`;
      const st = WORKFLOW_STATUS_MAP[r.status] ?? { label: r.status, tone: "neutral" as ActivityTone };
      const personName =
        r.contactName ||
        (r.leadId != null ? leadInfoById.get(r.leadId)?.name ?? null : null) ||
        (r.clientId != null ? clientNameById.get(r.clientId) ?? null : null);
      const personHref =
        r.leadId != null ? `/leads/${r.leadId}` : r.clientId != null ? `/clients/${r.clientId}` : null;
      const lastStep = lastStepByRun.get(r.id);
      const humanTrigger = r.triggerEvent
        ? (WORKFLOW_TRIGGER_LABELS[r.triggerEvent] ?? r.triggerEvent.replace(/[._]/g, " "))
        : null;
      let humanStop = r.stopReason ?? null;
      if (
        humanStop === "Filter condition not met" &&
        lastStep?.stepType === "filter" &&
        lastStep.stepLabel
      ) {
        humanStop = `Stopped at filter "${lastStep.stepLabel}" (condition not met)`;
      }
      const reasonParts: string[] = [];
      if (humanTrigger) reasonParts.push(`Triggered when ${humanTrigger}`);
      if (humanStop) reasonParts.push(humanStop);
      if (r.error) reasonParts.push(`Error: ${r.error}`);

      entries.push({
        id: `wfrun:${r.id}`,
        at: r.endedAt ?? r.startedAt,
        category: "automation",
        actor: "automation",
        eventType: "workflow.run",
        eventLabel: "Automation run",
        summary: `${wfName}${humanStop ? ` — ${humanStop}` : ""}`.replace(" — ", ": "),
        reasoning: reasonParts.join(" · ") || null,
        fromStage: null,
        toStage: null,
        personName,
        personHref,
        relatedHref: `/automations/${wf?.slug || r.workflowId}?tab=runs`,
        relatedLabel: "View runs",
        statusBadge: st.label,
        statusTone: st.tone,
        confidence: null,
        guardrails: [],
        previewText: r.error || null,
      });
    }
  } catch {
    /* workflow_runs unavailable in minimal fixtures */
  }

  // Sort newest first across all sources
  entries.sort((a, b) => b.at - a.at);

  // Filter by text search first so category & actor pill counts are faceted accurately
  const qMatched = q
    ? entries.filter((e) => {
        return (
          e.summary.toLowerCase().includes(q) ||
          (e.reasoning ?? "").toLowerCase().includes(q) ||
          (e.personName ?? "").toLowerCase().includes(q) ||
          (e.fromStage ?? "").toLowerCase().includes(q) ||
          (e.toStage ?? "").toLowerCase().includes(q) ||
          e.eventLabel.toLowerCase().includes(q) ||
          (e.statusBadge ?? "").toLowerCase().includes(q) ||
          (e.previewText ?? "").toLowerCase().includes(q)
        );
      })
    : entries;

  const categories = { all: 0, pipeline: 0, ai: 0, automation: 0, messages: 0, sales: 0, system: 0 };
  const actors = { all: 0, ai: 0, automation: 0, staff: 0, system: 0 };
  const matched: ActivityLogEntry[] = [];

  for (const e of qMatched) {
    const catOk = activeCategory === "all" || e.category === activeCategory;
    const actOk = activeActor === "all" || e.actor === activeActor;

    if (actOk) {
      categories.all++;
      categories[e.category]++;
    }
    if (catOk) {
      actors.all++;
      actors[e.actor]++;
    }
    if (catOk && actOk) {
      matched.push(e);
    }
  }

  const hasMore = matched.length > limit;
  return {
    entries: hasMore ? matched.slice(0, limit) : matched,
    hasMore,
    counts: {
      total: qMatched.length,
      matchingTotal: matched.length,
      categories,
      actors,
    },
  };
}
