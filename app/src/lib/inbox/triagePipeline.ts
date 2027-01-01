import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { conversationRecords, soleOpenLinkedLead } from "@/lib/messaging/conversationOwner";
import { conversationThread } from "@/lib/conversation";

import { db } from "@/lib/db";
import { getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import {
  leadMessages,
  clientMessages,
  leads,
  clients,
  tags as tagsTable,
  conversationTags,
} from "@/lib/db/schema";
import {
  triageMessage,
  type TriageHistoryItem,
  type TriageResult,
} from "@/lib/ai/triageMessage";
import { isBriefComplete } from "@/lib/businessProfile";
import { getInboxAiSettings } from "@/lib/inbox/settings";
import {
  decideAutoReply,
  type AutoReplyDecision,
} from "@/lib/inbox/autoReplyDecision";
// Import cycle (lib/chat <-> lib/inbox/triagePipeline): use sendReply only inside functions, never at module top level.
import { sendReply } from "@/lib/chat";
import { logActivity } from "@/lib/queries";
import { shadowJevTriage } from "@/lib/inbox/jevTrial";
import { scoreLead } from "@/lib/leadScore";
import { onLeadReplyTriaged } from "@/lib/pipeline/stage";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { evaluateAutonomy } from "@/lib/adonis/autonomyPolicy";
import { getAutonomyPolicy } from "@/lib/adonis/autonomyStore";
import {
  createProactiveAction,
  expirePendingActionsForOwner,
  hasActiveOrRecentDedupe,
} from "@/lib/adonis/proactiveStore";

export type OwnerType = "lead" | "client";
export type { AutoReplyDecision };

export interface RunTriageArgs {
  ownerType: OwnerType;
  ownerId: number;
  messageId: number;
  messageText: string;
  channel: string;
  /** Never auto-send, whatever the confidence: a REWRITE of a waiting draft
   *  (prices changed) must wait for staff, not go out days after the message. */
  draftOnly?: boolean;
  /** A client message that came from a lead of theirs (that lead's number or DM
   *  contact): that lead's card is the one rescored and whose reply check settles. */
  viaLeadId?: number;
}

export interface RunTriageOutcome {
  decision: AutoReplyDecision;
  triage: TriageResult;
}

function slugify(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/** Gather sender identity + recent history for the triage prompt. */
function gatherContext(
  ownerType: OwnerType,
  ownerId: number,
  excludeMessageId: number,
): {
  senderName: string | null;
  isExistingClient: boolean;
  history: TriageHistoryItem[];
} {
  let senderName: string | null = null;
  let isExistingClient = ownerType === "client";

  if (ownerType === "lead") {
    const lead = db.select().from(leads).where(eq(leads.id, ownerId)).get();
    if (lead) {
      senderName =
        [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || null;
      isExistingClient = lead.clientId != null;
    }
    return { senderName, isExistingClient, history: recentHistory(ownerType, ownerId, excludeMessageId) };
  }

  const client = db.select().from(clients).where(eq(clients.id, ownerId)).get();
  if (client) {
    senderName = `${client.firstName} ${client.lastName}`.trim() || null;
  }
  return { senderName, isExistingClient, history: recentHistory(ownerType, ownerId, excludeMessageId) };
}

/**
 * The last seven messages before this one, from the person's whole
 * conversation (the owner's rows and the chat of the leads it owns,
 * lib/messaging/conversationOwner), each once.
 */
function recentHistory(ownerType: OwnerType, ownerId: number, excludeMessageId: number): TriageHistoryItem[] {
  return conversationThread({ type: ownerType, id: ownerId })
    .slice(-8)
    .filter((r) => !(r.from.type === ownerType && r.from.id === ownerId && r.id === excludeMessageId))
    .slice(-7)
    .map((r) => ({ direction: r.direction, content: r.content }));
}

/** Link AI-applied tags to the conversation, creating suggested tags as needed. */
function applyTags(ownerType: OwnerType, ownerId: number, labels: string[]): void {
  for (const label of labels) {
    const slug = slugify(label);
    if (!slug) continue;
    let tag = db.select().from(tagsTable).where(eq(tagsTable.slug, slug)).get();
    if (!tag) {
      db.insert(tagsTable)
        .values({ label, slug, isCore: false })
        .onConflictDoNothing()
        .run();
      tag = db.select().from(tagsTable).where(eq(tagsTable.slug, slug)).get();
    }
    if (tag) {
      const inserted = db
        .insert(conversationTags)
        .values({ ownerType, ownerId, tagId: tag.id, addedBy: "ai" })
        .onConflictDoNothing()
        .run();
      if (inserted.changes > 0) {
        void emitWorkflowEvent({
          type: "lead.tag_added",
          leadId: ownerType === "lead" ? ownerId : null,
          clientId: ownerType === "client" ? ownerId : null,
          tagSlug: tag.slug,
          context: { tagSlug: tag.slug },
        });
      }
    }
  }
}

function setAutoReplyStatus(
  ownerType: OwnerType,
  messageId: number,
  status: "none" | "drafted" | "auto_sent" | "held",
): void {
  if (ownerType === "lead") {
    db.update(leadMessages)
      .set({ autoReplyStatus: status })
      .where(eq(leadMessages.id, messageId))
      .run();
  } else {
    db.update(clientMessages)
      .set({ autoReplyStatus: status })
      .where(eq(clientMessages.id, messageId))
      .run();
  }
}

/**
 * Resolve any staged AI draft for a conversation once a human has replied.
 * A "drafted" suggestion only applies to the latest inbound message; once the
 * user sends (approve or a manual reply) we flip it to "approved" so the
 * suggestion doesn't reappear when the thread is reloaded.
 */
export function clearConversationDraft(
  ownerType: OwnerType,
  ownerId: number,
): void {
  // Every record of the person's conversation (a linked lead's rows count for its client).
  for (const r of conversationRecords({ type: ownerType, id: ownerId })) clearDraftOn(r.type, r.id);
  try {
    expirePendingActionsForOwner(getCurrentTenant().id, ownerType, ownerId);
  } catch {
    // Best-effort when called outside a tenant context in isolated tests.
  }
}

function clearDraftOn(ownerType: OwnerType, ownerId: number): void {
  if (ownerType === "lead") {
    db.update(leadMessages)
      .set({ autoReplyStatus: "approved" })
      .where(
        and(
          eq(leadMessages.leadId, ownerId),
          inArray(leadMessages.autoReplyStatus, ["drafted", "held"]),
        ),
      )
      .run();
  } else {
    db.update(clientMessages)
      .set({ autoReplyStatus: "approved" })
      .where(
        and(
          eq(clientMessages.clientId, ownerId),
          inArray(clientMessages.autoReplyStatus, ["drafted", "held"]),
        ),
      )
      .run();
  }
}

/**
 * Triage one inbound message: call the model, persist the classification + tags,
 * and stage the reply (drafted/held). Returns the auto-reply decision so the
 * caller (webhook) can hand off to the send path. The actual send lives in the
 * auto-reply path (kept separate so triage never blocks on transport).
 */
export async function runTriage(args: RunTriageArgs): Promise<RunTriageOutcome> {
  // Spawned fire-and-forget from the webhook; bind it to the tenant resolved
  // in-request so its writes land in the right clinic's DB rather than the
  // default one after the request (and its cookie context) has ended.
  const tenantId = getCurrentTenant().id;
  return runWithTenant(tenantId, () => runTriageBound(args));
}

async function runTriageBound(
  args: RunTriageArgs,
): Promise<RunTriageOutcome> {
  const { ownerType, ownerId, messageId, messageText, channel } = args;
  // The lead card this message is a reply on: the lead itself, or the lead of the client's it came from.
  const replyLeadId = ownerType === "lead" ? ownerId : (args.viaLeadId ?? null);
  // Available because runTriage always calls this via runWithTenant(tenantId, ...)
  // — see runTriage below. Threaded into triageMessage so its cap-check/metering
  // is against the right gym, never a default.
  const tenantId = getCurrentTenant().id;
  const ctx = gatherContext(ownerType, ownerId, messageId);
  // A message from a lead changes how ready they are: rescore now, not at the next ticker run.
  if (replyLeadId != null) void scoreLead(tenantId, replyLeadId).catch(() => null);

  // NOTE on AiCapError: triageMessage's assertUnderCap is deliberately left to
  // propagate from here — same reference pattern as runAgentTurn.ts. Both of
  // this function's callers already handle it correctly for their context:
  // the WhatsApp webhook's fire-and-forget `runTriage(...).catch(...)` (auto
  // triage on inbound mail — background, never crashes, already logs) and the
  // "re-run AI" server action's try/catch (interactive — surfaces
  // AiCapError's own friendly message to the operator, not a 500/crash).
  const triage = await triageMessage({
    messageText,
    channel,
    isExistingClient: ctx.isExistingClient,
    senderName: ctx.senderName,
    history: ctx.history,
    tenantId,
  });

  // The Jev trial: Jev labels the same message beside Claude and the two are
  // recorded for comparison. Not awaited, never used for the inbox itself.
  void shadowJevTriage({
    tenantId,
    ownerType,
    messageId,
    channel,
    input: { messageText, isExistingClient: ctx.isExistingClient, senderName: ctx.senderName, history: ctx.history },
    claude: triage,
  });

  const autonomyPolicy = getAutonomyPolicy();
  const autonomyEval = evaluateAutonomy({
    domain: "inbox_replies",
    policy: autonomyPolicy,
    confidence: triage.confidence,
    outboundText: triage.suggestedReply,
    sensitive: triage.sensitive,
  });

  const legacyDecided = decideAutoReply(
    triage,
    getInboxAiSettings(),
    isBriefComplete(),
  );
  // Hard clinical & sensitive guardrails always win over legacy settings.
  // When Routines sets inbox_replies = "autopilot" and confidence passes, allow
  // auto-send (unless draftOnly or brief incomplete).
  let decided: AutoReplyDecision = legacyDecided;
  if (autonomyEval.verdict === "hold_for_human") {
    decided = "held";
  } else if (
    autonomyEval.verdict === "execute_now" &&
    isBriefComplete() &&
    triage.suggestedReply &&
    triage.autoReplyEligible
  ) {
    decided = "auto_send";
  }
  const decision: AutoReplyDecision = args.draftOnly && decided === "auto_send" ? "draft" : decided;

  const triageFields = {
    aiCategory: triage.category,
    aiPriority: triage.priority,
    aiSummary: triage.summary,
    aiConfidence: triage.confidence,
    aiSensitive: triage.sensitive,
    aiTriagedAt: new Date(),
    aiSuggestedReply: triage.suggestedReply,
    // Step-8 send path flips this to "auto_sent" after a successful auto-send.
    autoReplyStatus: (decision === "held" ? "held" : "drafted") as
      | "held"
      | "drafted",
  };

  if (ownerType === "lead") {
    db.update(leadMessages)
      .set(triageFields)
      .where(eq(leadMessages.id, messageId))
      .run();
  } else {
    db.update(clientMessages)
      .set(triageFields)
      .where(eq(clientMessages.id, messageId))
      .run();
  }

  applyTags(ownerType, ownerId, triage.tags);

  // The Thinking about it flow waits on this read of a lead's reply (lib/leadFlows/replies.ts),
  // also when the reply is stored on the client (keyed by the message's table).
  if (replyLeadId != null) {
    try {
      onLeadReplyTriaged(replyLeadId, messageId, { category: triage.category, priority: triage.priority }, ownerType);
    } catch (err) {
      console.error("[triage] lead flow reply check failed:", err);
    }
  }

  // Auto-send path: send the grounded reply now, on the channel the contact
  // wrote on (lib/chat sendReply). It throws on any
  // failure (no phone, bridge down, provider reject) — in that case we leave the
  // message as a draft so nothing is lost and the operator can send manually.
  let autoSentOk = false;
  if (decision === "auto_send" && triage.suggestedReply) {
    try {
      await sendReply({
        to: { type: ownerType, id: ownerId },
        text: triage.suggestedReply,
        aiGenerated: true,
        // Nobody has read the chat: it only sends and stores.
        by: "automation",
      });
      setAutoReplyStatus(ownerType, messageId, "auto_sent");
      autoSentOk = true;
      await logActivity(
        "inbox.auto_reply",
        `AI auto-replied to a ${triage.category.replace(/_/g, " ")}`,
        ownerType === "lead" ? { leadId: ownerId } : { clientId: ownerId },
      );
    } catch (err) {
      console.error("[triage] auto-reply send failed; kept as draft:", err);
    }
  }

  // Record triaged inbox drafts/auto-replies/holds in the unified Adonis
  // Action Queue ledger so operators see every autonomous decision in one place.
  if (triage.suggestedReply && (channel === "whatsapp" || channel === "messenger" || channel === "instagram")) {
    try {
      const dedupeKey = `inbox:${ownerType}:${ownerId}:${messageId}`;
      if (!hasActiveOrRecentDedupe(tenantId, "inbox_replies", dedupeKey, 24 * 3_600_000)) {
        const ledgerStatus = autoSentOk
          ? "auto_executed"
          : decision === "held" || autonomyEval.verdict === "hold_for_human"
            ? "held"
            : autonomyEval.verdict === "log_shadow"
              ? "shadow"
              : "pending";
        const nowMs = Date.now();
        createProactiveAction(tenantId, {
          domain: "inbox_replies",
          dedupeKey,
          status: ledgerStatus,
          priority: decision === "held" ? 96 : triage.priority === "high" ? 94 : 84,
          confidence: triage.confidence,
          targetType: ownerType,
          targetId: String(ownerId),
          targetLabel: ctx.senderName || (ownerType === "lead" ? `Lead #${ownerId}` : `Client #${ownerId}`),
          title: `Reply to ${ctx.senderName || "message"} (${triage.category.replace(/_/g, " ")})`,
          rationale: triage.summary || `Inbound ${channel} message triaged with ${(triage.confidence * 100).toFixed(0)}% confidence.`,
          previewText: triage.suggestedReply,
          payload: {
            kind: "inbox_reply",
            ownerType,
            ownerId,
            messageId,
            text: triage.suggestedReply,
            channel,
          },
          expectedValueCents: ownerType === "lead" ? 6000 : 0,
          minutesSaved: 3,
          autonomyTier: autonomyPolicy.tiers.inbox_replies,
          guardrailReasons: autonomyEval.guardrailReasons,
          createdAt: nowMs,
        });
      }
    } catch (err) {
      console.error("[triage] proactive ledger log failed:", err);
    }
  }

  return { decision, triage };
}

/**
 * Re-run triage on a conversation's most recent inbound message. Used by the
 * inbox "re-run AI" button to recover messages that failed to triage at
 * ingestion (e.g. a transient AI/API error). Returns null if there's no inbound.
 */
export async function retriageConversation(
  ownerType: OwnerType,
  ownerId: number,
  opts: { draftOnly?: boolean } = {},
): Promise<RunTriageOutcome | null> {
  // The latest inbound message on any record of the person's conversation; it is triaged where it is stored.
  const msg = conversationThread({ type: ownerType, id: ownerId })
    .filter((m) => m.direction === "inbound")
    .at(-1);
  if (!msg) return null;
  return runTriage({
    ownerType: msg.from.type,
    ownerId: msg.from.id,
    messageId: msg.id,
    messageText: msg.content,
    channel: msg.channel ?? "whatsapp",
    draftOnly: opts.draftOnly,
    // A client row: the lead card it is a reply on, as the webhook picked it.
    ...(msg.from.type === "client" ? { viaLeadId: msg.viaLeadId ?? soleOpenLinkedLead(msg.from.id) ?? undefined } : {}),
  });
}
