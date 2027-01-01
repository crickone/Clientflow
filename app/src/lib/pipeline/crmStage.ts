import "server-only";

import { and, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { boundTenantId, getCurrentTenant, type TenantDb } from "@/lib/db/tenant";
import { queueCrmStage, type CrmStage } from "@/lib/facebook/capi";

/**
 * The stage writer's hook for Meta "conversion leads": a Facebook lead-ads
 * lead reached a pipeline column, so Meta is told by its own lead id
 * (lib/facebook/capi.ts queueCrmStage, once per lead and stage for the 30
 * days the queue keeps a row; reached again after that, it is sent again).
 * Every path that puts a lead in a column calls this: writeStageId, a new
 * lead placed in its first column, an import's direct write, the lapse job,
 * a deleted column's leads moved on, and a booking or payment linked to the
 * lead.
 * Nothing here can break the move that caused it.
 *
 * `at` is when the stage was reached (an import's backdated move); Meta is
 * not sent a stage reached more than 7 days ago.
 */
export function notifyCrmStageOnConn(conn: TenantDb, tenantId: number, leadId: number, stage: CrmStage | null | undefined, at?: number): void {
  if (!stage) return;
  try {
    const lead = conn
      .select({ id: schema.leads.id, source: schema.leads.source, sourceLeadId: schema.leads.sourceLeadId, inboxOnly: schema.leads.inboxOnly })
      .from(schema.leads)
      .where(eq(schema.leads.id, leadId))
      .get();
    // An Inbox-only conversation is on no board, so it is in no stage.
    if (!lead || lead.inboxOnly) return;
    let sourceLeadId = lead.source === "facebook" ? lead.sourceLeadId : null;
    if (!sourceLeadId) {
      const ref = conn
        .select({ sourceLeadId: schema.leadSourceRefs.sourceLeadId })
        .from(schema.leadSourceRefs)
        .where(and(eq(schema.leadSourceRefs.leadId, leadId), eq(schema.leadSourceRefs.source, "facebook")))
        .get();
      sourceLeadId = ref?.sourceLeadId ?? null;
    }
    if (!sourceLeadId) return;
    queueCrmStage(tenantId, { id: lead.id, source: "facebook", sourceLeadId }, { role: stage.role ?? null, name: stage.name ?? null }, at);
  } catch (err) {
    console.error(`[pipeline] conversion-lead event for lead #${leadId} not queued:`, err);
  }
}

/** The same for the current tenant (a runWithTenant binding, else the request's business). */
export function notifyCrmStage(leadId: number, stage: CrmStage | null | undefined, at?: number): void {
  if (!stage) return;
  try {
    notifyCrmStageOnConn(db as unknown as TenantDb, boundTenantId() ?? getCurrentTenant().id, leadId, stage, at);
  } catch (err) {
    console.error(`[pipeline] conversion-lead event for lead #${leadId} not queued:`, err);
  }
}

/**
 * A booking or payment for a client: each Facebook lead-ads lead linked to
 * that client (and the lead the caller names) reaches `role`, whether or not
 * its card moves (a card in Lost or a custom column stays put, but Meta
 * still learns the lead booked or bought).
 */
export function notifyCrmStageForClient(clientId: number, role: "booked" | "attended" | "won" | "repeat", forLeadId?: number): void {
  try {
    const directIds = db
      .select({ id: schema.leads.id })
      .from(schema.leads)
      .where(and(eq(schema.leads.clientId, clientId), eq(schema.leads.source, "facebook")))
      .all()
      .map((r) => r.id);
    const refIds = db
      .select({ id: schema.leads.id })
      .from(schema.leads)
      .innerJoin(schema.leadSourceRefs, eq(schema.leadSourceRefs.leadId, schema.leads.id))
      .where(and(eq(schema.leads.clientId, clientId), eq(schema.leadSourceRefs.source, "facebook")))
      .all()
      .map((r) => r.id);
    const ids = new Set([...directIds, ...refIds]);
    if (forLeadId) ids.add(forLeadId);
    for (const id of ids) notifyCrmStage(id, { role });
  } catch (err) {
    console.error(`[pipeline] conversion-lead events for client #${clientId} not queued:`, err);
  }
}
