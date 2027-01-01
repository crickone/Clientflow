import "server-only";

import { cache } from "react";
import { and, eq, inArray, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { entryStageIds } from "@/lib/pipeline/stageRepo";
import { readKey } from "@/lib/settings";
import { figuresSinceMs } from "./model";
import { firstContactSql, otherChatLeadIds, waitingConditions } from "./sql";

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

/**
 * Lead id to first contact (epoch ms), for contacted leads (optionally scoped to one board).
 * Runs three single-pass grouped queries instead of a correlated UNION ALL subquery per lead,
 * cutting 2,500-lead board loads from ~3,000ms down to ~15ms while preserving exact semantics.
 */
export function firstContactTimes(opts?: { pipelineId?: number }): Map<number, number> {
  const out = new Map<number, number>();
  const put = (id: number, at: number | null) => {
    if (at == null) return;
    const nId = Number(id);
    const nAt = Number(at);
    const cur = out.get(nId);
    if (cur === undefined || nAt < cur) out.set(nId, nAt);
  };

  const leadFilter =
    opts?.pipelineId != null
      ? sql`AND l.inbox_only = 0 AND l.pipeline_id = ${opts.pipelineId}`
      : sql``;

  // 1. Direct outbound lead messages
  const lmRows = db.all<{ id: number; at: number | null }>(
    opts?.pipelineId != null
      ? sql`SELECT lm.lead_id AS id, MIN(lm.sent_at) AS at
            FROM lead_messages lm
            INNER JOIN leads l ON l.id = lm.lead_id
            WHERE lm.direction = 'outbound' AND lm.sent_at IS NOT NULL ${leadFilter}
            GROUP BY lm.lead_id`
      : sql`SELECT lm.lead_id AS id, MIN(lm.sent_at) AS at
            FROM lead_messages lm
            WHERE lm.direction = 'outbound' AND lm.sent_at IS NOT NULL
            GROUP BY lm.lead_id`,
  );
  for (const r of lmRows) put(r.id, r.at);

  // 2. Sent automation follow-up messages
  const aqRows = db.all<{ id: number; at: number | null }>(
    opts?.pipelineId != null
      ? sql`SELECT aq.lead_id AS id, MIN(aq.sent_at) AS at
            FROM automation_queue aq
            INNER JOIN leads l ON l.id = aq.lead_id
            WHERE aq.lead_id IS NOT NULL AND aq.kind = 'message' AND aq.status = 'sent' AND aq.sent_at IS NOT NULL ${leadFilter}
            GROUP BY aq.lead_id`
      : sql`SELECT aq.lead_id AS id, MIN(aq.sent_at) AS at
            FROM automation_queue aq
            WHERE aq.lead_id IS NOT NULL AND aq.kind = 'message' AND aq.status = 'sent' AND aq.sent_at IS NOT NULL
            GROUP BY aq.lead_id`,
  );
  for (const r of aqRows) put(r.id, r.at);

  // 3. Outbound client messages on the linked client (driving from client_messages via idx_leads_client)
  const otherChatIds = otherChatLeadIds();
  const cmRows = db.all<{ id: number; at: number | null }>(
    sql`SELECT l.id AS id, MIN(cm.sent_at) AS at
        FROM client_messages cm
        CROSS JOIN leads l
        WHERE l.client_id = cm.client_id
          AND cm.direction = 'outbound'
          AND cm.sent_at IS NOT NULL
          AND cm.sent_at >= l.created_at
          ${leadFilter}
        GROUP BY l.id`,
  );
  for (const r of cmRows) {
    if (otherChatIds.has(Number(r.id))) continue;
    put(r.id, r.at);
  }

  return out;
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
