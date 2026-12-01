import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { leadMessages, leads, pipelineStages } from "@/lib/db/schema";
import { addMessage, getLead } from "@/lib/leads";
import { currentStageRecord, setStageToId } from "@/lib/pipeline/stage";
import { listStages, listAllStagesOnConn } from "@/lib/pipeline/stageRepo";
import { leadPipelineId } from "@/lib/pipeline/pipelineRepo";
import { sendWhatsApp } from "@/lib/whatsapp/send";
import { sendDm } from "@/lib/social/dm";
import { tryMarkConversationRead } from "@/lib/inbox/conversationReads";
import { draftFollowup } from "@/lib/ai/draftFollowup";
import { consultationConfig, offerableSlots } from "@/lib/scheduling/availability";
import { offPatternRefusal } from "@/lib/scheduling/onPattern";
import { bookConsultation } from "@/lib/scheduling/bookConsultation";
import { fenceUntrusted, tdb, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";

/**
 * Sales-agent tools: leads listing/health, a no-send draft helper, and three
 * WRITE tools (WhatsApp send, manual stage set, touch log). Registered into
 * the central tool registry by `@/lib/assistant/tools` (TOOLS/executeTool/
 * WRITE_TOOLS/summarizeToolAction) — this file has no knowledge of the chat
 * loop or the approval flow.
 *
 * `ToolContext`/`ToolResult`/`tdb`/`fenceUntrusted` come from
 * `@/lib/agents/toolKit` — the single source shared by every tool file,
 * including `@/lib/assistant/tools` itself (which used to be this file's
 * canonical copy, back when each tool file carried its own structurally-
 * identical duplicate to dodge a circular import; see toolKit.ts's header
 * for the full history). Re-exported below so any existing external import
 * of `ToolContext`/`ToolResult` from THIS file keeps working unchanged.
 */
export type { ToolContext, ToolResult };

const DAY = 86_400_000;
const leadName = (l: { firstName: string | null; lastName: string | null }) =>
  [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || "(unnamed)";

// ─── Tool schemas (what the model sees) ──────────────────────────────────────

export const SALES_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "list_leads",
    description:
      "List pipeline leads with their pipeline stage, name, contact details, last-touch date and lead score (readiness to buy out of 100, with a suggested next step: book, call, message, wait or close; null when not scored yet). Optionally filter to a single stage, or sort hottest first. Use for 'who's in the pipeline' / 'who should I call today' / 'show me hot leads' etc.",
    inputSchema: {
      type: "object",
      properties: {
        stage: {
          type: "string",
          description:
            "Filter to a single pipeline stage, by its exact current name (stages are tenant-editable — " +
            "check a lead's `stage` in this tool's own results for the live names). Omit to list all leads.",
        },
        limit: { type: "integer", description: "Max leads to return (default 50)." },
        sort: { type: "string", enum: ["recent", "hottest"], description: "recent (default): most recently active first. hottest: highest lead score first." },
      },
    },
    category: "leads",
    stepLabel: "Checking the pipeline",
    run: (ctx, input) => listLeadsTool(ctx, input),
  }),
  defineTool({
    name: "get_lead_health",
    description:
      "Health check for a single lead: current pipeline stage, days since the last contact/touch, and a snippet of their most recent inbound message (if any). Use before deciding whether/how to follow up.",
    inputSchema: {
      type: "object",
      properties: { leadId: { type: "integer", description: "The lead's id (see list_leads)." } },
      required: ["leadId"],
    },
    category: "leads",
    stepLabel: "Checking lead health",
    run: (ctx, input) => getLeadHealthTool(ctx, input),
  }),
  defineTool({
    name: "draft_lead_reply",
    description:
      "Draft a follow-up message to a lead based on their details and conversation history. Returns ONLY a suggested draft — it does NOT send anything. Show the draft to the user and get explicit approval before calling send_whatsapp.",
    inputSchema: {
      type: "object",
      properties: { leadId: { type: "integer", description: "The lead's id." } },
      required: ["leadId"],
    },
    category: "leads",
    stepLabel: "Drafting a reply",
    run: (ctx, input) => draftLeadReplyTool(ctx, input),
  }),
  defineTool({
    name: "send_whatsapp",
    description:
      "Send a WhatsApp text message to a lead. ONLY call this when the user has explicitly asked to SEND (not just draft) — show them the exact text first and get a clear go-ahead.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "integer", description: "The lead's id." },
        text: { type: "string", description: "The message body to send, exactly as it will be sent." },
      },
      required: ["leadId", "text"],
    },
    category: "messaging",
    stepLabel: "Sending the WhatsApp",
    write: { label: "Send WhatsApp", summarize: ({ v, who }) => `Send a WhatsApp to ${who || `lead #${v("leadId") || "?"}`}${v("text") ? ` — “${v("text")}”` : ""}` },
    run: (ctx, input) => sendWhatsappTool(ctx, input),
  }),
  defineTool({
    name: "send_dm_reply",
    description:
      "Reply to a lead's or client's Facebook Messenger or Instagram DM conversation (whichever they last wrote on). Meta only allows replies: within 24 hours of their last message, or up to 7 days for a reply a person has approved; after that it fails until they write again. ONLY call this when the user has explicitly asked to SEND, with the exact text shown first.",
    inputSchema: {
      type: "object",
      properties: {
        contactType: { type: "string", enum: ["lead", "client"], description: "Whether the contact is a lead or a client." },
        contactId: { type: "integer", description: "The lead's or client's id." },
        text: { type: "string", description: "The message body to send, exactly as it will be sent." },
      },
      required: ["contactType", "contactId", "text"],
    },
    category: "messaging",
    write: { label: "Send DM reply", summarize: ({ v }) => `Reply on Messenger/Instagram to ${v("contactType") || "contact"} #${v("contactId") || "?"}${v("text") ? ` — “${v("text")}”` : ""}` },
    run: (ctx, input) => sendDmReplyTool(ctx, input),
  }),
  defineTool({
    name: "set_lead_stage",
    description:
      "Manually set a lead's pipeline stage (bypasses the normal forward-only auto-advance — use to correct a stage or mark it Lost/Lapsed). Confirm with the user first.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "integer", description: "The lead's id." },
        stage: {
          type: "string",
          description:
            "The pipeline stage to set, by its exact current name (stages are tenant-editable — call " +
            "list_leads first if unsure; this tool reports the valid names if the one given doesn't match).",
        },
      },
      required: ["leadId", "stage"],
    },
    category: "leads",
    stepLabel: "Updating the pipeline stage",
    write: { label: "Change lead stage", summarize: ({ v, who }) => `Move ${who || `lead #${v("leadId") || "?"}`} to "${v("stage") || "a new stage"}"` },
    run: (ctx, input) => setLeadStageTool(ctx, input),
  }),
  defineTool({
    name: "log_lead_touch",
    description:
      "Record that a lead was contacted outside the system (e.g. a phone call or in-person chat) — logs a timestamped note on their timeline without sending a message.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "integer", description: "The lead's id." },
        channel: {
          type: "string",
          enum: ["call", "email", "sms", "whatsapp", "manual"],
          description: "How the lead was contacted (default 'manual').",
        },
        note: { type: "string", description: "What was discussed / the outcome (optional)." },
      },
      required: ["leadId"],
    },
    category: "leads",
    stepLabel: "Logging a touch",
    write: { label: "Log lead touch", summarize: ({ v, who }) => `Log a touch for ${who || `lead #${v("leadId") || "?"}`}` },
    run: (ctx, input) => logLeadTouchTool(ctx, input),
  }),
  // A read: the agent must be free to check the diary without an approval
  // round-trip, or it cannot hold a conversation. Its partner book_consultation
  // writes the appointment and converts the lead, so it is gated.
  defineTool({
    name: "offer_slots",
    description:
      "Look at the real diary and return appointment times that are actually free. READ-ONLY — books nothing. " +
      "Call this before offering a lead any time: never invent, guess or repeat a previously offered slot, because " +
      "the diary moves. Returns times already spread across different days, in Europe/Dublin.",
    inputSchema: {
      type: "object",
      properties: {
        count: { type: "integer", description: "How many times to offer. Two is usually right; three at most." },
      },
    },
    category: "booking",
    run: (ctx, input) => offerSlotsTool(ctx, input),
  }),
  defineTool({
    name: "book_consultation",
    description:
      "Book a lead into a free slot. Converts the lead to a client, creates the appointment and moves them to the " +
      "booked stage. Only call with a date and time that came back from offer_slots AND that the lead has agreed to. " +
      "If the slot was taken in the meantime this returns slot_taken and books nothing — call offer_slots again and " +
      "offer the lead the new times.",
    inputSchema: {
      type: "object",
      properties: {
        leadId: { type: "integer", description: "The lead's id." },
        date: { type: "string", description: "ISO date, YYYY-MM-DD, exactly as offer_slots returned it." },
        startTime: { type: "string", description: "HH:mm, exactly as offer_slots returned it." },
        notes: { type: "string", description: "Optional note for the appointment, e.g. what they asked about." },
      },
      required: ["leadId", "date", "startTime"],
    },
    category: "booking",
    write: {
      label: "Book consultation",
      summarize: ({ v, who }) =>
        `Book ${who || `lead #${v("leadId") || "?"}`} in for ${v("date") || "a date"} at ${v("startTime") || "a time"}`,
    },
    run: (ctx, input) => bookConsultationTool(ctx, input),
  })];

// ─── Executors ───────────────────────────────────────────────────────────────
// Read tools (list_leads, get_lead_health, draft_lead_reply) scope explicitly
// via tdb(ctx.tenantId) — same as every read executor in @/lib/assistant/tools
// (getClient, listAppointments, ...). The write tools below instead go through
// the ambient-tenant leads/pipeline/whatsapp libs (ctx is unused in some of
// them) — safe because both call sites that invoke executeTool for a tenant's
// tools (`/api/assistant/chat` and `/api/assistant/execute`) always wrap the
// call in `runWithTenant(ctx.tenantId, ...)` first, so the ambient tenant is
// guaranteed to equal ctx.tenantId. Tests must reproduce that wrapping (see
// tools.sales.test.ts).

/**
 * READ — list pipeline leads (stage, name, last touch). Never fenced: no free-text lead content leaves this tool.
 *
 * Stages are resolved via `listStagesOnConn(db)` — the CONNECTION-based
 * variant, not the ambient-tenant `listStages()` — deliberately, so this tool
 * keeps its existing "scopes explicitly via tdb(ctx), no ambient dependency"
 * property (see the file-level comment above): it can still be called
 * without `runWithTenant`, exactly like before Task 9. `set_lead_stage`
 * below is a WRITE tool and already depends on ambient tenant state (via
 * `@/lib/pipeline/stage`), so it uses the ambient `listStages()` instead —
 * consistent with its existing convention.
 */
export function listLeadsTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const db = tdb(ctx);
  // Every board's stages: the list spans pipelines, and a stage NAME (what
  // the model asks by) exists once per board, so a name filter matches the
  // same-named stage on every board.
  const stages = listAllStagesOnConn(db);
  const stageNameById = new Map(stages.map((s) => [s.id, s.name]));
  const stageArg = typeof input.stage === "string" ? input.stage : "";
  const stageIds = stageArg ? stages.filter((s) => s.name === stageArg).map((s) => s.id) : [];
  const stageMatch = stageIds.length > 0 ? { ids: stageIds } : undefined;
  const limitArg = Number(input.limit);
  const limit = Number.isFinite(limitArg) && limitArg > 0 ? Math.min(200, Math.round(limitArg)) : 50;

  const hottest = input.sort === "hottest";
  const rows = db
    .select()
    .from(leads)
    .where(stageMatch ? and(inArray(leads.stageId, stageMatch.ids), eq(leads.inboxOnly, false)) : eq(leads.inboxOnly, false))
    .orderBy(...(hottest ? [sql`${leads.leadScore} is null`, desc(leads.leadScore), desc(leads.updatedAt)] : [desc(leads.updatedAt)]))
    .limit(limit)
    .all();

  const out = rows.map((l) => {
    const last = db
      .select({ createdAt: leadMessages.createdAt })
      .from(leadMessages)
      .where(eq(leadMessages.leadId, l.id))
      .orderBy(desc(leadMessages.createdAt))
      .limit(1)
      .get();
    return {
      leadId: l.id,
      name: leadName(l),
      // Prefer the live DB stage name; fall back to the frozen legacy text
      // only if stageId is somehow unset/dangling (shouldn't happen — every
      // lead-creation path sets an entry stage — but a lead predating that
      // guarantee should still report something sensible rather than blank).
      stage: (l.stageId != null ? stageNameById.get(l.stageId) : undefined) ?? l.pipelineStage,
      phone: l.phone,
      email: l.email,
      lastTouchAt: last?.createdAt ? last.createdAt.toISOString() : null,
      leadScore: l.leadScore,
      nextStep: l.leadNextStep,
    };
  });

  return { text: JSON.stringify({ count: out.length, leads: out }) };
}

/** READ — stage, days since last touch, last inbound snippet. Lead-authored text is fenced. */
export function getLeadHealthTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const db = tdb(ctx);
  const leadId = Number(input.leadId);
  if (!leadId) return { text: JSON.stringify({ error: "leadId is required." }) };

  const lead = db.select().from(leads).where(eq(leads.id, leadId)).get();
  if (!lead) return { text: JSON.stringify({ error: `No lead with id ${leadId}.` }) };

  const messages = db
    .select()
    .from(leadMessages)
    .where(eq(leadMessages.leadId, leadId))
    .orderBy(desc(leadMessages.createdAt))
    .all();

  // The live column name, as list_leads reports it; the frozen legacy text only for a lead with no stageId.
  const stageRow = lead.stageId != null ? db.select({ name: pipelineStages.name }).from(pipelineStages).where(eq(pipelineStages.id, lead.stageId)).get() : undefined;
  const stage = stageRow?.name ?? lead.pipelineStage;

  const lastTouch = messages[0] ?? null;
  const daysSinceLastTouch = lastTouch ? Math.floor((Date.now() - lastTouch.createdAt.getTime()) / DAY) : null;
  const lastInbound = messages.find((m) => m.direction === "inbound") ?? null;

  // The whole payload is fenced (not just the snippet) — matches how
  // listRecentMessages/searchMessages in @/lib/assistant/tools fence their
  // entire JSON body rather than picking out individual risky substrings.
  return {
    text: fenceUntrusted(
      JSON.stringify({
        leadId: lead.id,
        name: leadName(lead),
        stage,
        daysSinceLastTouch,
        lastTouchAt: lastTouch ? lastTouch.createdAt.toISOString() : null,
        lastInboundSnippet: lastInbound ? lastInbound.content.slice(0, 500) : null,
        notes: lead.notes || null,
        leadScore: lead.leadScore,
        nextStep: lead.leadNextStep,
      }),
    ),
  };
}

/** READ — returns a drafted follow-up; performs NO send. Reuses @/lib/ai/draftFollowup. */
export async function draftLeadReplyTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const db = tdb(ctx);
  const leadId = Number(input.leadId);
  if (!leadId) return { text: JSON.stringify({ error: "leadId is required." }) };

  const lead = db.select().from(leads).where(eq(leads.id, leadId)).get();
  if (!lead) return { text: JSON.stringify({ error: `No lead with id ${leadId}.` }) };

  const history = db
    .select()
    .from(leadMessages)
    .where(eq(leadMessages.leadId, leadId))
    .orderBy(leadMessages.createdAt)
    .all();

  try {
    // draftFollowup meters itself (assertUnderCap + recordUsage, agentKey
    // "followup") — see @/lib/ai/draftFollowup.ts (Batch 3a). A capped
    // tenant's AiCapError is caught below like any other error: its own
    // message becomes this READ tool's {error} result, which the agent can
    // relay to the operator in its next turn — the same clean, non-crashing
    // surface every other error from this tool already gets.
    const draft = await draftFollowup({ lead, history, tenantId: ctx.tenantId });
    return {
      text: JSON.stringify({
        result: "Draft prepared — this has NOT been sent. Share it with the user and get approval before calling send_whatsapp.",
        draft: draft.text,
      }),
    };
  } catch (e) {
    return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Failed to draft a reply." }) };
  }
}

/** WRITE — send a WhatsApp text to a lead. Deferred to the Approve card; never auto-executes. */
export async function sendWhatsappTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const leadId = Number(input.leadId), text = String(input.text || "").trim();
  if (!leadId || !text) return { text: JSON.stringify({ error: "leadId and text are required." }) };
  try {
    await sendWhatsApp({ subjectType: "lead", subjectId: leadId, text, aiGenerated: true });
    tryMarkConversationRead("lead", leadId, "whatsapp");
    return { text: JSON.stringify({ result: "WhatsApp message sent." }) };
  } catch (e) { return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Send failed." }) }; }
}

/**
 * WRITE — reply on the contact's Messenger / Instagram conversation. Runs only
 * after the operator approved the exact text, so it counts as a person's reply
 * for Meta's 7-day human-agent window.
 */
export async function sendDmReplyTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const contactType = input.contactType === "client" ? "client" : "lead";
  const contactId = Number(input.contactId), text = String(input.text || "").trim();
  if (!contactId || !text) return { text: JSON.stringify({ error: "contactId and text are required." }) };
  try {
    const sent = await sendDm({ subjectType: contactType, subjectId: contactId, text });
    tryMarkConversationRead(contactType, contactId, sent.channel);
    return { text: JSON.stringify({ result: `${sent.channel === "messenger" ? "Messenger" : "Instagram"} reply sent.` }) };
  } catch (e) { return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Send failed." }) }; }
}

/** WRITE — manually set a lead's stage (by the tenant's own DB stages). Rejects any name that isn't a real current stage. */
export function setLeadStageTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const leadId = Number(input.leadId);
  const stage = String(input.stage || "");
  if (!leadId) return { text: JSON.stringify({ error: "leadId is required." }) };

  // The lead's OWN board: the same name is a different stage id per board.
  const stages = listStages(leadPipelineId(leadId) ?? undefined);
  const target = stages.find((s) => s.name === stage);
  if (!target) {
    return { text: JSON.stringify({ error: `stage must be one of: ${stages.map((s) => s.name).join(", ")}.` }) };
  }

  const before = currentStageRecord(leadId);
  if (!before) return { text: JSON.stringify({ error: `No lead with id ${leadId}.` }) };

  setStageToId(leadId, target.id, "agent");
  return {
    text: JSON.stringify({
      result: `Lead #${leadId} moved from "${before.name}" to "${target.name}".`,
    }),
  };
}

const TOUCH_CHANNELS = ["call", "email", "sms", "whatsapp", "manual"] as const;

/** WRITE — record a contact touch (a lead_messages "note" row) without sending anything. */
export function logLeadTouchTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const leadId = Number(input.leadId);
  if (!leadId) return { text: JSON.stringify({ error: "leadId is required." }) };
  const lead = getLead(leadId);
  if (!lead) return { text: JSON.stringify({ error: `No lead with id ${leadId}.` }) };

  const channelArg = String(input.channel || "");
  const channel = (TOUCH_CHANNELS as readonly string[]).includes(channelArg)
    ? (channelArg as (typeof TOUCH_CHANNELS)[number])
    : "manual";
  const note = String(input.note || "").trim();

  addMessage({
    leadId,
    direction: "note",
    channel,
    content: note || "Touch logged (no notes given).",
  });

  return { text: JSON.stringify({ result: `Logged a touch for ${leadName(lead)}.` }) };
}

/** READ — free appointment times from the live diary. Books nothing. */
export function offerSlotsTool(_ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const raw = Number(input.count);
  const count = Number.isFinite(raw) ? Math.min(3, Math.max(1, raw)) : 2;
  const { slots, config } = offerableSlots(count);
  if (slots.length === 0) {
    return {
      text: JSON.stringify({
        slots: [],
        note:
          "Nothing free in the booking window. Do NOT invent a time — tell the lead you will come back to them " +
          "with times, and hand over to the owner.",
      }),
    };
  }
  return {
    text: JSON.stringify({
      durationMinutes: config.durationMinutes,
      timezone: "Europe/Dublin",
      slots,
      note: "Offer these exactly as given. They were free when this was called; book_consultation re-checks.",
    }),
  };
}

/** WRITE — convert the lead, create the appointment, advance the stage. */
export function bookConsultationTool(_ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const leadId = Number(input.leadId);
  const date = String(input.date || "").trim();
  const startTime = String(input.startTime || "").trim();
  if (!leadId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startTime)) {
    return { text: JSON.stringify({ error: "leadId, date (YYYY-MM-DD) and startTime (HH:mm) are required." }) };
  }
  const notes = typeof input.notes === "string" ? input.notes : undefined;
  // Keep to the times offer_slots offers (the consultation treatment's start pattern).
  const config = consultationConfig();
  const offPattern = offPatternRefusal(date, startTime, config.durationMinutes, config.therapyIds);
  if (offPattern) return { text: JSON.stringify({ error: "off_pattern", reason: offPattern }) };
  const result = bookConsultation({ leadId, date, startTime, notes });
  if (!result.ok) {
    return { text: JSON.stringify({ error: result.error, reason: result.reason }) };
  }
  return {
    text: JSON.stringify({
      result: "Booked.",
      appointmentId: result.appointmentId,
      clientId: result.clientId,
      date: result.date,
      startTime: result.startTime,
      endTime: result.endTime,
    }),
  };
}
