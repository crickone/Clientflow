import "server-only";

import { and, eq } from "drizzle-orm";

import { fireTrigger } from "@/lib/automations";
import { db } from "@/lib/db";
import { circuits, clientNutritionPlans, clientWorkoutCircuits, clientWorkoutPrograms } from "@/lib/db/schema";
import { getProgram } from "@/lib/workout";
import { dayLabel } from "@/lib/workoutModel";
import {
  hasStartPositionSpec,
  resolveStartPosition,
  type StartPositionSpec,
} from "./assignmentsModel";

/**
 * Coaching assignments (CONTEXT.md): the single seam for assigning, updating,
 * positioning, and removing client nutrition plans and workout programs.
 *
 * Shared by Coach UI (`appAccessActions.ts`) and Adonis coaching tools
 * (`tools.coaching.ts`) so assignment idempotency, once-only automation trigger
 * firing, and explicit start-position resets stay identical everywhere.
 */

export type TriggerNotifier = (triggerKey: "nutrition_plan_added" | "workout_plan_added", clientId: number) => Promise<void>;

const defaultNotifier: TriggerNotifier = async (key, clientId) => {
  await fireTrigger(key, clientId);
};

export async function assignClientNutritionPlan(
  clientId: number,
  planId: number,
  opts: { notify?: TriggerNotifier } = {},
): Promise<{ alreadyAssigned: boolean }> {
  const existing = db
    .select({ id: clientNutritionPlans.id })
    .from(clientNutritionPlans)
    .where(and(eq(clientNutritionPlans.clientId, clientId), eq(clientNutritionPlans.planId, planId)))
    .get();
  if (existing) return { alreadyAssigned: true };

  db.insert(clientNutritionPlans).values({ clientId, planId }).onConflictDoNothing().run();
  await (opts.notify ?? defaultNotifier)("nutrition_plan_added", clientId);
  return { alreadyAssigned: false };
}

export function unassignClientNutritionPlan(clientId: number, planId: number): { removed: boolean } {
  const res = db
    .delete(clientNutritionPlans)
    .where(and(eq(clientNutritionPlans.clientId, clientId), eq(clientNutritionPlans.planId, planId)))
    .run();
  return { removed: res.changes > 0 };
}

export type AssignWorkoutResult =
  | {
      ok: true;
      alreadyAssigned: boolean;
      updatedStart: boolean;
      startDayPosition: number;
      startLabel: string | null;
    }
  | { ok: false; error: string };

export async function assignClientWorkoutProgram(
  clientId: number,
  programId: number,
  opts: StartPositionSpec & { notify?: TriggerNotifier; nowMs?: number } = {},
): Promise<AssignWorkoutResult> {
  const hasStart = hasStartPositionSpec(opts);
  const fullProgram = hasStart ? getProgram(programId) : null;
  let startPos = 0;
  let startLabel: string | null = null;

  if (hasStart) {
    if (!fullProgram) return { ok: false, error: `Workout program #${programId} not found.` };
    const resolved = resolveStartPosition(fullProgram.days, fullProgram.title, opts);
    if ("error" in resolved) return { ok: false, error: resolved.error };
    startPos = resolved.position;
    startLabel = resolved.label;
  }

  const now = opts.nowMs ?? Date.now();
  const existing = db
    .select({
      id: clientWorkoutPrograms.id,
      startDayPosition: clientWorkoutPrograms.startDayPosition,
    })
    .from(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, clientId), eq(clientWorkoutPrograms.programId, programId)))
    .get();

  if (existing) {
    if (hasStart) {
      db.update(clientWorkoutPrograms)
        .set({ startDayPosition: startPos, startUpdatedAt: now })
        .where(eq(clientWorkoutPrograms.id, existing.id))
        .run();
      return {
        ok: true,
        alreadyAssigned: true,
        updatedStart: true,
        startDayPosition: startPos,
        startLabel,
      };
    }
    return {
      ok: true,
      alreadyAssigned: true,
      updatedStart: false,
      startDayPosition: existing.startDayPosition,
      startLabel: null,
    };
  }

  db.insert(clientWorkoutPrograms)
    .values({
      clientId,
      programId,
      startDayPosition: startPos,
      startUpdatedAt: hasStart ? now : null,
    })
    .run();

  await (opts.notify ?? defaultNotifier)("workout_plan_added", clientId);
  return {
    ok: true,
    alreadyAssigned: false,
    updatedStart: hasStart,
    startDayPosition: startPos,
    startLabel,
  };
}

export type SetStartPositionResult =
  | { ok: true; startDayPosition: number; startLabel: string }
  | { ok: false; error: string };

/**
 * Explicitly position (or reset, including back to Week 1 Day 1) a client on an
 * already-assigned workout program. Always stamps `startUpdatedAt` so earlier
 * workout logs do not override the coach's reset.
 */
export function setClientWorkoutStartPosition(
  clientId: number,
  programId: number,
  spec: StartPositionSpec & { nowMs?: number },
): SetStartPositionResult {
  const existing = db
    .select({ id: clientWorkoutPrograms.id })
    .from(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, clientId), eq(clientWorkoutPrograms.programId, programId)))
    .get();
  if (!existing) {
    return { ok: false, error: "That workout program is not assigned to this client." };
  }

  const fullProgram = getProgram(programId);
  if (!fullProgram) {
    return { ok: false, error: `Workout program #${programId} not found.` };
  }

  if (!hasStartPositionSpec(spec)) {
    return { ok: false, error: "Provide startWeek (e.g. 5) or dayPosition (0-based)." };
  }

  const resolved = resolveStartPosition(fullProgram.days, fullProgram.title, spec);
  if ("error" in resolved) return { ok: false, error: resolved.error };

  const now = spec.nowMs ?? Date.now();
  db.update(clientWorkoutPrograms)
    .set({ startDayPosition: resolved.position, startUpdatedAt: now })
    .where(eq(clientWorkoutPrograms.id, existing.id))
    .run();

  return {
    ok: true,
    startDayPosition: resolved.position,
    startLabel: resolved.label || (fullProgram.days.length > 0 ? dayLabel(fullProgram.days, resolved.position) : "Day 1"),
  };
}

export function unassignClientWorkoutProgram(clientId: number, programId: number): { removed: boolean } {
  const res = db
    .delete(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, clientId), eq(clientWorkoutPrograms.programId, programId)))
    .run();
  return { removed: res.changes > 0 };
}

export async function assignClientCircuit(
  clientId: number,
  circuitId: number,
  opts: { notify?: TriggerNotifier } = {},
): Promise<{ alreadyAssigned: boolean }> {
  const existing = db
    .select({ id: clientWorkoutCircuits.id })
    .from(clientWorkoutCircuits)
    .where(and(eq(clientWorkoutCircuits.clientId, clientId), eq(clientWorkoutCircuits.circuitId, circuitId)))
    .get();
  if (existing) return { alreadyAssigned: true };

  db.insert(clientWorkoutCircuits).values({ clientId, circuitId }).onConflictDoNothing().run();
  await (opts.notify ?? defaultNotifier)("workout_plan_added", clientId);
  return { alreadyAssigned: false };
}

export function unassignClientCircuit(clientId: number, circuitId: number): { removed: boolean } {
  const res = db
    .delete(clientWorkoutCircuits)
    .where(and(eq(clientWorkoutCircuits.clientId, clientId), eq(clientWorkoutCircuits.circuitId, circuitId)))
    .run();
  return { removed: res.changes > 0 };
}

export function assignedClientCircuits(clientId: number): Array<{ id: number; name: string; rounds: number; restBetweenSeconds: number }> {
  return db
    .select({
      id: circuits.id,
      name: circuits.name,
      rounds: circuits.rounds,
      restBetweenSeconds: circuits.restBetweenSeconds,
    })
    .from(clientWorkoutCircuits)
    .innerJoin(circuits, eq(circuits.id, clientWorkoutCircuits.circuitId))
    .where(eq(clientWorkoutCircuits.clientId, clientId))
    .all();
}
