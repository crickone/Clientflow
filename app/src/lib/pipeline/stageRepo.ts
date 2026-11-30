import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { isFollowUpKey } from "./followUpColumns";
import { resolveEntryStage, type StageRecord, type StageRole } from "./roles";
import { defaultPipelineId, defaultPipelineIdOnConn, listPipelines } from "./pipelineRepo";
import { recordStageEvent } from "./stageEvents";
import { notifyCrmStage } from "./crmStage";

/**
 * The stages of ONE pipeline.
 *
 * Every read here is scoped to a board. The `pipelineId` argument defaults to
 * the tenant's default pipeline, which is the board that existed before
 * pipelines did -- so every caller written against the single-board world
 * keeps its meaning. A caller working a specific lead must pass that lead's
 * own pipeline (see pipelineRepo.leadPipelineId), or it will resolve a stage
 * on the wrong board: the ids differ per board even when the names match.
 */

const SELECT = {
  id: schema.pipelineStages.id,
  pipelineId: schema.pipelineStages.pipelineId,
  name: schema.pipelineStages.name,
  colour: schema.pipelineStages.colour,
  position: schema.pipelineStages.position,
  role: schema.pipelineStages.role,
  systemKey: schema.pipelineStages.systemKey,
} as const;

function normalize(
  rows: Array<{ id: number; pipelineId: number; name: string; colour: string; position: number; role: string | null; systemKey: string | null }>,
): StageRecord[] {
  return rows.map((r) => ({ ...r, role: r.role as StageRole | null, systemKey: isFollowUpKey(r.systemKey) ? r.systemKey : null }));
}

export function listStages(pipelineId: number = defaultPipelineId()): StageRecord[] {
  return normalize(
    db.select(SELECT).from(schema.pipelineStages).where(eq(schema.pipelineStages.pipelineId, pipelineId)).orderBy(asc(schema.pipelineStages.position)).all(),
  );
}

export function listStagesOnConn(conn: TenantDb, pipelineId: number = defaultPipelineIdOnConn(conn)): StageRecord[] {
  return normalize(
    conn.select(SELECT).from(schema.pipelineStages).where(eq(schema.pipelineStages.pipelineId, pipelineId)).orderBy(asc(schema.pipelineStages.position)).all(),
  );
}

/** Every stage on every board -- for name lookups across a mixed list of leads. */
export function listAllStagesOnConn(conn: TenantDb): StageRecord[] {
  return normalize(conn.select(SELECT).from(schema.pipelineStages).orderBy(asc(schema.pipelineStages.pipelineId), asc(schema.pipelineStages.position)).all());
}

export function resolveStageIdByRole(role: StageRole, pipelineId: number = defaultPipelineId()): number | null {
  const row = db
    .select({ id: schema.pipelineStages.id })
    .from(schema.pipelineStages)
    .where(and(eq(schema.pipelineStages.pipelineId, pipelineId), eq(schema.pipelineStages.role, role)))
    .get();
  return row?.id ?? null;
}

export function resolveStageIdByRoleOnConn(conn: TenantDb, role: StageRole, pipelineId: number = defaultPipelineIdOnConn(conn)): number | null {
  const row = conn
    .select({ id: schema.pipelineStages.id })
    .from(schema.pipelineStages)
    .where(and(eq(schema.pipelineStages.pipelineId, pipelineId), eq(schema.pipelineStages.role, role)))
    .get();
  return row?.id ?? null;
}

/** The ids of every stage with this role, across all boards. */
export function stageIdsByRoleOnConn(conn: TenantDb, role: StageRole): number[] {
  return conn
    .select({ id: schema.pipelineStages.id })
    .from(schema.pipelineStages)
    .where(eq(schema.pipelineStages.role, role))
    .all()
    .map((r) => r.id);
}

export function resolveEntryStageId(pipelineId: number = defaultPipelineId()): number | null {
  return resolveEntryStage(listStages(pipelineId))?.id ?? null;
}

/**
 * Every board's entry stage id (resolveEntryStageId per pipeline): where fresh
 * leads land. The one entry-column rule for the Leads badge, the brief and
 * the SLA breach count.
 */
export function entryStageIds(): number[] {
  return listPipelines()
    .map((p) => resolveEntryStageId(p.id))
    .filter((id): id is number => id != null);
}

export function resolveEntryStageIdOnConn(conn: TenantDb, pipelineId: number = defaultPipelineIdOnConn(conn)): number | null {
  return resolveEntryStage(listStagesOnConn(conn, pipelineId))?.id ?? null;
}

export function createStage(input: { name: string; colour: string; role: StageRole | null; pipelineId?: number }): void {
  const pipelineId = input.pipelineId ?? defaultPipelineId();
  const maxPos = db
    .select({ p: schema.pipelineStages.position })
    .from(schema.pipelineStages)
    .where(eq(schema.pipelineStages.pipelineId, pipelineId))
    .orderBy(asc(schema.pipelineStages.position))
    .all();
  const position = (maxPos.length ? Math.max(...maxPos.map((r) => r.p)) : -1) + 1;
  db.insert(schema.pipelineStages).values({ pipelineId, name: input.name, colour: input.colour, position, role: input.role }).run();
}

export function updateStage(id: number, patch: { name?: string; colour?: string; role?: StageRole | null }): void {
  db.update(schema.pipelineStages).set(patch).where(eq(schema.pipelineStages.id, id)).run();
}

export function reorderStages(orderedIds: number[]): void {
  db.transaction((tx) => {
    orderedIds.forEach((id, i) => {
      tx.update(schema.pipelineStages).set({ position: i }).where(eq(schema.pipelineStages.id, id)).run();
    });
  });
}

export function deleteStageWithMove(id: number, moveToId: number): void {
  const target = db.select({ role: schema.pipelineStages.role, name: schema.pipelineStages.name }).from(schema.pipelineStages).where(eq(schema.pipelineStages.id, moveToId)).get();
  const movedIds = db.transaction((tx) => {
    const moved = tx
      .select({ id: schema.leads.id, pipelineId: schema.leads.pipelineId })
      .from(schema.leads)
      .where(eq(schema.leads.stageId, id))
      .all();
    tx.update(schema.leads).set({ stageId: moveToId }).where(eq(schema.leads.stageId, id)).run();
    tx.delete(schema.pipelineStages).where(eq(schema.pipelineStages.id, id)).run();
    for (const l of moved) {
      recordStageEvent(tx as unknown as TenantDb, { leadId: l.id, pipelineId: l.pipelineId, fromStageId: id, toStageId: moveToId, actor: "user" });
    }
    return moved.map((l) => l.id);
  });
  // The moved leads entered the other column: lead-ads leads tell Meta (crmStage.ts).
  for (const leadId of movedIds) notifyCrmStage(leadId, target);
}
