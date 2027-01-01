import "server-only";

import { eq, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { clients, leads } from "@/lib/db/schema";
import { normalizePhone } from "@/lib/whatsapp/phone";
import { isOtherChat } from "./model";

/**
 * Linked leads on a different chat from their client (model.isOtherChat:
 * both have a number and the normalised numbers differ). The numbers are
 * normalised in TS, so the set is built once per call.
 */
export function otherChatLeadIds(): Set<number> {
  const rows = db
    .select({ id: leads.id, leadPhone: leads.phone, clientPhone: clients.phone })
    .from(leads)
    .innerJoin(clients, eq(clients.id, leads.clientId))
    .all();
  const out = new Set<number>();
  for (const r of rows) {
    if (isOtherChat(normalizePhone(r.leadPhone ?? "") || "", normalizePhone(r.clientPhone ?? "") || "")) {
      out.add(Math.trunc(r.id));
    }
  }
  return out;
}

function otherChatLeadsSql(idsSet?: Set<number>): SQL {
  const ids = Array.from(idsSet ?? otherChatLeadIds());
  if (ids.length === 0) return sql.raw(`SELECT NULL AS lead_id WHERE 0`);
  return sql.raw(`SELECT column1 AS lead_id FROM (VALUES ${ids.map((id) => `(${id})`).join(", ")})`);
}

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
 *    or after the lead came in (older ones were for something else), unless
 *    the two are on different chats (model.isOtherChat: both have a number
 *    and the numbers differ, e.g. a household member). A lead with no number
 *    (an email-only enquiry) counts its client's messages;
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
       AND "leads"."id" NOT IN (SELECT lead_id FROM (${otherChatLeadsSql()}))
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
 *
 * Uses three separate indexed NOT EXISTS clauses instead of a UNION ALL so
 * SQLite uses the per-table lead_id / client_id indexes directly.
 */
export function waitingConditions(sinceMs: number | null): SQL[] {
  const otherSql = otherChatLeadsSql();
  const conds: SQL[] = [
    sql`NOT EXISTS (
      SELECT 1 FROM lead_messages lm
       WHERE lm.lead_id = "leads"."id" AND lm.direction = 'outbound' AND lm.sent_at IS NOT NULL
    )`,
    sql`NOT EXISTS (
      SELECT 1 FROM client_messages cm
       WHERE cm.client_id = "leads"."client_id" AND cm.direction = 'outbound' AND cm.sent_at IS NOT NULL
         AND cm.sent_at >= "leads"."created_at"
         AND "leads"."id" NOT IN (SELECT lead_id FROM (${otherSql}))
    )`,
    sql`NOT EXISTS (
      SELECT 1 FROM automation_queue aq
       WHERE aq.lead_id = "leads"."id" AND aq.kind = 'message' AND aq.status = 'sent' AND aq.sent_at IS NOT NULL
    )`,
    sql`COALESCE("leads"."source", '') <> 'gohighlevel'`,
    sql`COALESCE("leads"."import_quiet", 0) = 0`,
  ];
  if (sinceMs != null) conds.push(sql`"leads"."created_at" >= ${sinceMs}`);
  return conds;
}
