import "server-only";

import { and, eq, inArray, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { entryStageIds } from "@/lib/pipeline/stageRepo";
import { readKey } from "@/lib/settings";
import { figuresSinceMs } from "./model";
import { firstContactSql, waitingConditions } from "./sql";

/**
 * First contact (CONTEXT.md "First contact"): the one module that answers
 * "when was this lead first contacted" and "which leads are waiting, how
 * many". One rule for the board, its tiles, the sidebar badge, the
 * dashboard and Adonis.
 *
 * Interface:
 *   firstContactAt(leadId)       one lead's first contact (epoch ms), or null
 *   firstContactTimes()          every contacted lead's first contact, for the board's list
 *   countWaitingLeads(opts)      waiting leads in a board's entry column (the badge, the strip, the SLA count)
 *   leadFiguresSince()           the lead_figures_since setting as epoch ms, or null
 *   model (client-safe, ./model) isWaiting / waitingMs on a loaded lead, importedNotChased,
 *                                figuresSinceMs, isBeforeFigures
 *
 * What counts as contact is written once, in SQL (sql.ts contactsSql), with
 * the Conversation's owner rule deciding whether a message to the linked
 * client counts (lib/messaging/conversationOwner, as lib/conversation). The
 * waiting rule has two forms side by side: the SQL conditions (sql.ts, for
 * counts that must not load every lead) and model.isWaiting (for cards the
 * board has loaded, in the browser). firstContact.test.ts holds both to one
 * fixture. Runs in the ambient tenant.
 */

export { importedNotChased, isWaiting, waitingMs, figuresSinceMs, isBeforeFigures } from "./model";
export type { WaitingLead } from "./model";

/** The day this business started running its leads here (setting lead_figures_since), as epoch ms, or null. */
export function leadFiguresSince(): number | null {
  return figuresSinceMs(readKey<string | null>("lead_figures_since", null));
}

/** When this lead was first contacted (epoch ms), or null when nobody has contacted them (or there is no such lead). */
export function firstContactAt(leadId: number): number | null {
  const row = db.get<{ at: number | null }>(sql`SELECT ${firstContactSql()} AS at FROM leads WHERE "leads"."id" = ${leadId}`);
  return row?.at == null ? null : Number(row.at);
}

/** Lead id to first contact (epoch ms), for every lead that has been contacted. One query. */
export function firstContactTimes(): Map<number, number> {
  const rows = db.all<{ id: number; at: number | null }>(sql`SELECT "leads"."id" AS id, ${firstContactSql()} AS at FROM leads`);
  return new Map(rows.filter((r) => r.at != null).map((r) => [Number(r.id), Number(r.at)]));
}

/**
 * Waiting leads in a board's entry column (where fresh leads land, each
 * board's own: stageRepo.entryStageIds, so a board whose first column has no
 * 'new' role still counts), on the board (not Inbox-only). With
 * `createdBeforeMs`, only those that came in before it (the SLA count).
 * Equals the entry-column cards of the board that model.isWaiting marks.
 */
export function countWaitingLeads(opts: { createdBeforeMs?: number } = {}): number {
  const entryIds = entryStageIds();
  if (entryIds.length === 0) return 0;
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(leads)
    .where(
      and(
        eq(leads.inboxOnly, false),
        inArray(leads.stageId, entryIds),
        opts.createdBeforeMs == null ? undefined : lt(leads.createdAt, new Date(opts.createdBeforeMs)),
        ...waitingConditions(leadFiguresSince()),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
}
