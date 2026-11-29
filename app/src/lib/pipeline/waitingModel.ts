/**
 * The "waiting" rule: a lead is waiting for its first message when nobody
 * has messaged them yet (a sent lead message or a sent follow-up flow
 * message), unless they were imported from GoHighLevel (contacted in the
 * system they came from) or came in before the business started running its
 * leads here (setting lead_figures_since). The board's speed-to-lead timer
 * (components/pipeline/LeadCard.tsx) and the sidebar's Leads badge
 * (lib/leads.ts countLeadsInEntryStage) both use it. Pure: no DB, no
 * server-only, so it loads in the client card and the plain-tsx tests.
 */
import { zonedTimeToUtc } from "../leadFlows/sendingWindow";

export type WaitingLead = {
  /** Epoch ms of the first sent outbound message (lead message or flow message), or null. */
  firstOutboundAt: number | null;
  source: string | null;
  /** Came in before lead_figures_since (see isBeforeFigures). */
  beforeFigures?: boolean;
};

export function isWaiting(l: WaitingLead): boolean {
  return l.firstOutboundAt == null && l.source !== "gohighlevel" && !l.beforeFigures;
}

/** How long a waiting lead has waited, or null when it is not waiting. */
export function waitingMs(l: WaitingLead & { createdAtMs: number }, now: number): number | null {
  return isWaiting(l) ? now - l.createdAtMs : null;
}

/** The lead_figures_since setting (a "YYYY-MM-DD" Irish day) as epoch ms of its midnight, or null. */
export function figuresSinceMs(day: unknown): number | null {
  return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) ? zonedTimeToUtc(day, "00:00") : null;
}

export function isBeforeFigures(createdAtMs: number, since: number | null): boolean {
  return since != null && createdAtMs < since;
}
