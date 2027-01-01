import "server-only";

import { cache } from "react";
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
 * What counts as contact is written once, in SQL (sql.ts contactsSql). A
 * message to the linked client counts unless both have a number and the
 * numbers differ (model.isOtherChat). The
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

/** Lead id to first contact (epoch ms), for contacted leads (optionally scoped to one board). One query. */
export function firstContactTimes(opts?: { pipelineId?: number }): Map<number, number> {
  const whereSql =
    opts?.pipelineId != null
      ? sql`WHERE "leads"."inbox_only" = 0 AND "leads"."pipeline_id" = ${opts.pipelineId}`
      : sql``;
  const rows = db.all<{ id: number; at: number | null }>(
    sql`SELECT "leads"."id" AS id, ${firstContactSql()} AS at FROM leads ${whereSql}`,
  );
  return new Map(rows.filter((r) => r.at != null).map((r) => [Number(r.id), Number(r.at)]));
}

const countWaitingLeadsCached = cache((createdBeforeMs: number | null): number => {
  const entryIds = entryStageIds();
  if (entryIds.length === 0) return 0;
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(leads)
    .where(
      and(
        eq(leads.inboxOnly, false),
        inArray(leads.stageId, entryIds),
        createdBeforeMs == null ? undefined : lt(leads.createdAt, new Date(createdBeforeMs)),
        ...waitingConditions(leadFiguresSince()),
      ),
    )
    .get();
  return Number(row?.n ?? 0);
});

export function countWaitingLeads(opts: { createdBeforeMs?: number } = {}): number {
  return countWaitingLeadsCached(opts.createdBeforeMs ?? null);
}
