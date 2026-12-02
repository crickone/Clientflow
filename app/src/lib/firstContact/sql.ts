import "server-only";

import { sql, type SQL } from "drizzle-orm";

import { ownedPairsSql } from "@/lib/messaging/conversationOwner";

/**
 * First contact, the SQL form: the one definition of what counts as
 * contacting a lead, for the lead row of the surrounding query (the table
 * `leads`, unaliased). Column names are spelled out ("leads"."id") because
 * drizzle leaves them unqualified in a one-table select, which a subquery
 * would read as its own table's column.
 *
 * Each row is one contact, with its time in `at`:
 *  - a sent outbound message to the lead (sent_at set: an unsent draft is not contact);
 *  - a sent outbound message to its linked client (leads.client_id), sent at
 *    or after the lead came in (older ones were for something else), when
 *    the client's chat is the lead's Conversation by the owner rule
 *    (lib/messaging/conversationOwner ownedPairsSql: the same number, or the
 *    client has none). A client on a different number, or a lead with no
 *    number linked to a client with one, is a different Conversation: a
 *    message to that client is not contact with this lead;
 *  - a sent message from the lead's follow-up flow (automation_queue).
 */
export function contactsSql(): SQL {
  return sql`
    SELECT lm.sent_at AS at FROM lead_messages lm
     WHERE lm.lead_id = "leads"."id" AND lm.direction = 'outbound' AND lm.sent_at IS NOT NULL
    UNION ALL
    SELECT cm.sent_at FROM client_messages cm
     WHERE cm.client_id = "leads"."client_id" AND cm.direction = 'outbound' AND cm.sent_at IS NOT NULL
       AND cm.sent_at >= "leads"."created_at"
       AND "leads"."id" IN (SELECT lead_id FROM (${ownedPairsSql()}))
    UNION ALL
    SELECT aq.sent_at FROM automation_queue aq
     WHERE aq.lead_id = "leads"."id" AND aq.kind = 'message' AND aq.status = 'sent' AND aq.sent_at IS NOT NULL`;
}

/** The lead's first contact (epoch ms), or NULL. */
export function firstContactSql(): SQL {
  return sql`(SELECT min(at) FROM (${contactsSql()}))`;
}

/**
 * model.isWaiting as conditions on the lead row: no contact, not imported
 * with nobody to chase here (model.importedNotChased) and, when
 * lead_figures_since is set, created on or after it.
 */
export function waitingConditions(sinceMs: number | null): SQL[] {
  const conds: SQL[] = [
    sql`NOT EXISTS (${contactsSql()})`,
    sql`COALESCE("leads"."source", '') <> 'gohighlevel'`,
    sql`COALESCE("leads"."import_quiet", 0) = 0`,
  ];
  if (sinceMs != null) conds.push(sql`"leads"."created_at" >= ${sinceMs}`);
  return conds;
}
