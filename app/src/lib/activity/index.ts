import "server-only";

import { asc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { WORKFLOW_TRIGGERS } from "@/lib/workflows/model";

export type CanonicalActivityActor = "ai" | "automation" | "staff" | "system";

export interface ActivityRecordInput {
  type: string;
  message: string;
  actor?: string | null;
  leadId?: number | null;
  clientId?: number | null;
  meta?: Record<string, unknown> | null;
  at?: number | Date;
}

const TRIGGER_LABEL_BY_TYPE: Record<string, string> = (() => {
  const map: Record<string, string> = { manual: "manual enrolment" };
  for (const t of WORKFLOW_TRIGGERS) {
    map[t.type] = t.label.toLowerCase();
  }
  return map;
})();

/**
 * Canonical trigger phrase derived directly from `WORKFLOW_TRIGGERS` so
 * Activity log never drifts from the workflow builder's real trigger catalog.
 */
export function workflowTriggerLabel(triggerEvent: string | null | undefined): string | null {
  if (!triggerEvent) return null;
  const clean = triggerEvent.trim();
  if (!clean) return null;
  if (clean.startsWith("workflow:")) return "another automation triggered it";
  return TRIGGER_LABEL_BY_TYPE[clean] ?? clean.replace(/[._]/g, " ");
}

/** Normalize any raw actor string (`agent`, `user`, `staff`, `automation`, `system`, `ai`) into one canonical value. */
export function normalizeActivityActor(raw: string | null | undefined): CanonicalActivityActor {
  if (raw === "agent" || raw === "ai") return "ai";
  if (raw === "user" || raw === "staff") return "staff";
  if (raw === "automation") return "automation";
  return "system";
}

/** Human-readable lead timeline actor prefix (shared across Lead Detail and Activity log). */
export function leadTimelineActorLabel(raw: string | null | undefined): string {
  const a = normalizeActivityActor(raw);
  if (a === "ai") return "By Adonis AI";
  if (a === "staff") return "By the team";
  if (a === "automation") return "By a follow-up flow";
  return "Automatically";
}

/** Human-readable Client Journey stage suffix (fixes Adonis AI `agent` mislabeled as "by the team"). */
export function clientJourneyActorSuffix(raw: string | null | undefined): string {
  const a = normalizeActivityActor(raw);
  if (a === "ai") return "by Adonis AI";
  if (a === "staff") return "by the team";
  if (a === "automation") return "automatically";
  return "";
}

function asPositiveInt(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
}

function inferActorFromTypeAndMeta(
  type: string,
  meta: Record<string, unknown> | null | undefined,
): CanonicalActivityActor {
  if (typeof meta?.actor === "string" && meta.actor.trim()) {
    return normalizeActivityActor(meta.actor);
  }
  const source = typeof meta?.source === "string" ? meta.source : "";
  if (source === "ai_lead_score" || source === "ai_inbox_triage" || type.startsWith("ai.")) {
    return "ai";
  }
  if (type.startsWith("automation.") || type.startsWith("receipt.") || type.startsWith("workflow.")) {
    return "automation";
  }
  return "system";
}

/**
 * Single typed writer for `activity_log`.
 * Populates indexed `actor`, `lead_id`, and `client_id` columns alongside structured `meta`.
 */
export function recordActivity(
  input: ActivityRecordInput,
  conn: Pick<TenantDb, "insert"> = db,
): void {
  const metaObj = input.meta && typeof input.meta === "object" ? input.meta : null;
  const leadId = input.leadId ?? asPositiveInt(metaObj?.leadId);
  const clientId = input.clientId ?? asPositiveInt(metaObj?.clientId);
  const actor = input.actor
    ? normalizeActivityActor(input.actor)
    : inferActorFromTypeAndMeta(input.type, metaObj);

  conn
    .insert(schema.activityLog)
    .values({
      type: input.type,
      message: input.message,
      meta: metaObj ? JSON.stringify(metaObj) : null,
      actor,
      leadId,
      clientId,
      ...(input.at != null ? { createdAt: input.at instanceof Date ? input.at : new Date(input.at) } : {}),
    })
    .run();
}

/**
 * Indexed read of activity rows for a lead, with narrow fallback for historical
 * pre-refactor rows whose `lead_id` column is NULL.
 */
export function listActivityForLead(leadId: number, conn: Pick<TenantDb, "select"> = db) {
  return conn
    .select()
    .from(schema.activityLog)
    .where(
      or(
        eq(schema.activityLog.leadId, leadId),
        sql`(${schema.activityLog.leadId} IS NULL AND json_extract(${schema.activityLog.meta}, '$.leadId') = ${leadId})`,
      ),
    )
    .orderBy(asc(schema.activityLog.createdAt))
    .all();
}

/**
 * Targeted indexed person-name lookup for activity feeds (replaces unbounded full-table scans).
 */
export function resolveActivityPeople(
  ids: { leadIds: Iterable<number>; clientIds: Iterable<number> },
  conn: Pick<TenantDb, "select"> = db,
): {
  leadInfoById: Map<number, { name: string; clientId: number | null }>;
  clientNameById: Map<number, string>;
} {
  const leadInfoById = new Map<number, { name: string; clientId: number | null }>();
  const clientNameById = new Map<number, string>();

  const uniqueLeads = [...new Set(ids.leadIds)].filter((n) => Number.isInteger(n) && n > 0);
  const uniqueClients = [...new Set(ids.clientIds)].filter((n) => Number.isInteger(n) && n > 0);

  for (let i = 0; i < uniqueLeads.length; i += 400) {
    const slice = uniqueLeads.slice(i, i + 400);
    for (const l of conn
      .select({
        id: schema.leads.id,
        firstName: schema.leads.firstName,
        lastName: schema.leads.lastName,
        email: schema.leads.email,
        phone: schema.leads.phone,
        clientId: schema.leads.clientId,
      })
      .from(schema.leads)
      .where(inArray(schema.leads.id, slice))
      .all()) {
      const name = [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || l.email || l.phone || `Lead #${l.id}`;
      leadInfoById.set(l.id, { name, clientId: l.clientId ?? null });
    }
  }

  for (let i = 0; i < uniqueClients.length; i += 400) {
    const slice = uniqueClients.slice(i, i + 400);
    for (const c of conn
      .select({
        id: schema.clients.id,
        firstName: schema.clients.firstName,
        lastName: schema.clients.lastName,
        email: schema.clients.email,
      })
      .from(schema.clients)
      .where(inArray(schema.clients.id, slice))
      .all()) {
      const name = [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || c.email || `Client #${c.id}`;
      clientNameById.set(c.id, name);
    }
  }

  return { leadInfoById, clientNameById };
}
