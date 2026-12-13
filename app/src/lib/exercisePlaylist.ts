import "server-only";

import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { workoutDays, workoutExercises, workoutItems, workoutPrograms, workouts } from "@/lib/db/schema";
import { listExercises } from "@/lib/exerciseLibrary";
import { saveWorkout } from "@/lib/individualWorkouts";
import type { Section } from "@/lib/workoutModel";

export interface WorkoutTarget {
  id: number;
  name: string;
  exerciseCount: number;
  exerciseIds: number[];
}

export interface ProgramDayTarget {
  id: number;
  week: number;
  name: string;
  exerciseIds: number[];
}

export interface ProgramTarget {
  id: number;
  title: string;
  days: ProgramDayTarget[];
}

const DEFAULT_SETS = 3;
const DEFAULT_REPS = "10";
const DEFAULT_REST_SECONDS = 60;

/** All standalone workouts with the library exercise IDs they already contain. */
export function listWorkoutTargets(): WorkoutTarget[] {
  const rows = db.select().from(workouts).orderBy(desc(workouts.updatedAt), desc(workouts.id)).all();
  if (rows.length === 0) return [];
  const ids = rows.map((w) => w.id);
  const items = db
    .select({
      workoutId: workoutItems.workoutId,
      exerciseId: workoutItems.exerciseId,
    })
    .from(workoutItems)
    .where(inArray(workoutItems.workoutId, ids))
    .all();

  const countMap = new Map<number, number>();
  const exMap = new Map<number, Set<number>>();
  for (const it of items) {
    countMap.set(it.workoutId, (countMap.get(it.workoutId) ?? 0) + 1);
    if (it.exerciseId != null) {
      let set = exMap.get(it.workoutId);
      if (!set) {
        set = new Set<number>();
        exMap.set(it.workoutId, set);
      }
      set.add(it.exerciseId);
    }
  }

  return rows.map((w) => ({
    id: w.id,
    name: w.name,
    exerciseCount: countMap.get(w.id) ?? 0,
    exerciseIds: [...(exMap.get(w.id) ?? [])],
  }));
}

/** All active non-upload programs with their days and each day's library exercise IDs. */
export function listProgramTargets(): ProgramTarget[] {
  const programs = db
    .select()
    .from(workoutPrograms)
    .where(eq(workoutPrograms.status, "active"))
    .orderBy(desc(workoutPrograms.updatedAt), desc(workoutPrograms.id))
    .all()
    .filter((p) => p.type !== "upload");
  if (programs.length === 0) return [];

  const programIds = programs.map((p) => p.id);
  const days = db
    .select()
    .from(workoutDays)
    .where(inArray(workoutDays.programId, programIds))
    .orderBy(asc(workoutDays.position), asc(workoutDays.id))
    .all();
  const dayIds = days.map((d) => d.id);
  const exRows = dayIds.length
    ? db
        .select({ dayId: workoutExercises.dayId, exerciseId: workoutExercises.exerciseId })
        .from(workoutExercises)
        .where(inArray(workoutExercises.dayId, dayIds))
        .all()
    : [];

  const exByDay = new Map<number, Set<number>>();
  for (const e of exRows) {
    if (e.exerciseId == null) continue;
    let set = exByDay.get(e.dayId);
    if (!set) {
      set = new Set<number>();
      exByDay.set(e.dayId, set);
    }
    set.add(e.exerciseId);
  }

  const daysByProgram = new Map<number, ProgramDayTarget[]>();
  for (const d of days) {
    const arr = daysByProgram.get(d.programId) ?? [];
    arr.push({
      id: d.id,
      week: d.week,
      name: d.name,
      exerciseIds: [...(exByDay.get(d.id) ?? [])],
    });
    daysByProgram.set(d.programId, arr);
  }

  return programs.map((p) => ({
    id: p.id,
    title: p.title,
    days: daysByProgram.get(p.id) ?? [],
  }));
}

/**
 * Create a standalone workout directly from selected library exercises (Spotify
 * playlist style). Preserves selection order and deduplicates exercise IDs.
 */
export function quickCreateWorkout(
  name: string,
  items: Array<{ exerciseId: number; section?: Section }> = [],
): WorkoutTarget {
  const cleanName = name.trim() || "New Workout";
  const library = new Map(listExercises().map((e) => [e.id, e]));
  const seen = new Set<number>();
  const exercises = [];
  for (const item of items) {
    if (seen.has(item.exerciseId)) continue;
    const ex = library.get(item.exerciseId);
    if (!ex) continue;
    seen.add(item.exerciseId);
    exercises.push({
      exerciseId: ex.id,
      section: (item.section ?? "workout") as Section,
      name: ex.name,
      sets: DEFAULT_SETS,
      reps: DEFAULT_REPS,
      restSeconds: DEFAULT_REST_SECONDS,
      notes: null,
      muscleGroups: ex.muscleGroups,
    });
  }
  const id = saveWorkout({
    name: cleanName,
    tags: [],
    instructions: null,
    exercises,
  });
  return {
    id,
    name: cleanName,
    exerciseCount: exercises.length,
    exerciseIds: exercises.map((e) => e.exerciseId),
  };
}

export interface ToggleWorkoutResult {
  added: boolean;
  workoutId: number;
  workoutName: string;
  exerciseCount: number;
  exerciseIds: number[];
}

/**
 * Toggle a library exercise inside a standalone workout. If already present,
 * removes it; otherwise appends it with sensible default sets/reps/rest.
 */
export function toggleExerciseInWorkout(
  workoutId: number,
  exerciseId: number,
  section: Section = "workout",
): ToggleWorkoutResult | null {
  const w = db.select().from(workouts).where(eq(workouts.id, workoutId)).get();
  if (!w) return null;

  const existing = db
    .select({ id: workoutItems.id })
    .from(workoutItems)
    .where(and(eq(workoutItems.workoutId, workoutId), eq(workoutItems.exerciseId, exerciseId)))
    .all();

  let added = false;
  if (existing.length > 0) {
    db.delete(workoutItems)
      .where(and(eq(workoutItems.workoutId, workoutId), eq(workoutItems.exerciseId, exerciseId)))
      .run();
    db.update(workouts).set({ updatedAt: new Date() }).where(eq(workouts.id, workoutId)).run();
  } else {
    const ex = listExercises().find((e) => e.id === exerciseId);
    if (!ex) return null;
    const current = db
      .select({ position: workoutItems.position })
      .from(workoutItems)
      .where(eq(workoutItems.workoutId, workoutId))
      .all();
    const nextPos = current.reduce((max, r) => Math.max(max, r.position), -1) + 1;
    db.insert(workoutItems)
      .values({
        workoutId,
        section,
        exerciseId: ex.id,
        name: ex.name,
        position: nextPos,
        sets: DEFAULT_SETS,
        reps: DEFAULT_REPS,
        restSeconds: DEFAULT_REST_SECONDS,
        notes: null,
        muscleGroups: ex.muscleGroups.join(",") || null,
      })
      .run();
    db.update(workouts).set({ updatedAt: new Date() }).where(eq(workouts.id, workoutId)).run();
    added = true;
  }

  const after = db
    .select({ exerciseId: workoutItems.exerciseId })
    .from(workoutItems)
    .where(eq(workoutItems.workoutId, workoutId))
    .all();
  const exerciseIds = [...new Set(after.flatMap((r) => (r.exerciseId != null ? [r.exerciseId] : [])))];
  return {
    added,
    workoutId: w.id,
    workoutName: w.name,
    exerciseCount: after.length,
    exerciseIds,
  };
}

export interface ToggleProgramDayResult {
  added: boolean;
  programId: number;
  programTitle: string;
  dayId: number;
  dayName: string;
  week: number;
  exerciseIds: number[];
}

/**
 * Toggle a library exercise inside a workout program day. When `dayId` is null
 * (a program that has no days yet), automatically creates Week 1 / Day 1 and
 * switches the program to detailed mode.
 */
export function toggleExerciseInProgramDay(
  programId: number,
  dayId: number | null,
  exerciseId: number,
  section: Section = "workout",
): ToggleProgramDayResult | null {
  const program = db.select().from(workoutPrograms).where(eq(workoutPrograms.id, programId)).get();
  if (!program) return null;

  let day =
    dayId != null
      ? db
          .select()
          .from(workoutDays)
          .where(and(eq(workoutDays.id, dayId), eq(workoutDays.programId, programId)))
          .get()
      : null;

  if (dayId != null && !day) return null;

  if (!day) {
    const existingDays = db
      .select()
      .from(workoutDays)
      .where(eq(workoutDays.programId, programId))
      .orderBy(asc(workoutDays.position))
      .all();
    if (existingDays.length > 0) {
      day = existingDays[0];
    } else {
      const [created] = db
        .insert(workoutDays)
        .values({
          programId,
          week: 1,
          name: "Day 1",
          position: 0,
          instructions: null,
        })
        .returning()
        .all();
      day = created;
      if (program.type === "simple") {
        db.update(workoutPrograms)
          .set({ type: "detailed", updatedAt: new Date() })
          .where(eq(workoutPrograms.id, programId))
          .run();
      }
    }
  }

  const existing = db
    .select({ id: workoutExercises.id })
    .from(workoutExercises)
    .where(and(eq(workoutExercises.dayId, day.id), eq(workoutExercises.exerciseId, exerciseId)))
    .all();

  let added = false;
  if (existing.length > 0) {
    db.delete(workoutExercises)
      .where(and(eq(workoutExercises.dayId, day.id), eq(workoutExercises.exerciseId, exerciseId)))
      .run();
  } else {
    const ex = listExercises().find((e) => e.id === exerciseId);
    if (!ex) return null;
    const current = db
      .select({ position: workoutExercises.position })
      .from(workoutExercises)
      .where(eq(workoutExercises.dayId, day.id))
      .all();
    const nextPos = current.reduce((max, r) => Math.max(max, r.position), -1) + 1;
    db.insert(workoutExercises)
      .values({
        dayId: day.id,
        section,
        exerciseId: ex.id,
        name: ex.name,
        position: nextPos,
        sets: DEFAULT_SETS,
        reps: DEFAULT_REPS,
        restSeconds: DEFAULT_REST_SECONDS,
        notes: null,
        joined: false,
        load: null,
        muscleGroups: ex.muscleGroups.join(",") || null,
      })
      .run();
    added = true;
  }

  db.update(workoutPrograms).set({ updatedAt: new Date() }).where(eq(workoutPrograms.id, programId)).run();

  const after = db
    .select({ exerciseId: workoutExercises.exerciseId })
    .from(workoutExercises)
    .where(eq(workoutExercises.dayId, day.id))
    .all();
  const exerciseIds = [...new Set(after.flatMap((r) => (r.exerciseId != null ? [r.exerciseId] : [])))];

  return {
    added,
    programId: program.id,
    programTitle: program.title,
    dayId: day.id,
    dayName: day.name,
    week: day.week,
    exerciseIds,
  };
}
