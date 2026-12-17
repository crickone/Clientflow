import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import { clientWorkoutCircuits, workoutSessionExercises, workoutSessions, workoutSetLogs, type WorkoutSession } from "@/lib/db/schema";
import { getCircuit } from "@/lib/circuits";
import { cleanLoad, dayLabel, type BlockType, type ConditioningMeta, type ProgramInput } from "@/lib/workoutModel";
import { DEFAULT_REST_SECONDS, bestSet, exerciseKey, personalBests, restFor, setsDone, volumeKg, type LoggedSet, type SessionExercise, type SessionView } from "@/lib/workoutLogModel";
import { programsOn } from "@/lib/programs/access";
import { finishEnrolmentSession } from "@/lib/programs/enrolments";
import { repsLabel } from "@/lib/programs/planner";
import type { PlannedExercise } from "@/lib/programs/types";

/**
 * Workout logging for the CURRENT tenant (ambient `db`). Every function that
 * reads or writes a session takes the member's clientId and checks it against
 * the session row, so a member can only ever see or change their own log.
 */

const MAX_SETS = 20;

export type StartResult = { ok: true; sessionId: number } | { ok: false; error: string; inProgressId?: number };

/**
 * Start (or resume) a log of one day of an assigned programme. The caller has
 * already confirmed the programme is assigned to this member. A workout left
 * open elsewhere with nothing ticked is dropped; one with work in it blocks,
 * so a member never has two half-done logs.
 */
export function startSession(clientId: number, program: ProgramInput, dayPosition: number): StartResult {
  const day = program.days[dayPosition];
  if (!program.id || program.type !== "detailed" || !day) return { ok: false, error: "That day isn't in your program." };
  const exercises = day.exercises.filter((e) => e.name.trim());
  if (exercises.length === 0) return { ok: false, error: "This day has no exercises yet." };

  const blocked = clearOpenSessions(clientId, (s) => s.programId === program.id && s.dayPosition === dayPosition);
  if (blocked) return blocked;

  return db.transaction((tx) => {
    const now = Date.now();
    const [row] = tx
      .insert(workoutSessions)
      .values({ clientId, programId: program.id!, dayPosition, programTitle: program.title, dayName: dayLabel(program.days, dayPosition), startedAt: now, updatedAt: now })
      .returning({ id: workoutSessions.id })
      .all();
    exercises.forEach((ex, i) => {
      const blockType: BlockType = ex.blockType === "cardio" || ex.blockType === "circuit" ? ex.blockType : "strength";
      const meta: ConditioningMeta | null =
        blockType !== "strength"
          ? {
              cardioModality: ex.cardioModality ?? null,
              distanceM: ex.distanceM ?? null,
              durationSec: ex.durationSec ?? null,
              intervals: ex.intervals ?? null,
              workSec: ex.workSec ?? null,
              targetPace: ex.targetPace ?? null,
              targetRpe: ex.targetRpe ?? null,
              circuitMode: ex.circuitMode ?? null,
              circuitId: ex.circuitId ?? null,
            }
          : null;
      const setCount =
        blockType === "cardio"
          ? Math.max(1, Math.min(MAX_SETS, ex.intervals ?? (ex.sets || 1)))
          : Math.max(1, Math.min(MAX_SETS, ex.sets || 1));
      const [exRow] = tx
        .insert(workoutSessionExercises)
        .values({
          sessionId: row.id,
          position: i,
          section: ex.section,
          exerciseKey: exerciseKey(ex.exerciseId, ex.name),
          name: ex.name.trim(),
          targetSets: setCount,
          targetReps: ex.reps,
          restSeconds: restFor(ex.restSeconds),
          joined: ex.joined === true,
          load: cleanLoad(ex.load),
          notes: ex.notes,
          blockType,
          cardioMetaJson: meta ? JSON.stringify(meta) : null,
        })
        .returning({ id: workoutSessionExercises.id })
        .all();
      for (let k = 1; k <= setCount; k++) {
        tx.insert(workoutSetLogs).values({ sessionExerciseId: exRow.id, setNumber: k, done: false }).run();
      }
    });
    return { ok: true as const, sessionId: row.id };
  });
}

/** Start (or resume) a standalone assigned Circuit session for a member/player. */
export function startCircuitSession(clientId: number, circuitId: number): StartResult {
  const assigned = db
    .select({ id: clientWorkoutCircuits.id })
    .from(clientWorkoutCircuits)
    .where(and(eq(clientWorkoutCircuits.clientId, clientId), eq(clientWorkoutCircuits.circuitId, circuitId)))
    .get();
  if (!assigned) return { ok: false, error: "That circuit isn't assigned to you." };

  const circuit = getCircuit(circuitId);
  if (!circuit) return { ok: false, error: "Circuit not found." };
  const items = circuit.exercises.filter((e) => e.name.trim());
  if (items.length === 0) return { ok: false, error: "This circuit has no stations yet." };

  const blocked = clearOpenSessions(clientId, (s) => s.programId === null && s.enrolmentId === null && s.programTitle === circuit.name);
  if (blocked) return blocked;

  return db.transaction((tx) => {
    const now = Date.now();
    const rounds = Math.max(1, Math.min(MAX_SETS, circuit.rounds || 3));
    const [row] = tx
      .insert(workoutSessions)
      .values({
        clientId,
        programId: null,
        dayPosition: 0,
        programTitle: circuit.name,
        dayName: `${rounds} ${rounds === 1 ? "round" : "rounds"} circuit`,
        startedAt: now,
        updatedAt: now,
      })
      .returning({ id: workoutSessions.id })
      .all();

    items.forEach((ex, i) => {
      const meta: ConditioningMeta = {
        circuitMode: "rounds",
        intervals: rounds,
        circuitId,
      };
      const [exRow] = tx
        .insert(workoutSessionExercises)
        .values({
          sessionId: row.id,
          position: i,
          section: "workout",
          exerciseKey: exerciseKey(ex.exerciseId, ex.name),
          name: ex.name.trim(),
          targetSets: rounds,
          targetReps: ex.reps,
          restSeconds: ex.restSeconds || circuit.restBetweenSeconds || 0,
          joined: i > 0,
          load: cleanLoad(ex.load),
          notes: ex.notes ?? circuit.instructions,
          blockType: "circuit",
          cardioMetaJson: JSON.stringify(meta),
        })
        .returning({ id: workoutSessionExercises.id })
        .all();
      for (let k = 1; k <= rounds; k++) {
        tx.insert(workoutSetLogs).values({ sessionExerciseId: exRow.id, setNumber: k, done: false }).run();
      }
    });
    return { ok: true as const, sessionId: row.id };
  });
}

/**
 * Before a new workout: resume one that matches, drop open ones with nothing
 * ticked, and refuse while one with work in it is still open.
 */
function clearOpenSessions(clientId: number, matches: (s: WorkoutSession) => boolean): StartResult | null {
  const open = db.select().from(workoutSessions).where(and(eq(workoutSessions.clientId, clientId), isNull(workoutSessions.finishedAt))).all();
  for (const s of open) {
    if (matches(s)) return { ok: true, sessionId: s.id };
    const view = getSession(clientId, s.id);
    if (view && setsDone(view.exercises).done === 0) {
      db.delete(workoutSessions).where(eq(workoutSessions.id, s.id)).run();
    } else {
      return { ok: false, error: `Finish or discard your ${s.dayName} workout first.`, inProgressId: s.id };
    }
  }
  return null;
}

export const OWN_WORKOUT_TITLE = "Own workout";

/** A workout the member builds as they go, outside any programme. */
export function startFreeSession(clientId: number): StartResult {
  // A program session also has no programId; never resume one as an own workout.
  const blocked = clearOpenSessions(clientId, (s) => s.programId === null && s.enrolmentId === null);
  if (blocked) return blocked;
  const now = Date.now();
  const [row] = db
    .insert(workoutSessions)
    .values({ clientId, programId: null, dayPosition: 0, programTitle: OWN_WORKOUT_TITLE, dayName: "Workout", startedAt: now, updatedAt: now })
    .returning({ id: workoutSessions.id })
    .all();
  return { ok: true, sessionId: row.id };
}

export interface PlannedSessionInput {
  enrolmentId: number;
  /** The session's position in the program (the day_position). */
  position: number;
  programTitle: string;
  dayName: string;
  exercises: { exerciseId: number | null; name: string; plan: PlannedExercise }[];
}

/**
 * Start (or resume) a DIY program session. Every set carries the weight the
 * program planned (target_weight_kg); each exercise keeps its planned sets
 * (rx_json) so finishing it can run the program's progression.
 */
export function startPlannedSession(clientId: number, input: PlannedSessionInput): StartResult {
  if (input.exercises.length === 0) return { ok: false, error: "This session has no exercises." };
  const blocked = clearOpenSessions(clientId, (s) => s.enrolmentId === input.enrolmentId && s.dayPosition === input.position);
  if (blocked) return blocked;
  return db.transaction((tx) => {
    const now = Date.now();
    const [row] = tx
      .insert(workoutSessions)
      .values({ clientId, programId: null, enrolmentId: input.enrolmentId, dayPosition: input.position, programTitle: input.programTitle, dayName: input.dayName, startedAt: now, updatedAt: now })
      .returning({ id: workoutSessions.id })
      .all();
    input.exercises.forEach((ex, i) => {
      const sets = ex.plan.sets.slice(0, MAX_SETS);
      const first = sets[0];
      const [exRow] = tx
        .insert(workoutSessionExercises)
        .values({
          sessionId: row.id,
          position: i,
          section: "workout",
          exerciseKey: exerciseKey(ex.exerciseId, ex.name),
          name: ex.name.trim(),
          targetSets: Math.max(1, sets.length),
          targetReps: first ? repsLabel(first) : null,
          restSeconds: restFor(first?.rest),
          joined: ex.plan.joined,
          notes: ex.plan.notes,
          rxJson: JSON.stringify(ex.plan),
        })
        .returning({ id: workoutSessionExercises.id })
        .all();
      sets.forEach((s, k) => tx.insert(workoutSetLogs).values({ sessionExerciseId: exRow.id, setNumber: k + 1, done: false, targetWeightKg: s.kg }).run());
    });
    return { ok: true as const, sessionId: row.id };
  });
}

/** The planned sets a program session was started with, or null. */
function parseConditioningMeta(raw: string | null | undefined): ConditioningMeta | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as ConditioningMeta;
    return p && typeof p === "object" ? p : null;
  } catch {
    return null;
  }
}

function parsePlan(raw: string | null): PlannedExercise | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as PlannedExercise;
    return Array.isArray(p?.sets) ? p : null;
  } catch {
    return null;
  }
}

/** How hard a set felt: a number from 1 to 10 in half steps, anything else is dropped. */
function cleanRpe(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 10 && Number.isInteger(v * 2) ? v : null;
}

/** Add an exercise to the end of a member's session, with `sets` empty sets. */
export function addSessionExercise(
  clientId: number,
  sessionId: number,
  ex: { exerciseId: number | null; name: string; sets?: number },
): SessionExercise | null {
  const session = db.select().from(workoutSessions).where(and(eq(workoutSessions.id, sessionId), eq(workoutSessions.clientId, clientId))).get();
  const name = ex.name.trim().slice(0, 120);
  if (!session || !name) return null;
  const count = db.select({ id: workoutSessionExercises.id }).from(workoutSessionExercises).where(eq(workoutSessionExercises.sessionId, sessionId)).all().length;
  if (count >= 60) return null;
  const n = Math.max(1, Math.min(MAX_SETS, ex.sets ?? 3));
  return db.transaction((tx) => {
    const [row] = tx
      .insert(workoutSessionExercises)
      .values({ sessionId, position: count, section: "workout", exerciseKey: exerciseKey(ex.exerciseId, name), name, targetSets: n, targetReps: null, restSeconds: DEFAULT_REST_SECONDS, notes: null })
      .returning()
      .all();
    for (let k = 1; k <= n; k++) tx.insert(workoutSetLogs).values({ sessionExerciseId: row.id, setNumber: k, done: false }).run();
    tx.update(workoutSessions).set({ updatedAt: Date.now() }).where(eq(workoutSessions.id, sessionId)).run();
    return {
      id: row.id,
      section: "workout" as const,
      exerciseKey: row.exerciseKey,
      name: row.name,
      targetSets: n,
      targetReps: null,
      restSeconds: DEFAULT_REST_SECONDS,
      notes: null,
      sets: Array.from({ length: n }, () => ({ weightKg: null, reps: null, done: false })),
    };
  });
}

export function removeSessionExercise(clientId: number, sessionId: number, sessionExerciseId: number): boolean {
  const session = db.select().from(workoutSessions).where(and(eq(workoutSessions.id, sessionId), eq(workoutSessions.clientId, clientId))).get();
  if (!session) return false;
  return (
    db
      .delete(workoutSessionExercises)
      .where(and(eq(workoutSessionExercises.id, sessionExerciseId), eq(workoutSessionExercises.sessionId, sessionId)))
      .run().changes > 0
  );
}

function assemble(rows: WorkoutSession[]): SessionView[] {
  if (rows.length === 0) return [];
  const exRows = db
    .select()
    .from(workoutSessionExercises)
    .where(inArray(workoutSessionExercises.sessionId, rows.map((r) => r.id)))
    .orderBy(asc(workoutSessionExercises.position))
    .all();
  const setRows = exRows.length
    ? db
        .select()
        .from(workoutSetLogs)
        .where(inArray(workoutSetLogs.sessionExerciseId, exRows.map((e) => e.id)))
        .orderBy(asc(workoutSetLogs.setNumber))
        .all()
    : [];
  const setsBy = new Map<number, LoggedSet[]>();
  for (const s of setRows) {
    const list = setsBy.get(s.sessionExerciseId) ?? [];
    list.push({
      weightKg: s.weightKg,
      reps: s.reps,
      done: s.done,
      targetKg: s.targetWeightKg,
      rpe: s.rpe,
      distanceM: s.distanceM,
      durationSec: s.durationSec,
      roundsCompleted: s.roundsCompleted,
      paceText: s.paceText,
    });
    setsBy.set(s.sessionExerciseId, list);
  }
  return rows.map((r) => ({
    id: r.id,
    clientId: r.clientId,
    programId: r.programId,
    enrolmentId: r.enrolmentId,
    dayPosition: r.dayPosition,
    programTitle: r.programTitle,
    dayName: r.dayName,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    sessionRpe: r.sessionRpe,
    soreness: r.soreness,
    exercises: exRows
      .filter((e) => e.sessionId === r.id)
      .map(
        (e): SessionExercise => ({
          id: e.id,
          section: e.section,
          exerciseKey: e.exerciseKey,
          name: e.name,
          targetSets: e.targetSets,
          targetReps: e.targetReps,
          // Sessions started before the default existed still get a timer.
          restSeconds: restFor(e.restSeconds),
          notes: e.notes,
          joined: e.joined,
          load: e.load,
          plan: parsePlan(e.rxJson),
          blockType: (e.blockType as BlockType) || "strength",
          cardioMeta: parseConditioningMeta(e.cardioMetaJson),
          sets: setsBy.get(e.id) ?? [],
        }),
      ),
  }));
}

/** One session, only if it belongs to this member. */
export function getSession(clientId: number, sessionId: number): SessionView | null {
  const row = db.select().from(workoutSessions).where(and(eq(workoutSessions.id, sessionId), eq(workoutSessions.clientId, clientId))).get();
  return row ? assemble([row])[0] : null;
}

export function openSession(clientId: number): SessionView | null {
  const row = db
    .select()
    .from(workoutSessions)
    .where(and(eq(workoutSessions.clientId, clientId), isNull(workoutSessions.finishedAt)))
    .orderBy(desc(workoutSessions.startedAt))
    .get();
  return row ? assemble([row])[0] : null;
}

/** Finished sessions, newest first. */
export function listSessions(clientId: number, limit = 50): SessionView[] {
  const rows = db
    .select()
    .from(workoutSessions)
    .where(and(eq(workoutSessions.clientId, clientId), isNotNull(workoutSessions.finishedAt)))
    .orderBy(desc(workoutSessions.finishedAt))
    .limit(limit)
    .all();
  return assemble(rows);
}

export interface SaveExercise {
  id: number;
  sets: LoggedSet[];
}

/**
 * Replace the sets of the given exercises. Exercise ids that aren't in this
 * member's session are ignored, so a forged id writes nothing.
 */
export function saveSessionSets(clientId: number, sessionId: number, exercises: SaveExercise[]): boolean {
  const session = db.select().from(workoutSessions).where(and(eq(workoutSessions.id, sessionId), eq(workoutSessions.clientId, clientId))).get();
  if (!session) return false;
  const owned = new Set(
    db.select({ id: workoutSessionExercises.id }).from(workoutSessionExercises).where(eq(workoutSessionExercises.sessionId, sessionId)).all().map((r) => r.id),
  );
  // A program session's planned weight lives on the set row and the app never
  // sends it back, so carry it across the delete-and-insert by set number.
  const targets = new Map<string, number | null>();
  if (owned.size > 0) {
    const rows = db
      .select({ ex: workoutSetLogs.sessionExerciseId, n: workoutSetLogs.setNumber, t: workoutSetLogs.targetWeightKg })
      .from(workoutSetLogs)
      .where(inArray(workoutSetLogs.sessionExerciseId, [...owned]))
      .all();
    for (const r of rows) targets.set(`${r.ex}:${r.n}`, r.t);
  }
  db.transaction((tx) => {
    for (const ex of exercises) {
      if (!owned.has(ex.id)) continue;
      tx.delete(workoutSetLogs).where(eq(workoutSetLogs.sessionExerciseId, ex.id)).run();
      ex.sets.slice(0, MAX_SETS).forEach((s, i) => {
        tx.insert(workoutSetLogs)
          .values({
            sessionExerciseId: ex.id,
            setNumber: i + 1,
            weightKg: s.weightKg,
            reps: s.reps,
            done: s.done,
            targetWeightKg: targets.get(`${ex.id}:${i + 1}`) ?? null,
            rpe: cleanRpe(s.rpe),
            distanceM: s.distanceM != null && s.distanceM > 0 ? Math.round(s.distanceM) : null,
            durationSec: s.durationSec != null && s.durationSec > 0 ? Math.round(s.durationSec) : null,
            roundsCompleted: s.roundsCompleted != null && s.roundsCompleted > 0 ? Math.round(s.roundsCompleted * 10) / 10 : null,
            paceText: s.paceText?.trim().slice(0, 32) || null,
          })
          .run();
      });
    }
    tx.update(workoutSessions).set({ updatedAt: Date.now() }).where(eq(workoutSessions.id, sessionId)).run();
  });
  return true;
}

export function finishSession(
  clientId: number,
  sessionId: number,
  meta: { sessionRpe?: number | null; soreness?: number | null } = {},
): boolean {
  const rpe = cleanRpe(meta.sessionRpe);
  const soreness =
    typeof meta.soreness === "number" && Number.isInteger(meta.soreness) && meta.soreness >= 1 && meta.soreness <= 5
      ? meta.soreness
      : null;
  const r = db
    .update(workoutSessions)
    .set({
      finishedAt: Date.now(),
      updatedAt: Date.now(),
      ...(rpe !== null ? { sessionRpe: rpe } : {}),
      ...(soreness !== null ? { soreness } : {}),
    })
    .where(and(eq(workoutSessions.id, sessionId), eq(workoutSessions.clientId, clientId), isNull(workoutSessions.finishedAt)))
    .run();
  return r.changes > 0;
}

export function deleteSession(clientId: number, sessionId: number): boolean {
  return db.delete(workoutSessions).where(and(eq(workoutSessions.id, sessionId), eq(workoutSessions.clientId, clientId))).run().changes > 0;
}

/**
 * For each exercise key: the sets from the most recent OTHER finished session
 * that had it, and the best estimated max across all of those sessions.
 */
export function exerciseHistory(
  clientId: number,
  keys: string[],
  excludeSessionId?: number,
  /** Only sessions finished before this moment (the workout being looked at), so reopening an old workout compares it with the one before it. */
  before?: number,
): { previous: Record<string, LoggedSet[]>; previousAt: Record<string, number>; best: Record<string, number> } {
  const previous: Record<string, LoggedSet[]> = {};
  const previousAt: Record<string, number> = {};
  const best: Record<string, number> = {};
  if (keys.length === 0) return { previous, previousAt, best };
  const conds = [eq(workoutSessions.clientId, clientId), isNotNull(workoutSessions.finishedAt), inArray(workoutSessionExercises.exerciseKey, keys)];
  if (excludeSessionId) conds.push(ne(workoutSessions.id, excludeSessionId));
  if (before) conds.push(lt(workoutSessions.finishedAt, before));
  const exRows = db
    .select({ id: workoutSessionExercises.id, key: workoutSessionExercises.exerciseKey, finishedAt: workoutSessions.finishedAt })
    .from(workoutSessionExercises)
    .innerJoin(workoutSessions, eq(workoutSessions.id, workoutSessionExercises.sessionId))
    .where(and(...conds))
    .orderBy(desc(workoutSessions.finishedAt))
    .all();
  if (exRows.length === 0) return { previous, previousAt, best };
  const sets = db.select().from(workoutSetLogs).where(inArray(workoutSetLogs.sessionExerciseId, exRows.map((r) => r.id))).orderBy(asc(workoutSetLogs.setNumber)).all();
  const setsBy = new Map<number, LoggedSet[]>();
  for (const s of sets) {
    const list = setsBy.get(s.sessionExerciseId) ?? [];
    list.push({ weightKg: s.weightKg, reps: s.reps, done: s.done });
    setsBy.set(s.sessionExerciseId, list);
  }
  for (const r of exRows) {
    const list = setsBy.get(r.id) ?? [];
    const done = list.filter((s) => s.done);
    if (!(r.key in previous) && done.length > 0) {
      previous[r.key] = list;
      previousAt[r.key] = r.finishedAt!;
    }
    const b = bestSet(list);
    if (b && (best[r.key] === undefined || b.e1rm > best[r.key])) best[r.key] = b.e1rm;
  }
  return { previous, previousAt, best };
}

export interface LiftRecord {
  exerciseKey: string;
  name: string;
  weightKg: number;
  reps: number;
  e1rm: number;
  at: number;
  sessions: number;
}

/** The member's best set on every lift they've logged with a weight, strongest first. */
export function liftRecords(clientId: number): LiftRecord[] {
  const sessions = listSessions(clientId, 500);
  const by = new Map<string, LiftRecord>();
  for (const s of sessions) {
    for (const ex of s.exercises) {
      const b = bestSet(ex.sets);
      if (!b) continue;
      const cur = by.get(ex.exerciseKey);
      if (!cur) by.set(ex.exerciseKey, { exerciseKey: ex.exerciseKey, name: ex.name, weightKg: b.weightKg, reps: b.reps, e1rm: b.e1rm, at: s.finishedAt!, sessions: 1 });
      else {
        cur.sessions++;
        if (b.e1rm > cur.e1rm) Object.assign(cur, { weightKg: b.weightKg, reps: b.reps, e1rm: b.e1rm, at: s.finishedAt! });
      }
    }
  }
  return [...by.values()].sort((a, b) => b.e1rm - a.e1rm);
}

/** One lift over time: the best set of each session it appeared in, oldest first. */
export function liftProgress(clientId: number, key: string): { name: string; points: { at: number; weightKg: number; reps: number; e1rm: number }[] } | null {
  const rows = db
    .select({ id: workoutSessionExercises.id, name: workoutSessionExercises.name, at: workoutSessions.finishedAt })
    .from(workoutSessionExercises)
    .innerJoin(workoutSessions, eq(workoutSessions.id, workoutSessionExercises.sessionId))
    .where(and(eq(workoutSessions.clientId, clientId), isNotNull(workoutSessions.finishedAt), eq(workoutSessionExercises.exerciseKey, key)))
    .orderBy(asc(workoutSessions.finishedAt))
    .all();
  if (rows.length === 0) return null;
  const sets = db.select().from(workoutSetLogs).where(inArray(workoutSetLogs.sessionExerciseId, rows.map((r) => r.id))).all();
  const points: { at: number; weightKg: number; reps: number; e1rm: number }[] = [];
  for (const r of rows) {
    const b = bestSet(sets.filter((s) => s.sessionExerciseId === r.id).map((s) => ({ weightKg: s.weightKg, reps: s.reps, done: s.done })));
    if (b) points.push({ at: r.at!, ...b });
  }
  return { name: rows[rows.length - 1].name, points };
}

export function sessionSummary(s: SessionView): { volume: number; done: number; total: number; minutes: number | null } {
  const c = setsDone(s.exercises);
  return { volume: volumeKg(s.exercises), done: c.done, total: c.total, minutes: s.finishedAt ? Math.round((s.finishedAt - s.startedAt) / 60000) : null };
}

export type FinishMemberWorkoutResult =
  | {
      ok: true;
      enrolmentId: number | null;
      bests: { name: string; weightKg: number; reps: number }[];
      program: { reasons: string[]; finished: boolean } | null;
    }
  | { ok: false; enrolmentId: number | null; error: string };

/**
 * Complete a member's workout session in one call: save final sets, compare
 * against prior exercise history, mark finished, advance any active program
 * enrolment, and return new personal bests.
 */
export function finishMemberWorkout(
  tenantId: number,
  clientId: number,
  sessionId: number,
  exercises: Array<{ id: number; sets: LoggedSet[] }>,
  meta: { sessionRpe?: number | null; soreness?: number | null } = {},
): FinishMemberWorkoutResult {
  if (!saveSessionSets(clientId, sessionId, exercises)) {
    return { ok: false, enrolmentId: null, error: "Workout not found." };
  }
  const session = getSession(clientId, sessionId);
  if (!session) {
    return { ok: false, enrolmentId: null, error: "Workout not found." };
  }
  const { best } = exerciseHistory(clientId, session.exercises.map((e) => e.exerciseKey), session.id);
  finishSession(clientId, session.id, meta);

  let program: { reasons: string[]; finished: boolean } | null = null;
  if (session.enrolmentId && programsOn(tenantId)) {
    try {
      program = finishEnrolmentSession(clientId, session.id);
    } catch (err) {
      console.error("[programs] finishing a program session failed:", err);
      return {
        ok: false,
        enrolmentId: session.enrolmentId,
        error: "Your workout is saved, but your program could not move on. Try finishing again in a moment.",
      };
    }
  }
  return {
    ok: true,
    enrolmentId: session.enrolmentId ?? null,
    bests: personalBests(session.exercises, best),
    program,
  };
}

/** Recent exercises a member logged, deduplicated by exerciseKey for quick-add search. */
export function recentMemberExercises(
  clientId: number,
  limit = 25,
): Array<{ exerciseId: number | null; name: string; detail: string | null }> {
  const seen = new Map<string, { exerciseId: number | null; name: string; detail: string | null }>();
  for (const s of listSessions(clientId, 15)) {
    for (const e of s.exercises) {
      if (e.section !== "workout" || seen.has(e.exerciseKey)) continue;
      const id = e.exerciseKey.startsWith("lib:") ? Number(e.exerciseKey.slice(4)) : null;
      seen.set(e.exerciseKey, { exerciseId: id, name: e.name, detail: "Done before" });
    }
  }
  return [...seen.values()].slice(0, limit);
}
