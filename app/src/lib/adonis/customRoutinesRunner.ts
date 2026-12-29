import "server-only";

import crypto from "node:crypto";

import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { agentConversations } from "@/lib/db/schema";
import { resolveChatAgent } from "@/lib/agents/chatAgent";
import { composeAgentSystem } from "@/lib/agents/context";
import { ensureAgents } from "@/lib/agents/registry";
import { runAgentTurn } from "@/lib/agents/runAgentTurn";
import type { ModelProvider } from "@/lib/ai/providers";
import { AiCapError } from "@/lib/ai/usage";
import { getAutonomyPolicy } from "@/lib/adonis/autonomyStore";
import { notify } from "@/lib/notifications/notify";
import { staffOf } from "@/lib/notifications/store";
import { getWhatsAppBridge, isWhatsAppConfigured } from "@/lib/whatsapp";
import { stripFollowups } from "@/components/adonis/chat/followups";
import type { ConvMessage } from "@/lib/agents/conversationModel";
import {
  isCustomRoutineDue,
  type CustomRoutine,
} from "./customRoutinesModel";
import {
  claimCustomRoutineSlot,
  getCustomRoutineById,
  listCustomRoutines,
  recordCustomRoutineOutcome,
} from "./customRoutinesStore";

export interface CustomRoutineRunResult {
  ok: boolean;
  conversationId: string | null;
  summary: string | null;
  pendingCount: number;
  error: string | null;
  routine: CustomRoutine | null;
}

function summarizeReply(raw: string): string {
  const clean = stripFollowups(raw)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "Completed with proposed actions ready for review.";
  return clean.length > 220 ? `${clean.slice(0, 217).trimEnd()}...` : clean;
}

function resolveOwnerUserId(tenantId: number, preferredUserId?: number | null): number | null {
  if (preferredUserId && Number.isInteger(preferredUserId) && preferredUserId > 0) {
    return preferredUserId;
  }
  try {
    const people = staffOf(tenantId);
    const admin = people.find((p) => p.role === "admin") ?? people[0];
    return admin?.userId ?? null;
  } catch {
    return null;
  }
}

function saveRoutineConversation(args: {
  tenantId: number;
  userId: number;
  routineName: string;
  userPrompt: string;
  assistantText: string;
  tools: string[];
  artifacts: { url: string; filename: string; label: string }[];
  pendingWrites: { name: string; input: Record<string, unknown>; summary: string }[];
  startedAt: number;
  durationMs: number;
}): string {
  const convId = `routine-${crypto.randomBytes(6).toString("hex")}`;
  const now = new Date();
  const messages: ConvMessage[] = [
    {
      role: "user",
      content: args.userPrompt,
      tools: [],
      artifacts: [],
    },
    {
      role: "assistant",
      content: args.assistantText || (args.pendingWrites.length > 0 ? "Prepared actions for your review below." : "Done."),
      tools: args.tools,
      artifacts: args.artifacts,
      pending: args.pendingWrites.length > 0 ? { actions: args.pendingWrites, status: "awaiting" } : null,
      startedAt: args.startedAt,
      durationMs: args.durationMs,
    },
  ];
  getTenantDbById(args.tenantId)
    .insert(agentConversations)
    .values({
      id: convId,
      userId: args.userId,
      agentKey: "orchestrator",
      title: `Routine: ${args.routineName}`.slice(0, 90),
      messages: JSON.stringify(messages),
      campaignEvents: "[]",
      status: "idle",
      building: false,
      stopRequested: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return convId;
}

/**
 * Execute one custom plain-English routine through Adonis's real read-only
 * tool loop (`runAgentTurn`). Any write tools Adonis proposes are NEVER
 * auto-executed — they are saved as awaiting Approve cards inside a real
 * Adonis conversation thread (`/adonis?c=<id>`).
 */
export async function runCustomRoutine(
  tenantId: number,
  routineId: string,
  opts: {
    triggeredByUserId?: number | null;
    baseUrl?: string;
    nowMs?: number;
    /** Test seam: fake ModelProvider to avoid live API calls in unit tests. */
    provider?: ModelProvider;
  } = {},
): Promise<CustomRoutineRunResult> {
  const routine = getCustomRoutineById(tenantId, routineId);
  if (!routine) {
    return { ok: false, conversationId: null, summary: null, pendingCount: 0, error: "Custom routine not found.", routine: null };
  }

  return runWithTenant(tenantId, async () => {
    const startedAt = opts.nowMs ?? Date.now();
    try {
      ensureAgents(tenantId);
      const agent = resolveChatAgent(tenantId, "orchestrator");
      if (!agent) {
        const err = "Adonis agent is not active for this studio.";
        const updated = recordCustomRoutineOutcome(tenantId, routine.id, {
          status: "error",
          summary: null,
          conversationId: null,
          pendingCount: 0,
          error: err,
        });
        return { ok: false, conversationId: null, summary: null, pendingCount: 0, error: err, routine: updated };
      }

      const ownerUserId = resolveOwnerUserId(tenantId, opts.triggeredByUserId ?? routine.ownerUserId);
      const system = composeAgentSystem(tenantId, "orchestrator");
      const wrappedPrompt =
        `[Scheduled studio routine: "${routine.name}"]\n` +
        `${routine.prompt}\n\n` +
        `Check live studio data with your read tools first. If you recommend any outreach, booking, or change, propose it cleanly for 1-click approval — never claim it is already sent.`;

      const toolsUsed: string[] = [];
      const turn = await runAgentTurn({
        tenantId,
        agentKey: "custom_routine",
        userId: ownerUserId ?? undefined,
        model: agent.model,
        effort: agent.effort,
        system,
        tools: agent.tools,
        messages: [{ role: "user", content: wrappedPrompt }],
        onTool: (name) => toolsUsed.push(name),
        maxTurns: 12,
        provider: opts.provider,
      });

      const durationMs = Math.max(0, Date.now() - startedAt);
      const summary = summarizeReply(turn.text);
      const pendingCount = turn.pendingWrites.length;

      let conversationId: string | null = null;
      if (ownerUserId != null) {
        conversationId = saveRoutineConversation({
          tenantId,
          userId: ownerUserId,
          routineName: routine.name,
          userPrompt: routine.prompt,
          assistantText: turn.text,
          tools: toolsUsed,
          artifacts: turn.artifacts,
          pendingWrites: turn.pendingWrites,
          startedAt,
          durationMs,
        });
      }

      const updated = recordCustomRoutineOutcome(tenantId, routine.id, {
        status: "ok",
        summary,
        conversationId,
        pendingCount,
        error: null,
      });

      const href = conversationId ? `/adonis?c=${encodeURIComponent(conversationId)}` : "/adonis?tab=routines";

      if (routine.notifyAdmin && !opts.provider) {
        const suffix =
          pendingCount > 0
            ? ` (${pendingCount} ${pendingCount === 1 ? "action" : "actions"} waiting for approval)`
            : "";
        notify({
          kind: "adonis",
          title: `Routine ready: ${routine.name}`,
          body: `${summary}${suffix}`,
          href,
          key: `custom-routine:${routine.id}:${startedAt}`,
          ...(ownerUserId != null ? { forUserId: ownerUserId } : {}),
        });
      }

      if (routine.deliverWhatsApp && !opts.provider && isWhatsAppConfigured()) {
        const policy = getAutonomyPolicy();
        const phone = policy.morningBriefPhone?.trim();
        if (phone) {
          const link = opts.baseUrl ? `${opts.baseUrl.replace(/\/$/, "")}${href}` : "";
          const lines = [
            `Adonis routine: ${routine.name}`,
            summary,
            pendingCount > 0 ? `${pendingCount} action(s) waiting for your approval.` : "",
            link ? `Open: ${link}` : "",
          ].filter(Boolean);
          await getWhatsAppBridge()
            .sendText(phone, lines.join("\n\n"))
            .catch((err) => console.error(`[customRoutines] WhatsApp delivery failed for ${routine.id}:`, err));
        }
      }

      return {
        ok: true,
        conversationId,
        summary,
        pendingCount,
        error: null,
        routine: updated,
      };
    } catch (err) {
      const msg =
        err instanceof AiCapError
          ? "Monthly AI allowance reached — routine paused until credits are topped up."
          : err instanceof Error
            ? err.message
            : "Routine run failed.";
      console.error(`[customRoutines] tenant ${tenantId} routine ${routine.id} failed:`, err);
      const updated = recordCustomRoutineOutcome(tenantId, routine.id, {
        status: "error",
        summary: null,
        conversationId: null,
        pendingCount: 0,
        error: msg,
      });
      return {
        ok: false,
        conversationId: null,
        summary: null,
        pendingCount: 0,
        error: msg,
        routine: updated,
      };
    }
  });
}

/**
 * Ticker entry point: checks all custom routines for `tenantId` and executes
 * any due slots (fast O(1) no-op when none exist or none are due).
 */
export async function dispatchDueCustomRoutines(
  tenantId: number,
  baseUrl?: string,
  nowMs = Date.now(),
  opts: { provider?: ModelProvider } = {},
): Promise<number> {
  const routines = listCustomRoutines(tenantId);
  if (routines.length === 0) return 0;

  let ran = 0;
  for (const r of routines) {
    const check = isCustomRoutineDue(r, nowMs);
    if (!check.due) continue;
    if (!claimCustomRoutineSlot(tenantId, r.id, check.slotKey)) continue;
    await runCustomRoutine(tenantId, r.id, { baseUrl, nowMs, provider: opts.provider });
    ran++;
  }
  return ran;
}
