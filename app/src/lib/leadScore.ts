import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { onLeadScored } from "@/lib/pipeline/stage";
import { activityLog, leads, pipelineStages } from "@/lib/db/schema";
import { conversationThread, lastMessageTimes } from "@/lib/conversation";
import { isImportedLeadSource } from "@/lib/leadImport";
import { jevConfigured, jevDecide } from "@/lib/ai/jev";
import { LEAD_SCORE_QUESTIONS, NEXT_STEPS, leadScoreState, readLeadScore, scoreDue, type LeadFacts, type LeadScore } from "@/lib/leadScoreModel";

/**
 * Lead scores from Jev. The ticker calls scoreLeadsIfDue for each business:
 * a lead is (re)scored when it's new, when something happened since its last
 * score, or once a day so a quiet lead cools. Tenant-explicit throughout (the
 * ticker has no request). Writing a score never touches updated_at, so it
 * doesn't count as activity or move a lead's "last activity".
 */

const PER_RUN = 25;

function factsFor(tenantId: number, leadId: number): LeadFacts | null {
  const tdb = getTenantDbById(tenantId);
  const row = tdb
    .select({ lead: leads, stageName: pipelineStages.name })
    .from(leads)
    .leftJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .where(eq(leads.id, leadId))
    .get();
  if (!row || row.lead.inboxOnly) return null;
  const l = row.lead;
  // What the lead page shows: its own rows and its client's chat when the client owns it (lib/conversation).
  const msgs = runWithTenant(tenantId, () => conversationThread({ type: "lead", id: leadId }, { view: "leadPage" }))
    .slice(-30)
    // An unsent AI draft isn't something we said.
    .filter((m) => !(m.direction === "outbound" && m.aiGenerated && m.sentAt === null));
  return {
    source: l.source,
    campaign: l.campaign,
    interestedIn: l.therapyInterest,
    stage: row.stageName ?? null,
    formNotes: l.notes,
    hasPhone: Boolean(l.phone),
    hasEmail: Boolean(l.email),
    doNotCall: l.doNotCall,
    createdAt: l.createdAt.getTime(),
    messages: msgs.map((m) => ({ direction: m.direction, channel: m.channel ?? "manual", at: (m.sentAt ?? m.createdAt).getTime(), content: m.content })),
  };
}

/** Score one lead now. Returns the score, or null when Jev isn't set up or didn't answer. */
/** `timeoutMs`: shorter when someone is waiting on screen (a stage move), so a slow gateway never holds up the move. */
export async function scoreLead(tenantId: number, leadId: number, timeoutMs = 8000): Promise<LeadScore | null> {
  if (!jevConfigured()) return null;
  const facts = factsFor(tenantId, leadId);
  if (!facts) return null;
  const now = Date.now();
  const r = await jevDecide({ tenantId, agentKey: "lead-score" }, leadScoreState(facts, now), LEAD_SCORE_QUESTIONS, timeoutMs);
  if (!r.ok) {
    console.error(`[lead-score] tenant ${tenantId} lead ${leadId}: ${r.error}`);
    return null;
  }
  const s = readLeadScore(r.answers);
  if (!s) return null;
  const tdb = getTenantDbById(tenantId);
  const prevRow = tdb
    .select({ leadScore: leads.leadScore })
    .from(leads)
    .where(eq(leads.id, leadId))
    .get();
  const prevScore = prevRow?.leadScore ?? null;
  tdb.update(leads).set({ leadScore: s.score, leadNextStep: s.next, leadScoredAt: now }).where(eq(leads.id, leadId)).run();

  const inboundMsgs = facts.messages.filter((m) => m.direction === "inbound");
  const lastInbound = inboundMsgs.length > 0 ? inboundMsgs[inboundMsgs.length - 1]!.content.trim().slice(0, 160) : null;
  const nextInfo = NEXT_STEPS[s.next];
  const scoreDetailParts = [
    `AI scored readiness ${s.score}/100${prevScore != null && prevScore !== s.score ? ` (was ${prevScore})` : ""}.`,
    `Recommended next step: ${nextInfo.label} (${nextInfo.what})`,
    `Context: ${inboundMsgs.length} inbound / ${facts.messages.filter((m) => m.direction === "outbound").length} outbound messages${facts.interestedIn ? `, interest: ${facts.interestedIn}` : ""}.`,
    ...(lastInbound ? [`Latest message: "${lastInbound}"`] : []),
  ];
  const scoreDetail = scoreDetailParts.join(" ");

  // Log notable AI lead score evaluations (hot >= 70, or >= 15pt swing) so operators can see the reasoning.
  if (s.score >= 70 || prevScore === null || Math.abs(s.score - prevScore) >= 15) {
    try {
      tdb
        .insert(activityLog)
        .values({
          type: "ai.lead_score",
          message: `AI scored lead ${s.score}/100 (${nextInfo.label})`,
          meta: JSON.stringify({
            leadId,
            score: s.score,
            previousScore: prevScore,
            nextStep: s.next,
            nextStepLabel: nextInfo.label,
            actor: "agent",
            source: "ai_lead_score",
            detail: scoreDetail,
          }),
        })
        .run();
    } catch {
      /* fail-soft */
    }
  }

  // 70 or more: the lead is showing intent, so it moves to Hot lead (forward-only).
  try {
    await runWithTenant(tenantId, () => onLeadScored(leadId, s.score, s.next, scoreDetail));
  } catch (err) {
    console.error(`[lead-score] tenant ${tenantId} lead ${leadId}: stage move failed:`, err);
  }
  return s;
}

/** The ticker's step: score up to 25 of this business's leads that are due. */
export async function scoreLeadsIfDue(tenantId: number): Promise<number> {
  if (!jevConfigured()) return 0;
  const tdb = getTenantDbById(tenantId);
  // Its own messages, and its client's chat when the client owns it (lib/conversation lastMessageTimes).
  const times = runWithTenant(tenantId, () => lastMessageTimes().lead);
  const rows = tdb
    .select({ id: leads.id, source: leads.source, scoredAt: leads.leadScoredAt, updatedAt: leads.updatedAt, clientId: leads.clientId, role: pipelineStages.role })
    .from(leads)
    .leftJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    // An Inbox-only conversation is not a lead: not scored until someone adds them.
    .where(eq(leads.inboxOnly, false))
    .all()
    .map((r) => ({ ...r, lastMsgAt: times.get(r.id)?.at ?? null, lastInboundAt: times.get(r.id)?.inboundAt ?? null }));
  const now = Date.now();
  const due = rows
    .filter((r) => scoreDue({ scoredAt: r.scoredAt, lastActivity: Math.max(r.updatedAt.getTime(), Number(r.lastMsgAt) || 0), stageRole: r.role ?? null, isClient: r.clientId !== null, importedUntouched: isImportedLeadSource(r.source) && !r.lastInboundAt }, now))
    // Never-scored and most recently active first.
    .sort((a, b) => (a.scoredAt === null ? -1 : 0) - (b.scoredAt === null ? -1 : 0) || Math.max(b.updatedAt.getTime(), Number(b.lastMsgAt) || 0) - Math.max(a.updatedAt.getTime(), Number(a.lastMsgAt) || 0))
    .slice(0, PER_RUN);
  // Five at a time: each call is well under a second, and the ticker has other businesses to get to.
  let n = 0;
  for (let i = 0; i < due.length; i += 5) {
    const done = await Promise.all(due.slice(i, i + 5).map((r) => scoreLead(tenantId, r.id).catch(() => null)));
    n += done.filter(Boolean).length;
  }
  return n;
}

/** Scores for a set of leads, for Adonis's lead tools. */
export function scoresFor(tenantId: number, ids: number[]): Map<number, { score: number; next: string | null }> {
  if (!ids.length) return new Map();
  const rows = getTenantDbById(tenantId)
    .select({ id: leads.id, score: leads.leadScore, next: leads.leadNextStep })
    .from(leads)
    .where(and(inArray(leads.id, ids), sql`${leads.leadScore} is not null`))
    .all();
  return new Map(rows.map((r) => [r.id, { score: r.score!, next: r.next }]));
}
