/**
 * First contact, the in-memory form (CONTEXT.md "First contact"): whether a
 * lead the board has loaded is waiting, and for how long. The lead carries
 * its firstContactAt (lib/firstContact firstContactTimes: the one definition
 * of what counts as contact). Pure: no DB, no server-only, so it loads in the
 * client card (components/pipeline/LeadCard) and the plain-tsx tests. The SQL
 * form of the same rule, for counting without loading leads, is sql.ts;
 * firstContact.test.ts holds both to one fixture.
 */
import { zonedTimeToUtc } from "../leadFlows/sendingWindow";

export type WaitingLead = {
  /** Epoch ms of first contact (lib/firstContact), or null while nobody has contacted them. */
  firstContactAt: number | null;
  source: string | null;
  /** leads.import_quiet: imported from a list with follow-ups off. */
  importQuiet?: boolean | null;
  /** Came in before lead_figures_since (see isBeforeFigures). */
  beforeFigures?: boolean;
};

/**
 * Imported with nobody to chase here: from GoHighLevel (contacted in the
 * system they came from), or from a lead list imported with follow-ups off
 * (leads.import_quiet, lib/leads/importList.ts). A list imported with
 * follow-ups on is chased like new leads, so it waits like them.
 */
export function importedNotChased(l: { source: string | null; importQuiet?: boolean | null }): boolean {
  return l.source === "gohighlevel" || l.importQuiet === true;
}

/**
 * A linked lead and its client on different chats, on normalised numbers:
 * both have a number and they differ (e.g. a household member). Only then
 * does a message to the client not count as contact with the lead. A lead
 * or a client with no number shares the client's messages. Narrower than
 * the Conversation owner rule (conversationOwnerModel.clientOwnsLeadChat),
 * which gives an email-only lead its own chat.
 */
export function isOtherChat(leadPhone: string, clientPhone: string): boolean {
  return !!leadPhone && !!clientPhone && leadPhone !== clientPhone;
}

/**
 * Waiting: nobody has contacted them yet, and they were neither imported
 * with nobody to chase here nor in before the business started running its
 * leads here (setting lead_figures_since).
 */
export function isWaiting(l: WaitingLead): boolean {
  return l.firstContactAt == null && !importedNotChased(l) && !l.beforeFigures;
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
