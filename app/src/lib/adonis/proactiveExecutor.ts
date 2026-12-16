import "server-only";

import { eq } from "drizzle-orm";

import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { adonisActions, clientMessages, leadMessages } from "@/lib/db/schema";
import { sendReply } from "@/lib/chat/reply";
import { replyToGoogleReview } from "@/lib/google/business";
import { setAdSetBudget, setCampaignBudget } from "@/lib/ads/service";
import { checkClinicalGuardrail } from "./autonomyPolicy";
import { recordHumanMessageEdit } from "./editLearning";
import type { LearningChannel } from "./editLearningModel";
import {
  isSafeForBatchApprove,
  type ProactiveActionPayload,
  type ProactiveActionRecord,
  type ProactiveDomain,
} from "./proactiveModel";
import {
  checkProactiveActionStale,
  expireStaleProactiveActions,
  getProactiveActionById,
  listProactiveActions,
} from "./proactiveStore";

export type ProviderDispatchFn = (
  tenantId: number,
  payload: ProactiveActionPayload,
  finalText: string,
  meta: { mode: "autopilot" | "human"; wasEdited: boolean },
) => Promise<void>;

export interface ExecuteProactiveActionOptions {
  mode: "autopilot" | "human";
  userId?: number | null;
  editedText?: string | null;
  nowMs?: number;
  /** Test seam to avoid hitting live WhatsApp/Meta/Google providers in unit tests. */
  dispatchOverride?: ProviderDispatchFn;
}

export interface ExecuteProactiveActionResult {
  ok: boolean;
  action?: ProactiveActionRecord;
  learnedFromEdit?: boolean;
  heldByGuardrail?: boolean;
  error?: string;
}

function editChannelForDomain(domain: ProactiveDomain): LearningChannel {
  switch (domain) {
    case "review_replies":
      return "google_review";
    case "lead_rescue":
      return "lead_followup";
    default:
      return "whatsapp";
  }
}

async function defaultProviderDispatch(
  tenantId: number,
  payload: ProactiveActionPayload,
  finalText: string,
  meta: { mode: "autopilot" | "human"; wasEdited: boolean },
): Promise<void> {
  const by: "automation" | "staff" = meta.mode === "autopilot" ? "automation" : "staff";
  const aiGenerated = !meta.wasEdited;

  switch (payload.kind) {
    case "client_message": {
      await sendReply({
        to: { type: "client", id: payload.clientId },
        text: finalText,
        aiGenerated,
        by,
      });
      return;
    }
    case "lead_message": {
      await sendReply({
        to: { type: "lead", id: payload.leadId },
        text: finalText,
        aiGenerated,
        by,
      });
      return;
    }
    case "inbox_reply": {
      await sendReply({
        to: { type: payload.ownerType, id: payload.ownerId },
        text: finalText,
        aiGenerated,
        by,
      });
      const db = getTenantDbById(tenantId);
      const nextStatus = meta.mode === "autopilot" ? "auto_sent" : "approved";
      if (payload.ownerType === "lead") {
        db.update(leadMessages)
          .set({ autoReplyStatus: nextStatus })
          .where(eq(leadMessages.id, payload.messageId))
          .run();
      } else {
        db.update(clientMessages)
          .set({ autoReplyStatus: nextStatus })
          .where(eq(clientMessages.id, payload.messageId))
          .run();
      }
      return;
    }
    case "google_review_reply": {
      await replyToGoogleReview(tenantId, payload.reviewId, finalText);
      return;
    }
    case "ad_budget_shift": {
      const nextEur = Math.max(1, Math.round(payload.proposedDailyBudgetCents) / 100);
      if (payload.adSetIndex != null) {
        await setAdSetBudget(payload.campaignRowId, payload.adSetIndex, nextEur);
      } else {
        await setCampaignBudget(payload.campaignRowId, nextEur);
      }
      return;
    }
  }
}

/**
 * Single gated execution pathway for Autopilot, 1-click Approve, and Batch Approve.
 * Re-checks clinical guardrails, executes via vetted provider primitives, and
 * feeds human inline edits straight into Continuous Edit Learning.
 */
export async function executeProactiveAction(
  tenantId: number,
  actionId: number,
  opts: ExecuteProactiveActionOptions,
): Promise<ExecuteProactiveActionResult> {
  return runWithTenant(tenantId, async () => {
    const action = getProactiveActionById(tenantId, actionId);
    if (!action) return { ok: false, error: "Action not found." };

    const allowedStatuses =
      opts.mode === "human"
        ? new Set(["pending", "held", "failed"])
        : new Set(["pending"]);
    if (!allowedStatuses.has(action.status)) {
      return { ok: false, error: `Action is already ${action.status}.`, action };
    }

    const now = opts.nowMs ?? Date.now();

    // Prevent sending a duplicate/stale message if someone already replied in
    // the Inbox, on WhatsApp, or via Meta Business Suite, or if the reply window closed.
    const staleReason = checkProactiveActionStale(tenantId, action, now);
    if (staleReason) {
      getTenantDbById(tenantId)
        .update(adonisActions)
        .set({ status: "expired" })
        .where(eq(adonisActions.id, actionId))
        .run();
      return {
        ok: false,
        error:
          staleReason === "already_replied"
            ? "Already replied to — removed from your queue."
            : "Reply window expired — removed from your queue.",
        action: getProactiveActionById(tenantId, actionId) ?? undefined,
      };
    }

    const hasCustomEdit =
      typeof opts.editedText === "string" &&
      opts.editedText.trim().length > 0 &&
      opts.editedText.trim() !== action.previewText.trim();
    const finalText = hasCustomEdit ? opts.editedText!.trim() : action.previewText.trim();

    // Non-overridable clinical safety re-check for Autopilot.
    if (action.payload.kind !== "ad_budget_shift") {
      const guardrail = checkClinicalGuardrail(finalText);
      if (guardrail.flagged && opts.mode === "autopilot") {
        getTenantDbById(tenantId)
          .update(adonisActions)
          .set({
            status: "held",
            guardrailReasonsJson: JSON.stringify(guardrail.reasons),
          })
          .where(eq(adonisActions.id, action.id))
          .run();
        const updated = getProactiveActionById(tenantId, action.id) ?? action;
        return {
          ok: false,
          heldByGuardrail: true,
          action: updated,
          error: "Held by clinical safety guardrail.",
        };
      }
    }

    const dispatch = opts.dispatchOverride ?? defaultProviderDispatch;
    try {
      await dispatch(tenantId, action.payload, finalText, {
        mode: opts.mode,
        wasEdited: hasCustomEdit,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Execution failed.";
      getTenantDbById(tenantId)
        .update(adonisActions)
        .set({
          status: "failed",
          outcomeError: msg.slice(0, 300),
          decidedAt: now,
          decidedByUserId: opts.userId ?? null,
        })
        .where(eq(adonisActions.id, action.id))
        .run();
      const updated = getProactiveActionById(tenantId, action.id) ?? action;
      return { ok: false, error: msg, action: updated };
    }

    const nextStatus =
      opts.mode === "autopilot"
        ? "auto_executed"
        : hasCustomEdit
          ? "edited_approved"
          : "approved";

    getTenantDbById(tenantId)
      .update(adonisActions)
      .set({
        status: nextStatus,
        editedText: hasCustomEdit ? finalText : null,
        outcomeError: null,
        decidedAt: now,
        executedAt: now,
        decidedByUserId: opts.mode === "human" ? (opts.userId ?? null) : null,
      })
      .where(eq(adonisActions.id, action.id))
      .run();

    let learnedFromEdit = false;
    if (opts.mode === "human" && hasCustomEdit && action.payload.kind !== "ad_budget_shift") {
      try {
        const res = recordHumanMessageEdit({
          tenantId,
          channel: editChannelForDomain(action.domain),
          aiDraft: action.previewText,
          humanFinal: finalText,
          note: action.title,
        });
        learnedFromEdit = res.learned;
      } catch (err) {
        console.error("[proactive] edit-learning hook failed:", err);
      }
    }

    const updated = getProactiveActionById(tenantId, action.id) ?? action;
    return { ok: true, action: updated, learnedFromEdit };
  });
}

export function dismissProactiveAction(
  tenantId: number,
  actionId: number,
  userId?: number | null,
  nowMs = Date.now(),
): ProactiveActionRecord | null {
  const existing = getProactiveActionById(tenantId, actionId);
  if (!existing) return null;
  if (!["pending", "held", "failed"].includes(existing.status)) return existing;

  getTenantDbById(tenantId)
    .update(adonisActions)
    .set({
      status: "dismissed",
      decidedAt: nowMs,
      decidedByUserId: userId ?? null,
    })
    .where(eq(adonisActions.id, actionId))
    .run();

  return getProactiveActionById(tenantId, actionId);
}

/**
 * Batch-approves only safe `pending` actions with zero guardrail holds.
 * Strictly skips any `held` items (clinical red flags, sensitive threads,
 * 1-3 star reviews) — those always require individual human action.
 */
export async function batchApproveSafeActions(
  tenantId: number,
  userId: number | null,
  opts: {
    ids?: number[];
    nowMs?: number;
    dispatchOverride?: ProviderDispatchFn;
  } = {},
): Promise<{
  approvedCount: number;
  failedCount: number;
  skippedHeldCount: number;
  errors: string[];
}> {
  expireStaleProactiveActions(tenantId, opts.nowMs ?? Date.now());
  const waiting = listProactiveActions(tenantId, { tab: "needs_review", limit: 100 });
  const idSet = opts.ids && opts.ids.length > 0 ? new Set(opts.ids) : null;
  const targets = idSet ? waiting.filter((a) => idSet.has(a.id)) : waiting;

  let approvedCount = 0;
  let failedCount = 0;
  let skippedHeldCount = 0;
  const errors: string[] = [];

  for (const item of targets) {
    if (!isSafeForBatchApprove(item)) {
      if (item.status === "held" || item.guardrailReasons.length > 0) {
        skippedHeldCount++;
      }
      continue;
    }
    const res = await executeProactiveAction(tenantId, item.id, {
      mode: "human",
      userId,
      nowMs: opts.nowMs,
      dispatchOverride: opts.dispatchOverride,
    });
    if (res.ok) approvedCount++;
    else {
      failedCount++;
      if (res.error) errors.push(`${item.targetLabel}: ${res.error}`);
    }
  }

  return { approvedCount, failedCount, skippedHeldCount, errors };
}
