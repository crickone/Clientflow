/**
 * The SQL form of the "waiting" rule in waitingModel.ts, for counting in the
 * database instead of loading every lead: no sent lead message, no message
 * sent to the linked client (leads.client_id) since the lead came in, no sent follow-up flow message, not imported with nobody to chase here
 * (waitingModel.importedNotChased: from GoHighLevel, or a list imported with
 * follow-ups off), and (when lead_figures_since is set) created on or
 * after it. Column names are spelled
 * out ("leads"."id") because drizzle leaves them unqualified in a one-table
 * select, which a subquery would read as its own table's column. Keep this in
 * step with waitingModel.isWaiting; waitingModel.test.ts checks they agree.
 */
import { sql, type SQL } from "drizzle-orm";

export function waitingConditions(sinceMs: number | null): SQL[] {
  const conds: SQL[] = [
    sql`NOT EXISTS (SELECT 1 FROM lead_messages lm WHERE lm.lead_id = "leads"."id" AND lm.direction = 'outbound' AND lm.sent_at IS NOT NULL)`,
    sql`NOT EXISTS (SELECT 1 FROM automation_queue aq WHERE aq.lead_id = "leads"."id" AND aq.kind = 'message' AND aq.status = 'sent' AND aq.sent_at IS NOT NULL)`,
    // A message sent to the linked client since the lead came in is contact too (the client may
    // own the lead's chat, lib/messaging/conversationOwner). Older ones were for something else.
    sql`NOT EXISTS (SELECT 1 FROM client_messages cm WHERE cm.client_id = "leads"."client_id" AND cm.direction = 'outbound' AND cm.sent_at IS NOT NULL AND cm.sent_at >= "leads"."created_at")`,
    sql`COALESCE("leads"."source", '') <> 'gohighlevel'`,
    sql`COALESCE("leads"."import_quiet", 0) = 0`,
  ];
  if (sinceMs != null) conds.push(sql`"leads"."created_at" >= ${sinceMs}`);
  return conds;
}
