/**
 * The SQL form of the "waiting" rule in waitingModel.ts, for counting in the
 * database instead of loading every lead: no sent lead message, no sent
 * follow-up flow message, not imported from GoHighLevel, and (when
 * lead_figures_since is set) created on or after it. Column names are spelled
 * out ("leads"."id") because drizzle leaves them unqualified in a one-table
 * select, which a subquery would read as its own table's column. Keep this in
 * step with waitingModel.isWaiting; waitingModel.test.ts checks they agree.
 */
import { sql, type SQL } from "drizzle-orm";

export function waitingConditions(sinceMs: number | null): SQL[] {
  const conds: SQL[] = [
    sql`NOT EXISTS (SELECT 1 FROM lead_messages lm WHERE lm.lead_id = "leads"."id" AND lm.direction = 'outbound' AND lm.sent_at IS NOT NULL)`,
    sql`NOT EXISTS (SELECT 1 FROM automation_queue aq WHERE aq.lead_id = "leads"."id" AND aq.kind = 'message' AND aq.status = 'sent' AND aq.sent_at IS NOT NULL)`,
    sql`COALESCE("leads"."source", '') <> 'gohighlevel'`,
  ];
  if (sinceMs != null) conds.push(sql`"leads"."created_at" >= ${sinceMs}`);
  return conds;
}
